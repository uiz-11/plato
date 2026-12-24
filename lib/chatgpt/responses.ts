// The Responses transport for plan usage (research: Responses behavior; plan:
// Responses transport and recovery). One streamed request per call, with no
// retries of its own: the builder's recovery policy is the only one.
//
// Every request sets `store: false` and `stream: true` and sends its full
// history as `input`. Fields the preview rejects are refused before sending,
// because sending them is a builder defect. Only `response.completed` is
// success; unknown event types are ignored.

import {
  bodyDiagnostics,
  classify,
  isKnownCode,
  diagnosticsOf,
  emptyDiagnostics,
  isRecord,
  ProviderError,
  redact,
  requestIdOf,
  type Diagnostics,
} from "./errors"
import type { Fetch } from "./id-token"

/** Body fields the plan-usage preview rejects (research: Unsupported fields). */
export const UNSUPPORTED_FIELDS = [
  "background",
  "conversation",
  "previous_response_id",
  "max_output_tokens",
  "max_tool_calls",
  "metadata",
  "moderation",
  "multi_agent",
  "prompt",
  "prompt_cache_retention",
  "safety_identifier",
  "temperature",
  "top_logprobs",
  "top_p",
  "truncation",
  "user",
] as const

/** Hosted tools the preview rejects. `web_search` depends on the account. */
const UNSUPPORTED_TOOLS = new Set([
  "image_generation",
  "file_search",
  "code_interpreter",
  "computer_use_preview",
  "computer_use",
  "mcp",
  "tool_search",
  "programmatic_tool_calling",
])

export type InputItem = Record<string, unknown>
export type Tool = Record<string, unknown>

/** What the builder asks for. `store` and `stream` are always set by Plato. */
export interface ResponseRequest {
  model: string
  input: InputItem[]
  instructions?: string
  tools?: Tool[]
  tool_choice?: unknown
  include?: string[]
  reasoning?: Record<string, unknown>
  text?: Record<string, unknown>
  parallel_tool_calls?: boolean
}

/** Throws for a body the preview would reject; returns the JSON to send. */
export function requestBody(req: ResponseRequest): Record<string, unknown> {
  const body = { ...(req as unknown as Record<string, unknown>) }
  for (const field of UNSUPPORTED_FIELDS)
    if (body[field] !== undefined)
      throw defect(`The request sets ${field}, which plan usage rejects`, field)
  if (typeof body.model !== "string" || !body.model)
    throw defect("The request names no model", "model")
  if (!Array.isArray(body.input))
    throw defect("The request has no input history", "input")
  for (const item of req.input)
    if (item.role === "system")
      throw defect(
        "System-role input is rejected; use instructions or a developer message",
        "input"
      )
  for (const tool of req.tools ?? [])
    if (typeof tool.type === "string" && UNSUPPORTED_TOOLS.has(tool.type))
      throw defect(
        `The ${tool.type} tool is not supported on plan usage`,
        "tools"
      )
  return { ...body, store: false, stream: true }
}

function defect(message: string, param: string): ProviderError {
  return new ProviderError(
    "unsupported",
    emptyDiagnostics({ shape: "none", param, message }),
    message
  )
}

// ---------------------------------------------------------------------------
// Models

export interface ModelInfo {
  slug: string
  displayName: string
  /** The model's window in tokens, when the catalog says. */
  contextWindow?: number
}

/**
 * The account's displayable models, in server order (`visibility: "list"`).
 * Reload after an account switch (research: Models).
 */
export async function listModels(
  fetchImpl: Fetch,
  apiBase: string,
  accessToken: string,
  signal?: AbortSignal
): Promise<ModelInfo[]> {
  const res = await send(fetchImpl, `${apiBase}/models`, {
    method: "GET",
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json",
    },
    signal,
  })
  if (!res.ok) throw await failureOf(res)
  const body: unknown = await res.json().catch(() => null)
  if (signal?.aborted) throw aborted(requestIdOf(res.headers))
  // A cut-off or malformed catalog says nothing about the account.
  if (!isRecord(body) || !Array.isArray(body.models))
    throw new ProviderError(
      "temporary",
      emptyDiagnostics({
        status: res.status,
        shape: "other",
        requestId: requestIdOf(res.headers),
        message: "The model catalog could not be read",
      })
    )
  const models = body.models
  return models
    .filter((m): m is Record<string, unknown> => isRecord(m))
    .filter(
      (m) => m.visibility === "list" && typeof m.slug === "string" && m.slug
    )
    .map((m) => ({
      slug: m.slug as string,
      displayName:
        typeof m.display_name === "string"
          ? m.display_name
          : (m.slug as string),
      ...(typeof m.context_window === "number" && m.context_window > 0
        ? { contextWindow: m.context_window }
        : {}),
    }))
}

/** Plato picks the server's first listed model (FR-006). */
export function chooseModel(models: readonly ModelInfo[]): string | null {
  return models[0]?.slug ?? null
}

// ---------------------------------------------------------------------------
// Streaming

/** One server-sent event's JSON payload, with its `type`. */
export interface StreamEvent {
  type: string
  [key: string]: unknown
}

/** Parses `text/event-stream` bytes into JSON events. Ignores comments and `[DONE]`. */
export async function* parseSse(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<StreamEvent> {
  const decoder = new TextDecoder()
  const reader = body.getReader()
  let buffer = ""
  let data: string[] = []
  let eventName: string | null = null
  const flush = (): StreamEvent | null => {
    if (!data.length) {
      eventName = null
      return null
    }
    const text = data.join("\n")
    data = []
    const name = eventName
    eventName = null
    if (text === "[DONE]") return null
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      return null
    }
    if (!isRecord(value)) return null
    if (typeof value.type !== "string") {
      if (!name) return null
      value.type = name
    }
    return value as StreamEvent
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let nl: number
      // A trailing "\r" may be half of a "\r\n" split across chunks: wait.
      while ((nl = buffer.search(/\r\n|\n|\r(?!$)/)) >= 0) {
        const line = buffer.slice(0, nl)
        buffer = buffer.slice(nl + (buffer.startsWith("\r\n", nl) ? 2 : 1))
        if (line === "") {
          const e = flush()
          if (e) yield e
        } else if (line.startsWith(":")) {
          // comment
        } else {
          const colon = line.indexOf(":")
          const field = colon < 0 ? line : line.slice(0, colon)
          let v = colon < 0 ? "" : line.slice(colon + 1)
          if (v.startsWith(" ")) v = v.slice(1)
          if (field === "data") data.push(v)
          else if (field === "event") eventName = v
        }
      }
    }
    buffer += decoder.decode()
    if (buffer) {
      if (buffer.startsWith("data:"))
        data.push(buffer.slice(5).replace(/^ /, ""))
    }
    const e = flush()
    if (e) yield e
  } finally {
    // Stopped early (a terminal event, a failure or an abort): close the
    // connection rather than leave it open behind us.
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

/** A completed response: the final object and its output text. */
export interface CompletedResponse {
  /** The `response` object from `response.completed`. */
  response: Record<string, unknown>
  /** Concatenated `output_text` of the output messages. */
  outputText: string
  /** The output items: messages, function calls, web search calls. */
  output: Record<string, unknown>[]
  usage: Record<string, unknown> | null
  requestId: string | null
}

export interface StreamOptions {
  signal?: AbortSignal
  /** Called for each event, such as text deltas for live activity. */
  onEvent?: (event: StreamEvent) => void
}

async function send(
  fetchImpl: Fetch,
  url: string,
  init: RequestInit
): Promise<Response> {
  try {
    return await fetchImpl(url, init)
  } catch (error) {
    if (init.signal?.aborted) throw aborted(null)
    throw new ProviderError(
      "temporary",
      emptyDiagnostics({
        message: redact(error instanceof Error ? error.message : String(error)),
      })
    )
  }
}

function aborted(requestId: string | null): ProviderError {
  return new ProviderError(
    "aborted",
    emptyDiagnostics({ requestId }),
    "The ChatGPT request was stopped"
  )
}

async function failureOf(res: Response): Promise<ProviderError> {
  const d = await diagnosticsOf(res)
  return new ProviderError(classify(d.status, d.code), d)
}

/**
 * Sends one streamed Responses request and reads it to its terminal event.
 * Resolves only on `response.completed`; everything else throws a
 * `ProviderError` whose kind says how to recover.
 */
export async function createResponse(
  fetchImpl: Fetch,
  apiBase: string,
  accessToken: string,
  req: ResponseRequest,
  opts: StreamOptions = {}
): Promise<CompletedResponse> {
  const body = requestBody(req)
  const res = await send(fetchImpl, `${apiBase}/responses`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      accept: "text/event-stream",
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  })
  if (!res.ok) throw await failureOf(res)
  if (!res.body)
    throw new ProviderError(
      "interrupted",
      emptyDiagnostics({
        status: res.status,
        requestId: requestIdOf(res.headers),
      })
    )

  let requestId = requestIdOf(res.headers)
  const fail = (kind: ProviderError["kind"], d: Partial<Diagnostics>) =>
    new ProviderError(
      kind,
      emptyDiagnostics({ status: res.status, requestId, ...d })
    )

  // An error from the caller's own callback is its bug, not a dropped
  // stream: rethrow it unchanged so it is never retried as `interrupted`.
  let callbackError: { error: unknown } | null = null
  // Output items as they finish. With hosted search the plan's
  // `response.completed` carries an empty `output` (issue #62, measured on
  // a live account), so these stand in for it.
  const streamed: { index: number; item: Record<string, unknown> }[] = []
  try {
    for await (const event of parseSse(res.body)) {
      try {
        opts.onEvent?.(event)
      } catch (error) {
        callbackError = { error }
        throw error
      }
      const response = isRecord(event.response) ? event.response : null
      if (
        event.type === "response.created" &&
        !requestId &&
        typeof response?.id === "string"
      )
        requestId = response.id
      // Completion without its response object is malformed, not a reason
      // to keep reading and then retry a request that finished.
      if (event.type === "response.completed" && !response)
        throw fail("failed", {
          shape: "other",
          code: "response.completed",
          message: "response.completed carried no response",
        })
      if (event.type === "response.output_item.done" && isRecord(event.item))
        streamed.push({
          index:
            typeof event.output_index === "number"
              ? event.output_index
              : Number.MAX_SAFE_INTEGER, // last, in arrival order
          item: event.item,
        })
      if (event.type === "response.completed" && response) {
        const completed = Array.isArray(response.output)
          ? response.output.filter((o): o is Record<string, unknown> =>
              isRecord(o)
            )
          : []
        const output = completed.length
          ? completed
          : streamed.sort((a, b) => a.index - b.index).map((s) => s.item)
        return {
          response,
          output,
          outputText: outputText(output),
          usage: isRecord(response.usage) ? response.usage : null,
          requestId,
        }
      }
      if (event.type === "response.failed") {
        // A usage limit can arrive here after streaming began (research).
        const d = bodyDiagnostics(response?.error ?? null)
        throw fail(streamKind(d.code), d)
      }
      if (event.type === "response.incomplete") {
        const reason = isRecord(response?.incomplete_details)
          ? response.incomplete_details.reason
          : null
        throw fail("failed", {
          shape: "other",
          code: "response.incomplete",
          message: typeof reason === "string" ? reason : null,
        })
      }
      if (event.type === "error") {
        const d = bodyDiagnostics(isRecord(event.error) ? event.error : event)
        throw fail(streamKind(d.code), d)
      }
    }
  } catch (error) {
    // TypeScript cannot see the assignment inside the loop.
    const fromCallback = callbackError as { error: unknown } | null
    if (fromCallback) throw fromCallback.error
    if (error instanceof ProviderError) throw error
    if (opts.signal?.aborted) throw aborted(requestId)
    throw fail("interrupted", {
      message: redact(error instanceof Error ? error.message : String(error)),
    })
  }
  if (opts.signal?.aborted) throw aborted(requestId)
  throw fail("interrupted", {
    message: "The stream ended without response.completed",
  })
}

/**
 * A code from `response.failed` or an `error` event. Only known codes get
 * their recovery; anything else is a failed step, never retried as
 * temporary (research: Success).
 */
function streamKind(code: string | null): ProviderError["kind"] {
  return code && isKnownCode(code) ? classify(null, code) : "failed"
}

/** The text of every `output_text` part of the output messages. */
export function outputText(output: readonly Record<string, unknown>[]): string {
  let text = ""
  for (const item of output) {
    if (item.type !== "message" || !Array.isArray(item.content)) continue
    for (const part of item.content)
      if (
        isRecord(part) &&
        part.type === "output_text" &&
        typeof part.text === "string"
      )
        text += part.text
  }
  return text
}

/**
 * Cited URLs from `url_citation` annotations, with OpenAI's `utm_source`
 * removed before they become course sources (research: Web search).
 */
export function citedUrls(
  output: readonly Record<string, unknown>[]
): string[] {
  const urls = new Set<string>()
  for (const item of output) {
    if (item.type !== "message" || !Array.isArray(item.content)) continue
    for (const part of item.content) {
      if (!isRecord(part) || !Array.isArray(part.annotations)) continue
      for (const a of part.annotations)
        if (
          isRecord(a) &&
          a.type === "url_citation" &&
          typeof a.url === "string"
        )
          urls.add(cleanSourceUrl(a.url))
    }
  }
  return [...urls]
}

export function cleanSourceUrl(url: string): string {
  try {
    const u = new URL(url)
    if (u.searchParams.get("utm_source") === "openai")
      u.searchParams.delete("utm_source")
    return u.toString()
  } catch {
    return url
  }
}
