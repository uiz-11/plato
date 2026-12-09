// The per-course source store (v1.2 T003; FR-009, D20, D21): what an outline
// build's Research kept, for the lesson and checkpoint builds that come later,
// at the paths the build workspace had it. `db:backup` reads it beside the
// running server, so it appears and disappears whole: through a dot-named
// folder and a rename.

import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"

import type { KeptSource } from "../builder/outputs"
import type { Workspace } from "../builder/workspace"
import { copyListed, readBuiltList } from "../db/files"

/**
 * Stores the outline build's `stages/` folder and its kept sources' text and
 * notes as `<root>/<courseId>/`, replacing a store an interrupted publication
 * left.
 */
export function saveSources(
  root: string,
  courseId: string,
  workspace: Workspace
): void {
  const kept = JSON.parse(workspace.read("stages/sources.json")) as KeptSource[]
  const paths = [
    ...[...workspace.files().keys()].filter((p) => p.startsWith("stages/")),
    ...kept.flatMap((s) => [s.textPath, s.notesPath]),
  ]
  const staged = join(root, `.${courseId}.new`)
  rmSync(staged, { recursive: true, force: true })
  mkdirSync(staged, { recursive: true, mode: 0o700 })
  for (const path of paths) {
    mkdirSync(dirname(join(staged, path)), { recursive: true })
    cpSync(join(workspace.root, path), join(staged, path))
  }
  removeSources(root, courseId)
  renameSync(staged, join(root, courseId))
}

/** Removes a course's store, if it has one. */
export function removeSources(root: string, courseId: string): void {
  const store = join(root, courseId)
  if (!existsSync(store)) return
  const removing = join(root, `.${courseId}.removing`)
  rmSync(removing, { recursive: true, force: true })
  renameSync(store, removing)
  rmSync(removing, { recursive: true, force: true })
}

/**
 * The seed of a lesson or checkpoint build (v1.2 D32, D38): the course's store
 * at its workspace paths, then the course's listed content (D23), so nothing
 * an unfinished publication left is ever part of the copy.
 */
export function seedPart(
  storeRoot: string,
  builtRoot: string,
  courseId: string
): (workspace: Workspace) => void {
  return (workspace) => {
    const store = join(storeRoot, courseId)
    if (!existsSync(store))
      throw new Error(`The course ${courseId} has no source store`)
    cpSync(store, workspace.root, {
      recursive: true,
      // Dot names are writes in progress (D21).
      filter: (src) =>
        !src
          .slice(store.length)
          .split("/")
          .some((n) => n.startsWith(".")),
    })
    const course = join(builtRoot, "courses", courseId)
    copyListed(
      course,
      join(workspace.root, "courses", courseId),
      readBuiltList(course)
    )
  }
}
