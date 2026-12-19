// The instruction files (v2 plan: What the tutor is given; FR-011). They are
// read from disk for each call, so a changed file counts from the next call
// with nothing else changed (SC-008).

import { readFileSync } from "node:fs"
import { join } from "node:path"

export type InstructionKind = "meeting" | "lesson" | "after" | "prepare"

/** `tutor/` of the release; a test points `PLATO_TUTOR_DIR` at its own copy. */
export function tutorDir(
  env: Record<string, string | undefined> = process.env
): string {
  return env.PLATO_TUTOR_DIR || join(process.cwd(), "tutor")
}

export function readInstructions(kind: InstructionKind): string {
  return readFileSync(join(tutorDir(), `${kind}.md`), "utf8")
}
