import { describe, expect, it } from "vitest"

import { words } from "@/lib/words"
import { rowsOfB } from "@/test/wireframes-b"

import { underBoxLine, type Control, type UnderBoxKey } from "./under-box"

// v2.1 T002, D24: each line under the lesson's box is its state and then its
// controls, split at " · ", each control being a line of the list. The line
// must equal B2's row, and a line whose part is no control is refused.

const LINES: { key: UnderBoxKey; en: string; controls: Control[] }[] = [
  {
    key: "underBox.usingChatgptPlanManageUsage",
    en: "Using ChatGPT plan · Manage usage",
    controls: ["manageUsage"],
  },
  {
    key: "underBox.usageLimitReachedManageUsage",
    en: "Usage limit reached · Manage usage · Try again",
    controls: ["manageUsage", "tryAgain"],
  },
  {
    key: "underBox.cantUseChatgptOpenSettings",
    en: "Can’t use ChatGPT · Open Settings · Try again",
    controls: ["openSettings", "tryAgain"],
  },
  {
    key: "underBox.yourTutorCouldntFinishTry",
    en: "Your tutor couldn’t finish · Try again",
    controls: ["tryAgain"],
  },
]
const TEXT = {
  manageUsage: "connections.manageUsage",
  openSettings: "underBox.openSettings",
  tryAgain: "today.tryAgain",
} as const

describe.each(["en", "zh"] as const)(
  "the lines under the box in %s",
  (lang) => {
    const w = words(lang)
    it.each(LINES)("$en: the state, then its controls in order", (l) => {
      const rows = rowsOfB().filter((r) => r.section === "B2" && r.en === l.en)
      expect(rows).toHaveLength(1)
      const got = underBoxLine(w, l.key)
      expect(got.controls).toEqual(l.controls)
      // State and controls put back are the whole line of B.
      expect(
        [got.state, ...got.controls.map((c) => w[TEXT[c]])].join(" · ")
      ).toBe(lang === "en" ? rows[0].en : rows[0].zh)
    })
  }
)

it("refuses a line with a part that is no control", () => {
  const w = {
    ...words("zh"),
    "underBox.yourTutorCouldntFinishTry": "回复失败 · 再试一次",
  }
  expect(() => underBoxLine(w, "underBox.yourTutorCouldntFinishTry")).toThrow(
    /no control/
  )
})
