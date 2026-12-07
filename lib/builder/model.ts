// Bounded model tasks (plan: Shared course builder). Each task starts from
// fresh context: its instructions and the inputs code chooses, never earlier
// conversation. Every model request and tool call is one step in the step
// store, so a restart replays committed work and repeats at most one step
// (FR-013, FR-019).

import { z } from "zod"

import type { ChatGPTConnection } from "@/lib/chatgpt/connection"
import {
  outputText,
  type InputItem,
  type ResponseRequest,
  type Tool,
} from "@/lib/chatgpt/responses"

import type { StepStore } from "./store"
import {
  runTool,
  toolDefinitions,
  type ToolContext,
  type ToolName,
} from "./tools"

/** The model as the builder sees it. The app and the CLI bind a connection. */
export interface BuilderModel {
  /**
   * One Responses request. `task` names the work, for fakes and diagnostics;
   * it is not sent.
   */
  respond(
    task: string,
    req: Omit<ResponseRequest, "model">,
    opts?: { signal?: AbortSignal }
  ): Promise<{
    output: Record<string, unknown>[]
    /** The response's token usage, when the provider reports it (T014). */
    usage?: Record<string, unknown> | null
    /** The model that answered, kept with the step (D11). */
    model?: string | null
  }>
  /** Hosted web search is available on this account (research: Web search). */
  readonly webSearch: boolean
}

/** Binds a registration of the ChatGPT connection (app and operator). */
export function connectionModel(
  conn: ChatGPTConnection,
  registrationId: string,
  webSearch: boolean
): BuilderModel {
  return {
    webSearch,
    async respond(_task, req, opts) {
      const done = await conn.respond(registrationId, req, opts)
      const named = done.response.model
      return {
        output: done.output,
        usage: done.usage,
        model: typeof named === "string" && named ? named : done.model,
      }
    },
  }
}

/** The model's answer did not have the requested form: a gate problem. */
export class MalformedOutput extends Error {
  override name = "MalformedOutput"
}

export interface TaskContext {
  store: StepStore
  model: BuilderModel
  signal?: AbortSignal
}

// Keywords strict structured outputs may reject; zod still enforces them.
const LOOSE = new Set([
  "$schema",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "pattern",
  "format",
])

/** Drops `LOOSE` keywords from schema nodes; `properties` keys are names. */
function strictSchema(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(strictSchema)
  if (!v || typeof v !== "object") return v
  return Object.fromEntries(
    Object.entries(v)
      .filter(([k]) => !LOOSE.has(k))
      .map(([k, x]) => [
        k,
        k === "properties" && x && typeof x === "object"
          ? Object.fromEntries(
              Object.entries(x).map(([name, sub]) => [name, strictSchema(sub)])
            )
          : strictSchema(x),
      ])
  )
}

/** A Responses `text.format` for `schema`. Fields must all be required. */
export function jsonFormat(name: string, schema: z.ZodType) {
  return {
    format: {
      type: "json_schema",
      name,
      strict: true,
      schema: strictSchema(z.toJSONSchema(schema)),
    },
  }
}

export interface JsonTask<T> {
  /** The step name, such as `draft key questions`. */
  task: string
  activity: string | ((result: T) => string)
  instructions: string
  /** The task's inputs: what code decided the model needs, and nothing else. */
  input: string
  schema: z.ZodType<T>
  tools?: Tool[]
  toolChoice?: unknown
  include?: string[]
}

/**
 * One model step that answers in JSON. Throws `MalformedOutput` when the
 * answer does not parse; the committed step keeps the raw output, so a
 * replay throws the same way.
 */
export async function jsonTask<T>(
  ctx: TaskContext,
  t: JsonTask<T>
): Promise<{ value: T; output: Record<string, unknown>[] }> {
  const input: InputItem[] = [{ role: "user", content: t.input }]
  const { result } = await ctx.store.run<Record<string, unknown>[]>(
    {
      kind: "model",
      name: t.task,
      state: { input },
      activity: (output) => {
        const parsed = parse(t.schema, output)
        if (!parsed.ok) return `${capital(t.task)}: the answer was malformed`
        return typeof t.activity === "function"
          ? t.activity(parsed.value)
          : t.activity
      },
    },
    async () => {
      const res = await ctx.model.respond(
        t.task,
        {
          instructions: t.instructions,
          input,
          text: jsonFormat(t.task.replace(/\W+/g, "_"), t.schema),
          ...(t.tools ? { tools: t.tools } : {}),
          ...(t.toolChoice ? { tool_choice: t.toolChoice } : {}),
          ...(t.include ? { include: t.include } : {}),
        },
        { signal: ctx.signal }
      )
      return { result: res.output, usage: res.usage, model: res.model }
    }
  )
  const parsed = parse(t.schema, result)
  if (!parsed.ok)
    throw new MalformedOutput(
      `The answer to "${t.task}" was malformed: ${parsed.why}`
    )
  return { value: parsed.value, output: result }
}

/** Issues named in a malformed answer, at most; enough for the retry. */
const MAX_ISSUES = 3
/** Characters of one issue: its text can quote keys the model made up. */
const ISSUE_CHARS = 160

/**
 * The answer as `schema`. With hosted search the model may answer in more
 * than one message (issue #62), so each message's text is tried too, last
 * first, and a Markdown code fence around the JSON is ignored. On failure,
 * `why` names the problem so the retry can fix it.
 */
export function parse<T>(
  schema: z.ZodType<T>,
  output: readonly Record<string, unknown>[]
): { ok: true; value: T } | { ok: false; why: string } {
  const texts = [
    outputText(output),
    ...output
      .filter((i) => i.type === "message")
      .map((i) => outputText([i]))
      .reverse(),
  ]
  let why: string | null = null
  for (const text of new Set(texts)) {
    let json: unknown
    try {
      json = JSON.parse(unfence(text))
    } catch {
      continue
    }
    const r = schema.safeParse(json)
    if (r.success) return { ok: true, value: r.data }
    // The whole answer, else the final message, says what to fix.
    why ??= issues(r.error)
  }
  return { ok: false, why: why ?? "it was not JSON" }
}

const unfence = (s: string) =>
  s
    .trim()
    .replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, "$1")
    .trim()

function issues(e: z.ZodError): string {
  const list = e.issues.map((i) =>
    `${i.path.length ? i.path.join(".") : "the answer"} ${i.message}`.slice(
      0,
      ISSUE_CHARS
    )
  )
  const more = list.length - MAX_ISSUES
  return (
    list.slice(0, MAX_ISSUES).join("; ") +
    (more > 0 ? `; and ${more} more` : "")
  )
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export interface ToolLoop {
  task: string
  instructions: string
  input: string
  tools: ToolContext
  /** Model turns before the loop gives up; each turn is one step. */
  maxTurns: number
}

/**
 * A model task that may call the bounded tools. Each model turn and each
 * tool call is its own step; the input history is rebuilt from committed
 * results. Returns the final message text. Throws `MalformedOutput` if the
 * model is still calling tools after `maxTurns`.
 */
export async function toolLoop(ctx: TaskContext, t: ToolLoop): Promise<string> {
  const history: InputItem[] = [{ role: "user", content: t.input }]
  const tools = toolDefinitions(t.tools.allowed as ToolName[])
  for (let turn = 1; turn <= t.maxTurns; turn++) {
    const input = [...history]
    const { result: output } = await ctx.store.run<Record<string, unknown>[]>(
      {
        kind: "model",
        name: t.task,
        state: { input },
        activity: (out) => {
          const calls = out.filter((i) => i.type === "function_call").length
          return calls
            ? `${capital(t.task)}: asked for ${calls} file or web ${calls === 1 ? "action" : "actions"}`
            : `${capital(t.task)}: finished`
        },
      },
      async () => {
        const res = await ctx.model.respond(
          t.task,
          {
            instructions: t.instructions,
            input,
            tools,
            parallel_tool_calls: true,
          },
          { signal: ctx.signal }
        )
        return { result: res.output, usage: res.usage, model: res.model }
      }
    )
    // Reasoning items cannot be sent back with `store: false`; messages and
    // calls carry everything the next turn needs.
    history.push(
      ...output.filter(
        (i) => i.type === "message" || i.type === "function_call"
      )
    )
    const calls = output.filter((i) => i.type === "function_call")
    if (!calls.length) return outputText(output)
    for (const call of calls) {
      const name = String(call.name)
      const { result } = await ctx.store.run(
        {
          kind: "tool",
          name: `tool ${name}`,
          activity: (r: { activity: string }) => r.activity,
        },
        async () => ({
          result: await runTool(t.tools, name, String(call.arguments ?? "")),
        })
      )
      history.push({
        type: "function_call_output",
        call_id: call.call_id,
        output: result.output,
      })
    }
  }
  throw new MalformedOutput(
    `${capital(t.task)} did not finish within ${t.maxTurns} turns`
  )
}

/** A step that runs code, such as a gate, and commits its result. */
export async function codeStep<R>(
  ctx: TaskContext,
  name: string,
  activity: string | ((r: R) => string),
  exec: () => Promise<R> | R
): Promise<R> {
  const { result } = await ctx.store.run<R>(
    { kind: "tool", name, activity },
    async () => ({ result: await exec() })
  )
  return result
}
