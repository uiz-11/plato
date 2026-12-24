// How a lookup tool plugs into a turn's run, and what every lookup needs
// around it (v2.4 plan: A turn is a run of steps, The record; decisions D8).

import { tool } from "@openai/agents-core"
import { and, eq, isNull } from "drizzle-orm"

import type {
  CompletedResponse,
  ResponseRequest,
  Tool,
} from "@/lib/chatgpt/responses"
import type { Db } from "@/lib/db/client"
import { lookup, type LookupKind, type LookupOutcome } from "@/lib/db/schema"

import type { Finds } from "./finds"
import type { fetchPublic } from "./web"

/** The most lookups of one step that run at once; more wait, in order. */
export const PARALLEL_LOOKUPS = 8

export interface LookupContext {
  db: Db
  lessonId: string
  subjectId: string
  turnId: string
  /** Aborted by Stop, silence, a failed turn and a deleted subject. */
  signal: AbortSignal
  /** What the turn's lookups found so far. */
  finds: Finds
  fetchPage: typeof fetchPublic
  /**
   * A model call of a lookup's own, counted with the turn's: its usage, and
   * the usage cap (v2.4 D28).
   */
  ask(
    request: Omit<ResponseRequest, "model">,
    signal: AbortSignal
  ): Promise<CompletedResponse>
  searchMs: number
}

export interface LookupResult {
  outcome: "ok" | "failed" | "refused"
  /** A fixed word, no page text. */
  reason?: string
  /** What the tutor is told. */
  output: string
}

export interface Lookup {
  /** The tool as it is sent, `strict: false`. */
  tool: Tool & { name: string }
  kind: Exclude<LookupKind, "write">
  /** It reads the web. */
  web: boolean
  /** The arguments, or null when a field is missing or of the wrong type. */
  parse(args: unknown): unknown
  /** What the record holds: the query, or the address asked for. */
  query(parsed: unknown): string
  /** A failure it expects is an outcome; one it throws ends the turn. */
  run(
    parsed: unknown,
    context: LookupContext & { step: number }
  ): Promise<LookupResult>
}

export const TURN_OVER = "Not run: this turn is over."
export const BAD_ARGUMENTS =
  "Not run: the arguments could not be read. Ask again with every field."

/** Writes a turn's `lookup` rows. A write that fails ends nothing. */
export function recordOf(
  context: Pick<LookupContext, "db" | "turnId" | "signal">,
  now: () => number
) {
  const { db, turnId, signal } = context
  const write = <T>(fn: () => T): T | null => {
    // In the same synchronous block as the write: a deleted subject's lookup
    // that ended just before writes nothing.
    if (signal.aborted) return null
    try {
      return fn()
    } catch {
      console.error("Plato: a lookup's record could not be written")
      return null
    }
  }
  return {
    add(row: {
      step: number
      kind: LookupKind
      query?: string
      startedAt?: number
      outcome?: LookupOutcome
      reason?: string
    }): number | null {
      return write(
        () =>
          db
            .insert(lookup)
            .values({
              turnId,
              ...row,
              startedAt: row.startedAt ?? now(),
              endedAt: row.outcome ? now() : null,
            })
            .returning({ id: lookup.id })
            .get().id
      )
    },
    end(
      id: number | null,
      row: { outcome: LookupOutcome; reason?: string | null }
    ): void {
      if (id === null) return
      write(() =>
        db
          .update(lookup)
          .set({ ...row, endedAt: now() })
          .where(eq(lookup.id, id))
          .run()
      )
    },
  }
}

/** Ends the rows a turn left open: nothing else will (D10). */
export function closeLookups(
  db: Db,
  turnId: string,
  reason: string,
  at: number
): void {
  db.update(lookup)
    .set({ outcome: "failed", reason, endedAt: at })
    .where(and(eq(lookup.turnId, turnId), isNull(lookup.endedAt)))
    .run()
}

/**
 * `work`, or the signal's reason as soon as it aborts: the SDK waits for every
 * tool that is running, one that ignores the signal too.
 */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    const settled = () => signal.removeEventListener("abort", abort)
    work.finally(settled).then(resolve, reject)
    if (signal.aborted) abort()
    else signal.addEventListener("abort", abort, { once: true })
  })
}

/** The SDK tool around one lookup. */
export function sdkTool(
  l: Lookup,
  context: LookupContext,
  record: ReturnType<typeof recordOf>,
  turn: {
    step: () => number
    /** The turn ends with this step, so nothing more is looked up. */
    over: () => boolean
    /** The record's row of a call, for the room check. */
    ran: (callId: string, row: number | null) => void
    /** A lookup threw: the turn's other lookups stop with it. */
    broke: (error: unknown) => void
  }
) {
  return tool({
    name: l.tool.name,
    description: String(l.tool.description ?? ""),
    // Plato sends `l.tool` itself; the SDK only needs to hand the call over.
    parameters: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: true,
    },
    strict: false,
    errorFunction: null,
    execute: async (input, _context, details) => {
      context.signal.throwIfAborted()
      const step = turn.step()
      // Whatever the lookup throws, at once or later, stops the others.
      const broke = (error: unknown): never => {
        turn.broke(error)
        throw error
      }
      // Read before anything, so that every row says what was asked.
      let parsed: unknown = null
      let query = ""
      try {
        parsed = l.parse(input)
        if (parsed !== null) query = l.query(parsed)
      } catch (error) {
        return broke(error)
      }
      const refuse = (reason: string, output: string) => {
        record.add({ step, kind: l.kind, query, outcome: "refused", reason })
        return output
      }
      if (turn.over()) return refuse("turn_over", TURN_OVER)
      if (parsed === null) return refuse("bad_arguments", BAD_ARGUMENTS)
      const row = record.add({ step, kind: l.kind, query })
      turn.ran(details!.toolCall!.callId, row)
      const { output, ...result } = await untilAborted(
        (async () => l.run(parsed, { ...context, step }))(),
        context.signal
      ).catch(broke)
      record.end(row, result)
      return output
    },
  })
}
