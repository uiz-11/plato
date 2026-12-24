// A turn's steps: the Agents SDK runs the loop and the tools, and Plato's model
// sends each step to ChatGPT and reads it (v2.4 plan: A turn is a run of
// steps, Room in the input; decisions D2–D8, D12–D18).

import {
  Agent,
  Runner,
  tool,
  Usage,
  type Model,
  type ModelRequest,
  type ModelResponse,
} from "@openai/agents-core"

import { ProviderError } from "@/lib/chatgpt/errors"
import type {
  CompletedResponse,
  InputItem,
  ModelInfo,
  ResponseRequest,
  StreamEvent,
} from "@/lib/chatgpt/responses"

import { developer, PAGE_TOOL, PAGE_TOOL_NAME } from "./context"
import {
  PARALLEL_LOOKUPS,
  recordOf,
  sdkTool,
  type Lookup,
  type LookupContext,
} from "./lookups"
import { PieceScanner } from "./pieces"

export const MAX_STEPS = 10
/** The window of a model whose catalog entry has none (D11). */
export const FALLBACK_CONTEXT = 272_000
/** Kept for a step's reasoning and writing. */
export const OUTPUT_ROOM = 32_000

export const LAST_STEP_LINE =
  "Nothing more can be looked up in this turn. Write with what you have, and say what you could not check."
export const NO_ROOM = "Not given: there was no room left for this result."
export const NO_SUCH_TOOL = "There is no such tool."

/** What the turn's steps add up to, kept current so a failed turn has it too. */
export interface Tally {
  /** Each page call's arguments, in order. */
  outputs: string[]
  /** Why pieces were refused, where no later step was told. */
  untold: string[]
  inputTokens: number | null
  outputTokens: number | null
}

export const newTally = (): Tally => ({
  outputs: [],
  untold: [],
  inputTokens: null,
  outputTokens: null,
})

export interface StepsOptions {
  instructions: string
  /** The turn's first input. */
  input: InputItem[]
  lookups: Lookup[]
  /** The model used and its window; read only for a turn with lookups. */
  model?: ModelInfo
  send: (
    request: Omit<ResponseRequest, "model"> & { model?: string },
    onEvent: (event: StreamEvent) => void
  ) => Promise<CompletedResponse>
  /** Saves a piece of the page: saved, why it was refused, or neither. */
  save: (piece: unknown) => { saved: true } | { refused: string } | null
  questionSaved: () => boolean
  /** Whether these `page` arguments close the lesson. */
  closes: (args: string) => boolean
  /** The model is being waited for / no longer (the silence limit). */
  waiting: () => void
  answered: () => void
  /** Throws once the turn is stopped or its subject deleted. */
  check: () => void
  context: LookupContext
  now: () => number
  inputLimit: number | null
  cap: {
    /** Called before a step with its counted input; throws to stop. */
    before: (counted: number) => void
    /** A step that was cut off before it reported its usage. */
    cutOff: (counted: number) => void
  }
  tally: Tally
}

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

const numberOf = (v: unknown) => (typeof v === "number" ? v : null)

const sum = (a: number | null, b: number | null) =>
  b === null ? a : (a ?? 0) + b

/** Adds a response's usage to the turn's. */
export function addUsage(
  tally: Tally,
  usage: CompletedResponse["usage"]
): [number | null, number | null] {
  const used: [number | null, number | null] = [
    numberOf(usage?.input_tokens),
    numberOf(usage?.output_tokens),
  ]
  tally.inputTokens = sum(tally.inputTokens, used[0])
  tally.outputTokens = sum(tally.outputTokens, used[1])
  return used
}

const callOutput = (callId: unknown, output: string): InputItem => ({
  type: "function_call_output",
  call_id: callId,
  output,
})

const isObjectJson = (text: unknown) => {
  try {
    const v: unknown = JSON.parse(String(text))
    return typeof v === "object" && v !== null && !Array.isArray(v)
  } catch {
    return false
  }
}

/** Runs the turn's steps until one ends it. */
export async function runSteps(o: StepsOptions): Promise<void> {
  const { tally, lookups } = o
  const signal = o.context.signal
  // Aborted by the turn, or by a lookup that threw, with its error.
  const broken = new AbortController()
  const context = {
    ...o.context,
    signal: AbortSignal.any([signal, broken.signal]),
  }
  const record = recordOf(context, o.now)
  const names = new Set([PAGE_TOOL_NAME, ...lookups.map((l) => l.tool.name)])
  const limit = Math.min(
    o.inputLimit ?? Infinity,
    (o.model?.contextWindow ?? FALLBACK_CONTEXT) - OUTPUT_ROOM
  )
  /** The record's row of each lookup that ran, by call id. */
  const rows = new Map<string, number | null>()

  let step = 0
  let over = false
  let input = o.input
  let noReasoning = false
  /** The last step's calls, in the order asked, and its page's refusals. */
  let calls: Record<string, unknown>[] = []
  let pageOutput = ""
  /** The last step's reported input and output, if it reported both. */
  let reported: number | null = null

  const request = (): Omit<ResponseRequest, "model"> & { model?: string } => {
    const only = {
      tools: [PAGE_TOOL],
      tool_choice: { type: "function", name: PAGE_TOOL_NAME },
      parallel_tool_calls: false,
    }
    if (!lookups.length) return { instructions: o.instructions, input, ...only }
    return {
      model: o.model!.slug,
      instructions: o.instructions,
      input,
      ...(step < MAX_STEPS
        ? {
            tools: [PAGE_TOOL, ...lookups.map((l) => l.tool)],
            tool_choice: "required",
            parallel_tool_calls: true,
          }
        : only),
      include: ["reasoning.encrypted_content"],
    }
  }

  /**
   * Adds what answers the last step's calls, as far as there is room, and
   * returns this step's counted input (D12).
   */
  const extend = (results: Map<string, string>): number => {
    const last = step === MAX_STEPS ? [developer(LAST_STEP_LINE)] : []
    const found = new Set<InputItem>()
    const answers = calls.map((call) => {
      const callId = String(call.call_id)
      if (call.name === PAGE_TOOL_NAME) return callOutput(callId, pageOutput)
      const result = results.get(callId)
      if (result === undefined) return callOutput(callId, NO_SUCH_TOOL)
      const item = callOutput(callId, result)
      // Only a lookup that ran is measured: a refusal's fixed line is given.
      if (rows.has(callId)) found.add(item)
      return item
    })
    // Every result starts as refused; each that fits is put back, in order.
    const stubbed = answers.map((a) =>
      found.has(a) ? callOutput(a.call_id, NO_ROOM) : a
    )
    const before = input
    input = [...before, ...stubbed, ...last]
    let counted =
      reported === null
        ? bytes(request())
        : reported + bytes([...stubbed, ...last])
    const refused: string[] = []
    answers.forEach((answer, i) => {
      if (!found.has(answer)) return
      const more = bytes(answer) - bytes(stubbed[i])
      // One no longer than the line that would replace it always fits.
      if (more <= 0 || counted + more <= limit) {
        counted += more
        stubbed[i] = answer
      } else {
        refused.push(String(calls[i].name))
        record.end(rows.get(String(answer.call_id)) ?? null, {
          outcome: "refused_room",
          reason: "room",
        })
      }
    })
    const line = refused.length
      ? [
          developer(
            `There was no room for the results of these calls: ${refused.join(", ")}. Write with what you have.`
          ),
        ]
      : []
    input = [...before, ...stubbed, ...last, ...line]
    return counted + (line.length ? bytes(line) : 0)
  }

  /** Sends one step and reads it. */
  const read = async (): Promise<{
    done: CompletedResponse
    args: string[]
  }> => {
    // One scanner for each output item: two `page` calls in a response are two
    // argument streams, and neither may run into the other.
    const scanners = new Map<number, PieceScanner>()
    const scannerOf = (index: number) => {
      let s = scanners.get(index)
      if (!s) scanners.set(index, (s = new PieceScanner()))
      return s
    }
    let created = 0
    let saved = false
    let restartedAfterPiece = false
    /** Output items that are another tool's call: their arguments are no page. */
    const others = new Set<number>()
    const told = tally.untold.length
    const reasons: string[] = []
    const take = (piece: unknown) => {
      const result = o.save(piece)
      if (!result) return
      if ("saved" in result) saved = true
      else {
        reasons.push(result.refused)
        tally.untold.push(result.refused)
      }
    }
    o.waiting()
    const done = await o.send(request(), (event) => {
      o.waiting()
      // The request is sent again when the session is refreshed inside a
      // stream: start over if this step saved nothing, fail the turn if it did.
      if (event.type === "response.created" && ++created > 1) {
        if (saved) restartedAfterPiece = true
        else {
          scanners.clear()
          others.clear()
          reasons.length = 0
          tally.untold.length = told
        }
      }
      const item = event.item as { type?: string; name?: string } | undefined
      if (
        event.type === "response.output_item.added" &&
        item?.type === "function_call" &&
        item.name !== PAGE_TOOL_NAME
      )
        others.add(Number(event.output_index) || 0)
      if (
        event.type === "response.function_call_arguments.delta" &&
        typeof event.delta === "string" &&
        !others.has(Number(event.output_index) || 0) &&
        !restartedAfterPiece
      )
        for (const p of scannerOf(Number(event.output_index) || 0).push(
          event.delta
        ))
          take(p)
    })
    o.answered()
    // Stop that landed after the last chunk still ends the turn as stopped.
    o.check()
    if (restartedAfterPiece)
      throw new Error("The stream started again after a piece was saved")
    // A provider that sent no argument deltas still gave the whole call.
    // Only when no argument came by stream: the stream's `output_index` and
    // this list's places need not agree.
    if ([...scanners.values()].every((s) => !s.all()))
      done.output.forEach((item, i) => {
        if (item.type !== "function_call" || item.name !== PAGE_TOOL_NAME)
          return
        if (typeof item.arguments === "string")
          for (const p of scannerOf(i).push(item.arguments)) take(p)
      })
    tally.untold.splice(0, told)
    pageOutput = reasons.length
      ? `Not saved: ${reasons.join("; ")}. Write those pieces again.`
      : "Saved."
    return { done, args: [...scanners.values()].map((s) => s.all()) }
  }

  const getResponse = async (fromSdk: ModelRequest): Promise<ModelResponse> => {
    o.check()
    step++
    const startedAt = o.now()
    let counted: number
    if (step === 1) counted = bytes(request())
    else {
      // Only the lookups' text is taken from what the SDK passes in (D3).
      const results = new Map<string, string>()
      for (const item of fromSdk.input as unknown as {
        type: string
        callId: string
        name: string
        output: string | { text: string }
      }[])
        if (item.type === "function_call_result")
          if (item.name !== PAGE_TOOL_NAME)
            results.set(
              item.callId,
              typeof item.output === "string" ? item.output : item.output.text
            )
      counted = extend(results)
    }
    o.cap.before(counted)
    let answer: Awaited<ReturnType<typeof read>>
    try {
      try {
        answer = await read()
      } catch (error) {
        // A reasoning item the plan refuses: drop them all and send the step
        // once more (D16).
        if (
          !(error instanceof ProviderError) ||
          error.diagnostics.status !== 400 ||
          !input.some((i) => i.type === "reasoning")
        )
          throw error
        noReasoning = true
        input = input.filter((i) => i.type !== "reasoning")
        answer = await read()
      }
    } catch (error) {
      // A request refused outright spent nothing; any other end may have.
      if (
        !(error instanceof ProviderError) ||
        (error.diagnostics.status ?? 0) < 400
      )
        o.cap.cutOff(counted)
      throw error
    }
    const { done, args } = answer
    const [usedIn, usedOut] = addUsage(tally, done.usage)
    reported = usedIn === null || usedOut === null ? null : usedIn + usedOut
    tally.outputs.push(...args)
    input = [
      ...input,
      ...done.output.filter((i) => !noReasoning || i.type !== "reasoning"),
    ]
    calls = done.output.filter((i) => i.type === "function_call")
    const asked = calls.filter(
      (c) => c.name !== PAGE_TOOL_NAME && names.has(String(c.name))
    )
    over =
      asked.length === 0 ||
      step >= MAX_STEPS ||
      o.questionSaved() ||
      args.some(o.closes)
    if (asked.length === 0)
      record.add({ step, kind: "write", outcome: "ok", startedAt })
    const known = calls.filter((c) => names.has(String(c.name)))
    return {
      usage: new Usage({
        requests: 1,
        inputTokens: usedIn ?? 0,
        outputTokens: usedOut ?? 0,
        totalTokens: (usedIn ?? 0) + (usedOut ?? 0),
      }),
      output: known.length
        ? known.map((c) => ({
            type: "function_call" as const,
            callId: String(c.call_id),
            name: String(c.name),
            // Text the SDK cannot read would end the turn; the page's pieces
            // are already read (D8).
            arguments:
              c.name !== PAGE_TOOL_NAME && isObjectJson(c.arguments)
                ? String(c.arguments)
                : "{}",
            status: "completed" as const,
          }))
        : [
            {
              type: "message" as const,
              role: "assistant" as const,
              status: "completed" as const,
              content: [{ type: "output_text" as const, text: "" }],
            },
          ],
    }
  }

  const model: Model = {
    getResponse,
    getStreamedResponse() {
      throw new Error("Plato's model is not streamed to the SDK")
    },
  }
  const page = tool({
    name: PAGE_TOOL_NAME,
    description: String(PAGE_TOOL.description),
    parameters: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: true,
    },
    strict: false,
    errorFunction: null,
    // The pieces were saved as they streamed.
    execute: () => "",
  })
  const agent = new Agent({
    name: "tutor",
    model,
    tools: [
      page,
      ...lookups.map((l) =>
        sdkTool(l, context, record, {
          step: () => step,
          over: () => over,
          ran: (callId, row) => rows.set(callId, row),
          broke: (error) => broken.abort(error),
        })
      ),
    ],
    // By default the SDK goes on after any tool, `page` included (D6).
    toolUseBehavior: () => ({
      isFinalOutput: over,
      isInterrupted: undefined,
      finalOutput: "",
    }),
  })
  try {
    await new Runner({ tracingDisabled: true }).run(agent, [], {
      maxTurns: MAX_STEPS,
      signal,
      toolExecution: { maxFunctionToolConcurrency: PARALLEL_LOOKUPS },
    })
  } catch (error) {
    // A lookup's own error, not the SDK's wrapping of it: its kind says what
    // the learner is told.
    if (broken.signal.aborted) throw broken.signal.reason
    throw error
  }
}
