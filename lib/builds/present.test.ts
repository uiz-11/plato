import { describe, expect, it } from "vitest"

import {
  failureSentence,
  isDeclined,
  partLabel,
  oneLineReason,
  activityByStage,
  announcement,
  BUILD_ACTION_LABEL,
  BUILD_ACTION_GROUP,
  buildActions,
  pageStatusLine,
  pausingStageText,
  rebuildChoices,
  PAUSE_ALL_LABEL,
  pauseAllButton,
  runningCall,
  shownStageStatus,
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
  pausing: false,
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
    runningStep: null,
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

describe("the learner's pause on the build page (v1.4 T006; B1–B3, B11)", () => {
  const detail = (over: Partial<BuildDetail> = {}): BuildDetail => ({
    ...summary(),
    stage: "research",
    requestText: "How mRNA vaccines work",
    stages: [
      { stage: "key_questions", status: "passed", attempts: 1, result: null },
      { stage: "scope", status: "passed", attempts: 1, result: null },
      { stage: "research", status: "running", attempts: 1, result: null },
    ],
    activity: [],
    runningStep: null,
    ...over,
  })

  it("names the running call while pausing, on the status line and the step (B2)", () => {
    const search = { kind: "model" as const, name: "find sources" }
    const d = detail({ pausing: true, runningStep: search })
    expect(pageStatusLine(d, 38 * MIN)).toBe(
      "Pausing after the search now running"
    )
    expect(pausingStageText(d)).toBe("Finishing this search, then pausing")
    // As the tool loop names it (lib/builder/model.ts).
    expect(runningCall({ kind: "tool", name: "tool web_fetch" })).toBe(
      "source fetch"
    )
    expect(runningCall({ kind: "model", name: "check claims" })).toBe(
      "ChatGPT call"
    )
    expect(runningCall({ kind: "tool", name: "tool publish" })).toBe("step")
    expect(runningCall(null)).toBe("step")
    // Not pausing: today's line.
    expect(pageStatusLine(detail({ runningStep: search }), 38 * MIN)).toBe(
      "Building for 38 min"
    )
    expect(announcement(d)).toBe("Build pausing at Research")
  })

  it("reads Paused by you, and waiting to start for a build that never started (B3, B11)", () => {
    expect(
      statusLine(
        summary({
          state: "paused",
          pauseReason: "learner",
          progressAt: 22 * MIN,
        }),
        38 * MIN
      )
    ).toBe("Paused by you · after 22 min")
    expect(
      statusLine(
        summary({ state: "paused", pauseReason: "learner", startedAt: null }),
        38 * MIN
      )
    ).toBe("Paused by you · waiting to start")
    // Plato's pauses read as before.
    expect(
      statusLine(
        summary({
          state: "paused",
          pauseReason: "usage_limit",
          progressAt: 22 * MIN,
        }),
        38 * MIN
      )
    ).toBe("Paused after 22 min")
  })

  it("shows a stage left Paused as Waiting while the build is Queued again (D40)", () => {
    const paused = {
      stage: "research" as const,
      status: "paused" as const,
      attempts: 2,
      result: null,
    }
    expect(shownStageStatus(paused, "queued")).toBe("waiting")
    expect(shownStageStatus(paused, "paused")).toBe("paused")
    expect(shownStageStatus({ ...paused, status: "running" }, "building")).toBe(
      "running"
    )
  })

  const labels = (over: Partial<BuildDetail>) =>
    buildActions(detail(over)).map((a) => BUILD_ACTION_LABEL[a])
  const waiting = detail().stages.map((s) => ({
    ...s,
    status: "waiting" as const,
  }))

  it.each<[string, Partial<BuildDetail>, string[]]>([
    [
      "Queued",
      { state: "queued", stages: waiting },
      ["Pause build", "Cancel build", "Delete request…"],
    ],
    ["Building (B1)", {}, ["Pause build", "Cancel build", "Delete request…"]],
    ["Pausing (B2)", { pausing: true }, ["Cancel build", "Delete request…"]],
    [
      "Paused by you (B3)",
      { state: "paused", pauseReason: "learner" },
      [
        "Continue build",
        "Rebuild from a step…",
        "Cancel build",
        "Delete request…",
      ],
    ],
    [
      "Paused by you before a step started (B11)",
      { state: "paused", pauseReason: "learner", stages: waiting },
      ["Continue build", "Cancel build", "Delete request…"],
    ],
    [
      "Paused by Plato",
      { state: "paused", pauseReason: "usage_limit" },
      ["Rebuild from a step…", "Cancel build", "Delete request…"],
    ],
    [
      "Not built (B4)",
      { state: "not_built" },
      ["Rebuild from a step…", "Delete request…"],
    ],
    // A Done outline build published the course: delete it from the course (D51).
    ["Done", { state: "done" }, []],
    ["Cancelled", { state: "cancelled" }, ["Delete request…"]],
  ])("an outline build %s offers %j", (_, over, expected) =>
    expect(labels(over)).toEqual(expected)
  )

  const part = { kind: "lesson" as const, id: "l1" }
  it.each<[string, Partial<BuildDetail>, string[]]>([
    [
      "Queued",
      { state: "queued", stages: waiting },
      ["Pause build", "Cancel build"],
    ],
    ["Building", {}, ["Pause build", "Cancel build"]],
    ["Pausing", { pausing: true }, ["Cancel build"]],
    [
      "Paused by you",
      { state: "paused", pauseReason: "learner" },
      ["Continue build", "Cancel build"],
    ],
    [
      "Paused by Plato",
      { state: "paused", pauseReason: "interrupted" },
      ["Cancel build"],
    ],
    ["Not built", { state: "not_built" }, []],
  ])("a lesson or checkpoint build %s offers %j", (_, over, expected) => {
    expect(labels({ ...over, part })).toEqual(expected)
    expect(labels({ ...over, part: { kind: "checkpoint", id: "c1" } })).toEqual(
      expected
    )
  })

  it("never offers more than four, in the table's order", () => {
    const order = Object.keys(BUILD_ACTION_LABEL)
    for (const state of [
      "queued",
      "building",
      "paused",
      "done",
      "not_built",
      "cancelled",
    ] as const)
      for (const pauseReason of [null, "learner", "usage_limit"] as const)
        for (const pausing of [false, true])
          for (const p of [null, part]) {
            const got = buildActions(
              detail({ state, pauseReason, pausing, part: p })
            )
            expect(got.length).toBeLessThanOrEqual(4)
            expect(
              [...got].sort((x, y) => order.indexOf(x) - order.indexOf(y))
            ).toEqual(got)
          }
  })
})

describe("Edit request… in ⋯ (v1.5 T006; B1)", () => {
  const detail = (over: Partial<BuildDetail> = {}): BuildDetail => ({
    ...summary(),
    state: "paused",
    pauseReason: "learner",
    stage: "research",
    notBuiltReason: null,
    requestText: "How tides work",
    stages: [
      { stage: "key_questions", status: "passed", attempts: 1, result: null },
      { stage: "scope", status: "passed", attempts: 1, result: null },
      { stage: "research", status: "paused", attempts: 1, result: null },
      { stage: "write", status: "waiting", attempts: 0, result: null },
      { stage: "check", status: "waiting", attempts: 0, result: null },
      { stage: "publish", status: "waiting", attempts: 0, result: null },
    ],
    activity: [],
    runningStep: null,
    ...over,
  })
  const groups = (over: Partial<BuildDetail>, editable = true) =>
    buildActions(detail(over), editable).map(
      (a) => `${BUILD_ACTION_GROUP[a]}:${BUILD_ACTION_LABEL[a]}`
    )

  it("goes in the middle group, before Rebuild from a step…, so ⋯ has five items", () =>
    expect(groups({})).toEqual([
      "0:Continue build",
      "1:Edit request…",
      "1:Rebuild from a step…",
      "2:Cancel build",
      "2:Delete request…",
    ]))

  it.each<[string, Partial<BuildDetail>]>([
    ["Building", { state: "building", pauseReason: null }],
    ["Pausing", { state: "building", pauseReason: null, pausing: true }],
    ["Done", { state: "done", pauseReason: null }],
    ["Cancelled", { state: "cancelled", pauseReason: null }],
    ["a lesson build", { part: { kind: "lesson", id: "l1" } }],
  ])("is never offered for %s, even when the server says so", (_, over) =>
    expect(groups(over)).not.toContain("1:Edit request…")
  )

  it("is offered only when the server says so", () =>
    expect(groups({}, false)).not.toContain("1:Edit request…"))
})

describe("Rebuild from a step (v1.4 T008; B4, B5, B8; D61, D63)", () => {
  const kq = { questions: ["Q1?", "Q2?", "Q3?", "Q4?", "Q5?"], policies: [] }
  const scope = { lessons: ["L1", "L2", "L3", "L4"] }
  const detail = (over: Partial<BuildDetail> = {}): BuildDetail => ({
    ...summary(),
    state: "not_built",
    stage: "research",
    notBuiltReason: "3 claims didn't match their sources",
    requestText: "How tides work",
    stages: [
      { stage: "key_questions", status: "passed", attempts: 1, result: kq },
      { stage: "scope", status: "passed", attempts: 2, result: scope },
      { stage: "research", status: "failed", attempts: 3, result: null },
      { stage: "write", status: "waiting", attempts: 0, result: null },
      { stage: "check", status: "waiting", attempts: 0, result: null },
      { stage: "publish", status: "waiting", attempts: 0, result: null },
    ],
    activity: [],
    runningStep: null,
    ...over,
  })

  it("lists each started step with its result, the failed one chosen (B5)", () => {
    expect(rebuildChoices(detail())).toEqual({
      steps: [
        {
          stage: "key_questions",
          label: "Key questions",
          text: "passed · 5 questions",
        },
        { stage: "scope", label: "Scope", text: "passed · 4 lessons" },
        { stage: "research", label: "Research", text: "failed" },
      ],
      chosen: "research",
    })
  })

  it("lists only started steps, and a paused build's step as paused", () => {
    const d = detail({
      state: "paused",
      stage: "scope",
      stages: [
        { stage: "key_questions", status: "passed", attempts: 1, result: kq },
        { stage: "scope", status: "paused", attempts: 1, result: null },
        { stage: "research", status: "waiting", attempts: 0, result: null },
      ],
    })
    expect(rebuildChoices(d)).toEqual({
      steps: [
        {
          stage: "key_questions",
          label: "Key questions",
          text: "passed · 5 questions",
        },
        { stage: "scope", label: "Scope", text: "paused" },
      ],
      chosen: "scope",
    })
  })

  it("chooses Research after a failed Publish, and never lists Publish", () => {
    const d = detail({
      stage: "publish",
      stages: [
        { stage: "key_questions", status: "passed", attempts: 1, result: kq },
        { stage: "scope", status: "passed", attempts: 1, result: scope },
        {
          stage: "research",
          status: "passed",
          attempts: 1,
          result: { sources: [] },
        },
        { stage: "publish", status: "failed", attempts: 1, result: null },
      ],
    })
    const { steps, chosen } = rebuildChoices(d)
    expect(chosen).toBe("research")
    expect(steps.map((s) => s.stage)).toEqual([
      "key_questions",
      "scope",
      "research",
    ])
  })

  it("chooses a listed step when the build's own step never ran (D61)", () => {
    // A rebuild from Research, paused while queued: Research has no attempt.
    const d = detail({
      state: "paused",
      stage: "research",
      stages: [
        { stage: "key_questions", status: "passed", attempts: 1, result: null },
        { stage: "scope", status: "passed", attempts: 1, result: null },
        { stage: "research", status: "waiting", attempts: 0, result: null },
      ],
    })
    const { steps, chosen } = rebuildChoices(d)
    expect(steps.map((s) => s.stage)).toEqual(["key_questions", "scope"])
    expect(chosen).toBe("scope")
  })

  it("offers only Key questions when the build's files are gone, or a step before failed (D61)", () => {
    const gone = rebuildChoices(detail(), false)
    expect(gone.steps.map((s) => s.stage)).toEqual(["key_questions"])
    expect(gone.chosen).toBe("key_questions")
    // Scope failed once, then Research ran: Research cannot keep Scope.
    const scopeFailed = rebuildChoices(
      detail({
        stage: "research",
        stages: [
          {
            stage: "key_questions",
            status: "passed",
            attempts: 1,
            result: null,
          },
          { stage: "scope", status: "failed", attempts: 1, result: null },
          { stage: "research", status: "failed", attempts: 3, result: null },
        ],
      })
    )
    expect(scopeFailed.steps.map((s) => s.stage)).toEqual([
      "key_questions",
      "scope",
    ])
    expect(scopeFailed.chosen).toBe("scope")
  })

  it("says where a course stopped, and after how many tries (B4)", () => {
    expect(pageStatusLine(detail(), 0, true)).toBe(
      "Not built · stopped at Research after 3 tries"
    )
    const once = detail({
      stage: "key_questions",
      stages: [
        { stage: "key_questions", status: "failed", attempts: 1, result: null },
      ],
    })
    expect(pageStatusLine(once, 0, true)).toBe(
      "Not built · stopped at Key questions after 1 try"
    )
    // Tries never read more than the gate's limit (MAX_GATE_ATTEMPTS).
    const over = detail({
      stages: [
        { stage: "key_questions", status: "passed", attempts: 1, result: null },
        { stage: "scope", status: "passed", attempts: 1, result: null },
        { stage: "research", status: "failed", attempts: 5, result: null },
      ],
    })
    expect(pageStatusLine(over, 0, true)).toBe(
      "Not built · stopped at Research after 3 tries"
    )
    // One that cannot be rebuilt keeps today's line, with its card (D63).
    expect(pageStatusLine(detail(), 0, false)).toBe("Not built")
    // A lesson build keeps today's line, with its card.
    expect(
      pageStatusLine(detail({ part: { kind: "lesson", id: "l1" } }), 0, true)
    ).toBe("Not built")
  })
})

describe("the sidebar's Pause all / Resume all button (v1.4 B9; D55)", () => {
  type B = Parameters<typeof pauseAllButton>[0][number]
  const queued: B = { state: "queued", pauseReason: null, pausing: false }
  const building: B = { state: "building", pauseReason: null, pausing: false }
  const pausing: B = { state: "building", pauseReason: null, pausing: true }
  const byYou: B = { state: "paused", pauseReason: "learner", pausing: false }
  const byPlato: B = {
    state: "paused",
    pauseReason: "usage_limit",
    pausing: false,
  }
  const interrupted: B = { ...byPlato, pauseReason: "interrupted" }

  it("is ⅱ while any build is Queued, Building (not pausing) or paused by Plato", () => {
    expect(pauseAllButton([queued])).toBe("pause")
    expect(pauseAllButton([building])).toBe("pause")
    expect(pauseAllButton([byPlato])).toBe("pause")
    expect(pauseAllButton([interrupted])).toBe("pause")
    expect(pauseAllButton([byYou, building])).toBe("pause")
    expect(pauseAllButton([pausing, queued])).toBe("pause")
  })

  it("checks rows top to bottom: one paused by Plato and one by the learner is ⅱ", () => {
    expect(pauseAllButton([byPlato, byYou])).toBe("pause")
    expect(pauseAllButton([byYou, byPlato])).toBe("pause")
  })

  it("is ▷ when every build is paused by the learner or Pausing…, which counts as the learner's", () => {
    expect(pauseAllButton([byYou])).toBe("resume")
    expect(pauseAllButton([byYou, byYou])).toBe("resume")
    // B2 draws ▷ beside a lone Pausing… build.
    expect(pauseAllButton([pausing])).toBe("resume")
    expect(pauseAllButton([pausing, byYou])).toBe("resume")
  })

  it("is absent with no active build", () => {
    expect(pauseAllButton([])).toBeNull()
  })

  it("names each state as its tooltip and accessible name", () => {
    expect(PAUSE_ALL_LABEL).toEqual({
      pause: "Pause all builds",
      resume: "Resume all builds",
    })
  })
})

// v1.6 FR-010; wireframes D: one plain sentence per failed step.
describe("failure sentences", () => {
  const RAW = "passages/a.md: unsupported claim (and 69 more problems)"
  const course = (
    stage: Parameters<typeof failureSentence>[1] extends infer F
      ? F extends { kind: "course"; stage: infer S }
        ? S
        : never
      : never,
    offered: boolean
  ) => failureSentence(RAW, { kind: "course", stage, declined: false, offered })
  const part = (stage: "write" | "check" | "publish", offered: boolean) =>
    failureSentence(RAW, { kind: "part", stage, part: "Lesson 4", offered })

  it("words the four course rows, with and without the second part", () => {
    const second = "; you can edit your request or rebuild it from a step."
    expect(course("key_questions", true)).toBe(
      `The key questions for this course didn't pass Plato's checks${second}`
    )
    expect(course("scope", true)).toBe(
      `The course outline didn't pass Plato's checks${second}`
    )
    expect(course("research", true)).toBe(
      `The sources for this course didn't pass Plato's checks${second}`
    )
    expect(course("publish", true)).toBe(
      `The course couldn't be published${second}`
    )
    expect(course("research", false)).toBe(
      "The sources for this course didn't pass Plato's checks."
    )
  })

  it("words the three part rows", () => {
    expect(part("write", true)).toBe(
      "Lesson 4's draft didn't pass Plato's checks; you can try again."
    )
    expect(part("check", true)).toBe(
      "Lesson 4 didn't pass Plato's review; you can try again."
    )
    expect(part("publish", true)).toBe(
      "Lesson 4 couldn't be added to the course; you can try again."
    )
    expect(part("check", false)).toBe("Lesson 4 didn't pass Plato's review.")
  })

  it("names no file, slug or count of problems, and fits one line", () => {
    for (const offered of [true, false])
      for (const s of [
        course("key_questions", offered),
        course("scope", offered),
        course("research", offered),
        course("publish", offered),
        part("write", offered),
        part("check", offered),
        part("publish", offered),
      ]) {
        expect(s).not.toMatch(/\/|more problem|\.md/)
        expect(s.length).toBeLessThanOrEqual(120)
      }
  })

  it("keeps the model's own reason for a declined request", () => {
    expect(isDeclined("key_questions", 1)).toBe(true)
    expect(isDeclined("key_questions", 3)).toBe(false)
    expect(isDeclined("scope", 1)).toBe(false)
    expect(
      failureSentence("Too broad.", {
        kind: "course",
        stage: "key_questions",
        declined: true,
        offered: false,
      })
    ).toBe("Too broad.")
  })

  it("keeps a reason with no failure to word", () => {
    expect(failureSentence("Its course can't be opened.", null)).toBe(
      "Its course can't be opened."
    )
    expect(failureSentence(RAW, undefined)).toBe(RAW)
  })

  it("names a part by its label", () => {
    expect(partLabel("Lesson 3: Why leap years exist")).toBe("Lesson 3")
    expect(partLabel("Checkpoint 1")).toBe("Checkpoint 1")
    expect(partLabel("Lesson 4 from Recall")).toBe("Lesson 4")
  })

  it("says the sentence to a screen reader", () => {
    const d: BuildDetail = {
      ...summary(),
      state: "not_built",
      notBuiltReason: RAW,
      requestText: "x",
      stages: [],
      activity: [],
      runningStep: null,
    }
    expect(announcement(d, "Lesson 4 didn't pass Plato's review.")).toBe(
      "Not built: Lesson 4 didn't pass Plato's review."
    )
  })
})
