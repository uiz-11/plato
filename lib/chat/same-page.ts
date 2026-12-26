// When two addresses are the same page (v2.4 plan: The same page; decisions
// D29). Used for search results, what `read_page` may fetch, kept sources and
// the row a fact is saved to.

/** Equal keys are the same page; null, for no address, is the same as none. */
export function pageKey(address: string): string | null {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  if (url.protocol === "http:") url.protocol = "https:"
  url.hostname = url.hostname.replace(/^www\./, "")
  url.hash = ""
  if (url.searchParams.get("utm_source") === "openai")
    url.searchParams.delete("utm_source")
  if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/$/, "")
  return url.href
}
