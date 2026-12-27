// The message on Today (v2.3 plan: The message on Today; decision D47): kept in
// the tab's sessionStorage, under one key, until Today takes it, so a full
// load on the way still carries it, and a reload, another page or Back to
// Today shows none. The value is the message alone. Used by T002 too.

export const TODAY_MESSAGE_KEY = "plato.v2.today-message"

/** Leaves `text` for Today to show once. The last one wins. */
export function leaveTodayMessage(text: string): void {
  try {
    sessionStorage.setItem(TODAY_MESSAGE_KEY, text)
  } catch {
    // No storage: Today opens without the message.
  }
}

/** Goes to Today, by replace, with `text` to show there once. */
export function goToToday(
  router: { replace: (href: string) => void },
  text: string
): void {
  leaveTodayMessage(text)
  router.replace("/")
}

/** The message waiting for Today, now taken. */
export function takeTodayMessage(): string | null {
  try {
    const text = sessionStorage.getItem(TODAY_MESSAGE_KEY)
    sessionStorage.removeItem(TODAY_MESSAGE_KEY)
    return text
  } catch {
    return null
  }
}
