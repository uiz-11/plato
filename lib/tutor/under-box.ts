// The line under the lesson's box (v2.1 D24): each of B2's lines is the state
// and then its controls, joined by " · " (B15: the dot stays as in English).
// The controls are found by their own lines of the list, so a line that no
// longer matches them fails instead of drawing wrong words.

import type { Words } from "@/lib/words"

export type Control = "manageUsage" | "openSettings" | "tryAgain"

const CONTROL_LINE: Record<Control, keyof Words> = {
  manageUsage: "connections.manageUsage",
  openSettings: "underBox.openSettings",
  tryAgain: "today.tryAgain",
}

export type UnderBoxKey =
  | "underBox.usingChatgptPlanManageUsage"
  | "underBox.usageLimitReachedManageUsage"
  | "underBox.cantUseChatgptOpenSettings"
  | "underBox.yourTutorCouldntFinishTry"

/** The line's state, and the controls that follow it, in the line's order. */
export function underBoxLine(
  w: Words,
  key: UnderBoxKey
): { state: string; controls: Control[] } {
  const [state, ...rest] = w[key].split(" · ")
  const controls = rest.map((part) => {
    const control = (Object.keys(CONTROL_LINE) as Control[]).find(
      (c) => w[CONTROL_LINE[c]] === part
    )
    if (!control)
      throw new Error(`${key} has a part that is no control: ${part}`)
    return control
  })
  return { state, controls }
}
