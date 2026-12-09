import { describe, expect, it } from "vitest"

import {
  oneLineReason,
  activityByStage,
  announcement,
  formatAgo,
  formatDuration,
  isLongRequest,
  REQUEST_PREVIEW,
  stageStatusText,
  stageSummary,
  statusLine,
} from "./present"
import type { BuildDetail, BuildSummary } from "./view"

// How the build page words a build (tasks T008; spec FR-015; WF-D).

const MIN = 60_000

const summary = (over: Partial<BuildSummary> = {}): BuildSummary => ({
  id: "b1",
  requestId: "r1",
  request: "How mRNA vaccines work",
  state: "building",
  stage: "write",
  pauseReason: null,
  notBuiltReason: null,
  courseId: null,
  progress: 500,
  queuePosition: 1,
  createdAt: 0,
  startedAt: 0,
  progressAt: 0,
  finishedAt: null,
  stalled: false,
  ...over,
})

describe("durations", () => {
  it.each([
    [0, "<1 min"],
    [59_000, "<1 min"],
    [38 * MIN, "38 min"],
    [60 * MIN, "1 hr"],
    [64 * MIN, "1 hr 4 min"],
  ])("%i ms is %s", (ms, text) => expect(formatDuration(ms)).toBe(text))

  it("says how long ago, in seconds under a minute", () => {
    expect(formatAgo(20_000)).toBe("20 sec ago")
    expect(formatAgo(3 * MIN)).toBe("3 min ago")
  })
})

describe("the status line (WF-D1–D4)", () => {
  it.each<[Partial<BuildSummary>, string]>([
    [{}, "Building for 38 min"],
    [
      { state: "queued", startedAt: null, queuePosition: 2 },
      "Queued · 2nd in line",
    ],
    [{ state: "queued", startedAt: null }, "Queued · starting next"],
    [
      { state: "queued", startedAt: null, queuePosition: 22 },
      "Queued · 22nd in line",
    ],
    [
      { state: "queued", startedAt: null, queuePosition: 12 },
      "Queued · 12th in line",
    ],
    [{ state: "paused", progressAt: 22 * MIN }, "Paused after 22 min"],
    [{ state: "paused", startedAt: null }, "Paused before it started"],
    [{ state: "done", finishedAt: 64 * MIN }, "Built in 1 hr 4 min"],
    [{ state: "not_built" }, "Not built"],
    [{ state: "cancelled" }, "Cancelled"],
  ])("%j reads %s", (over, text) =>
    expect(statusLine(summary(over), 38 * MIN)).toBe(text)
  )
})

describe("stages", () => {
  it("shows the try while fixing, never past the third", () => {
    expect(
      stageStatusText({
        stage: "write",
        status: "fixing",
        attempts: 2,
        result: null,
      })
    ).toBe("Fixing · try 2 of 3")
    expect(
      stageStatusText({
        stage: "write",
        status: "running",
        attempts: 1,
        result: null,
      })
    ).toBe("Running")
    expect(
      stageStatusText({
        stage: "write",
        status: "passed",
        attempts: 3,
        result: null,
      })
    ).toBe("Passed")
  })

  it("sums up each stage's result in a line and a list", () => {
    expect(
      stageSummary("key_questions", {
        questions: ["A?", "B?", "C?"],
        policies: [],
      })
    ).toEqual({ summary: "3 questions", items: ["A?", "B?", "C?"] })
    expect(stageSummary("scope", { lessons: ["One"] })).toEqual({
      summary: "1 lesson",
      items: ["One"],
    })
    expect(
      stageSummary("research", {
        sources: [{ title: "CDC", publisher: "cdc.gov" }, { title: "NIH" }],
      })
    ).toEqual({ summary: "2 sources", items: ["CDC — cdc.gov", "NIH"] })
    expect(stageSummary("check", { claims: 12, exercises: 1 })?.summary).toBe(
      "12 claims and 1 exercise checked"
    )
    expect(stageSummary("write", null)).toBeNull()
  })

  it("groups the log by stage, with unstaged entries under the stage before them", () => {
    const a = (id: number, stage: BuildDetail["stage"] | null) => ({
      id,
      at: id,
      stage,
      kind: "step" as const,
      message: `m${id}`,
    })
    const groups = activityByStage([
      a(1, null),
      a(2, "key_questions"),
      a(3, "scope"),
      a(4, null),
    ])
    expect(groups.get("key_questions")?.map((x) => x.id)).toEqual([1, 2])
    expect(groups.get("scope")?.map((x) => x.id)).toEqual([3, 4])
  })
})

describe("announcements (WF-G)", () => {
  const detail = (over: Partial<BuildDetail>): BuildDetail => ({
    ...summary(),
    requestText: "How mRNA vaccines work",
    stages: [{ stage: "write", status: "fixing", attempts: 2, result: null }],
    activity: [],
    ...over,
  })

  it("reads the stage and its status, not log lines", () => {
    expect(announcement(detail({}))).toBe("Write, Fixing · try 2 of 3")
    expect(announcement(detail({ state: "paused" }))).toBe(
      "Build paused at Write"
    )
    expect(
      announcement(detail({ state: "not_built", notBuiltReason: "Too broad" }))
    ).toBe("Not built: Too broad")
  })
})

describe("isLongRequest (#61)", () => {
  it("shows short requests in full", () => {
    expect(isLongRequest("History of Rome in an afternoon")).toBe(false)
    expect(isLongRequest("a\nb\nc\nd\ne\nf")).toBe(false)
    expect(isLongRequest("x".repeat(REQUEST_PREVIEW.chars))).toBe(false)
  })

  it("previews many lines or many characters", () => {
    expect(isLongRequest("a\nb\nc\nd\ne\nf\ng")).toBe(true)
    expect(isLongRequest("x".repeat(REQUEST_PREVIEW.chars + 1))).toBe(true)
  })
})

describe("oneLineReason (v1.2 D49)", () => {
  it("takes the first line that is not blank, trimmed", () => {
    expect(oneLineReason("The sources fell short.\nDetails follow.")).toBe(
      "The sources fell short."
    )
    expect(oneLineReason("\n   \n  The sources fell short.  \nMore")).toBe(
      "The sources fell short."
    )
    expect(oneLineReason("\r\n\t\r\nCRLF reason\r\nnext")).toBe("CRLF reason")
    expect(oneLineReason("   ")).toBe("")
  })

  it("keeps a line of exactly 120 characters and cuts a longer one after 120", () => {
    const exact = "a".repeat(120)
    expect(oneLineReason(exact)).toBe(exact)
    expect(oneLineReason(`${exact}b`)).toBe(`${exact}…`)
  })

  it("counts characters, so a cut never splits one", () => {
    const line = `${"a".repeat(119)}🌊🌊`
    expect(oneLineReason(line)).toBe(`${"a".repeat(119)}🌊…`)
    expect(oneLineReason("🌊".repeat(120))).toBe("🌊".repeat(120))
  })
})
