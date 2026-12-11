import { describe, expect, it } from "vitest"

import { revealsOnEnter } from "./logic"

// Which key presses in the answer box reveal the answer (v1.3 D62).

const enter = {
  key: "Enter",
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  repeat: false,
  isComposing: false,
  keyCode: 13,
}

describe("revealsOnEnter", () => {
  it("reveals on a plain Enter", () => {
    expect(revealsOnEnter(enter)).toBe(true)
  })

  it("leaves Shift+Enter, and Enter with Alt, Ctrl or Meta, alone", () => {
    for (const mod of ["shiftKey", "altKey", "ctrlKey", "metaKey"] as const)
      expect(revealsOnEnter({ ...enter, [mod]: true })).toBe(false)
  })

  it("leaves a held Enter's repeats alone", () => {
    expect(revealsOnEnter({ ...enter, repeat: true })).toBe(false)
  })

  it("leaves an Enter that picks an input method's candidate alone", () => {
    expect(revealsOnEnter({ ...enter, isComposing: true })).toBe(false)
    expect(revealsOnEnter({ ...enter, keyCode: 229 })).toBe(false)
  })

  it("ignores other keys", () => {
    expect(revealsOnEnter({ ...enter, key: "a", keyCode: 65 })).toBe(false)
    expect(revealsOnEnter({ ...enter, key: " ", keyCode: 32 })).toBe(false)
  })
})
