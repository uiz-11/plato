import { describe, expect, it } from "vitest"

import {
  boxView,
  pageReducer,
  type BoxInput,
  type EntryView,
  type PageState,
  type StateView,
} from "./page-state"

const e = (id: number, who: "tutor" | "learner" = "tutor"): EntryView => ({
  id,
  who,
  kind: "text",
  clientId: null,
  text: `t${id}`,
})
const quiet: StateView = {
  writing: false,
  callId: null,
  failure: null,
  ended: false,
  closed: false,
  subjectName: "Istio",
  number: 1,
  started: true,
  cites: {},
}
const start = (): PageState => ({ entries: [], state: quiet, lost: false })

describe("the page's state (D16, D17)", () => {
  it("holds each id once, in order", () => {
    let s = start()
    for (const id of [3, 1, 2, 2, 3, 5, 4])
      s = pageReducer(s, { type: "entry", entry: e(id) })
    expect(s.entries.map((x) => x.id)).toEqual([1, 2, 3, 4, 5])
  })

  it("is lost until a stream opens, and says nothing twice", () => {
    let s = start()
    const same = pageReducer(s, { type: "open" })
    expect(same).toBe(s)
    s = pageReducer(s, { type: "lost" })
    expect(s.lost).toBe(true)
    expect(pageReducer(s, { type: "lost" })).toBe(s)
    expect(pageReducer(s, { type: "open" }).lost).toBe(false)
  })

  it("takes the last state as it comes", () => {
    const s = pageReducer(start(), {
      type: "state",
      state: { ...quiet, writing: true, callId: "c1" },
    })
    expect(s.state).toMatchObject({ writing: true, callId: "c1" })
  })
})

const input = (
  o: Partial<Omit<BoxInput, "state">> & { state?: Partial<StateView> }
): BoxInput => ({
  state: { ...quiet, ...o.state },
  lost: o.lost ?? false,
  draft: o.draft ?? "",
  sending: o.sending ?? false,
})

describe("the box (wireframes A)", () => {
  it("walks every row of the table", () => {
    expect(boxView(input({ state: { ended: true }, draft: "hi" }))).toEqual({
      show: "text",
      editable: false,
      button: "send-off",
      line: "ended",
      row: "ended",
    })
    expect(boxView(input({ state: { ended: true } }))).toMatchObject({
      show: "none",
      button: "none",
      line: "ended",
    })
    expect(boxView(input({ lost: true, draft: "kept" }))).toMatchObject({
      show: "text",
      editable: true,
      button: "send-off",
      line: "unreachable",
    })
    expect(boxView(input({ state: { writing: true } }))).toMatchObject({
      show: "writing",
      editable: false,
      button: "stop",
      line: "plan",
    })
    expect(
      boxView(input({ state: { writing: true }, draft: "typed" }))
    ).toMatchObject({ show: "text", editable: false, button: "stop" })
    for (const failure of [
      "usage_limit",
      "cannot_use",
      "could_not_finish",
    ] as const) {
      expect(boxView(input({ state: { failure } }))).toMatchObject({
        show: "prompt",
        editable: true,
        button: "send-off",
        line: failure,
      })
      expect(boxView(input({ state: { failure }, draft: "go" }))).toMatchObject(
        { show: "text", button: "send", line: failure }
      )
    }
    expect(boxView(input({ draft: "hello" }))).toMatchObject({
      show: "text",
      button: "send",
      line: "plan",
    })
    expect(boxView(input({}))).toMatchObject({
      show: "prompt",
      button: "send-off",
      line: "plan",
    })
  })

  it("lets the first row that fits hold", () => {
    // Ended and lost and writing and failed at once: ended is the first row.
    const all = input({
      state: { ended: true, writing: true, failure: "usage_limit" },
      lost: true,
    })
    expect(boxView(all).row).toBe("ended")
    expect(boxView({ ...all, state: { ...all.state, ended: false } }).row).toBe(
      "unreachable"
    )
    expect(
      boxView({ ...all, state: { ...all.state, ended: false }, lost: false })
        .row
    ).toBe("writing")
    expect(
      boxView({
        ...all,
        state: { ...all.state, ended: false, writing: false },
        lost: false,
      }).row
    ).toBe("usage_limit")
  })

  it("does not count spaces as text", () => {
    expect(boxView(input({ draft: "  \n " }))).toMatchObject({
      show: "prompt",
      button: "send-off",
    })
  })

  it("keeps Send off while a send is waiting", () => {
    expect(boxView(input({ draft: "hi", sending: true })).button).toBe(
      "send-off"
    )
  })
})
