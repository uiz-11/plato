import { describe, expect, it } from "vitest"

import { appOrigin, isReturnUrl } from "./install"

// Whether ChatGPT can return to this Plato (spec FR-005).
describe("appOrigin", () => {
  const of = (h: Record<string, string>) => appOrigin(new Headers(h))

  it.each([
    [{ host: "localhost:3000" }, true, "http://127.0.0.1:3000/auth/callback"],
    [{ host: "127.0.0.1:3100" }, true, "http://127.0.0.1:3100/auth/callback"],
    [{ host: "[::1]:3000" }, true, "http://127.0.0.1:3000/auth/callback"],
    [{ host: "localhost" }, true, "http://127.0.0.1:80/auth/callback"],
    [{ host: "localhost:80" }, true, "http://127.0.0.1:80/auth/callback"],
    [{ host: "plato.example.com" }, false, null],
    [{ host: "192.168.1.20:3000" }, false, null],
    // A proxy on the server may rewrite Host to loopback.
    [
      { host: "localhost:3000", "x-forwarded-host": "plato.example.com" },
      false,
      null,
    ],
    // ChatGPT returns over plain HTTP, which an HTTPS origin cannot receive.
    [{ host: "localhost:3000", "x-forwarded-proto": "https" }, false, null],
  ])("%o → local: %s", (h, local, redirectUri) => {
    expect(of(h)).toMatchObject({ local, redirectUri })
  })

  it("names the host for the server command", () => {
    expect(of({ host: "Plato.Example.com:8443" })?.hostname).toBe(
      "plato.example.com"
    )
  })

  it("rejects a missing or malformed host", () => {
    expect(of({})).toBeNull()
    expect(of({ host: "a b" })).toBeNull()
    expect(of({ host: "x.test/path" })).toBeNull()
    expect(of({ host: "user@x.test" })).toBeNull()
  })
})

describe("isReturnUrl", () => {
  it("allows only loopback HTTP", () => {
    expect(isReturnUrl("http://localhost:3000/settings")).toBe(true)
    expect(isReturnUrl("http://evil.test/settings")).toBe(false)
    expect(isReturnUrl("https://localhost/settings")).toBe(false)
  })
})
