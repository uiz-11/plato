import { describe, expect, it } from "vitest"

import type { Lesson } from "@/lib/content/schema"
import type { Exercise } from "@/lib/content/schema"

import {
  cleanTyped,
  cutTyped,
  isRecallRetry,
  madeCourseComplete,
  markExerciseItem,
  markReviewItem,
  recallQueueAfter,
  showsRequeueNote,
  minutesUsedLabel,
  nextReviewPosition,
  reviewQueueAfter,
  isReviewRetry,
  recallQuestionText,
  timeLeft,
  timerLabel,
  timeUpLine,
  TYPED_MAX,
  withCleanTyped,
} from "./player"
import type { ReviewQueueItem } from "./session"

const lesson = {
  exercises: [
    {
      id: "e-mc",
      type: "mc",
      concepts: ["c1"],
      pool: "review",
      prompt: "p",
      explanation: "x",
      anchor: "a",
      options: [
        { id: "o1", text: "one" },
        { id: "o2", text: "two" },
        { id: "o3", text: "three" },
      ],
      correct: "o2",
    },
  ],
} as unknown as Pick<Lesson, "exercises">

const prompt: ReviewQueueItem = {
  courseId: "c",
  conceptId: "c1",
  version: { kind: "prompt", index: 0 },
}
const exercise: ReviewQueueItem = {
  courseId: "c",
  conceptId: "c2",
  version: { kind: "exercise", exerciseId: "e-mc" },
}

describe("markReviewItem", () => {
  it("takes a recall prompt's rating as its grade", () => {
    expect(
      markReviewItem(prompt, lesson, { kind: "rating", grade: "partly" })
    ).toEqual({
      correct: null,
      confidence: null,
      selfMark: null,
      grade: "partly",
    })
  })

  it("marks an exercise from content", () => {
    expect(
      markReviewItem(exercise, lesson, {
        kind: "exercise",
        response: { type: "mc", optionId: "o2" },
        confidence: "not_sure",
      })
    ).toMatchObject({ correct: true, grade: "partly" })
    expect(
      markReviewItem(exercise, lesson, {
        kind: "exercise",
        response: { type: "mc", optionId: "o1" },
        confidence: "sure",
      })
    ).toMatchObject({ correct: false, grade: "forgot" })
  })

  it("refuses an answer of the wrong kind", () => {
    expect(() =>
      markReviewItem(prompt, lesson, {
        kind: "exercise",
        response: { type: "mc", optionId: "o1" },
        confidence: "sure",
      })
    ).toThrow(/rating/)
    expect(() =>
      markReviewItem(exercise, lesson, { kind: "rating", grade: "forgot" })
    ).toThrow(/response/)
  })
})

describe("the review queue", () => {
  const a = { ...prompt, conceptId: "a" }
  const b = { ...prompt, conceptId: "b" }
  const queue = [exercise, a, b]
  const wrongSure = {
    correct: false,
    confidence: "sure" as const,
    selfMark: null,
    grade: "forgot" as const,
  }

  it("re-queues a wrong Sure three items later, or at the end", () => {
    expect(reviewQueueAfter(queue, 0, wrongSure)).toEqual([
      exercise,
      a,
      b,
      exercise,
    ])
    expect(
      reviewQueueAfter(queue, 0, { ...wrongSure, confidence: "not_sure" })
    ).toBeNull()
  })

  it("knows a retry, which is never re-queued again", () => {
    const grown = reviewQueueAfter(queue, 0, wrongSure)!
    expect(isReviewRetry(grown, 0)).toBe(false)
    expect(isReviewRetry(grown, 3)).toBe(true)
    expect(reviewQueueAfter(grown, 3, wrongSure)).toBeNull()
  })

  it("moves to the next review, or ends the block", () => {
    expect(nextReviewPosition(0, 3)).toEqual({ unit: "reviews", index: 1 })
    expect(nextReviewPosition(2, 3)).toBeNull()
  })
})

describe("Recall exercises", () => {
  const exercise = lesson.exercises[0] as Exercise
  const wrongSure = markExerciseItem(exercise, {
    kind: "exercise",
    response: { type: "mc", optionId: "o1" },
    confidence: "sure",
  })

  it("marks an exercise answer and refuses a rating", () => {
    expect(wrongSure).toEqual({
      correct: false,
      confidence: "sure",
      selfMark: null,
      grade: "forgot",
    })
    expect(() =>
      markExerciseItem(exercise, { kind: "rating", grade: "forgot" })
    ).toThrow(/response/)
  })

  it("re-queues a wrong Sure once, three exercises later or at the end", () => {
    expect(recallQueueAfter(["a", "b"], 0, wrongSure)).toEqual(["a", "b", "a"])
    expect(recallQueueAfter(["a", "b", "c", "d"], 0, wrongSure)).toEqual([
      "a",
      "b",
      "c",
      "a",
      "d",
    ])
    expect(recallQueueAfter(["a", "b", "a"], 2, wrongSure)).toBeNull()
    expect(
      recallQueueAfter(["a", "b"], 0, { ...wrongSure, confidence: "guess" })
    ).toBeNull()
    expect(isRecallRetry(["a", "b", "a"], 2)).toBe(true)
    expect(isRecallRetry(["a", "b", "a"], 0)).toBe(false)
  })

  it("notes the retry on the first answer only", () => {
    const id = (x: string) => x
    expect(showsRequeueNote(["a", "b", "a"], 0, id, wrongSure)).toBe(true)
    // The retry itself, wrong again, is not queued again.
    expect(showsRequeueNote(["a", "b", "a"], 2, id, wrongSure)).toBe(false)
    expect(
      showsRequeueNote(["a", "b", "a"], 0, id, {
        correct: true,
        confidence: "sure",
      })
    ).toBe(false)
  })
})

describe("timer", () => {
  it.each([
    ["standard", 15, 0, "15 min left"],
    ["standard", 15, 2 * 60_000 + 1, "13 min left"],
    ["standard", 15, 14 * 60_000 + 59_000, "1 min left"],
    ["standard", 15, 20 * 60_000, "Time's up"],
    ["reviews_only", 10, 30_000, "10 min left"],
    ["full_lesson", 15, 12 * 60_000 + 59_000, "12 min"],
  ] as const)("%s %i min, %i ms → %s", (kind, minutes, ms, want) => {
    expect(timerLabel(kind, minutes, ms)).toBe(want)
  })

  // One function for the header and the Recall question (v1.3 D31): near 0
  // the two read the same rounding and the same test for time up.
  const TAIL =
    " It's what makes the reading stick, and it works best right after reading."
  it.each([
    [
      61_000,
      "2 min left",
      "Recall takes about 5 min, more than the 2 min left.",
    ],
    [
      60_000,
      "1 min left",
      "Recall takes about 5 min, more than the 1 min left.",
    ],
    [
      59_000,
      "1 min left",
      "Recall takes about 5 min, more than the 1 min left.",
    ],
    [1, "1 min left", "Recall takes about 5 min, more than the 1 min left."],
    [0, "Time's up", "Your time is up, and Recall takes about 5 min."],
    [-30_000, "Time's up", "Your time is up, and Recall takes about 5 min."],
  ])("%i ms left: header and question agree", (remaining, label, first) => {
    const left = timeLeft("standard", 15, 15 * 60_000 - remaining)
    expect(left.label).toBe(label)
    expect(recallQuestionText(255, left)).toBe(first + TAIL)
  })

  it("rounds Recall's minutes up, and a full lesson is never up", () => {
    expect(recallQuestionText(240, timeLeft("standard", 15, 0))).toMatch(
      /^Recall takes about 4 min, more than the 15 min left\./
    )
    expect(recallQuestionText(241, timeLeft("standard", 15, 0))).toMatch(
      /about 5 min/
    )
    expect(timeLeft("full_lesson", 15, 60 * 60_000)).toEqual({
      up: false,
      minutes: 0,
      label: "60 min",
    })
  })

  it.each([
    [{ unit: "reviews" }, "Finish these reviews; you can stop after them."],
    [{ unit: "checkpoint" }, "Finish this exercise; you can stop after it."],
    ...(
      [
        ["warmup", true, "Finish this step; you can stop after it."],
        ["guess", true, "Finish this step; you can stop after it."],
        ["read", true, "Finish reading; you can stop after this step."],
        ["recall", true, "Finish Recall and Answers; you can stop after them."],
        ["recall", false, "Finish Recall; you can stop after it."],
        ["answers", true, "Finish this step; you can stop after it."],
        [null, true, null],
      ] as const
    ).map(
      ([step, hasAnswers, line]) =>
        [{ unit: "lesson", step, hasAnswers }, line] as const
    ),
  ] as const)("time-up line at %j", (place, line) => {
    expect(timeUpLine(place)).toBe(line)
  })

  it("rounds the minutes used", () => {
    expect(minutesUsedLabel(15 * 60_000 - 20_000)).toBe("15 min")
    expect(minutesUsedLabel(0)).toBe("0 min")
  })
})

describe("madeCourseComplete", () => {
  const none = { lessonsCompleted: [], checkpoints: [] }
  it.each([
    [true, none, false],
    [true, { ...none, lessonsCompleted: ["l1"] }, true],
    [
      true,
      {
        ...none,
        checkpoints: [{ moduleId: "m", answered: 1, madeDone: true }],
      },
      true,
    ],
    [false, { ...none, lessonsCompleted: ["l1"] }, false],
  ])("complete=%s → %s", (complete, work, want) => {
    expect(madeCourseComplete(complete, work)).toBe(want)
  })
})

describe("typed answers (v1.3 D3)", () => {
  it("trims, and treats blank as absent", () => {
    expect(cleanTyped("  two tides \n")).toBe("two tides")
    expect(cleanTyped("   ")).toBeUndefined()
    expect(cleanTyped(undefined)).toBeUndefined()
  })

  it("cuts to 2,000 code points without splitting one", () => {
    expect(TYPED_MAX).toBe(2000)
    expect(cleanTyped("a".repeat(2001))).toBe("a".repeat(2000))
    expect(cleanTyped("答".repeat(2001))).toBe("答".repeat(2000))
    expect(cleanTyped("😀".repeat(2001))).toBe("😀".repeat(2000))
    expect(cleanTyped("a".repeat(2000))).toBe("a".repeat(2000))
  })

  it("keeps a rating's grade and drops a blank typed text", () => {
    expect(
      withCleanTyped({ kind: "rating", grade: "partly", typed: " " })
    ).toEqual({ kind: "rating", grade: "partly" })
    expect(
      withCleanTyped({ kind: "rating", grade: "partly", typed: " x " })
    ).toEqual({ kind: "rating", grade: "partly", typed: "x" })
  })
})

describe("the answer box's limits (v1.3 D61)", () => {
  it("cuts as the server counts, keeping a surrogate pair whole", () => {
    const emoji = "😀"
    expect(cutTyped("a".repeat(1999) + emoji)).toBe("a".repeat(1999) + emoji)
    expect(cutTyped("a".repeat(2000) + emoji)).toBe("a".repeat(2000))
    expect(cutTyped(emoji.repeat(2001))).toBe(emoji.repeat(2000))
    expect(cutTyped("short")).toBe("short")
  })

  it("calls a box of NBSP or full-width spaces blank, and zero-width spaces not", () => {
    expect(cleanTyped(" 　﻿ \t\n")).toBeUndefined()
    expect(cleanTyped("​​")).toBe("​​")
  })
})
