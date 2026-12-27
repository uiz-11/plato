import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http"
import type { AddressInfo } from "node:net"

import { test } from "@playwright/test"

// A proxy between the page and the built server, which can stop answering
// (v3 T004).

/**
 * - `pass`: as if it were not there.
 * - `silent`: nothing gets through, either way, and no connection closes.
 * - `swallow`: requests reach Plato; its answers do not come back.
 */
type Mode = "pass" | "silent" | "swallow"

/** Call once at the top of a spec: it ends each test's proxies. */
export function proxy() {
  let proxies: Server[] = []
  test.afterEach(() => {
    for (const p of proxies) {
      p.closeAllConnections()
      p.close()
    }
    proxies = []
  })
  return async (url: string) => {
    const at = new URL(url)
    const line = {
      mode: "pass" as Mode,
      says: [] as string[],
      key: true,
      url: "",
      /** Every connection closes, and nothing gets through until `pass`. */
      break: () => {},
    }
    const handle = async (req: IncomingMessage, res: ServerResponse) => {
      const parts: Buffer[] = []
      for await (const part of req) parts.push(part as Buffer)
      const body = Buffer.concat(parts)
      if (req.url?.endsWith("/say"))
        line.says.push((JSON.parse(String(body)) as { id: string }).id)
      if (line.mode === "silent") return
      // Without it, only the cookie that /unlock gives opens Plato.
      if (!line.key) delete req.headers.authorization
      const up = httpRequest(
        {
          host: at.hostname,
          port: at.port,
          path: req.url,
          method: req.method,
          headers: req.headers,
        },
        (answer) => {
          // What was dropped once is never made up for: this stream is dead.
          let dead = line.mode !== "pass"
          if (dead) return void answer.resume()
          res.writeHead(answer.statusCode ?? 502, answer.headers)
          res.flushHeaders()
          answer.on("data", (d: Buffer) => {
            dead ||= line.mode !== "pass"
            if (!dead) res.write(d)
          })
          answer.on("end", () => {
            if (!dead) res.end()
          })
        }
      )
      up.on("error", () => res.destroy())
      res.on("close", () => up.destroy())
      up.end(body)
    }
    const p = createServer((req, res) => void handle(req, res).catch(() => {}))
    proxies.push(p)
    line.break = () => {
      line.mode = "silent"
      p.closeAllConnections()
    }
    await new Promise<void>((r) => p.listen(0, "127.0.0.1", r))
    line.url = `http://127.0.0.1:${(p.address() as AddressInfo).port}`
    return line
  }
}
