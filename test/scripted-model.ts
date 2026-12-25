import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"

// A stand-in for the model, for the real `claude` program (v3 SC-006). It
// makes the calls it is given, one by one, then says "done". It spends nothing.

export interface ModelAnswer {
  tool: string
  args: unknown
  refused: boolean
  text: string
  /** What the model was given, pictures included. */
  content: unknown
}

interface Block {
  type: string
  tool_use_id?: string
  is_error?: boolean
  content?: string | { type: string; text?: string }[]
}
interface Question {
  model: string
  tools?: { name: string; description: string; input_schema: unknown }[]
  messages: { content: string | Block[] }[]
}

export interface ScriptedModel {
  address: string
  answers: ModelAnswer[]
  questions: Question[]
  close(): void
}

export async function scriptedModel(
  calls: readonly (readonly [string, unknown])[]
): Promise<ScriptedModel> {
  const answers: ModelAnswer[] = []
  const questions: Question[] = []
  let next = 0
  const server: Server = createServer(async (req, res) => {
    let body = ""
    for await (const c of req) body += c
    if (
      !req.url?.startsWith("/v1/messages") ||
      req.url.includes("count_tokens")
    )
      return res
        .writeHead(200, { "content-type": "application/json" })
        .end('{"input_tokens":1}')
    const q = JSON.parse(body) as Question
    const last = q.messages.at(-1)?.content
    if (q.tools?.length) questions.push(q)
    for (const b of Array.isArray(last) ? last : []) {
      if (b.type !== "tool_result") continue
      const [tool, args] = calls[Number(b.tool_use_id!.split("_")[1])]
      const text =
        typeof b.content === "string"
          ? b.content
          : (b.content ?? []).map((c) => c.text ?? "").join("")
      answers.push({
        tool,
        args,
        refused: !!b.is_error,
        text,
        content: b.content,
      })
    }
    const call = q.tools?.length ? calls[next] : undefined
    res.writeHead(200, { "content-type": "text/event-stream" })
    const event = (type: string, data: object) =>
      res.write(
        `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
      )
    event("message_start", {
      message: {
        id: `msg_${next}`,
        type: "message",
        role: "assistant",
        model: q.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    })
    event("content_block_start", {
      index: 0,
      content_block: call
        ? { type: "tool_use", id: `toolu_${next}`, name: call[0], input: {} }
        : { type: "text", text: "" },
    })
    event("content_block_delta", {
      index: 0,
      delta: call
        ? { type: "input_json_delta", partial_json: JSON.stringify(call[1]) }
        : { type: "text_delta", text: "done" },
    })
    if (call) next++
    event("content_block_stop", { index: 0 })
    event("message_delta", {
      delta: {
        stop_reason: call ? "tool_use" : "end_turn",
        stop_sequence: null,
      },
      usage: { output_tokens: 1 },
    })
    event("message_stop", {})
    res.end()
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    answers,
    questions,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
