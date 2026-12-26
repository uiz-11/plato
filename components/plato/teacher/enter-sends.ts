import type { KeyboardEvent } from "react"

/** Whether Enter sends: on a computer only, and never while a word is being picked. */
export function enterSends(
  e: Pick<KeyboardEvent, "key" | "shiftKey" | "keyCode"> & {
    nativeEvent: { isComposing?: boolean }
  },
  computer: boolean
): boolean {
  return (
    computer &&
    e.key === "Enter" &&
    !e.shiftKey &&
    !e.nativeEvent.isComposing &&
    e.keyCode !== 229
  )
}
