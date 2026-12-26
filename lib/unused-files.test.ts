import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { basename, join, relative, resolve } from "node:path"

import ts from "typescript"
import { describe, expect, it } from "vitest"

import { entryFiles, importsOf, type Overrides } from "@/test/live-graph"

// v2 T012, D152: no file is left that nothing imports, apart from entry points
// and tests. A file outside the tests that only tests reach is unused too,
// unless it is listed as test support.

const ROOT = process.cwd()
const CODE = /\.(ts|tsx|mjs|js|cjs)$/
const FOLDERS = [
  "app",
  "components",
  "hooks",
  "lib",
  "scripts",
  "test",
  "e2e",
  "tutor",
]
const CONFIGS = [
  "next.config.ts",
  "vitest.config.ts",
  "playwright.config.ts",
  "drizzle.config.ts",
  "eslint.config.mjs",
  "postcss.config.mjs",
]

/** Files run by their path, each with the file that runs it. */
const RUN_BY_PATH: { file: string; by: string }[] = [
  // T010's tests start it as a child process that kills itself.
  { file: "lib/upgrade/kill-child.ts", by: "lib/upgrade/courses.test.ts" },
  // Run by hand to write the v1.6 fixture's manifest (v2 T010).
  {
    file: "test/fixtures/v1.6/make-manifest.mjs",
    by: "test/fixtures/v1.6/README.md",
  },
  // Run by hand to write the glyph table (v2 T003, D26).
  { file: "scripts/diagram-glyphs.ts", by: "docs/v2/decisions.md" },
  // Run by hand once on the upgrade day (v2 T013, D162).
  { file: "scripts/bring-across.ts", by: "docs/v2/decisions.md" },
  // Run by `mac:upgrade` with node, to learn which releases to keep (v2 D168).
  { file: "scripts/mac/keep-releases.ts", by: "scripts/mac/upgrade.sh" },
  // T013's tests start it as a child process that kills itself (D166).
  {
    file: "lib/upgrade/bring-child.ts",
    by: "lib/upgrade/bring-across.test.ts",
  },
  // v2.3 T001's tests start it as a child process that kills itself (D14).
  {
    file: "test/delete-kill-child.ts",
    by: "lib/teacher/delete-subject.test.ts",
  },
  // v3 T009's tests start it as a child process that kills itself (D118).
  { file: "test/to-v3-kill-child.ts", by: "lib/upgrade/to-v3.test.ts" },
  // Loaded into the servers whose connections a test records (v3 T009).
  {
    file: "test/record-connections.mjs",
    by: "e2e/v3-first-start.spec.ts",
  },
  // v3 T001's tests start it in place of `claude` (D16).
  { file: "test/scripted-teacher.mjs", by: "test/teacher.ts" },
]

/** Files outside `test/` and `e2e/` that only tests use, each with one of them. */
const TEST_SUPPORT: { file: string; by: string }[] = [
  { file: "lib/chatgpt/fake.ts", by: "e2e/fake-chatgpt.ts" },
  {
    file: "lib/diagram/fixtures.ts",
    by: "components/plato/tutor/diagram.test.tsx",
  },
]

/**
 * Code of the old pages that only its tests use: it goes with them in T010
 * (v3 D125). No page, route or start-up may reach it.
 */
const GOES_WITH_T010: { file: string; by: string }[] = [
  { file: "lib/chatgpt/install.ts", by: "lib/chatgpt/install.test.ts" },
  { file: "lib/dal/lesson-page.ts", by: "lib/teacher/gate.test.ts" },
  { file: "lib/dal/tutor-memory.ts", by: "lib/dal/tutor-memory.test.ts" },
  { file: "lib/tutor/actions.ts", by: "lib/teacher/actions.test.ts" },
  { file: "lib/tutor/ending.ts", by: "lib/tutor/limit.test.ts" },
  {
    file: "lib/tutor/subject-actions.ts",
    by: "lib/tutor/subject-actions.test.ts",
  },
  { file: "lib/tutor/title.ts", by: "lib/tutor/title.test.ts" },
  { file: "lib/tutor/today.ts", by: "lib/tutor/today.test.ts" },
  { file: "lib/tutor/under-box.ts", by: "lib/tutor/under-box.test.ts" },
  { file: "lib/words/link.ts", by: "lib/words/link.test.ts" },
]

/** Files no code names, kept for what they are, each with why. */
const ASSETS: { file: string; why: string }[] = [
  ...[
    "plato-icon.svg",
    "plato-icon-16.svg",
    "plato-icon-32.svg",
    "plato-icon-48.svg",
  ].map((f) => ({
    file: `scripts/mac/${f}`,
    why: "the drawn sources of Plato.icns (v1.6 D75)",
  })),
]

const isTest = (f: string) =>
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(f) ||
  f.startsWith("test/") ||
  f.startsWith("e2e/")

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (name === "node_modules" || name === ".next") continue
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(relative(ROOT, p))
  }
  return out
}

/** Every file of the folders that hold code, and the root's own code files. */
function allFiles(overrides: Overrides): string[] {
  const files = new Set(FOLDERS.flatMap((d) => walk(join(ROOT, d))))
  for (const f of readdirSync(ROOT))
    if (CODE.test(f) && !f.endsWith(".d.ts")) files.add(f)
  for (const f of overrides.keys()) files.add(f)
  return [...files].filter((f) => !f.endsWith(".d.ts")).sort()
}

const read = (f: string, overrides: Overrides) =>
  overrides.get(f) ?? readFileSync(join(ROOT, f), "utf8")

/** A file's text without its comments, for `.ts`, `.mjs` and `.sh` alike. */
function code(f: string, text: string): string {
  if (f.endsWith(".md")) return text
  if (f.endsWith(".sh") || f === "Dockerfile" || f.endsWith(".yml"))
    return text
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n")
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    // Skip trivia: comments are trivia, and a name only in one does not count.
    true,
    ts.LanguageVariant.JSX,
    text
  )
  let out = ""
  for (
    let k = scanner.scan();
    k !== ts.SyntaxKind.EndOfFileToken;
    k = scanner.scan()
  )
    out += scanner.getTokenText() + " "
  return out
}

/** Whether `by`'s `text` names `file` outside its comments: path, basename, `@/` path or last two parts. */
function namedIn(file: string, by: string, text: string): boolean {
  const bare = file.replace(CODE, "")
  const names = [
    file,
    basename(file),
    `@/${bare}`,
    bare.split("/").slice(-2).join("/"),
  ]
  const kept = code(by, text)
  return names.some((n) => kept.includes(n))
}

/** The commands that run something: `package.json`'s scripts, the image's and CI's steps, the Mac scripts. */
function runnerTexts(overrides: Overrides): { kind: string; text: string }[] {
  const out: { kind: string; text: string }[] = []
  const pkg = JSON.parse(read("package.json", overrides)) as {
    scripts: Record<string, string>
  }
  for (const v of Object.values(pkg.scripts))
    out.push({ kind: "package.json", text: v })
  const docker = read("Dockerfile", overrides).replace(/\\\n/g, " ")
  for (const l of docker.split("\n"))
    if (/^(RUN|CMD|ENTRYPOINT)\b/.test(l))
      out.push({ kind: "Dockerfile", text: l })
  for (const wf of walk(join(ROOT, ".github/workflows"))) {
    const lines = read(wf, overrides).split("\n")
    for (let i = 0; i < lines.length; i++) {
      const m = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[i])
      if (!m) continue
      const block = [m[2]]
      if (/^[|>]/.test(m[2]))
        for (
          let j = i + 1;
          j < lines.length &&
          (lines[j].trim() === "" || lines[j].search(/\S/) > m[1].length);
          j++
        )
          block.push(lines[j])
      out.push({ kind: "workflow", text: code(wf, block.join("\n")) })
    }
  }
  for (const sh of walk(join(ROOT, "scripts/mac")).filter((f) =>
    f.endsWith(".sh")
  ))
    out.push({ kind: "mac", text: code(sh, read(sh, overrides)) })
  // The configs name files by path: Playwright's set-up, tear-down and the
  // servers it starts, Vitest's stand-in for `server-only`.
  for (const f of CONFIGS) {
    if (!overrides.has(f) && !existsSync(join(ROOT, f))) continue
    const src = ts.createSourceFile(
      f,
      read(f, overrides),
      ts.ScriptTarget.Latest,
      true
    )
    const visit = (n: ts.Node) => {
      if (ts.isStringLiteralLike(n))
        out.push({ kind: "config", text: n.text.replace(/^\.\//, "") })
      ts.forEachChild(n, visit)
    }
    visit(src)
  }
  return out
}

const PATH =
  /(?:^|[\s"'=/$({])((?:app|components|e2e|hooks|lib|scripts|test|tutor)\/[\w./[\]()-]+?\.(?:ts|tsx|mjs|js))\b/g

/** The entry points, by kind. */
export function entries(
  overrides: Overrides = new Map()
): Map<string, string[]> {
  const kinds = new Map<string, string[]>()
  const add = (kind: string, f: string) => {
    const list = kinds.get(kind) ?? []
    if (!list.includes(f)) list.push(f)
    kinds.set(kind, list)
  }
  for (const f of entryFiles(ROOT)) add("next", f)
  for (const f of CONFIGS) if (existsSync(join(ROOT, f))) add("config", f)
  for (const { kind, text } of runnerTexts(overrides))
    for (const m of text.matchAll(PATH)) add(kind, m[1])
  for (const { file } of RUN_BY_PATH) add("by path", file)
  return kinds
}

function compilerOptions(): ts.CompilerOptions {
  const cfg = ts.readConfigFile(join(ROOT, "tsconfig.json"), ts.sys.readFile)
  return ts.parseJsonConfigFileContent(cfg.config, ts.sys, ROOT).options
}

/** Every file reached from `starts` by imports, and the imports that resolve to nothing. */
function reach(starts: string[], overrides: Overrides) {
  const options = compilerOptions()
  const host: ts.ModuleResolutionHost = {
    fileExists: (f) => overrides.has(relative(ROOT, f)) || ts.sys.fileExists(f),
    readFile: (f) => overrides.get(relative(ROOT, f)) ?? ts.sys.readFile(f),
  }
  const seen = new Set<string>()
  const unresolved: string[] = []
  const todo = starts.filter(
    (f) => overrides.has(f) || existsSync(join(ROOT, f))
  )
  while (todo.length) {
    const f = todo.pop()!
    if (seen.has(f)) continue
    seen.add(f)
    if (!CODE.test(f)) continue
    for (const spec of importsOf(f, read(f, overrides))) {
      const r = ts.resolveModuleName(
        spec,
        resolve(ROOT, f),
        options,
        host
      ).resolvedModule
      if (!r) {
        if (spec.startsWith(".") || spec.startsWith("@/"))
          if (!/\.(css|json)$/.test(spec)) unresolved.push(`${f} -> ${spec}`)
        continue
      }
      if (r.isExternalLibraryImport) continue
      const rel = relative(ROOT, r.resolvedFileName)
      if (!rel.startsWith("..") && !rel.includes("node_modules")) todo.push(rel)
    }
  }
  return { seen, unresolved }
}

/** What D152 finds: unused files, unreached helpers, unresolved imports and unnamed data files. */
export function audit(overrides: Overrides = new Map()) {
  const files = allFiles(overrides)
  const kinds = entries(overrides)
  const starts = [...kinds.values()].flat()
  const live = reach(starts, overrides)
  // Only the tests themselves start the second walk: a helper under `test/`
  // or `e2e/` is kept only when a test or an entry point imports it.
  const specs = files.filter((f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f))
  const withTests = reach([...starts, ...specs], overrides)
  const support = new Set(
    [...TEST_SUPPORT, ...GOES_WITH_T010].map((s) => s.file)
  )
  const codeFiles = files.filter((f) => CODE.test(f))
  const unused = codeFiles.filter(
    (f) =>
      !isTest(f) &&
      !live.seen.has(f) &&
      !(support.has(f) && withTests.seen.has(f))
  )
  const helpers = codeFiles.filter(
    (f) =>
      isTest(f) &&
      !/\.(test|spec)\./.test(f) &&
      !withTests.seen.has(f) &&
      !live.seen.has(f)
  )
  // Files read by name or glob: each must be named by a kept file.
  // This file names made-up files of its own, so it does not count.
  const keptTexts = [
    ...[...withTests.seen].filter((f) => f !== "lib/unused-files.test.ts"),
    ...CONFIGS,
    "Dockerfile",
    "package.json",
    ...walk(join(ROOT, ".github/workflows")),
    ...walk(join(ROOT, "scripts/mac")).filter((f) => f.endsWith(".sh")),
  ]
    .filter((f) => overrides.has(f) || existsSync(join(ROOT, f)))
    .map((f) => read(f, overrides))
    .join("\n")
  const globs = [
    ...keptTexts.matchAll(/["'`]\.?\/?([\w./-]*\*[\w./*-]*)["'`]/g),
  ].map(
    (m) =>
      new RegExp(
        "^" +
          m[1]
            .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
            .replace(/\*\*\/?/g, "(.+/)?")
            .replace(/\*/g, "[^/]*") +
          "$"
      )
  )
  const data = files.filter(
    (f) =>
      !CODE.test(f) &&
      !f.endsWith(".css") &&
      ["app/", "components/", "lib/", "scripts/", "tutor/"].some((d) =>
        f.startsWith(d)
      )
  )
  // A folder counts by its whole path, of two parts or more: `lib/db/migrations`, not `lib`.
  const folders = (f: string) =>
    f
      .split("/")
      .slice(0, -1)
      .map((_, i, parts) => parts.slice(0, i + 1).join("/"))
      .filter((d) => d.includes("/"))
  const assets = new Set(ASSETS.map((a) => a.file))
  const unnamed = data.filter((f) => {
    if (basename(f) === ".gitkeep" || assets.has(f)) return false
    // A snapshot is its test's: it goes when the test goes.
    const snap = /^(.*)\/__snapshots__\/(.+)\.snap$/.exec(f)
    if (snap) return !files.includes(`${snap[1]}/${snap[2]}`)
    return (
      !keptTexts.includes(f) &&
      !keptTexts.includes(basename(f)) &&
      !folders(f).some((d) => keptTexts.includes(d)) &&
      !globs.some((g) => g.test(f))
    )
  })
  return {
    kinds,
    live: live.seen,
    unused,
    helpers,
    unresolved: [...new Set([...live.unresolved, ...withTests.unresolved])],
    unnamed,
  }
}

describe("unused files (D152)", () => {
  const result = audit()

  it("leaves no file that nothing imports", () => {
    expect(result.unused).toEqual([])
    expect(result.helpers).toEqual([])
    expect(result.unresolved).toEqual([])
  })

  it("leaves no data file that no kept file names", () => {
    expect(result.unnamed).toEqual([])
  })

  it("lists each file run by path or used only by tests where its runner names it", () => {
    for (const { file, by } of [...RUN_BY_PATH, ...TEST_SUPPORT]) {
      expect(existsSync(join(ROOT, file)), file).toBe(true)
      const text = readFileSync(join(ROOT, by), "utf8")
      expect(namedIn(file, by, text), `${file} in ${by}`).toBe(true)
    }
    for (const { file } of ASSETS)
      expect(existsSync(join(ROOT, file)), file).toBe(true)
  })

  it("reaches none of the old code that waits for T010", () => {
    for (const { file, by } of GOES_WITH_T010)
      expect(reach([by], new Map()).seen.has(file), `${file} in ${by}`).toBe(
        true
      )
    expect(GOES_WITH_T010.filter((f) => result.live.has(f.file))).toEqual([])
  })

  it("does not count a runner that names the file only in a comment", () => {
    const file = "lib/upgrade/kill-child.ts"
    const by = "lib/upgrade/courses.test.ts"
    expect(namedIn(file, by, "// spawns kill-child.ts\nexport {}\n")).toBe(
      false
    )
    expect(namedIn(file, by, "/* kill-child.ts */\nexport {}\n")).toBe(false)
    expect(namedIn(file, by, 'run("kill-child.ts")\n')).toBe(true)
  })

  it("starts from the entry points of these kinds only, in these numbers", () => {
    const counts = Object.fromEntries(
      [...result.kinds].map(([k, v]) => [k, v.length])
    )
    expect(counts).toMatchInlineSnapshot(`
      {
        "by path": 10,
        "config": 11,
        "mac": 3,
        "next": 31,
        "package.json": 3,
      }
    `)
  })

  // It reads the whole repository again, which takes CI's machine close to the
  // default 5 s, and once took it past.
  it(
    "reaches the teacher and Subjects, and not a file nothing imports",
    { timeout: 30_000 },
    () => {
      expect(result.live.has("lib/teacher/claude.ts")).toBe(true)
      expect(result.live.has("app/(shell)/page.tsx")).toBe(true)
      const dead = audit(
        new Map([["lib/made-up-dead.ts", "export const dead = 1\n"]])
      )
      expect(dead.unused.filter((f) => !result.unused.includes(f))).toEqual([
        "lib/made-up-dead.ts",
      ])
      const helper = audit(new Map([["test/made-up-helper.ts", "export {}\n"]]))
      expect(helper.helpers.filter((f) => !result.helpers.includes(f))).toEqual(
        ["test/made-up-helper.ts"]
      )
      const orphan = audit(new Map([["lib/orphan.json", "{}\n"]]))
      expect(orphan.unnamed.filter((f) => !result.unnamed.includes(f))).toEqual(
        ["lib/orphan.json"]
      )
    }
  )

  it("does not count a script named only in a comment", () => {
    const pkg = read("package.json", new Map())
    const commented = audit(
      new Map([
        ["scripts/made-up.ts", "export {}\n"],
        [
          "package.json",
          pkg.replace(
            '"scripts": {',
            '"//": "scripts/made-up.ts",\n  "scripts": {'
          ),
        ],
      ])
    )
    expect(commented.unused).toContain("scripts/made-up.ts")
  })
})
