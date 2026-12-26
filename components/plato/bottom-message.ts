// The message at the bottom of Subjects and Settings (v3 wireframes B,
// "Messages at the bottom"): a new subject that failed, and a deleted one.
// One at a time, 4 s (the toaster's own), and never on a chat.

import { toast } from "sonner"

let shown: string | number | null = null

export function dismissBottomMessage(): void {
  if (shown !== null) toast.dismiss(shown)
  shown = null
}

/** Takes the place of the one before it, of either kind. */
export function showBottomMessage(text: string): void {
  dismissBottomMessage()
  shown = toast(text, { position: "bottom-center" })
}

/** Whether the learner is, at this moment, where such a message shows. */
export function onMessagePage(): boolean {
  return ["/", "/settings"].includes(window.location.pathname)
}
