import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, describe, expect, it, vi } from "vitest"

import { hasIdSuffix } from "@/lib/content/ids"
import { readNotBuilt, readPublished } from "@/lib/content/load"
import { writeValidAudit } from "@/test/audit"

import {
  formatNotBuilt,
  formatPublished,
  publishCourse,
  recordNotBuilt,
} from "./manifest"

// Lets a test make the manifest write fail, as a full disk would.
let failManifestWrite = false
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>()
  const writeFileSync: typeof fs.writeFileSync = (file, ...rest) => {
    if (failManifestWrite && String(file).endsWith("published.json"))
      throw new Error("disk full")
    return fs.writeFileSync(file, ...rest)
  }
  return { ...fs, default: { ...fs, writeFileSync }, writeFileSync }
})

const FIXTURES = join(process.cwd(), "e2e/fixtures/content")
const NOW = new Date("2026-11-24T10:00:00.000Z")
const REQUEST = "0b7e5a52-3c1d-4f7a-9e2b-6a1f2c3d4e5f"

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

/** The fixture courses as drafts: nothing published or decided yet. */
function draftRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "plato-manifest-"))
  roots.push(root)
  cpSync(FIXTURES, root, { recursive: true })
  writeFileSync(join(root, "published.json"), formatPublished([]))
  writeFileSync(join(root, "not-built.json"), formatNotBuilt([]))
  return root
}

/** A `random(n)` that returns these values in turn. */
function sequence(...values: number[]): (n: number) => number {
  let i = 0
  return () => values[i++ % values.length]
}

function setRequestId(root: string, id: string, requestId: string) {
  const file = join(root, "courses", id, "course.yaml")
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace(
      "schemaVersion: 1\n",
      `schemaVersion: 1\nrequestId: ${requestId}\n`
    )
  )
}

describe("publishCourse", () => {
  it("validates with --publish, adds a random id suffix, then appends the entry with the course's requestId", () => {
    const root = draftRoot()
    writeValidAudit(root, "leap-years")
    setRequestId(root, "leap-years", REQUEST)
    const result = publishCourse(
      root,
      "leap-years",
      NOW,
      sequence(7, 5, 30, 10)
    )
    expect(result).toMatchObject({
      ok: true,
      entry: {
        id: "leap-years-7f4k",
        requestId: REQUEST,
        publishedAt: "2026-11-24T10:00:00.000Z",
      },
    })
    expect(readPublished(root)).toEqual([result.ok && result.entry])
    // The folder and course.yaml carry the new id; nothing else names it.
    expect(existsSync(join(root, "courses", "leap-years"))).toBe(false)
    expect(
      readFileSync(
        join(root, "courses", "leap-years-7f4k", "course.yaml"),
        "utf8"
      )
    ).toMatch(/^id: leap-years-7f4k$/m)

    writeValidAudit(root, "how-encryption-works")
    const second = publishCourse(root, "how-encryption-works", NOW)
    expect(second.ok && hasIdSuffix(second.entry.id)).toBe(true)
    expect(readPublished(root).map((e) => e.id)).toEqual([
      "leap-years-7f4k",
      second.ok && second.entry.id,
    ])
  })

  it("replaces a hand-picked suffix with a random one", () => {
    const root = draftRoot()
    renameSync(
      join(root, "courses", "leap-years"),
      join(root, "courses", "leap-years-2abc")
    )
    const file = join(root, "courses", "leap-years-2abc", "course.yaml")
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        /^id: leap-years$/m,
        "id: leap-years-2abc"
      )
    )
    writeValidAudit(root, "leap-years-2abc")
    expect(
      publishCourse(root, "leap-years-2abc", NOW, sequence(7, 5, 30, 10))
    ).toMatchObject({ ok: true, entry: { id: "leap-years-7f4k" } })
    expect(existsSync(join(root, "courses", "leap-years-2abc"))).toBe(false)
  })

  it("never reuses an id or folder that is already taken", () => {
    const root = draftRoot()
    cpSync(
      join(root, "courses", "how-encryption-works"),
      join(root, "courses", "leap-years-7f4k"),
      { recursive: true }
    )
    writeValidAudit(root, "leap-years")
    // The first draw is taken; the second is used.
    const result = publishCourse(
      root,
      "leap-years",
      NOW,
      sequence(7, 5, 30, 10, 1, 0, 1, 2)
    )
    expect(result.ok && result.entry.id).toBe("leap-years-1abc")
  })

  it("keeps a CRLF course.yaml's line endings", () => {
    const root = draftRoot()
    writeValidAudit(root, "leap-years")
    const file = join(root, "courses", "leap-years", "course.yaml")
    writeFileSync(file, readFileSync(file, "utf8").replace(/\n/g, "\r\n"))
    const result = publishCourse(
      root,
      "leap-years",
      NOW,
      sequence(7, 5, 30, 10)
    )
    expect(result.ok).toBe(true)
    const text = readFileSync(
      join(root, "courses", "leap-years-7f4k", "course.yaml"),
      "utf8"
    )
    expect(text).toContain("id: leap-years-7f4k\r\n")
    expect(text.replace(/\r\n/g, "")).not.toContain("\n")
  })

  it("puts the draft back when the manifest cannot be written", () => {
    const root = draftRoot()
    writeValidAudit(root, "leap-years")
    const course = join(root, "courses", "leap-years", "course.yaml")
    const before = readFileSync(course, "utf8")
    failManifestWrite = true
    try {
      expect(() => publishCourse(root, "leap-years", NOW)).toThrow("disk full")
    } finally {
      failManifestWrite = false
    }
    expect(readFileSync(course, "utf8")).toBe(before)
    expect(readdirSync(join(root, "courses")).sort()).toEqual([
      "how-encryption-works",
      "leap-years",
    ])
    expect(readPublished(root)).toEqual([])
  })

  it("leaves the draft alone when its id line cannot be rewritten", () => {
    const root = draftRoot()
    writeValidAudit(root, "leap-years")
    const file = join(root, "courses", "leap-years", "course.yaml")
    const text = readFileSync(file, "utf8")
    writeFileSync(
      file,
      text.replace(/^id: leap-years$/m, "id:   leap-years # x")
    )
    const before = readFileSync(file, "utf8")
    expect(publishCourse(root, "leap-years", NOW)).toMatchObject({
      ok: false,
      message: expect.stringContaining('expected one line "id: leap-years"'),
    })
    expect(readFileSync(file, "utf8")).toBe(before)
    expect(readPublished(root)).toEqual([])
  })

  it("refuses a course whose publish checks fail, and leaves the manifest alone", () => {
    const root = draftRoot()
    const before = readFileSync(join(root, "published.json"), "utf8")
    const result = publishCourse(root, "leap-years", NOW)
    expect(result.ok).toBe(false)
    expect(result.findings).toContainEqual(
      expect.objectContaining({
        rule: "audit",
        message: expect.stringContaining("file not found"),
      })
    )
    expect(readFileSync(join(root, "published.json"), "utf8")).toBe(before)
  })

  it("refuses a course that is already published", () => {
    const root = draftRoot()
    writeValidAudit(root, "leap-years")
    const manifest = formatPublished([
      { id: "leap-years", publishedAt: "2026-11-01T00:00:00Z" },
    ])
    writeFileSync(join(root, "published.json"), manifest)
    expect(publishCourse(root, "leap-years", NOW)).toMatchObject({
      ok: false,
      message: expect.stringContaining("already published"),
    })
    expect(readFileSync(join(root, "published.json"), "utf8")).toBe(manifest)
  })

  it("refuses a request that is already published or not built", () => {
    const root = draftRoot()
    for (const id of ["leap-years", "how-encryption-works"]) {
      writeValidAudit(root, id)
      setRequestId(root, id, REQUEST)
    }
    const first = publishCourse(root, "leap-years", NOW)
    expect(first.ok).toBe(true)
    expect(publishCourse(root, "how-encryption-works", NOW)).toMatchObject({
      ok: false,
      message: expect.stringContaining(
        `already published as "${first.ok && first.entry.id}"`
      ),
    })

    const other = draftRoot()
    writeValidAudit(other, "leap-years")
    setRequestId(other, "leap-years", REQUEST)
    expect(recordNotBuilt(other, REQUEST, "No.", NOW).ok).toBe(true)
    expect(publishCourse(other, "leap-years", NOW)).toMatchObject({
      ok: false,
      message: expect.stringContaining("not-built.json"),
    })
    expect(readPublished(other)).toEqual([])
  })
})

describe("recordNotBuilt", () => {
  it("appends a decision", () => {
    const root = draftRoot()
    const result = recordNotBuilt(
      root,
      REQUEST,
      " A support request, not a topic to learn ",
      NOW
    )
    expect(result).toEqual({
      ok: true,
      entry: {
        requestId: REQUEST,
        reason: "A support request, not a topic to learn",
        decidedAt: "2026-11-24T10:00:00.000Z",
      },
    })
    expect(readNotBuilt(root)).toEqual([result.ok && result.entry])
    expect(readFileSync(join(root, "not-built.json"), "utf8")).toBe(
      `[\n  { "requestId": "${REQUEST}", "reason": "A support request, not a topic to learn", "decidedAt": "2026-11-24T10:00:00.000Z" }\n]\n`
    )
  })

  it("refuses a request decided twice", () => {
    const root = draftRoot()
    expect(recordNotBuilt(root, REQUEST, "No.", NOW).ok).toBe(true)
    expect(recordNotBuilt(root, REQUEST, "No again.", NOW)).toMatchObject({
      ok: false,
      message: expect.stringContaining("already in not-built.json"),
    })
  })

  it("refuses a request that is already published", () => {
    const root = draftRoot()
    writeFileSync(
      join(root, "published.json"),
      formatPublished([
        {
          id: "leap-years",
          requestId: REQUEST,
          publishedAt: "2026-11-01T00:00:00Z",
        },
      ])
    )
    expect(recordNotBuilt(root, REQUEST, "No.", NOW)).toMatchObject({
      ok: false,
      message: expect.stringContaining('already published as "leap-years"'),
    })
  })

  it.each([
    ["not-a-uuid", "No.", "requestId"],
    [REQUEST, "   ", "reason"],
    [REQUEST, "One line.\nTwo lines.", "one plain sentence"],
  ])("rejects %j / %j", (id, reason, message) => {
    const root = draftRoot()
    expect(recordNotBuilt(root, id, reason, NOW)).toMatchObject({
      ok: false,
      message: expect.stringContaining(message),
    })
    expect(readNotBuilt(root)).toEqual([])
  })
})

describe("manifest formatting", () => {
  it("writes one entry per line and round-trips through the loader", () => {
    const root = draftRoot()
    const entries = [
      { id: "a", publishedAt: "2026-11-01T00:00:00.000Z" },
      { id: "b", requestId: REQUEST, publishedAt: "2026-11-02T00:00:00.000Z" },
    ]
    const text = formatPublished(entries)
    expect(text).toBe(
      `{\n  "courses": [\n    { "id": "a", "publishedAt": "2026-11-01T00:00:00.000Z" },\n    { "id": "b", "requestId": "${REQUEST}", "publishedAt": "2026-11-02T00:00:00.000Z" }\n  ]\n}\n`
    )
    writeFileSync(join(root, "published.json"), text)
    expect(readPublished(root)).toEqual(entries)
    expect(formatPublished([])).toBe('{ "courses": [] }\n')
    expect(formatNotBuilt([])).toBe("[]\n")
  })
})

describe("request id case", () => {
  it("stores request ids in lower case and matches them in any case", () => {
    const root = draftRoot()
    const upper = REQUEST.toUpperCase()
    expect(recordNotBuilt(root, upper, "No.", NOW)).toMatchObject({
      ok: true,
      entry: { requestId: REQUEST },
    })
    expect(recordNotBuilt(root, REQUEST, "No again.", NOW)).toMatchObject({
      ok: false,
      message: expect.stringContaining("already in not-built.json"),
    })

    const other = draftRoot()
    writeValidAudit(other, "leap-years")
    setRequestId(other, "leap-years", upper)
    expect(publishCourse(other, "leap-years", NOW)).toMatchObject({
      ok: true,
      entry: { requestId: REQUEST },
    })
  })
})

describe("malformed manifests", () => {
  it("throw a ContentError naming the file", () => {
    const root = draftRoot()
    writeFileSync(join(root, "published.json"), '{ "courses": [], }')
    expect(() => publishCourse(root, "leap-years", NOW)).toThrow(
      expect.objectContaining({ name: "ContentError", file: "published.json" })
    )
  })
})
