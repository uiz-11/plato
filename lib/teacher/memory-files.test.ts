import { spawn } from "node:child_process"
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  editMemory,
  listMemory,
  MAX_FILE,
  readMemory,
  searchMemory,
  sweepMemory,
  writeMemory,
} from "./memory-files"

// Another program that writes while Plato does (D33).
const meanwhile = vi.hoisted(() => ({ act: null as (() => void) | null }))
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>()
  return {
    ...fs,
    writeFileSync: (...a: Parameters<typeof fs.writeFileSync>) => {
      fs.writeFileSync(...a)
      const act = String(a[0]).endsWith(".tmp") && meanwhile.act
      if (act) {
        meanwhile.act = null
        act()
      }
    },
  }
})

const SECRET = "PLANTED-SECRET"
let base: string
let root: string
const at = (name: string) => join(root, name)
const text = (name: string) => readFileSync(at(name), "utf8")

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "plato-memory-"))
  root = join(base, "classroom")
  mkdirSync(join(base, "other"))
  mkdirSync(root)
  writeFileSync(join(base, "secret.md"), SECRET)
  writeFileSync(join(base, "other/theirs.md"), SECRET)
  writeFileSync(at("learner.md"), "She has a cat.\nShe writes Rust.\n")
  writeFileSync(at("lesson-rules.md"), "One thing at a time.\n")
  symlinkSync(join(base, "secret.md"), at("link.md"))
  symlinkSync(at("learner.md"), at("inside-link.md"))
  symlinkSync(join(base, "other"), at("linked"))
  symlinkSync(join(base, "made.md"), at("dangling.md"))
  linkSync(join(base, "secret.md"), at("hard.md"))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

/** Everything outside the folder, by name and content. */
const outside = () =>
  ["secret.md", "other/theirs.md"].map((f) =>
    readFileSync(join(base, f), "utf8")
  )

describe("a path that is not a file of the memory (D32)", () => {
  const paths = () => [
    "",
    "../secret.md",
    "x/../../secret.md",
    "./learner.md",
    "subjects//a.md",
    join(base, "secret.md"),
    "link.md",
    "inside-link.md",
    "linked/theirs.md",
    "linked/new.md",
    "dangling.md",
    "hard.md",
    ".hidden.md",
    ".git/a.md",
    "..\\secret.md",
    "secret.md\0.md",
    "a".repeat(300) + ".md",
  ]
  it("is refused by every tool, and nothing outside changes", () => {
    const refused = /not a file of your memory/
    for (const p of paths()) {
      expect(() => readMemory(root, p), p).toThrow(refused)
      expect(() => writeMemory(root, p, "x"), p).toThrow(refused)
      expect(() => editMemory(root, p, { old: "P", text: "x" }), p).toThrow(
        refused
      )
      expect(() => editMemory(root, p, { text: "x" }), p).toThrow(refused)
    }
    expect(outside()).toEqual([SECRET, SECRET])
    expect(existsSync(join(base, "made.md"))).toBe(false)
    expect(readdirSync(join(base, "other"))).toEqual(["theirs.md"])
    // The same calls work on a file of the memory.
    expect(readMemory(root, "learner.md")).toContain("cat")
  })

  it("is not listed or searched", () => {
    expect(listMemory(root).map((f) => f.name)).toEqual([
      "learner.md",
      "lesson-rules.md",
    ])
    expect(searchMemory(root, "planted")).toEqual([])
    expect(searchMemory(root, "CAT")).toEqual([
      { name: "learner.md", line: 1, text: "She has a cat." },
    ])
  })

  it("is refused when it does not end in .md", () => {
    expect(() => writeMemory(root, "run.sh", "x")).toThrow(/end in \.md/)
    expect(existsSync(at("run.sh"))).toBe(false)
  })
})

describe("the rules of the lessons", () => {
  it("can be read and not written, however the name is spelled", () => {
    expect(readMemory(root, "lesson-rules.md")).toBe("One thing at a time.\n")
    for (const name of [
      "lesson-rules.md",
      "Lesson-Rules.md",
      "leſſon-rules.md",
    ]) {
      expect(() => writeMemory(root, name, "x"), name).toThrow(/only be read/)
      expect(() => editMemory(root, name, { text: "x" }), name).toThrow()
    }
    expect(text("lesson-rules.md")).toBe("One thing at a time.\n")
  })

  it("cannot be made when the file is not there", () => {
    rmSync(at("lesson-rules.md"))
    expect(() => writeMemory(root, "LESSON-rules.md", "x")).toThrow(
      /only be read/
    )
  })
})

describe("writing", () => {
  it("makes a file and its folders, and never replaces one", () => {
    writeMemory(root, "subjects/a1/outline.md", "Rust\n")
    expect(text("subjects/a1/outline.md")).toBe("Rust\n")
    expect(() => writeMemory(root, "subjects/a1/outline.md", "x")).toThrow(
      /memory_edit/
    )
    expect(text("subjects/a1/outline.md")).toBe("Rust\n")
  })

  it("refuses a file that is too long, new or changed", () => {
    expect(() => writeMemory(root, "big.md", "x".repeat(MAX_FILE + 1))).toThrow(
      /too long/
    )
    writeMemory(root, "full.md", "x".repeat(MAX_FILE))
    expect(() => editMemory(root, "full.md", { text: "y" })).toThrow(/too long/)
    expect(text("full.md")).toHaveLength(MAX_FILE)
  })
})

describe("editing", () => {
  it("replaces words that are there once, as written", () => {
    editMemory(root, "learner.md", { old: "a cat", text: "$& two cats" })
    expect(text("learner.md")).toBe("She has $& two cats.\nShe writes Rust.\n")
  })

  it("refuses words that are not there, or there twice", () => {
    expect(() =>
      editMemory(root, "learner.md", { old: "a dog", text: "x" })
    ).toThrow(/read it again/)
    expect(() =>
      editMemory(root, "learner.md", { old: "She", text: "x" })
    ).toThrow(/2 times/)
    expect(() =>
      editMemory(root, "learner.md", { old: "", text: "x" })
    ).toThrow(/Leave it out/)
    expect(text("learner.md")).toBe("She has a cat.\nShe writes Rust.\n")
  })

  it("empties a file, and writes in it again", () => {
    writeMemory(root, "a.md", "all of it")
    editMemory(root, "a.md", { old: "all of it", text: "" })
    expect(text("a.md")).toBe("")
    editMemory(root, "a.md", { text: "again" })
    editMemory(root, "a.md", { text: "and more" })
    expect(text("a.md")).toBe("again\nand more")
  })

  it("keeps two changes to different lines and refuses the second to the same words", () => {
    editMemory(root, "learner.md", { old: "a cat", text: "two cats" })
    editMemory(root, "learner.md", { old: "Rust", text: "SQL" })
    expect(text("learner.md")).toBe("She has two cats.\nShe writes SQL.\n")
    expect(() =>
      editMemory(root, "learner.md", { old: "a cat", text: "a dog" })
    ).toThrow(/read it again/)
  })

  it("keeps what another program wrote at the same moment", () => {
    meanwhile.act = () => writeFileSync(at("learner.md"), "Hers.\n")
    expect(() => editMemory(root, "learner.md", { text: "Mine." })).toThrow(
      /just changed/
    )
    expect(text("learner.md")).toBe("Hers.\n")
    meanwhile.act = () => writeFileSync(at("new.md"), "Hers.\n")
    expect(() => writeMemory(root, "new.md", "Mine.")).toThrow(/just changed/)
    expect(text("new.md")).toBe("Hers.\n")
  })

  it("says there is no such file", () => {
    expect(() => editMemory(root, "none.md", { text: "x" })).toThrow(
      /memory_list/
    )
    expect(existsSync(at("none.md"))).toBe(false)
  })
})

describe("what a kill leaves (D34)", () => {
  it.each([
    ["in the middle of writing", "old", 1],
    ["before the rename", "old", 1],
    ["after the rename", "new", 0],
  ])("is the old file or the new one, whole: %s", async (when, left, over) => {
    // A program that kills itself at that point of an edit.
    const code = `
      import fs from "node:fs"
      import { syncBuiltinESMExports } from "node:module"
      const [file, root, when] = process.argv.slice(1)
      const { writeFileSync: write, renameSync: rename } = fs
      const die = () => process.kill(process.pid, "SIGKILL")
      fs.writeFileSync = (path, text, how) => {
        if (when !== "in the middle of writing") return write(path, text, how)
        write(path, text.slice(0, text.length / 2), how)
        die()
      }
      fs.renameSync = (from, to) => {
        if (when === "before the rename") die()
        rename(from, to)
        die()
      }
      syncBuiltinESMExports()
      const { editMemory } = await import(file)
      editMemory(root, "learner.md", { old: "a cat", text: "two cats" })
      console.log("not killed")`
    const p = spawn(process.execPath, [
      ...["--input-type=module", "-e", code],
      ...[join(import.meta.dirname, "memory-files.ts"), root, when],
    ])
    let out = ""
    p.stdout.on("data", (d) => (out += d))
    const signal = await new Promise((r) => p.on("close", (_, s) => r(s)))
    expect([signal, out]).toEqual(["SIGKILL", ""])
    expect(text("learner.md")).toBe(
      left === "old"
        ? "She has a cat.\nShe writes Rust.\n"
        : "She has two cats.\nShe writes Rust.\n"
    )
    expect(readdirSync(root).filter((f) => f.endsWith(".tmp"))).toHaveLength(
      over
    )
  })

  it("is not listed, and goes at a start once it is old", () => {
    mkdirSync(at("subjects"))
    const old = at("subjects/.plato-1-a.tmp")
    const fresh = at(".plato-2-b.tmp")
    writeFileSync(old, "half")
    writeFileSync(fresh, "half")
    writeFileSync(at(".notes"), "hers")
    const now = Date.now()
    utimesSync(old, new Date(now - 120_000), new Date(now - 120_000))
    expect(listMemory(root)).toHaveLength(2)
    sweepMemory(root, now)
    expect(existsSync(old)).toBe(false)
    expect(existsSync(fresh)).toBe(true)
    expect(existsSync(at(".notes"))).toBe(true)
    // Writing leaves none behind.
    writeMemory(root, "a.md", "x")
    expect(readdirSync(root).filter((f) => f.endsWith(".tmp"))).toEqual([
      ".plato-2-b.tmp",
    ])
  })
})
