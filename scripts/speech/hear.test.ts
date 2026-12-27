import { execFileSync, spawnSync } from "node:child_process"
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, beforeAll, describe, expect, it } from "vitest"

// hear.swift (v3.1 T001). Both parts need a Mac, so CI leaves them out: the
// text rules need Swift, and the program needs what `npm run mac:speech` puts
// in the folder PLATO_SPEECH_BUILT names.

const swift =
  process.platform === "darwin" &&
  spawnSync("xcrun", ["--find", "swiftc"]).status === 0

describe.skipIf(!swift)("the text rules of hear.swift", () => {
  let dir: string
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "plato-hear-"))
    const source = readFileSync("scripts/speech/hear.swift", "utf8")
    const part = source
      .split("// Text only, from here to the next mark")[1]
      .split("// End of the text part.")[0]
    writeFileSync(
      join(dir, "main.swift"),
      `import Foundation
let fixedLine = ${/^let fixedLine = (.*)$/m.exec(source)![1]}
//${part}
let asked = try JSONSerialization.jsonObject(
  with: FileHandle.standardInput.readDataToEndOfFile()) as! [String]
let answers: [[String: Any]] = asked.map {
  ["text": punctuated(simplified($0)), "own": couldBeItsOwn(bare($0))]
}
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: answers))
`
    )
    execFileSync("xcrun", [
      "swiftc",
      join(dir, "main.swift"),
      "-o",
      join(dir, "text"),
    ])
  }, 120_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const answers = (asked: string[]) =>
    JSON.parse(
      execFileSync(join(dir, "text"), {
        input: JSON.stringify(asked),
        encoding: "utf8",
      })
    ) as { text: string; own: boolean }[]
  const texts = (asked: string[]) => answers(asked).map((a) => a.text)

  it("leaves what is simplified already, English and code", () => {
    const same = [
      "瞭望塔上的慰藉很显著。",
      "编著者说乾隆在俱乐部摔跤，扭转乾坤。",
      "Call `useState(a, b)`; why?",
      "看著",
    ]
    expect(texts(same)).toEqual(same)
  })

  it("turns traditional characters into simplified ones", () => {
    expect(texts(["瞭解一下藉口", "這個變數於是後來夥伴摺疊這麽"])).toEqual([
      "了解一下借口",
      "这个变数于是后来伙伴折叠这么",
    ])
    expect(texts(["把餅乾弄乾淨，乾脆一點"])).toEqual([
      "把饼干弄干净，干脆一点",
    ])
  })

  it("makes a mark full-width beside a Chinese character only", () => {
    expect(
      texts([
        "对,是吗?好!注意:先这样;再那样",
        "nginx, Traefik,第一次",
        "Traefik , 第一次",
        "好, OK",
        "真的?!",
        "我用 Vec, 然后 a ? b : c 呢?",
        "Is it 1,5? f(x): y; 3:15",
      ])
    ).toEqual([
      "对，是吗？好！注意：先这样；再那样",
      "nginx, Traefik，第一次",
      "Traefik，第一次",
      "好，OK",
      "真的？！",
      "我用 Vec，然后 a ? b : c 呢？",
      "Is it 1,5? f(x): y; 3:15",
    ])
  })

  it("takes a part of the fixed line, `you` and `thank you` for the model's own", () => {
    const own = [
      "Okay, let's go on.",
      "Let’s go",
      "好，我们继续。",
      "继续",
      "On.",
      "you",
      "Thank you.",
    ]
    const not = [
      "对",
      "好的",
      "let's go home",
      "you know",
      "thanks",
      "我们走",
      "好，我们继续。Okay, let's go on. Now",
    ]
    expect(answers(own).map((a) => a.own)).toEqual(own.map(() => true))
    expect(answers(not).map((a) => a.own)).toEqual(not.map(() => false))
  })
})

const built = process.env.PLATO_SPEECH_BUILT

describe.skipIf(!built)("the built program", () => {
  const speech = () => join(built!, "speech")
  const found = (start: string) =>
    join(
      speech(),
      readdirSync(speech()).find((f) => f.startsWith(start))!
    )
  const reports = () =>
    readdirSync(join(homedir(), "Library/Logs/DiagnosticReports")).filter((f) =>
      f.startsWith("hear-")
    )
  const run = (input: Buffer, model = found("model-")) =>
    spawnSync(join(found("hear-"), "hear"), [model, "--warm"], {
      input,
      encoding: "utf8",
    })

  it("ends with its own status, and leaves no crash report", async () => {
    const before = reports()
    const second = Buffer.alloc(32000)
    const heard = run(Buffer.concat([Buffer.from("\n"), second]))
    expect([heard.status, heard.signal]).toEqual([0, null])
    expect(Object.keys(JSON.parse(heard.stdout))).toEqual(["text"])
    // Input that ends before the words' line does, with the model loaded.
    const cut = run(Buffer.from("words"))
    expect([cut.status, cut.signal, cut.stdout]).toEqual([1, null, ""])
    const none = run(second, "/nowhere")
    expect([none.status, none.signal, none.stdout]).toEqual([2, null, ""])
    // The system writes a report a few seconds after the program has ended.
    await new Promise((r) => setTimeout(r, 10_000))
    expect(reports()).toEqual(before)
  }, 60_000)
})
