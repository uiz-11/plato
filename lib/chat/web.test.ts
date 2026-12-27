import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"

import { afterAll, beforeAll, describe, expect, it } from "vitest"

import {
  checkUrl,
  fetchPublic,
  isPublicAddress,
  WebError,
  WEB_LIMITS,
} from "./web"

// The guard against private addresses, kept whole (plan: What stays of the courses' code).

describe("public address policy", () => {
  it.each([
    ["8.8.8.8", true],
    ["2606:4700::1111", true],
    ["127.0.0.1", false],
    ["10.1.2.3", false],
    ["172.20.0.1", false],
    ["192.168.1.1", false],
    ["169.254.169.254", false],
    ["100.64.0.1", false],
    ["0.0.0.0", false],
    ["::1", false],
    ["::", false],
    ["fd00::1", false],
    ["fe80::1", false],
    ["::ffff:127.0.0.1", false],
    ["::ffff:7f00:1", false],
    ["::ffff:8.8.8.8", true],
    ["not an ip", false],
  ])("%s public: %s", (ip, expected) =>
    expect(isPublicAddress(ip)).toBe(expected)
  )

  it.each([
    "file:///etc/passwd",
    "ftp://example.com/",
    "http://user:pw@example.com/",
    "http://example.com:8080/",
    "http://localhost/",
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://2130706433/",
    "http://metadata.internal/",
    "http://printer.local/",
    "http://intranet/",
  ])("refuses %s", (url) => expect(() => checkUrl(url)).toThrow(WebError))

  it("limits fetches to allowed domains when given", () => {
    expect(
      checkUrl("https://docs.example.org/a", ["example.org"]).hostname
    ).toBe("docs.example.org")
    expect(() =>
      checkUrl("https://example.org.evil.com/", ["example.org"])
    ).toThrow(WebError)
  })
})

// A local server stands in for the web. Names resolve through a fake lookup;
// the address policy treats 127.0.0.1 as "public" and 127.0.0.2 as private,
// so the tests exercise the connect-time check without real DNS.
describe("fetchPublic", () => {
  let server: Server
  let port: number
  const routes: Record<
    string,
    (res: import("node:http").ServerResponse) => void
  > = {
    "/page": (res) => {
      res.setHeader("content-type", "text/html; charset=utf-8")
      res.end("<p>Tides</p>")
    },
    "/hop": (res) => {
      res.statusCode = 302
      res.setHeader("location", "/page?utm_source=openai")
      res.end()
    },
    "/to-private": (res) => {
      res.statusCode = 302
      res.setHeader("location", "http://private.test/page")
      res.end()
    },
    "/loop": (res) => {
      res.statusCode = 302
      res.setHeader("location", "/loop")
      res.end()
    },
    "/to-port": (res) => {
      res.statusCode = 302
      res.setHeader("location", "http://site.test:8080/page")
      res.end()
    },
    "/pdf": (res) => {
      res.setHeader("content-type", "application/pdf")
      res.end("%PDF")
    },
    "/drip": (res) => {
      res.setHeader("content-type", "text/plain")
      const timer = setInterval(() => res.write("x"), 20)
      res.on("close", () => clearInterval(timer))
    },
    "/reset": (res) => {
      res.setHeader("content-type", "text/plain")
      res.write("partial")
      setTimeout(() => res.socket?.destroy(), 20)
    },
    "/huge": (res) => {
      res.setHeader("content-type", "text/plain")
      res.end("x".repeat(WEB_LIMITS.bytes + 10))
    },
    "/full": (res) => {
      res.setHeader("content-type", "text/plain")
      res.end("x".repeat(WEB_LIMITS.bytes))
    },
    "/over": (res) => {
      res.setHeader("content-type", "text/plain")
      res.end("x".repeat(WEB_LIMITS.bytes + 1))
    },
    "/late": (res) => {
      res.setHeader("content-type", "text/plain")
      setTimeout(() => res.end("late"), 150)
    },
  }
  beforeAll(async () => {
    server = createServer((req, res) => {
      const route = routes[new URL(req.url!, "http://x").pathname]
      if (route) route(res)
      else {
        res.statusCode = 404
        res.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    port = (server.address() as AddressInfo).port
  })
  afterAll(() => new Promise<void>((r) => server.close(() => r())))

  const opts = () => ({
    isPermittedAddress: (ip: string) => ip === "127.0.0.1",
    lookup: ((host: string, o: unknown, cb: (e: null, a: unknown) => void) => {
      const address = host === "private.test" ? "127.0.0.2" : "127.0.0.1"
      cb(null, [{ address, family: 4 }])
    }) as never,
  })

  const at = (path: string) => `http://site.test${path}`

  it("fetches text, follows redirects and reports the final URL", async () => {
    const page = await fetchPublic(at("/hop"), { ...opts(), ...portTo(port) })
    expect(page).toMatchObject({
      status: 200,
      contentType: "text/html",
      text: "<p>Tides</p>",
    })
    expect(page.url).toBe("http://site.test/page?utm_source=openai")
  })

  it("refuses a redirect to a private address at connect time", async () => {
    await expect(
      fetchPublic(at("/to-private"), { ...opts(), ...portTo(port) })
    ).rejects.toThrow("not on the public internet")
  })

  it("refuses a redirect to an address it would not take to begin with", async () => {
    await expect(
      fetchPublic(at("/to-port"), { ...opts(), ...portTo(port) })
    ).rejects.toThrow("Only the default port can be fetched")
  })

  it("bounds redirects, content type and size", async () => {
    await expect(
      fetchPublic(at("/loop"), { ...opts(), ...portTo(port) })
    ).rejects.toThrow("Too many redirects")
    await expect(
      fetchPublic(at("/pdf"), { ...opts(), ...portTo(port) })
    ).rejects.toThrow("not text")
    const huge = await fetchPublic(at("/huge"), { ...opts(), ...portTo(port) })
    expect(huge.truncated).toBe(true)
    expect(huge.text).toHaveLength(WEB_LIMITS.bytes)
  })

  it("reads a page of exactly the size limit, and marks one byte more", async () => {
    const full = await fetchPublic(at("/full"), { ...opts(), ...portTo(port) })
    expect(full.truncated).toBe(false)
    expect(full.text).toHaveLength(WEB_LIMITS.bytes)
    const over = await fetchPublic(at("/over"), { ...opts(), ...portTo(port) })
    expect(over.truncated).toBe(true)
  })

  it("reads a page that answers within the time limit, not one past it", async () => {
    const late = (timeoutMs: number) =>
      fetchPublic(at("/late"), { ...opts(), ...portTo(port), timeoutMs })
    expect((await late(1000)).text).toBe("late")
    await expect(late(50)).rejects.toThrow("took too long")
  })

  it("ends a slow page at the deadline and reports body failures as web errors", async () => {
    await expect(
      fetchPublic(at("/drip"), { ...opts(), ...portTo(port), timeoutMs: 200 })
    ).rejects.toThrow("took too long")
    await expect(
      fetchPublic(at("/reset"), { ...opts(), ...portTo(port) })
    ).rejects.toThrow(WebError)
  })

  it("lets the caller's stop propagate as an abort, not a web error", async () => {
    const stop = new AbortController()
    const p = fetchPublic(at("/drip"), {
      ...opts(),
      ...portTo(port),
      signal: stop.signal,
    })
    setTimeout(() => stop.abort(), 50)
    const error = await p.catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(WebError)
  })

  it("refuses a real DNS answer that is private", async () => {
    // `localhost.` passes the URL check; only the connect-time lookup stops it.
    expect(checkUrl("http://localhost./").hostname).toBe("localhost.")
    await expect(fetchPublic("http://localhost./")).rejects.toThrow(
      "not on the public internet"
    )
  })
})

/** Dials the test server's port in place of the URL's default port. */
function portTo(port: number) {
  return { port }
}
