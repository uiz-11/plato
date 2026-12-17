import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"

const root = fileURLToPath(new URL("../..", import.meta.url))

/** Characters an iPhone may draw as colour emoji, such as ↗: use an icon. */
const emoji = /\p{Extended_Pictographic}/u

/** Each line of the app's own source that holds one, as `file:line: text`. */
function linesWithEmoji(files: { path: string; text: string }[]) {
  return files.flatMap(({ path, text }) =>
    text
      .split("\n")
      .flatMap((line, i) =>
        emoji.test(line) ? [`${path}:${i + 1}: ${line.trim()}`] : []
      )
  )
}

const source = ["app", "components", "lib"].flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => join(dir, f))
    .map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }))
)

it("shows no character that a phone draws as an emoji", () => {
  for (const dir of ["app", "components", "lib"]) {
    expect(source.some((f) => f.path.startsWith(dir))).toBe(true)
  }
  expect(linesWithEmoji(source)).toEqual([])
})

it("finds an emoji, and leaves the marks Plato uses", () => {
  const of = (text: string) => linesWithEmoji([{ path: "a.tsx", text }])
  expect(of("one\nManage usage ↗")).toEqual(["a.tsx:2: Manage usage ↗"])
  expect(of("✓ ✗ ○ ●")).toEqual([])
})
