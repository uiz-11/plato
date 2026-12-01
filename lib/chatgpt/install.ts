// Where the learner reached Plato from, which decides how they connect
// (spec FR-005; plan: ChatGPT connection). ChatGPT returns only to
// `http://127.0.0.1:<port>`, which reaches the browser's own machine. So the
// in-app flow works only when the learner opened Plato over plain HTTP on a
// loopback address. Any other address is a server install, which connects
// from the learner's computer and transfers the session (T013).

import { callbackUri } from "./provider"

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"])

export interface AppOrigin {
  /** `http://localhost:3000`, as the browser addressed Plato. */
  origin: string
  /** The host name the browser used, without the port. */
  hostname: string
  /** Plato is on the browser's machine, so ChatGPT can return to it. */
  local: boolean
  /** The callback for this port, when `local`. */
  redirectUri: string | null
}

/**
 * The browser's view of Plato, from the request headers. A reverse proxy's
 * `X-Forwarded-*` headers win, because the proxy may rewrite `Host` to a
 * loopback address on a server. Null without a usable host.
 */
export function appOrigin(headers: Headers): AppOrigin | null {
  const host = first(headers.get("x-forwarded-host")) ?? headers.get("host")
  const proto = first(headers.get("x-forwarded-proto")) ?? "http"
  if (!host || (proto !== "http" && proto !== "https")) return null
  let url: URL
  try {
    url = new URL(`${proto}://${host}`)
  } catch {
    return null
  }
  // Only a bare host and port: no path, credentials or query smuggled in.
  if (url.hostname === "" || !/^[^/?#@\\]+$/.test(host)) return null
  const local = proto === "http" && LOOPBACK.has(url.hostname)
  return {
    origin: url.origin,
    hostname: url.hostname,
    local,
    redirectUri: local ? callbackUri(Number(url.port || 80)) : null,
  }
}

/** The first value of a comma-separated forwarded header. */
function first(value: string | null): string | null {
  const v = value?.split(",")[0]?.trim()
  return v || null
}

/** Whether `url` is somewhere the callback may send the learner back to. */
export function isReturnUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === "http:" && LOOPBACK.has(u.hostname)
  } catch {
    return false
  }
}
