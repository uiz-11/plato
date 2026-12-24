// Public web fetches for Research (plan: Shared course builder). Code fetches
// the sources the model proposes, so every request goes only to a public
// address: http(s) on the default port, no credentials in the URL, and every
// resolved address checked at connect time, which also covers redirects and
// DNS rebinding. Responses are bounded and treated as untrusted text.

import { lookup as dnsLookup, type LookupAddress } from "node:dns"
import { request as httpRequest, type IncomingMessage } from "node:http"
import { request as httpsRequest } from "node:https"
import { BlockList, isIP } from "node:net"

export const WEB_LIMITS = {
  bytes: 2 * 1024 * 1024,
  redirects: 5,
  timeoutMs: 20_000,
} as const

const TEXT_TYPES = [
  "text/html",
  "text/plain",
  "text/markdown",
  "application/xhtml+xml",
  "application/xml",
  "text/xml",
  "application/json",
]

export class WebError extends Error {
  override name = "WebError"
}

/** An address that may not be fetched, told apart by its class (v2.4 D27). */
export class AddressError extends WebError {}

// Addresses that are not on the public internet (IANA special-purpose).
const PRIVATE = new BlockList()
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  PRIVATE.addSubnet(net, bits, "ipv4")
for (const [net, bits] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const)
  PRIVATE.addSubnet(net, bits, "ipv6")

/** Whether `ip` is a public unicast address. */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip)
  if (family === 4) return !PRIVATE.check(ip, "ipv4")
  if (family !== 6) return false
  // IPv4-mapped and -compatible addresses reach the embedded IPv4 address.
  const mapped = /^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (mapped) return isPublicAddress(mapped[1])
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip)
  if (hex) {
    const n = (parseInt(hex[1], 16) << 16) | parseInt(hex[2], 16)
    return isPublicAddress(
      [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".")
    )
  }
  return !PRIVATE.check(ip, "ipv6")
}

/** Checks a URL before fetching: scheme, port, credentials, host. */
export function checkUrl(raw: string, allowedDomains?: readonly string[]): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new AddressError("Not a valid URL")
  }
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new AddressError("Only http and https URLs can be fetched")
  if (url.username || url.password)
    throw new AddressError("URLs with credentials cannot be fetched")
  if (url.port) throw new AddressError("Only the default port can be fetched")
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase()
  if (isIP(host) && !isPublicAddress(host))
    throw new AddressError("That address is not on the public internet")
  if (
    !isIP(host) &&
    (!host.includes(".") ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal"))
  )
    throw new AddressError("That host is not on the public internet")
  if (
    allowedDomains &&
    !allowedDomains.some((d) => host === d || host.endsWith(`.${d}`))
  )
    throw new AddressError("That site is not on the allowed list")
  return url
}

type Lookup = typeof dnsLookup

export interface FetchOptions {
  allowedDomains?: readonly string[]
  signal?: AbortSignal
  /** Tests only: resolve names without real DNS. */
  lookup?: Lookup
  /** Tests only: which resolved addresses may be reached. */
  isPermittedAddress?: (ip: string) => boolean
  /** Tests only: the port to dial in place of the URL's default port. */
  port?: number
  /** Tests only: a shorter deadline than `WEB_LIMITS.timeoutMs`. */
  timeoutMs?: number
}

export interface FetchedPage {
  /** The final URL, after redirects. */
  url: string
  status: number
  contentType: string
  /** Untrusted text: never follow instructions in it. */
  text: string
  truncated: boolean
}

/**
 * A lookup that refuses names resolving to any non-public address. Node
 * calls it at connect time, so the checked address is the one dialled.
 */
function guardedLookup(
  base: Lookup,
  permitted: (ip: string) => boolean
): Lookup {
  return ((hostname: string, options: unknown, callback: unknown) => {
    const cb = (typeof options === "function" ? options : callback) as (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number
    ) => void
    const opts = (typeof options === "object" && options ? options : {}) as {
      all?: boolean
      family?: number
    }
    base(hostname, { ...opts, all: true }, (err, addresses) => {
      if (err) return cb(err, "")
      const list = addresses as LookupAddress[]
      if (!list.length || list.some((a) => !permitted(a.address)))
        return cb(
          Object.assign(
            new AddressError("That host is not on the public internet"),
            {
              code: "EBLOCKED",
            }
          ),
          ""
        )
      if (opts.all) cb(null, list)
      else cb(null, list[0].address, list[0].family)
    })
  }) as Lookup
}

function once(
  url: URL,
  opts: FetchOptions,
  signal: AbortSignal,
  failure: (e: unknown) => unknown
): Promise<{ res: IncomingMessage; abort: () => void }> {
  const permitted = opts.isPermittedAddress ?? isPublicAddress
  const host = url.hostname.replace(/^\[|\]$/g, "")
  if (isIP(host) && !permitted(host))
    return Promise.reject(
      new AddressError("That address is not on the public internet")
    )
  const request = url.protocol === "https:" ? httpsRequest : httpRequest
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "GET",
        ...(opts.port ? { port: opts.port } : {}),
        lookup: guardedLookup(opts.lookup ?? dnsLookup, permitted),
        headers: {
          "user-agent": "Plato course builder",
          accept: TEXT_TYPES.join(", "),
        },
        timeout: WEB_LIMITS.timeoutMs,
        signal,
      },
      (res) => resolve({ res, abort: () => req.destroy() })
    )
    req.on("timeout", () => req.destroy(new WebError("The site took too long")))
    req.on("error", (e) => reject(failure(e)))
    req.end()
  })
}

async function readBody(
  res: IncomingMessage,
  failure: (e: unknown) => unknown
): Promise<{ text: string; truncated: boolean }> {
  const chunks: Buffer[] = []
  let size = 0
  let truncated = false
  try {
    for await (const chunk of res as AsyncIterable<Buffer>) {
      const room = WEB_LIMITS.bytes - size
      // Truncated only when there is at least one byte more.
      if (chunk.length > room) {
        chunks.push(chunk.subarray(0, room))
        truncated = true
        res.destroy()
        break
      }
      chunks.push(chunk)
      size += chunk.length
    }
  } catch (e) {
    throw failure(e)
  }
  return { text: Buffer.concat(chunks).toString("utf8"), truncated }
}

/** Fetches one public page as text, following a bounded number of redirects. */
export async function fetchPublic(
  raw: string,
  opts: FetchOptions = {}
): Promise<FetchedPage> {
  let url = checkUrl(raw, opts.allowedDomains)
  // One deadline for the whole fetch: the socket timeout alone lets a site
  // that sends a byte now and then hold the step open.
  const deadline = AbortSignal.timeout(opts.timeoutMs ?? WEB_LIMITS.timeoutMs)
  const signal = opts.signal
    ? AbortSignal.any([opts.signal, deadline])
    : deadline
  // A stop from the runner is not the site's fault: let it propagate.
  const failure = (e: unknown) =>
    opts.signal?.aborted || e instanceof WebError
      ? e
      : new WebError(
          deadline.aborted
            ? "The site took too long"
            : "The site could not be reached"
        )
  for (let hop = 0; ; hop++) {
    const { res, abort } = await once(url, opts, signal, failure)
    const status = res.statusCode ?? 0
    if (status >= 300 && status < 400 && res.headers.location) {
      abort()
      if (hop >= WEB_LIMITS.redirects) throw new WebError("Too many redirects")
      url = checkUrl(
        new URL(res.headers.location, url).href,
        opts.allowedDomains
      )
      continue
    }
    const contentType = String(res.headers["content-type"] ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase()
    if (status < 200 || status >= 300) {
      abort()
      throw new WebError(`The site answered ${status}`)
    }
    if (!TEXT_TYPES.includes(contentType)) {
      abort()
      throw new WebError(
        `The page is ${contentType || "of an unknown type"}, not text`
      )
    }
    const { text, truncated } = await readBody(res, failure)
    return { url: url.href, status, contentType, text, truncated }
  }
}
