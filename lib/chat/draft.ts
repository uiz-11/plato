// A draft, and the id its send carries (v2 decision D18). The text is the
// only thing two tabs share; each page has its own id, so a text another tab
// sent never meets an id that was already saved.

export const draftKey = (lessonId: string) => `plato.v2.draft.${lessonId}`

/** What a page remembers about its last send: the id and what it was used with. */
export interface SendId {
  id: string
  sent: string
  /** The ids of its pictures (v3 D98); absent when it had none. */
  pictures?: readonly string[]
}

/** Whether `last` was sent with exactly this text and these pictures. */
export const isSent = (
  last: SendId,
  text: string,
  pictures: readonly string[] = []
): boolean =>
  last.sent === text && (last.pictures ?? []).join() === pictures.join()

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
 * The id a send carries: the one used last time only while the text and the
 * pictures are exactly those sent with it, otherwise a new one.
 */
export function idFor(
  last: SendId | null,
  text: string,
  make: () => string = makeId,
  pictures: readonly string[] = []
): SendId {
  if (last && isSent(last, text, pictures)) return last
  return {
    id: make(),
    sent: text,
    ...(pictures.length ? { pictures } : {}),
  }
}

/** The server's rule for an id (T001, D9). */
export const ID_PATTERN = /^[\w-]{8,64}$/
