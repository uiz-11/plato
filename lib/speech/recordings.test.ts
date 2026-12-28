// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  speechDoes,
  speechEnv,
  speechGot,
  spokenDoes,
  spokenPids,
} from "@/e2e/speech"

import {
  endRecordingsOf,
  giveUp,
  hearPart,
  IDLE_MS,
  MAX_PART,
  MAX_SOUND,
  TEXT_MS,
} from "./recordings"

let dir: string
let chat: string
let n = 0

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-recordings-"))
  vi.stubEnv("PLATO_E2E_DB_PATH", join(dir, "plato.db"))
  vi.stubEnv("PLATO_SPEECH", speechEnv().PLATO_SPEECH)
  // Only the tests of the listener for a voice start one.
  vi.stubEnv("PLATO_SPOKEN", "")
  chat = `chat-${++n}`
  // Only the limits' clock: the programs are real.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
})
afterEach(() => {
  endRecordingsOf(new Set([chat]))
  vi.useRealTimers()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

const say = (
  id: string,
  number: number,
  more: { last?: boolean; sound?: Buffer; words?: string[] } = {}
) =>
  hearPart({
    chat,
    id,
    number,
    last: more.last ?? false,
    sound: more.sound ?? Buffer.alloc(100, number),
    words: () => more.words ?? [],
  })

const got = (id: string) => speechGot(chat).find((g) => g.recording === id)!
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
/** Real time passes, the limits' clock does not. */
const until = async (ok: () => boolean, ms = 5_000) => {
  for (let i = 0; i < 1000 && !ok(); i++)
    await new Promise((done) => setImmediate(done))
  const end = performance.now() + ms
  while (!ok() && performance.now() < end)
    await new Promise((done) => setImmediate(done))
  expect(ok()).toBe(true)
}
const up = async (id: string) => {
  await until(() => speechGot(chat).some((g) => g.recording === id))
  return got(id).pid
}

describe("a recording (v3.1 D20 to D23)", () => {
  it("starts with its chat's words, and two at once keep apart", async () => {
    speechDoes(chat, { text: "done" })
    await say("one", 0, { words: ["Vec", "tokio"], sound: Buffer.alloc(10, 1) })
    await say("two", 0, { words: ["nginx"], sound: Buffer.alloc(20, 2) })
    await say("one", 1, { sound: Buffer.alloc(30, 1) })
    expect(await say("two", 1, { last: true })).toEqual({
      state: "text",
      text: "done",
    })
    expect(await say("one", 2, { last: true })).toMatchObject({ state: "text" })
    expect(got("one")).toMatchObject({ words: "Vec, tokio", bytes: 140 })
    expect(got("two")).toMatchObject({ words: "nginx", bytes: 120 })
  })

  it("ends 10 s after a part that was not the last, and not before", async () => {
    await say("idle", 0)
    const pid = await up("idle")
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1)
    expect(alive(pid)).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    await until(() => !alive(pid))
    expect(await say("idle", 1)).toBeNull()
  })

  it("fails a program that says nothing 35 s after the last part", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    speechDoes(chat, { hang: true })
    const answer = say("slow", 0, { last: true })
    const pid = await up("slow")
    await vi.advanceTimersByTimeAsync(TEXT_MS - 1)
    expect(alive(pid)).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(await answer).toEqual({ state: "failed" })
    await until(() => !alive(pid))
    error.mockRestore()
  })

  it("waits for a text that takes its time", async () => {
    speechDoes(chat, { text: "late", afterMs: 200 })
    const answer = say("late", 0, { last: true })
    await up("late")
    await vi.advanceTimersByTimeAsync(IDLE_MS)
    expect(await answer).toEqual({ state: "text", text: "late" })
  })

  it.each([
    ["is given up", (id: string) => giveUp(chat, id)],
    ["has its subject deleted", () => endRecordingsOf(new Set([chat]))],
    ["gets a part out of order", (id: string) => say(id, 5)],
  ])("ends when it %s", async (_, cause) => {
    // An ended id stays refused, so each case has its own.
    const id = `ended-${chat}`
    await say(id, 0)
    const pid = await up(id)
    expect(alive(pid)).toBe(true)
    await cause(id)
    await until(() => !alive(pid))
    expect(await say(id, 1)).toBeNull()
  })

  it("answers nothing for one given up while its text is made", async () => {
    speechDoes(chat, { hang: true })
    const answer = say("gone", 0, { last: true })
    await up("gone")
    giveUp(chat, "gone")
    expect(await answer).toBeNull()
  })

  it("takes no part of another chat's recording, and another chat cannot end it", async () => {
    await say("mine", 0)
    const pid = await up("mine")
    giveUp("other", "mine")
    expect(
      await hearPart({
        chat: "other",
        id: "mine",
        number: 1,
        last: false,
        sound: Buffer.alloc(1),
        words: () => [],
      })
    ).toBeNull()
    expect(alive(pid)).toBe(true)
    expect(await say("mine", 1)).toEqual({ state: "listening" })
  })

  it("starts none for an id that was given up first, or for a later part", async () => {
    giveUp(chat, "early")
    expect(await say("early", 0)).toBeNull()
    expect(await say("middle", 3)).toBeNull()
    expect(speechGot(chat)).toEqual([])
  })

  it("ends one with more sound than 2 minutes and 5 s", async () => {
    const parts = Math.floor(MAX_SOUND / MAX_PART)
    for (let i = 0; i < parts; i++)
      expect(await say("long", i, { sound: Buffer.alloc(MAX_PART) })).toEqual({
        state: "listening",
      })
    const pid = got("long")?.pid ?? (await up("long"))
    expect(
      await say("long", parts, { sound: Buffer.alloc(MAX_PART) })
    ).toBeNull()
    await until(() => !alive(pid))
  })

  it("says in the next answer that the program is missing or failed", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    speechDoes(chat, { fail: "start" })
    await say("dies", 0, { words: ["SECRET-WORD"] })
    const pid = await up("dies")
    await until(() => !alive(pid))
    // Its end has been taken in.
    await until(() => true)
    await new Promise((done) => setImmediate(done))
    expect(await say("dies", 1)).toEqual({ state: "failed" })

    speechDoes(chat, { fail: "hearing" })
    expect(await say("hears", 0, { last: true })).toEqual({ state: "failed" })

    vi.stubEnv("PLATO_SPEECH", join(dir, "missing"))
    expect(await say("none", 0)).toEqual({ state: "failed" })

    // The log holds that it failed and the status, and no word.
    expect(error.mock.calls.join("\n")).toContain("exit status 1")
    expect(error.mock.calls.join("\n")).not.toContain("SECRET-WORD")
    error.mockRestore()
  })
})

describe("the listener for a voice (T008)", () => {
  beforeEach(() => vi.stubEnv("PLATO_SPOKEN", speechEnv().PLATO_SPOKEN))
  const second = Buffer.alloc(32_000)
  const running = () =>
    spokenPids(chat).some((pid) => {
      try {
        return process.kill(pid, 0)
      } catch {
        return false
      }
    })
  const wait = () => new Promise((ok) => setImmediate(ok))
  const until = async (what: () => boolean, ms = 5_000) => {
    const end = Date.now() + ms
    while (!what()) {
      expect(Date.now()).toBeLessThan(end)
      await wait()
    }
  }
  /** Parts until the answer is `anybody`, at most 5 s of the test's time. */
  async function answers(id: string, anybody: boolean | undefined) {
    const end = Date.now() + 5_000
    for (let number = 1; ; number++) {
      const answer = await say(id, number, { sound: Buffer.alloc(100) })
      if (answer?.state === "listening" && answer.anybody === anybody)
        return number + 1
      expect(Date.now()).toBeLessThan(end)
      for (const at = Date.now(); Date.now() < at + 20;) await wait()
    }
  }

  it("says that nobody, then that somebody was heard", async () => {
    speechDoes(chat, { text: "one" })
    spokenDoes(chat, { after: 2 })
    await say("voice-01", 0, { sound: second })
    await answers("voice-01", false)
    spokenDoes(chat, { after: 0 })
    await say("voice-02", 0, { sound: second })
    await answers("voice-02", true)
  })

  it("says nothing of it once the listener is over 2 s behind", async () => {
    speechDoes(chat, { text: "one" })
    spokenDoes(chat, { never: true, stallsAfter: 1.5 })
    await say("voice-07", 0, { sound: second })
    const next = await answers("voice-07", false)
    for (const [late, anybody] of [false, false, undefined].entries())
      expect(
        await say("voice-07", next + late, { sound: Buffer.alloc(40_000) })
      ).toStrictEqual({
        state: "listening",
        ...(anybody === false && { anybody }),
      })
  })

  it("says nothing of it when the program is missing", async () => {
    vi.stubEnv("PLATO_SPOKEN", join(dir, "missing"))
    for (let number = 0; number < 4; number++)
      expect(await say("voice-06", number, { sound: second })).toEqual({
        state: "listening",
      })
    expect(await say("voice-06", 4, { last: true })).toEqual({
      state: "text",
      text: "heard",
    })
  })

  it("says nothing of it when it hangs or fails", async () => {
    for (const [id, does] of [
      ["voice-03", { hang: true }],
      ["voice-04", { fail: "start" }],
    ] as const) {
      spokenDoes(chat, does)
      for (let number = 0; number < 4; number++)
        expect(await say(id, number, { sound: second })).toEqual({
          state: "listening",
        })
    }
  })

  it("is ended by the last part, not only when the text is made", async () => {
    const id = `voice-${chat}`
    speechDoes(chat, { hang: true })
    spokenDoes(chat, { never: true })
    await say(id, 0, { sound: second })
    await until(running)
    const text = say(id, 1, { last: true })
    await until(() => !running())
    giveUp(chat, id)
    expect(await text).toBeNull()
  })

  const ends: [string, (id: string) => unknown][] = [
    ["the last part", (id) => say(id, 1, { last: true })],
    ["the page giving up", (id) => giveUp(chat, id)],
    ["a part out of order", (id) => say(id, 7)],
    ["no part for 10 s", () => vi.advanceTimersByTimeAsync(IDLE_MS)],
    ["the chat being deleted", () => endRecordingsOf(new Set([chat]))],
  ]
  // A process starts and ends here, which a busy CI runner can take more than
  // 5 s over (#399).
  it.each(ends)("is ended by %s", { timeout: 40_000 }, async (_, end) => {
    // An ended recording's id is refused for a while: each takes its own.
    const id = `voice-${chat}`
    spokenDoes(chat, { never: true })
    await say(id, 0, { sound: second })
    await until(running, 15_000)
    await end(id)
    await until(() => !running(), 15_000)
  })
})
