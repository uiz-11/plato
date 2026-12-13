// `corrections.yaml` (v1.5 D11): the factual errors a later lesson or
// checkpoint build found in a built lesson, each with what is right, its
// source and the exercises it affects. The file sits in the course folder and
// is only ever appended to by a publication (D19).

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { parse } from "yaml"
import { z } from "zod"

import { Id } from "./schema"

const Text = z.string().trim().min(1)

export const CORRECTIONS_FILE = "corrections.yaml"

/** Where a part build keeps what Check kept, in its workspace (D14), for publishing to read (D19). */
export const CORRECTIONS_PATH = "corrections.json"

/** `by`: the target that found the error, as the built manifest names it. */
const By = z.string().regex(/^(lesson|checkpoint)-[a-z0-9][a-z0-9-]*$/)

export const Correction = z.strictObject({
  lesson: Id,
  /** The wrong passage, verbatim in the lesson's `.md`. */
  passage: Text,
  /** What is right. */
  right: Text,
  /** The id of a kept source. */
  source: Id,
  /** Exercises of that lesson the error affects; may be empty. */
  exercises: z.array(Id),
  by: By,
  /** ISO-8601: when the publication that kept it committed. */
  at: z.string().datetime(),
})
export type Correction = z.infer<typeof Correction>

export const CorrectionsFile = z.strictObject({
  corrections: z.array(Correction),
})
export type CorrectionsFile = z.infer<typeof CorrectionsFile>

/** The target `by` names for a part. */
export const byOf = (part: { kind: string; id: string }) =>
  `${part.kind}-${part.id}`

/** Whether two corrections are the same one (a retry appends nothing). */
export const sameCorrection = (a: Correction, b: Correction) =>
  a.lesson === b.lesson && a.passage === b.passage && a.by === b.by

/**
 * The corrections in a course folder, keeping only those whose target the
 * built manifest lists: one written before a publication failed to commit
 * shows nothing (D19). An unreadable or missing file is none.
 */
export function readCorrections(
  courseDir: string,
  listed: ReadonlySet<string> | null
): Correction[] {
  const path = join(courseDir, CORRECTIONS_FILE)
  if (!existsSync(path)) return []
  let raw: unknown
  try {
    raw = parse(readFileSync(path, "utf8"), { schema: "failsafe" })
  } catch {
    return []
  }
  const parsed = CorrectionsFile.safeParse(raw)
  if (!parsed.success) return []
  return parsed.data.corrections.filter((c) => !listed || listed.has(c.by))
}
