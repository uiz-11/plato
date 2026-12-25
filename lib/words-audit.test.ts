import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import {
  liveFiles,
  stringsOf,
  swiftFiles,
  swiftStrings,
  type Shown,
} from "@/test/live-graph"
import { looksLikeWords, shownStrings, type Seen } from "@/test/shown-strings"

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
  {
    file: "lib/tutor/web.ts",
    why: "the User-Agent sent to websites; kept whole by the plan",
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
    expect(files).toContain("lib/words/list.ts")
    expect(files).toContain("lib/tutor/failure.ts")
    // A removed route's component is nobody's.
    expect(files).not.toContain("components/plato/course-card.tsx")
    // With start-up, the files only `await import(...)` reaches are read too.
    const withStartup = [...liveFiles(ROOT).files.keys()]
    expect(withStartup).toContain("lib/db/migrate.ts")
    expect(withStartup).toContain("lib/db/backup-start.ts")
    expect(files).not.toContain("lib/db/backup-start.ts")
  })

  it("lists only exceptions that still match: each file is there, with its text", () => {
    for (const e of EXCEPTIONS) {
      expect(existsSync(join(ROOT, e.file)), e.file).toBe(true)
      if (e.has !== undefined)
        expect(readFileSync(join(ROOT, e.file), "utf8"), e.file).toContain(
          e.has
        )
    }
  })

  it("says none of course, build or Library", () => {
    expect(where(offenders())).toEqual([])
  })

  it("is red when an error message says course, and when a dialog says build", () => {
    const message = changed(
      "lib/words/list.ts",
      "Can’t reach Plato.",
      "Can’t reach your course."
    )
    expect(where(offenders(message))).toEqual([
      expect.stringContaining("lib/words/list.ts:"),
    ])
    const dialog = changed(
      "lib/words/list.ts",
      '"ChatGPT account",',
      '"ChatGPT build account",'
    )
    expect(where(offenders(dialog))).toEqual([
      expect.stringContaining("lib/words/list.ts:"),
    ])
  })

  it("reads the Swift of the phone app", () => {
    const files = swiftFiles(ROOT)
    expect(files.length).toBeGreaterThan(0)
    const some = files.flatMap((f) =>
      swiftStrings(f, readFileSync(join(ROOT, f), "utf8"))
    )
    expect(some.length).toBeGreaterThan(0)
    // A word of the app's own that says course is caught (v2.1 D59 took out
    // the Sources sheet, whose strings were the exceptions here).
    const words = "ios/Plato/Words.swift"
    const text = readFileSync(join(ROOT, words), "utf8")
    expect(text).toContain('en: "Can’t reach Plato"')
    const course = text.replace(
      'en: "Can’t reach Plato"',
      'en: "Can’t reach your course"'
    )
    expect(
      swiftStrings(words, course)
        .filter((s) => WORD.test(s.text))
        .map((s) => s.file)
    ).toEqual([words])
  })
})

// v2.1 T002, D31: nothing a page shows is English that is not from the list.
// Every live file of app/ and components/ is read by its syntax, in the five
// places of test/shown-strings.ts; a text with two English letters in a row
// that is not an exception fails.

const SCOPE = (file: string) =>
  ((/^(app|components)\//.test(file) && !/^app\/(api|test)\//.test(file)) ||
    DATA_FILES.includes(file)) &&
  /\.tsx?$/.test(file) &&
  !/\.test\./.test(file)
/** The three files that make words from data (D26, D22, D20). */
const DATA_FILES = [
  "lib/dal/subjects.ts",
  "lib/tutor/title.ts",
  "lib/tutor/today.ts",
]
const ENGLISH = /[A-Za-z]{2}/

/**
 * What may stay in English, with why: B15's names, a key name, an HTTP
 * method, a request to the model that nobody reads, and the sidebar's parts
 * that are never drawn (D32). Each is fed once by the test below.
 */
const WORDS_EXCEPTIONS: { file: string; text: string; why: string }[] = [
  { file: "app/layout.tsx", text: "Plato", why: "B15: the app's name" },
  {
    file: "components/plato/shell-nav.tsx",
    text: "Plato",
    why: "B15: the app's name",
  },
  {
    file: "components/plato/chatgpt/connection-settings.tsx",
    text: "ChatGPT",
    why: "B15: the product's name",
  },
  {
    file: "app/actions/settings.ts",
    text: "Reply with OK.",
    why: "the check's request to ChatGPT; no one reads it",
  },
  {
    file: "lib/tutor/today.ts",
    text: "A sentence with a link must end with the link's words",
    why: "the message of an Error thrown for a wrong list; a test feeds it, no page shows it",
  },
  ...[
    "components/plato/tutor/lesson-page.tsx",
    "components/plato/tutor/subject-block.tsx",
    "components/plato/tutor/use-presence.ts",
    "components/plato/teacher/new-subject.tsx",
    "components/plato/clear-gone-drafts.tsx",
    "components/plato/teacher/use-chat-send.ts",
  ].map((file) => ({ file, text: "POST", why: "an HTTP method" })),
  ...["Sidebar", "Displays the mobile sidebar.", "Toggle Sidebar"].map(
    (text) => ({
      file: "components/ui/sidebar.tsx",
      text,
      why: "never drawn: the app's sidebar is collapsible=none and nothing imports its trigger or rail (D32)",
    })
  ),
]

const trimmed = (s: string) => s.trim()
const excused = (s: Seen) =>
  WORDS_EXCEPTIONS.some((e) => e.file === s.file && e.text === trimmed(s.text))

function shown(overrides?: Map<string, string>): Seen[] {
  const live = liveFiles(ROOT, overrides, false)
  const out: Seen[] = []
  for (const [file, text] of live.files)
    if (SCOPE(file))
      out.push(
        ...(DATA_FILES.includes(file)
          ? // Every string of these three, as (e) reads a table.
            stringsOf(file, text).map((s) => ({ ...s, place: "e" as const }))
          : shownStrings(file, text))
      )
  return out
}

/** A string of a data file counts when it looks like words, as (e) does. */
const isWords = (s: Seen) =>
  (!DATA_FILES.includes(s.file) || looksLikeWords(s.text.trim())) &&
  ENGLISH.test(s.text)

const english = (overrides?: Map<string, string>) =>
  shown(overrides).filter((s) => isWords(s) && !excused(s))

const seen = (list: Seen[]) =>
  list.map((s) => `${s.file}:${s.line} (${s.place}) ${JSON.stringify(s.text)}`)

describe("the English of the app's own strings (D31)", () => {
  it("reads enough: a floor on the files and on each place, at 90% of what it found", () => {
    const all = shown()
    const files = new Set(all.map((s) => s.file))
    const at = (p: string) => all.filter((s) => s.place === p).length
    // Measured when written: 66 files read, 11 with a string; a 12, b 2, c 1, e 7 (d has no literal
    // in the code: the toasts read the list; its case is the mutation below).
    expect(liveFiles(ROOT, undefined, false).files.size).toBeGreaterThanOrEqual(
      Math.ceil(0.9 * 155)
    )
    expect(
      [...liveFiles(ROOT, undefined, false).files.keys()].filter(SCOPE).length
    ).toBeGreaterThanOrEqual(Math.ceil(0.9 * 66))
    expect(files.size).toBeGreaterThanOrEqual(10)
    expect(at("a")).toBeGreaterThanOrEqual(Math.ceil(0.9 * 12))
    expect(at("b")).toBeGreaterThanOrEqual(Math.ceil(0.9 * 2))
    expect(at("c")).toBeGreaterThanOrEqual(1)
    expect(at("e")).toBeGreaterThanOrEqual(Math.ceil(0.9 * 7))
    expect(
      all.filter((s) => /\s/.test(s.text.trim())).length
    ).toBeGreaterThanOrEqual(1)
  })

  it("finds no English in the app that the list does not own", () => {
    expect(seen(english())).toEqual([])
  })

  it("lists only exceptions that still match, each fed once", () => {
    const all = shown().filter((s) => ENGLISH.test(s.text))
    for (const e of WORDS_EXCEPTIONS) {
      expect(e.why.length, `${e.file} ${e.text}`).toBeGreaterThan(8)
      expect(
        all.filter((s) => s.file === e.file && trimmed(s.text) === e.text)
          .length,
        `${e.file} ${e.text}`
      ).toBeGreaterThanOrEqual(1)
    }
  })

  it("is red for an English entry in a table, and for an English literal in each place", () => {
    const base = (file: string, from: string, to: string) =>
      changed(file, from, to)
    // (e) a table of the settings' states.
    expect(
      seen(
        english(
          base(
            "components/plato/chatgpt/connection-settings.tsx",
            'not_connected: "connections.notConnected"',
            'not_connected: "Not connected"'
          )
        )
      )
    ).toEqual([expect.stringContaining('(e) "Not connected"')])
    // (a) text of an element.
    expect(
      seen(
        english(
          base(
            "components/plato/chatgpt/connection-prompts.tsx",
            '{w["dialogs.gotIt"]}',
            "Got it"
          )
        )
      )
    ).toEqual([expect.stringMatching(/\(a\) ".*Got it/)])
    // (b) an attribute.
    expect(
      seen(
        english(
          base(
            "components/plato/chatgpt/connection-settings.tsx",
            'aria-label={w["names.chatgptActions"]}',
            'aria-label="Actions"'
          )
        )
      )
    ).toEqual([expect.stringContaining('(b) "Actions"')])
    // (c) a tab title.
    expect(
      seen(
        english(
          base(
            "app/(shell)/settings/(tabs)/connections/page.tsx",
            'words(getLanguage())["tabTitle.settingsPlato"]',
            '"Settings here"'
          )
        )
      )
    ).toContain(
      'app/(shell)/settings/(tabs)/connections/page.tsx:11 (c) "Settings here"'
    )
    // (d) a toast.
    expect(
      seen(
        english(
          base(
            "components/plato/chatgpt/use-connect.ts",
            'toast.error(w["connections.couldntStartConnectingToChatgpt"])',
            'toast.error("Could not start")'
          )
        )
      )
    ).toEqual([expect.stringContaining('(d) "Could not start"')])
    // A data file's word.
    expect(
      seen(
        english(base("lib/tutor/title.ts", '"lesson.newSubject"', '"New one"'))
      )
    ).toEqual([expect.stringContaining('"New one"')])
  })

  it("is red when an exception does not match", () => {
    const text = readFileSync(join(ROOT, "app/layout.tsx"), "utf8")
    const all = shownStrings("app/layout.tsx", text.replace("Plato", "Pluto"))
    expect(all.some((s) => excused(s))).toBe(false)
  })

  it("the sidebar's words are never drawn: nothing live imports its trigger or rail, and the app's sidebar does not collapse", () => {
    const live = liveFiles(ROOT, undefined, false).files
    for (const [file, text] of live) {
      if (file === "components/ui/sidebar.tsx") continue
      expect(text, file).not.toMatch(/SidebarTrigger|SidebarRail/)
    }
    expect(
      readFileSync(join(ROOT, "components/plato/shell-nav.tsx"), "utf8")
    ).toContain('collapsible="none"')
  })
})
