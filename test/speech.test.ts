import { spawn } from "node:child_process"
import { createHash } from "node:crypto"

import { rmSync } from "node:fs"
import { dirname } from "node:path"

import { afterAll, describe, expect, it } from "vitest"

import { speechDoes, speechEnv, speechGot } from "../e2e/speech"

// The scripted speech program itself, run as Plato runs it.
function run(chat: string, recording: string, input: Buffer[]) {
  const child = spawn(speechEnv().PLATO_SPEECH, [chat, recording], {
    env: { NODE_ENV: "test", HOME: "/var/empty", PATH: "/usr/bin:/bin" },
  })
  let out = ""
  child.stdout.on("data", (d) => (out += d))
  // One that ends at once does not take its input.
  child.stdin.on("error", () => {})
  for (const part of input) child.stdin.write(part)
  child.stdin.end()
  return new Promise<{ code: number | null; out: string }>((done) =>
    child.on("close", (code) => done({ code, out }))
  )
}

// The helper made its folder for this file alone.
afterAll(() =>
  rmSync(dirname(speechEnv().PLATO_SPEECH), { recursive: true, force: true })
)

const WORDS = Buffer.from("Vec, ownership\n")

describe("the scripted speech program (D24, D25)", () => {
  it("counts the sound and not the words, however it is cut", async () => {
    const all = Buffer.concat([WORDS, Buffer.from([1, 2, 3, 4])])
    const cut = [all.subarray(0, 3), all.subarray(3, 17), all.subarray(17)]
    expect(await run("a", "r1", cut)).toEqual({
      code: 0,
      out: '{"text":"heard"}\n',
    })
    expect(speechGot("a")).toEqual([
      {
        recording: "r1",
        words: "Vec, ownership",
        bytes: 4,
        sha256: createHash("sha256")
          .update(Buffer.from([1, 2, 3, 4]))
          .digest("hex"),
        pid: expect.any(Number),
        closed: true,
      },
    ])
  })

  it("does what its chat was told", async () => {
    speechDoes("b", { text: "你好" })
    expect((await run("b", "r1", [WORDS])).out).toBe('{"text":"你好"}\n')
    speechDoes("b", { fail: "start" })
    expect(await run("b", "r2", [WORDS])).toEqual({ code: 1, out: "" })
    speechDoes("b", { fail: "hearing" })
    expect(await run("b", "r3", [WORDS])).toEqual({ code: 1, out: "" })
    expect(speechGot("b").map((g) => [g.recording, g.closed])).toEqual([
      ["r1", true],
      ["r2", false],
      ["r3", true],
    ])
  })

  it("fails without the end of the words' line", async () => {
    expect((await run("c", "r1", [Buffer.from("Vec")])).code).toBe(1)
  })
})
