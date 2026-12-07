import { createServer } from "node:http"

import { FakeChatGPT, type Consent } from "../lib/chatgpt/fake"

// The fake ChatGPT provider for browser tests (T005), on 127.0.0.1 at
// `FAKE_CHATGPT_PORT`. The e2e server reaches it through
// `PLATO_CHATGPT_FAKE_URL`. Specs script the learner's next choice on
// ChatGPT's consent screen with `POST /__test` (`chatgpt` in e2e/seed.ts),
// and count the model requests so far with `GET /__test`.

const port = Number(process.env.FAKE_CHATGPT_PORT)
const base = `http://127.0.0.1:${port}`
// One fake for the whole run: a new one would sign with a key the app has
// not cached.
const fake = new FakeChatGPT(base)

interface Control {
  reset?: boolean
  consent?: Consent
  /** Pick this account on the next sign-in, adding it if new. */
  account?: { sub: string; email: string }
}

createServer(async (incoming, outgoing) => {
  try {
    const chunks: Buffer[] = []
    for await (const c of incoming) chunks.push(c as Buffer)
    const body = Buffer.concat(chunks)

    if (incoming.url === "/__test") {
      if (incoming.method === "POST") {
        const control = JSON.parse(body.toString() || "{}") as Control
        if (control.reset) {
          fake.consent = "approve"
          fake.selectedAccount = "user-learner"
        }
        if (control.consent) fake.consent = control.consent
        if (control.account) {
          const { sub, email } = control.account
          if (!fake.accounts.has(sub))
            fake.addAccount({ sub, email, name: null })
          fake.selectedAccount = sub
        }
      } else {
        const responses = fake.requestsTo("/v1/responses").length
        outgoing.writeHead(200, { "content-type": "application/json" })
        outgoing.end(JSON.stringify({ responses }))
        return
      }
      outgoing.writeHead(204).end()
      return
    }

    const controller = new AbortController()
    outgoing.on("close", () => controller.abort())
    const res = await fake.handle(
      new Request(`${base}${incoming.url}`, {
        method: incoming.method,
        headers: incoming.headers as Record<string, string>,
        body: body.length ? body : undefined,
        signal: controller.signal,
      }),
      controller.signal
    )
    outgoing.writeHead(res.status, Object.fromEntries(res.headers))
    if (res.body) {
      const reader = res.body.getReader()
      for (let r = await reader.read(); !r.done; r = await reader.read())
        outgoing.write(r.value)
    }
    outgoing.end()
  } catch {
    outgoing.destroy()
  }
}).listen(port, "127.0.0.1")
