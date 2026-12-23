// The message on Today (v2.3 plan: The message on Today; decision D47): held
// in memory and taken by Today once, so a reload, another page or Back to
// Today shows none. Used by T002 too.

let pending: string | null = null

/** Goes to Today, by replace, with `text` to show there once. The last one wins. */
export function goToToday(
  router: { replace: (href: string) => void },
  text: string
): void {
  pending = text
  router.replace("/")
}

/** The message waiting for Today, now taken. */
export function takeTodayMessage(): string | null {
  const text = pending
  pending = null
  return text
}
