import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, expect, it } from "vitest"

import { Workspace } from "../builder/workspace"
import { removeSources, saveSources } from "./sources"

// The per-course source store (v1.2 T003; D20, D21).

let dir: string
let root: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-sources-"))
  root = join(dir, "course-sources")
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** A workspace after Research: two pages fetched, one kept. */
function researched(name: string, text = "Text.") {
  const ws = new Workspace(join(dir, name))
  ws.write("stages/scope.json", "{}")
  ws.write(
    "stages/sources.json",
    JSON.stringify([
      { textPath: "sources/kept.txt", notesPath: "sources/kept.notes.md" },
    ])
  )
  ws.write("sources/kept.txt", text)
  ws.write("sources/kept.notes.md", "Notes.")
  ws.write("sources/unused.txt", "Fetched but not kept.")
  ws.write("gates/research-1.json", "[]")
  return ws
}

const files = () =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(root.length + 1))
    .sort()

it("keeps the stages and the kept sources at their workspace paths", () => {
  saveSources(root, "tides", researched("a"))
  expect(files()).toEqual([
    "tides/sources/kept.notes.md",
    "tides/sources/kept.txt",
    "tides/stages/scope.json",
    "tides/stages/sources.json",
  ])
})

it("replaces a store an interrupted publication left, whole", () => {
  saveSources(root, "tides", researched("a"))
  const old = new Workspace(join(root, "tides"))
  old.write("stages/stale.json", "{}")
  saveSources(root, "tides", researched("b", "Newer."))
  expect(files()).not.toContain("tides/stages/stale.json")
  expect(new Workspace(join(root, "tides")).read("sources/kept.txt")).toBe(
    "Newer."
  )
  // No dot-named folder is left behind.
  expect(readdirSync(root)).toEqual(["tides"])
})

it("removes one course's store", () => {
  saveSources(root, "tides", researched("a"))
  saveSources(root, "waves", researched("b"))
  removeSources(root, "tides")
  expect(readdirSync(root)).toEqual(["waves"])
  removeSources(root, "tides")
})
