import { readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import {
  liveFiles,
  stringsOf,
  swiftFiles,
  swiftStrings,
  type Shown,
} from "@/test/live-graph"

// v2 T011, D135: nothing Plato shows says course, build or Library. Every
// string of the live code is read: the files reachable by an import from a
// page, layout, route or action, or from start-up. Code that nothing live
// imports is T012's and is not read.

const ROOT = join(import.meta.dirname, "..")
const WORD = /\b(course|build|library)(s|ing)?\b/i

/**
 * What a match may be, with why: a whole file, or a fragment of one. A module
 * path in an import is skipped by the syntax and never listed here. Each file
 * is reached from a page only through the plumbing T012 takes out (the
 * backup and restore, the catalog, the builder), and its strings are table
 * names, paths, SQL and logs, never words on a page.
 */
const EXCEPTIONS: { file: string; has?: string; why: string }[] = [
  { file: "lib/db/schema.ts", why: "table, column and CHECK names" },
  { file: "lib/db/files.ts", why: "backup and restore: SQL and folder names" },
  {
    file: "lib/upgrade/courses.ts",
    why: "the upgrade names the v1.6 tables and folders it copies and removes",
  },
  { file: "lib/builder/types.ts", why: "state names of the old builder" },
  { file: "lib/builder/passages.ts", why: "a folder name in the old builder" },
  {
    file: "lib/builder/web.ts",
    why: "the User-Agent sent to websites; kept whole by the plan",
  },
  {
    file: "lib/builder/tools.ts",
    why: "tool texts of the old builder, for the model",
  },
  { file: "lib/builder/store.ts", why: "the old builder's own errors, T012" },
  { file: "lib/builder/machine.ts", why: "state names of the old builder" },
  {
    file: "lib/content/render.ts",
    why: "folder and file names of the catalog, T012",
  },
  {
    file: "lib/content/load.ts",
    why: "folder and file names of the catalog, T012",
  },
  {
    file: "ios/Plato/PageScript.swift",
    has: "-",
    why: "class names the page script hides; the phone app does not change (plan)",
  },
  {
    file: "ios/Plato/SourcesSheet.swift",
    has: "courses",
    why: "an address the unused sheet matches; the phone app does not change (plan)",
  },
]

const known = (s: Shown) =>
  EXCEPTIONS.some(
    (e) => s.file === e.file && (e.has === undefined || s.text.includes(e.has))
  )

/** The strings of the live files that a page can show, which break the rule. */
function offenders(overrides?: Map<string, string>): Shown[] {
  // The start-up chain only logs, to the person who runs Plato.
  const live = liveFiles(ROOT, overrides, false)
  const out: Shown[] = []
  for (const [file, text] of live.files)
    if (/\.(ts|tsx)$/.test(file) && !/\.test\./.test(file))
      out.push(...stringsOf(file, text))
  for (const file of swiftFiles(ROOT))
    out.push(...swiftStrings(file, readFileSync(join(ROOT, file), "utf8")))
  return out.filter((s) => WORD.test(s.text) && !known(s))
}

const where = (list: Shown[]) =>
  list.map((s) => `${s.file}:${s.line} ${JSON.stringify(s.text)}`)

/** The text of a live file with `from` replaced by `to`, as the walker reads it. */
function changed(file: string, from: string, to: string): Map<string, string> {
  const text = readFileSync(join(ROOT, file), "utf8")
  expect(text, `${file} has ${from}`).toContain(from)
  return new Map([[file, text.replace(from, to)]])
}

describe("the words Plato shows", () => {
  it("reads the files of every route, and follows every kind of import", () => {
    const files = [...liveFiles(ROOT, new Map(), false).files.keys()]
    expect(files).toContain("app/(shell)/(today)/page.tsx")
    expect(files).toContain("components/plato/tutor/words.ts")
    expect(files).toContain("lib/tutor/failure.ts")
    // A removed route's component is nobody's.
    expect(files).not.toContain("components/plato/course-card.tsx")
    // With start-up, the files only `await import(...)` reaches are read too.
    const withStartup = [...liveFiles(ROOT).files.keys()]
    expect(withStartup).toContain("lib/db/migrate.ts")
    expect(withStartup).toContain("lib/db/backup-start.ts")
    expect(files).not.toContain("lib/db/backup-start.ts")
  })

  it("says none of course, build or Library", () => {
    expect(where(offenders())).toEqual([])
  })

  it("is red when an error message says course, and when a dialog says build", () => {
    const message = changed(
      "components/plato/tutor/words.ts",
      "Can’t reach Plato.",
      "Can’t reach your course."
    )
    expect(where(offenders(message))).toEqual([
      expect.stringContaining("components/plato/tutor/words.ts:"),
    ])
    const dialog = changed(
      "components/plato/chatgpt/connection-prompts.tsx",
      "Got it",
      "Got it, build"
    )
    expect(where(offenders(dialog))).toEqual([
      expect.stringContaining(
        "components/plato/chatgpt/connection-prompts.tsx:"
      ),
    ])
  })

  it("reads the Swift of the phone app", () => {
    const files = swiftFiles(ROOT)
    expect(files.length).toBeGreaterThan(0)
    const some = files.flatMap((f) =>
      swiftStrings(f, readFileSync(join(ROOT, f), "utf8"))
    )
    expect(some.length).toBeGreaterThan(0)
    // Without the exceptions the Swift would be caught.
    expect(some.filter((s) => WORD.test(s.text)).map((s) => s.file)).toContain(
      "ios/Plato/PageScript.swift"
    )
  })
})
