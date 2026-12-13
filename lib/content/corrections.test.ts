// `corrections.yaml` and the errors audit's new fields (v1.5 T002, D11, D12).

import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { stringify } from "yaml"

import { ErrorsAudit } from "./audit"
import {
  CORRECTIONS_FILE,
  Correction,
  CorrectionsFile,
  readCorrections,
} from "./corrections"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-corrections-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const good = {
  lesson: "key-exchange",
  passage: "A wrong sentence.",
  right: "A right one.",
  source: "src-rsa",
  exercises: ["e-one"],
  by: "lesson-signatures",
  at: "2026-12-12T10:00:00.000Z",
}

const write = (v: unknown) =>
  writeFileSync(join(dir, CORRECTIONS_FILE), stringify(v))

describe("the correction schema (D11)", () => {
  it("takes a full entry and refuses an unknown field, a bad target and a bad time", () => {
    expect(Correction.safeParse(good).success).toBe(true)
    expect(Correction.safeParse({ ...good, extra: 1 }).success).toBe(false)
    expect(Correction.safeParse({ ...good, by: "course-x" }).success).toBe(
      false
    )
    expect(Correction.safeParse({ ...good, at: "yesterday" }).success).toBe(
      false
    )
    expect(
      Correction.safeParse({ ...good, exercises: undefined }).success
    ).toBe(false)
    expect(Correction.safeParse({ ...good, exercises: [] }).success).toBe(true)
    expect(CorrectionsFile.safeParse({ corrections: [good] }).success).toBe(
      true
    )
  })
})

describe("readCorrections (D19)", () => {
  it("keeps only the entries whose target is listed, and none for a missing or broken file", () => {
    expect(readCorrections(dir, null)).toEqual([])
    write({
      corrections: [good, { ...good, by: "checkpoint-m1", passage: "Other." }],
    })
    expect(readCorrections(dir, null)).toHaveLength(2)
    expect(readCorrections(dir, new Set(["lesson-signatures"]))).toEqual([good])
    expect(readCorrections(dir, new Set())).toEqual([])
    write({ corrections: [{ ...good, at: "x" }] })
    expect(readCorrections(dir, null)).toEqual([])
    writeFileSync(join(dir, CORRECTIONS_FILE), "corrections: [")
    expect(readCorrections(dir, null)).toEqual([])
  })
})

describe("the errors audit (D12)", () => {
  it("still validates a v1.4 file and takes the new fields, optional", () => {
    const v14 = { errors: [{ lesson: "a", passage: "p", issue: "i" }] }
    expect(ErrorsAudit.safeParse(v14).success).toBe(true)
    const v15 = {
      errors: [
        {
          lesson: "a",
          passage: "p",
          issue: "i",
          right: "r",
          source: "src-1",
          exercises: [],
          reason: "unknown source",
        },
      ],
    }
    expect(ErrorsAudit.safeParse(v15).success).toBe(true)
    expect(
      ErrorsAudit.safeParse({ errors: [{ ...v15.errors[0], other: 1 }] })
        .success
    ).toBe(false)
  })
})
