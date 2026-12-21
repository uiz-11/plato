import { afterEach, beforeEach, describe, expect, it } from "vitest"

import type { Db } from "@/lib/db/client"
import type { LessonFailure } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"
import { words } from "@/lib/words"

import { seedV2, type Seed } from "./seed"
import {
  blockButton,
  blockTitle,
  blockWords,
  subjectBlock,
  subjectIds,
} from "./today"

// v2 T008, D89: every combination of what `subjectBlock` reads, against the
// wireframes' two C tables as they are written there (not derived from the
// function). Each combination lands on exactly one row.

const EN = words("en")
/** The button's key, as the English the table has it. */
const BUTTON_TEXT: Record<string, string> = {
  continue: "Continue",
  tryAgain: "Try again",
  start: "Start",
}

let t: ReturnType<typeof createTestDb>
let db: Db
const AT = Date.parse("2026-12-18T12:00:00Z")
const DAY = "2026-12-18"

beforeEach(() => {
  t = createTestDb()
  db = t.db
})
afterEach(() => t.close())

type Fail = LessonFailure | null
const FAILURES: Fail[] = [null, "usage_limit", "cannot_use", "could_not_finish"]
const RUNS = [0, 1, 2]

// The wireframes' first C table, its rows' titles, words and buttons.
const ROWS = {
  talk: "A talk that isn’t finished",
  usage: "Usage ran out in the lesson",
  waiting: "The lesson is waiting",
  stopped: "The work after the lesson stopped",
  going: "That work is going on",
  finished: "Every point is taught",
  ready: "Ready",
} as const
type Row = keyof typeof ROWS
const BUTTON: Record<Row, string | null> = {
  talk: "Continue",
  usage: "Continue",
  waiting: "Continue",
  stopped: "Try again",
  going: null,
  finished: "Start",
  ready: "Start",
}

// The second C table, cell by cell, as the wireframes have it.
type Col = "both" | "next" | "note"
const WORDS: Record<"going" | LessonFailure, Record<Col, string>> = {
  going: {
    both: "Your tutor is writing your note and preparing this lesson. You can close Plato.",
    next: "Your tutor is preparing this lesson. You can close Plato.",
    note: "Your tutor is writing your note. You can close Plato.",
  },
  usage_limit: {
    both: "ChatGPT usage limit reached before your tutor finished your note and this lesson.",
    next: "ChatGPT usage limit reached before your tutor finished preparing this lesson.",
    note: "ChatGPT usage limit reached before your tutor finished your note.",
  },
  cannot_use: {
    both: "Plato can’t use your ChatGPT account, so your note and this lesson aren’t finished.",
    next: "Plato can’t use your ChatGPT account, so this lesson isn’t prepared.",
    note: "Plato can’t use your ChatGPT account, so your note isn’t finished.",
  },
  could_not_finish: {
    both: "Your tutor couldn’t finish your note and this lesson.",
    next: "Your tutor couldn’t prepare this lesson.",
    note: "Your tutor couldn’t finish your note.",
  },
}
const LINK: Record<"going" | LessonFailure, string | null> = {
  going: null,
  usage_limit: "manageUsage",
  cannot_use: "openSettings",
  could_not_finish: null,
}

describe("subjectBlock after a lesson has ended", () => {
  interface Combo {
    noteLeft: boolean
    noteFailure: Fail
    noteRuns: number
    next: "none" | "notPrepared" | "prepared"
    prepareFailure: Fail
    prepareRuns: number
    /** How the points are taught: none of p2, marked, or in a turn of the ended lesson. */
    taught: "no" | "marked" | "inTurn"
  }
  const combos: Combo[] = []
  for (const noteLeft of [false, true])
    for (const noteFailure of noteLeft ? FAILURES : [null])
      for (const noteRuns of noteLeft ? RUNS : [0])
        for (const next of ["none", "notPrepared", "prepared"] as const)
          for (const prepareFailure of next === "notPrepared"
            ? FAILURES
            : [null])
            for (const prepareRuns of next === "notPrepared" ? RUNS : [0])
              for (const taught of ["no", "marked", "inTurn"] as const)
                combos.push({
                  noteLeft,
                  noteFailure,
                  noteRuns,
                  next,
                  prepareFailure,
                  prepareRuns,
                  taught,
                })

  // What the wireframes say, from the facts of each combination.
  function expected(c: Combo) {
    // A point is taught when marked, or in a completed turn of an ended
    // lesson whose note is not saved (plan: Today, the subject and Settings).
    const everyPointTaught =
      c.taught === "marked" || (c.taught === "inTurn" && c.noteLeft)
    const noteIsLeft = c.noteLeft
    const nextIsLeft = !everyPointTaught && c.next !== "prepared"
    const col: Col | null =
      noteIsLeft && nextIsLeft
        ? "both"
        : nextIsLeft
          ? "next"
          : noteIsLeft
            ? "note"
            : null
    // The job of what is left first.
    const failure = noteIsLeft
      ? c.noteFailure
      : c.next === "notPrepared"
        ? c.prepareFailure
        : null
    const fits: Record<Row, boolean> = {
      talk: false,
      usage: false,
      waiting: false,
      stopped: col !== null && failure !== null,
      going: col !== null && failure === null,
      finished: col === null && everyPointTaught,
      ready: col === null && !everyPointTaught,
    }
    const title = everyPointTaught
      ? "Finished"
      : c.next === "none"
        ? "Rules" // the first point not taught
        : "Lesson two"
    const words =
      fits.stopped || fits.going
        ? WORDS[fits.going ? "going" : failure!][col!]
        : fits.finished
          ? "Start to choose what’s next"
          : "About 15 min"
    const link =
      fits.stopped || fits.going ? LINK[fits.going ? "going" : failure!] : null
    return { fits, title, words, link }
  }

  const seedOf = (c: Combo, i: number): Seed["subjects"][number] => ({
    id: `s${i}`,
    name: "Istio",
    minutes: 15,
    points: [
      { id: `s${i}p1`, text: "Proxies", taughtDay: DAY },
      {
        id: `s${i}p2`,
        text: "Rules",
        taughtDay: c.taught === "marked" ? DAY : null,
      },
    ],
    lessons: [
      {
        id: `s${i}l1`,
        number: 1,
        started: true,
        ended: true,
        title: "Lesson one",
        note: c.noteLeft ? undefined : "{}",
        afterFailure: c.noteFailure,
        afterRuns: c.noteRuns,
        afterRunning: c.noteRuns === 1,
        turns: [
          {
            id: `s${i}t1`,
            state: "done",
            taught: c.taught === "inTurn" ? [`s${i}p2`] : [],
          },
        ],
      },
      ...(c.next === "none"
        ? []
        : [
            {
              id: `s${i}l2`,
              number: 2,
              title: "Lesson two",
              prepared: c.next === "prepared",
              prepareFailure: c.prepareFailure,
              prepareRuns: c.prepareRuns,
              prepareRunning: c.prepareRuns === 2,
            },
          ]),
    ],
  })

  it(`lands each of the ${combos.length} combinations on exactly one row, with its title, words and button`, () => {
    seedV2(db, { subjects: combos.map(seedOf) }, AT)
    const seen = new Set<Row>()
    for (const [i, c] of combos.entries()) {
      const want = expected(c)
      const rows = (Object.keys(want.fits) as Row[]).filter((r) => want.fits[r])
      expect(
        rows.map((r) => ROWS[r]),
        JSON.stringify(c)
      ).toHaveLength(1)
      const b = subjectBlock(db, `s${i}`, AT)!
      const at = JSON.stringify(c)
      expect(b.row, at).toBe(rows[0])
      expect(blockTitle(EN, b), at).toBe(want.title)
      expect(blockWords(EN, b), at).toEqual({
        text: want.words,
        link: want.link,
      })
      expect(BUTTON_TEXT[blockButton(b)!] ?? null, at).toBe(BUTTON[rows[0]])
      seen.add(b.row)
      // Try again acts on the job that shows as stopped (D84).
      if (b.row === "stopped")
        expect(b.stopped, at).toEqual(
          c.noteLeft
            ? { kind: "note", lessonId: `s${i}l1` }
            : { kind: "prepare", lessonId: `s${i}l2` }
        )
      else expect(b.stopped, at).toBeNull()
      if (b.row === "ready") expect(b.lessonId).toBe(`s${i}l2`)
      expect(b.notes).toBe(true)
    }
    // Positive control: the walk reaches every row it can.
    expect([...seen].sort()).toEqual(
      ["finished", "going", "ready", "stopped"].sort()
    )
  })

  it("says lesson N for this lesson on the subject's bar (wireframes D3)", () => {
    seedV2(
      db,
      {
        subjects: [
          seedOf(
            {
              noteLeft: true,
              noteFailure: null,
              noteRuns: 0,
              next: "none",
              prepareFailure: null,
              prepareRuns: 0,
              taught: "no",
            },
            0
          ),
        ],
      },
      AT
    )
    const b = subjectBlock(db, "s0", AT)!
    expect(blockWords(EN, b, "bar").text).toBe(
      "Your tutor is writing your note and preparing lesson 2. You can close Plato."
    )
  })
})

describe("subjectBlock with a lesson that has not ended", () => {
  interface Open {
    what: string
    lessons: NonNullable<Seed["subjects"][number]["lessons"]>
    allTaught?: boolean
    row: Row
    title: string
    words: string
    stopped?: string
  }
  const said = [
    { who: "tutor" as const, kind: "question" as const, text: "What?" },
    { who: "learner" as const, text: "Istio" },
  ]
  const ended1 = {
    id: "l1",
    number: 1,
    started: true,
    ended: true,
    title: "Proxies",
    note: "{}",
  }
  const cases: Open[] = [
    ...FAILURES.map((f): Open => ({
      what: `the first meeting, failure ${f}`,
      lessons: [
        { id: "l1", number: 1, agreed: false, entries: said, failure: f },
      ],
      row: "talk",
      title: "First meeting",
      words:
        f === "usage_limit"
          ? "ChatGPT usage limit reached"
          : "You left partway",
    })),
    ...FAILURES.map((f): Open => ({
      what: `what to learn next, failure ${f}`,
      allTaught: true,
      lessons: [
        ended1,
        { id: "l2", number: 2, agreed: false, entries: said, failure: f },
      ],
      row: "talk",
      title: "What’s next",
      words:
        f === "usage_limit"
          ? "ChatGPT usage limit reached"
          : "You left partway",
    })),
    {
      what: "what to learn next with nothing said",
      allTaught: true,
      lessons: [ended1, { id: "l2", number: 2, agreed: false }],
      row: "finished",
      title: "Finished",
      words: "Start to choose what’s next",
    },
    ...FAILURES.map((f): Open => ({
      what: `a lesson started, failure ${f}`,
      lessons: [
        ended1,
        { id: "l2", number: 2, title: "Rules", started: true, failure: f },
      ],
      row: f === "usage_limit" ? "usage" : "waiting",
      title: "Rules",
      words:
        f === "usage_limit"
          ? "ChatGPT usage limit reached"
          : "You left partway",
    })),
    ...FAILURES.flatMap((pf) =>
      RUNS.map((runs): Open => ({
        what: `lesson 1 going on, its material failed ${pf}, runs ${runs}`,
        lessons: [
          {
            id: "l1",
            number: 1,
            title: "Proxies",
            started: true,
            prepared: false,
            prepareFailure: pf,
            prepareRuns: runs,
            entries: said,
          },
        ],
        row: "waiting",
        title: "Proxies",
        words: "You left partway",
        // Not on the block, but opening the page runs it again (D82, D84).
        stopped: pf ? "l1" : undefined,
      }))
    ),
  ]

  it.each(cases)("$what", (c) => {
    seedV2(
      db,
      {
        subjects: [
          {
            id: "s1",
            name: "Istio",
            minutes: 15,
            points: [
              { id: "p1", text: "Proxies", taughtDay: DAY },
              {
                id: "p2",
                text: "Rules",
                taughtDay: c.allTaught ? DAY : null,
              },
            ],
            lessons: c.lessons,
          },
        ],
      },
      AT
    )
    const b = subjectBlock(db, "s1", AT)!
    expect(b.row).toBe(c.row)
    expect(blockTitle(EN, b)).toBe(c.title)
    expect(blockWords(EN, b).text).toBe(c.words)
    expect(BUTTON_TEXT[blockButton(b)!] ?? null).toBe(BUTTON[c.row])
    expect(b.stopped).toEqual(
      c.stopped ? { kind: "prepare", lessonId: c.stopped } : null
    )
    const open = c.lessons.find((l) => !l.ended)!
    expect(b.lessonId).toBe(open.id)
  })
})

describe("the subjects' order and heading (D87)", () => {
  it("puts the one last worked on first, then by creation and id; an unnamed one is New subject, without Notes", () => {
    seedV2(
      db,
      {
        subjects: [
          { id: "b", name: "Old", lastWorkedAt: -2000, lessons: [] },
          { id: "c", name: "Same time", lastWorkedAt: -1000, lessons: [] },
          { id: "a", name: "Same time too", lastWorkedAt: -1000, lessons: [] },
          {
            id: "n",
            lessons: [
              {
                id: "m1",
                number: 1,
                agreed: false,
                entries: [{ who: "learner", text: "Music" }],
              },
            ],
          },
        ],
      },
      AT
    )
    expect(subjectIds(db)).toEqual(["n", "a", "c", "b"])
    const b = subjectBlock(db, "n", AT)!
    expect(b.name).toBeNull()
    expect(b.notes).toBe(false)
  })
})
