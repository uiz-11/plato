import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  draftOutlineProblems,
  outlineCourse,
  writeOutline,
  type OutlineInput,
} from "./outline"
import type { KeyQuestionsOut, ScopeOut } from "./outputs"
import { Workspace } from "./workspace"

// The code-written outline (v1.2 T004; D26, D27).

const kq: KeyQuestionsOut = {
  decision: "build",
  reason: "Teachable.",
  title: "Tides",
  timeBudgetMinutes: null,
  questions: [
    "Why are there two tides a day?",
    "Why do tides change in a month?",
    "Why do coasts differ so much?",
  ],
  policies: [],
}

const concepts = (p: string) =>
  [1, 2, 3].map((n) => ({ id: `${p}-${n}`, statement: `Fact ${n}.` }))

const scope: ScopeOut = {
  kind: "standard",
  slug: "tides",
  coverLabel: "Tides",
  modules: [
    {
      id: "m-one",
      title: "One",
      lessons: [
        {
          id: "bulges",
          title: "Bulges",
          minutes: 8,
          keyQuestions: ["q1"],
          concepts: concepts("a"),
        },
        {
          id: "months",
          title: "Months",
          minutes: 8,
          keyQuestions: ["q2", "q3"],
          concepts: concepts("b"),
        },
      ],
    },
  ],
  outOfScope: "Tsunamis.",
  policyNote: null,
}

const source = (id: string, keyQuestions: string[]) => ({
  id,
  url: `https://example.com/${id}`,
  title: id,
  publisher: "Press",
  date: "2024",
  position: null,
  keyQuestions,
})

const input: OutlineInput = {
  courseId: "tides-1abc",
  requestId: "00000000-0000-4000-8000-000000000001",
  asOf: "2026-12",
  kq,
  scope,
  sources: [
    source("src-first", ["q1"]),
    source("src-second", ["q2"]),
    source("src-both", ["q1", "q3"]),
    source("src-general", []),
    source("src-unknown", ["q5"]),
  ],
}

let dir: string
let ws: Workspace
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-outline-"))
  ws = new Workspace(join(dir, "ws"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("outlineCourse", () => {
  it("gives a lesson the sources of its key questions, and the unplaced ones", () => {
    const c = outlineCourse(input)
    expect(c.lessonOutlines.map((l) => [l.id, l.sources])).toEqual([
      ["bulges", ["src-first", "src-both", "src-general", "src-unknown"]],
      ["months", ["src-second", "src-both", "src-general", "src-unknown"]],
    ])
  })

  it("passes the publication checks with an empty built list", () => {
    expect(writeOutline(ws, input)).toEqual([])
    const c = outlineCourse(input)
    expect(c.sources.every((s) => s.group === "Reference")).toBe(true)
    expect(c).not.toHaveProperty("policyNote")
  })
})

describe("writeOutline findings", () => {
  it("name the source they are about by its address", () => {
    const sources = [input.sources[0], { ...input.sources[1], date: "2024-13" }]
    expect(
      writeOutline(ws, { ...input, sources }).map((p) => p.message)
    ).toContainEqual(
      expect.stringContaining(
        "sources[1] (https://example.com/src-second).date"
      )
    )
  })
})

describe("draftOutlineProblems", () => {
  const check = (s: ScopeOut, policies = kq.policies) =>
    draftOutlineProblems(ws, {
      requestId: input.requestId,
      asOf: input.asOf,
      kq: { ...kq, policies },
      scope: s,
    }).map((p) => p.message)

  it("passes a sound scope, also of a contested topic, and leaves nothing", () => {
    expect(check(scope)).toEqual([])
    expect(
      check({ ...scope, policyNote: "Views differ." }, ["contested"])
    ).toEqual([])
    expect([...ws.files().keys()]).toEqual([])
  })

  it("refuses an unescaped amount in either Markdown field", () => {
    const text = "Plans at $100 a month or $5 a day."
    for (const field of ["outOfScope", "policyNote"] as const)
      expect(check({ ...scope, [field]: text })).toEqual([
        expect.stringContaining(`${field}: unescaped amount`),
      ])
    expect(check({ ...scope, outOfScope: "Plans at \\$100 or \\$5." })).toEqual(
      []
    )
  })

  it("finds what only Scope can change", () => {
    expect(check({ ...scope, outOfScope: "See :cite[src-none]." })).not.toEqual(
      []
    )
  })
})
