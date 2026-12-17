// A draft, and the id its send carries (v2 decision D18). The text is the
// only thing two tabs share; each page has its own id, so a text another tab
// sent never meets an id that was already saved.

export const draftKey = (lessonId: string) => `plato.v2.draft.${lessonId}`

/** What a page remembers about its last send: the id and the text it was used with. */
export interface SendId {
  id: string
  sent: string
}

/** `m-` and 16 random bytes in hex, for a page that is not a secure context. */
export function fallbackId(
  random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)
): string {
  const bytes = random(new Uint8Array(16))
  return "m-" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")
}

export function makeId(
  c: Pick<Crypto, "getRandomValues"> & { randomUUID?: () => string } = crypto
): string {
  return typeof c.randomUUID === "function"
    ? c.randomUUID()
    : fallbackId((b) => c.getRandomValues(b))
}

/**
 * The id a send of `text` carries: the one used last time only while the text
 * is exactly the one sent with it, otherwise a new one.
 */
export function idFor(
  last: SendId | null,
  text: string,
  make: () => string = makeId
): SendId {
  return last && last.sent === text ? last : { id: make(), sent: text }
}

/** The server's rule for an id (T001, D9). */
export const ID_PATTERN = /^[\w-]{8,64}$/
