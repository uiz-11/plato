import { readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import { liveFiles } from "@/test/live-graph"
import { serverMessageReads, type Read } from "@/test/server-messages"

// v2.1 T002, D30: the server's own messages (the JSON `error` of app/api, the
// text a server action throws) are English and are not in the list, so the
// pages must not show them. No live file of app/ and components/ reads `error`
// or `message` from anything, or shows what a `catch` caught, except these.

const ROOT = join(import.meta.dirname, "..")
const inScope = (f: string) =>
  /^(app|components)\//.test(f) &&
  !/^app\/(api|test)\//.test(f) &&
  /\.tsx?$/.test(f) &&
  !/\.test\./.test(f)

/** Each listed whole: the file, what is read, and why it shows no server message. */
const EXCEPTIONS: { file: string; text: string; why: string }[] = [
  {
    file: "app/unlock/unlock-form.tsx",
    text: "state.error",
    why: "the form's own state: the action answers with a key of the list, never a server message",
  },
  {
    file: "app/actions/settings.ts",
    text: "e",
    why: "the check's catch turns an error into a result kind, or throws it again; it is never shown",
  },
]

const known = (r: Read) =>
  EXCEPTIONS.some((e) => e.file === r.file && e.text === r.text)

function reads(overrides?: Map<string, string>): Read[] {
  const out: Read[] = []
  for (const [file, text] of liveFiles(ROOT, overrides, false).files)
    if (inScope(file)) out.push(...serverMessageReads(file, text))
  return out
}
const where = (rs: Read[]) =>
  rs.map((r) => `${r.file}:${r.line} ${r.how}: ${r.text}`)

const changed = (file: string, from: string, to: string) => {
  const text = readFileSync(join(ROOT, file), "utf8")
  expect(text, file).toContain(from)
  return new Map([[file, text.replace(from, to)]])
}
const fed = (name: string, code: string) =>
  serverMessageReads(`${name}.tsx`, code).map((r) => r.how)

describe("no server message is shown", () => {
  it("reads the live files of the app, and finds only the exceptions", () => {
    const all = reads()
    // Floors, at 90% of what the exceptions made when written: 6 reads.
    expect(all.length).toBeGreaterThanOrEqual(5)
    expect(where(all.filter((r) => !known(r)))).toEqual([])
  })

  it("lists only exceptions that still match, each with a reason", () => {
    const all = reads()
    for (const e of EXCEPTIONS) {
      expect(e.why.length, e.text).toBeGreaterThan(20)
      expect(
        all.filter((r) => r.file === e.file && r.text === e.text).length,
        `${e.file} ${e.text}`
      ).toBeGreaterThanOrEqual(1)
    }
  })

  it("catches a property access, a bracket access, a destructuring, a catch's value", () => {
    expect(fed("a", "const m = j.error")).toEqual(["a property access"])
    expect(fed("a", "const m = r?.message")).toEqual(["a property access"])
    expect(fed("a", 'const m = j["error"]')).toEqual(["a bracket access"])
    expect(fed("a", "const { error } = await res.json()")).toEqual([
      "a destructuring",
    ])
    expect(fed("a", "let message; ({ message } = r)")).toEqual([
      "a destructuring assignment",
    ])
    expect(fed("a", "try {} catch (e) { toast.error(e.message) }")).toEqual([
      "a caught value that is shown",
      "a property access",
    ])
    expect(fed("a", "try {} catch (e) { show(String(e)) }")).toEqual([
      "a caught value that is shown",
    ])
    expect(fed("a", "try {} catch (e) { show(`${e}`) }")).toEqual([
      "a caught value that is shown",
    ])
  })

  it("lets pass a catch that only rethrows or logs, a toast, a state tuple and Error's argument", () => {
    expect(
      fed(
        "a",
        "try {} catch (err) { unstable_rethrow(err); console.warn(err) }"
      )
    ).toEqual([])
    expect(fed("a", 'toast.error("x")')).toEqual([])
    expect(fed("a", "const [message, setMessage] = useState(null)")).toEqual([])
    expect(fed("a", 'throw new Error("No such lesson")')).toEqual([])
  })

  it("is red when a real file shows a server message", () => {
    const shown = reads(
      changed(
        "components/plato/chatgpt/use-connect.ts",
        "unstable_rethrow(err)\n        toast.error(",
        "unstable_rethrow(err)\n        toast.error(String(err) + "
      )
    )
    expect(where(shown.filter((r) => !known(r)))).toEqual([
      expect.stringContaining("components/plato/chatgpt/use-connect.ts:"),
    ])
  })

  it("is red when an exception does not match", () => {
    const text = readFileSync(join(ROOT, "app/unlock/unlock-form.tsx"), "utf8")
    const all = serverMessageReads(
      "app/unlock/unlock-form.tsx",
      text.replaceAll("state.error", "state.problem")
    )
    expect(all.filter((r) => known(r))).toEqual([])
  })
})
