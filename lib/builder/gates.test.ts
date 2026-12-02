import { describe, expect, it } from "vitest"

import {
  findingProblem,
  keyQuestionsGate,
  learnerSourcesGate,
  learnerUrls,
  reasonOf,
  researchGate,
  scopeGate,
  stuckProblems,
} from "./gates"
import type { KeptSource, KeyQuestionsOut, ScopeOut } from "./outputs"

// Stage gates (tasks T006; spec FR-017, FR-018).

const kq = (over: Partial<KeyQuestionsOut> = {}): KeyQuestionsOut => ({
  decision: "build",
  reason: "A topic",
  title: "Tides",
  timeBudgetMinutes: null,
  questions: [
    "Why are there two high tides each day?",
    "How does the Moon's distance change tide height?",
    "Why are spring tides larger than neap tides?",
  ],
  policies: [],
  ...over,
})

const lesson = (id: string, qs: string[], concepts = 3, minutes = 30) => ({
  id,
  title: id,
  minutes,
  keyQuestions: qs as ("q1" | "q2" | "q3")[],
  concepts: Array.from({ length: concepts }, (_, i) => ({
    id: `c-${id}-${i}`,
    statement: "A statement.",
  })),
})

const scope = (over: Partial<ScopeOut> = {}): ScopeOut => ({
  kind: "standard",
  slug: "tides",
  coverLabel: "Tides",
  modules: [
    {
      id: "m1",
      title: "M",
      lessons: [lesson("l1", ["q1", "q2"]), lesson("l2", ["q3"])],
    },
  ],
  outOfScope: "Tidal power.",
  policyNote: null,
  ...over,
})

const source = (over: Partial<KeptSource> = {}): KeptSource => ({
  id: "src-a",
  url: "https://a.example/",
  title: "A",
  publisher: "A",
  date: "2025",
  position: null,
  keyQuestions: ["q1", "q2", "q3"],
  learnerNamed: false,
  textPath: "sources/src-a.txt",
  notesPath: "sources/src-a.notes.md",
  ...over,
})

describe("key questions gate", () => {
  it("passes 3–5 specific questions", () => {
    expect(keyQuestionsGate(kq())).toEqual([])
  })

  it("rejects too few, vague, dependent and opinion questions", () => {
    const messages = keyQuestionsGate(
      kq({
        questions: ["Tides?", "What does the above say about tides here?"],
      })
    ).map((p) => p.message)
    expect(messages).toContain("There are 2 key questions; 3–5 are needed")
    expect(messages).toContain(
      "Key question 1 is too vague to answer specifically"
    )
    expect(messages).toContain(
      "Key question 2 depends on context outside itself"
    )
    expect(
      keyQuestionsGate(
        kq({
          questions: [
            ...kq().questions.slice(0, 2),
            "Should I go to the beach at high tide?",
          ],
        })
      ).map((p) => p.message)
    ).toContain(
      "Key question 3 asks for an opinion, not something a course can answer"
    )
  })
})

describe("scope gate", () => {
  it("passes an outline that covers every question within budget", () => {
    expect(scopeGate(scope(), kq())).toEqual([])
  })

  it("names uncovered questions, reused concepts and an overrun budget", () => {
    const l1 = lesson("l1", ["q1"], 3, 200)
    const messages = scopeGate(
      scope({
        modules: [
          {
            id: "m1",
            title: "M",
            lessons: [
              l1,
              { ...lesson("l2", ["q2"], 3, 200), concepts: l1.concepts },
            ],
          },
        ],
      }),
      kq()
    ).map((p) => p.message)
    expect(messages).toContain("No lesson covers key question q3")
    expect(messages.some((m) => m.startsWith("c-l1-0 is used 2 times"))).toBe(
      true
    )
    expect(messages).toContain(
      "The outline takes about 400 minutes, over the 300-minute budget"
    )
  })

  it("requires the mini format for narrow topics and a note for skill topics", () => {
    const messages = scopeGate(
      scope(),
      kq({ policies: ["narrow", "skill"] })
    ).map((p) => p.message)
    expect(messages).toContain("A narrow topic uses the mini-course format")
    expect(messages).toContain(
      "The topic policy needs a policy note for the syllabus"
    )
  })
})

describe("research gate", () => {
  it("needs two sources for a standard course and two positions when contested", () => {
    expect(
      researchGate([source()], kq(), scope(), 2026).map((p) => p.message)
    ).toContain(
      "Only 1 source loaded and supported the notes; at least 2 are needed"
    )
    const two = [source(), source({ id: "src-b", url: "https://b.example/" })]
    expect(researchGate(two, kq(), scope(), 2026)).toEqual([])
    expect(
      researchGate(two, kq({ policies: ["contested"] }), scope(), 2026).map(
        (p) => p.message
      )
    ).toContain("A contested topic needs sources from at least two positions")
  })

  it("needs a recent source for a fast-moving topic", () => {
    const old = [
      source({ date: "2001" }),
      source({ id: "src-b", date: "2010" }),
    ]
    expect(
      researchGate(old, kq({ policies: ["fast-moving"] }), scope(), 2026).map(
        (p) => p.message
      )
    ).toContain(
      "A fast-moving topic needs at least one source from the last two years"
    )
  })

  it("requires each learner-named source to be used or declined", () => {
    const named = learnerUrls(
      "Use https://a.example/tides, and https://b.example/x."
    )
    expect(named).toEqual(["https://a.example/tides", "https://b.example/x"])
    expect(
      learnerSourcesGate(named, {
        sources: [{ url: "https://a.example/tides/" }],
        declined: [],
      }).map((p) => p.message)
    ).toEqual([
      "The learner named https://b.example/x, but research neither used nor declined it",
    ])
  })
})

describe("reasonOf", () => {
  it("is one line, clipped, with a count of further problems", () => {
    const r = reasonOf([
      { message: `A\nlong ${"x".repeat(300)}`, files: [] },
      { message: "B", files: [] },
    ])
    expect(r).not.toContain("\n")
    expect(r.length).toBeLessThan(200)
    expect(r.endsWith("(and 1 more problem)")).toBe(true)
  })
})

// Issue #62: "expected array, received object" without a field left the
// fixer guessing for all three attempts.
describe("findingProblem", () => {
  const f = (path: (string | number)[]) =>
    findingProblem(
      {
        level: "error",
        rule: "schema",
        file: "courses/c/lessons/a.yaml",
        path,
        message: "Invalid input: expected object, received string",
      },
      "c"
    ).message

  it("names the YAML field the finding is about", () => {
    expect(f(["concepts", 2, "recallPrompts", 0])).toBe(
      "lessons/a.yaml concepts[2].recallPrompts[0]: Invalid input: expected object, received string"
    )
  })

  it("leaves a finding with no path as it was", () => {
    expect(f([])).toBe(
      "lessons/a.yaml: Invalid input: expected object, received string"
    )
  })
})

describe("stuckProblems (issue #62)", () => {
  const p = (subject: string, replace = "Replace it") => ({
    message: subject,
    files: ["f"],
    subject,
    replace,
  })

  it("replaces only subjects an earlier attempt already tried to fix", () => {
    const { stuck, rest } = stuckProblems(
      [p("exercise e-a"), p("exercise e-b")],
      [p("exercise e-a"), p("review policy course")]
    )
    expect(stuck.map((x) => x.subject)).toEqual(["exercise e-a"])
    expect(rest.map((x) => x.subject)).toEqual(["exercise e-b"])
  })

  it("fixes a problem with no subject again", () => {
    const plain = { message: "m", files: ["f"] }
    expect(stuckProblems([plain], [plain]).stuck).toEqual([])
  })
})
