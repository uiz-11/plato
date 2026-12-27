import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { RATE } from "./microphone"
import { TEXT_MS, Voice, type VoiceDeps } from "./voice"

// The page's part of a recording, with a server and a microphone of the
// test's own (v3.1 plan: The page; D20, D21, D23, D43, D44).

type Answer = { status?: number; body: unknown } | "never" | "broken"

const MARK = "plato.v3.voice.chat-1"

let calls: { method: string; query: string; bytes: number }[]
/** What each method answers: the last one again and again. */
let answers: Record<string, Answer[]>
let hear: (samples: number) => void
let take: () => void
let closed: number
let storage: Map<string, string>
let deps: { [K in keyof VoiceDeps]: ReturnType<typeof vi.fn> & VoiceDeps[K] }
let voice: Voice

const listening = { body: { state: "listening" } }

beforeEach(() => {
  vi.useFakeTimers()
  calls = []
  closed = 0
  storage = new Map()
  answers = { GET: [{ body: { ready: true } }], POST: [listening] }
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  })
  vi.stubGlobal(
    "fetch",
    vi.fn((address: string, init: RequestInit) => {
      const method = init.method ?? "GET"
      const [path, query = ""] = address.split("?")
      expect(path).toBe("/api/chat/chat-1/voice")
      calls.push({
        method,
        query,
        bytes: (init.body as Int16Array | undefined)?.byteLength ?? 0,
      })
      const list = answers[method] ?? [{ body: { state: "ended" } }]
      const answer = list.length > 1 ? list.shift()! : list[0]
      if (answer === "broken") return Promise.reject(new TypeError("no"))
      if (answer === "never")
        return new Promise((_, fail) =>
          init.signal!.addEventListener("abort", () => fail(new Error("abort")))
        )
      return Promise.resolve(
        new Response(JSON.stringify(answer.body), {
          status: answer.status ?? 200,
        })
      )
    })
  )
  deps = {
    openMicrophone: vi.fn(async () => ({
      start(onSound: (s: Int16Array) => void, onTaken: () => void) {
        hear = (n) => onSound(new Int16Array(n).fill(7))
        take = onTaken
      },
      close: () => void closed++,
    })),
    gone: vi.fn(
      async (res: Response) =>
        res.status === 404 && (await res.json()).error === "No such chat"
    ),
    whenTyped: vi.fn(async () => {}),
    insert: vi.fn(),
    onDeleted: vi.fn(),
    onLost: vi.fn(),
    keepScreenOn: vi.fn(),
    oldApp: vi.fn(() => false),
  } as never
  voice = new Voice("chat-1")
  voice.connect(deps)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const settle = () => vi.advanceTimersByTimeAsync(0)
const phase = () => voice.get().phase
const reason = () => voice.get().reason
const posts = () => calls.filter((c) => c.method === "POST")
const deletes = () => calls.filter((c) => c.method === "DELETE")
/** Whatever ended it: the microphone is given back and the phone may lock. */
const over = () => {
  expect(phase()).toBe("off")
  expect(closed).toBeGreaterThan(0)
  expect(deps.keepScreenOn).toHaveBeenLastCalledWith(false)
}

async function listen() {
  voice.press()
  await settle()
  hear(100)
  expect(phase()).toBe("listening")
}

describe("a recording", () => {
  it("sends every sample once and in order, and puts the text in the box", async () => {
    await listen()
    for (let i = 0; i < 25; i++) {
      hear(RATE / 10)
      await settle()
    }
    answers.POST = [{ body: { state: "text", text: "你好" } }]
    voice.press()
    expect(phase()).toBe("making")
    await settle()
    expect(deps.insert.mock.calls).toEqual([["你好"]])
    expect(posts().reduce((n, c) => n + c.bytes, 0)).toBe(
      (100 + 2.5 * RATE) * 2
    )
    const id = /^recording=([\w-]{8,64})&/.exec(posts()[0].query)![1]
    expect(posts().map((c) => c.query)).toEqual([
      `recording=${id}&part=0`,
      `recording=${id}&part=1`,
      `recording=${id}&part=2&last=1`,
    ])
    expect(reason()).toBeNull()
    expect(storage.has(MARK)).toBe(false)
    over()
  })

  it("sends one part at a time, and what has gathered in requests of 256 KiB", async () => {
    await listen()
    let go: (res: Response) => void = () => {}
    vi.mocked(fetch).mockImplementationOnce((address, init) => {
      calls.push({
        method: "POST",
        query: String(address).split("?")[1],
        bytes: (init!.body as Int16Array).byteLength,
      })
      return new Promise((ok) => (go = ok))
    })
    hear(RATE)
    hear(RATE * 10)
    await settle()
    expect(posts()).toHaveLength(1)
    go(Response.json({ state: "listening" }))
    await settle()
    expect(posts().map((c) => c.bytes)).toEqual([
      (RATE + 100) * 2,
      256 * 1024,
      RATE * 20 - 256 * 1024,
    ])
  })

  it("marks as the last only the request that ends the sound", async () => {
    await listen()
    let go: (res: Response) => void = () => {}
    vi.mocked(fetch).mockImplementationOnce(
      () => new Promise((ok) => (go = ok))
    )
    hear(RATE)
    hear(RATE * 10)
    voice.press()
    answers.POST = [
      { body: { state: "listening" } },
      { body: { state: "text", text: "all" } },
    ]
    go(Response.json({ state: "listening" }))
    await settle()
    expect(posts().map((c) => c.query.replace(/^[^&]*&/, ""))).toEqual([
      "part=1",
      "part=2&last=1",
    ])
    expect(deps.insert.mock.calls).toEqual([["all"]])
  })

  it("counts seconds of sound, and stops at 2 minutes of it", async () => {
    await listen()
    hear(RATE - 101)
    expect(voice.get().seconds).toBe(0)
    hear(1)
    expect(voice.get().seconds).toBe(1)
    hear(RATE * 118)
    expect(voice.get()).toMatchObject({ phase: "listening", seconds: 119 })
    hear(RATE)
    expect(phase()).toBe("making")
    expect(closed).toBe(1)
  })

  it("a microphone that is taken away counts as the second tap", async () => {
    await listen()
    answers.POST = [{ body: { state: "text", text: "so far" } }]
    take()
    await settle()
    expect(deps.insert).toHaveBeenCalledWith("so far")
    over()
  })

  it("keeps the screen on from the tap", async () => {
    voice.press()
    expect(deps.keepScreenOn.mock.calls).toEqual([[true]])
    await settle()
  })
})

describe("a press that starts nothing", () => {
  it("while it asks and while the text is made", async () => {
    voice.press()
    voice.press()
    await settle()
    voice.press()
    await settle()
    expect(deps.openMicrophone).toHaveBeenCalledTimes(1)
    hear(100)
    answers.POST = ["never"]
    voice.press()
    voice.press()
    await settle()
    expect(posts()).toHaveLength(1)
    expect(phase()).toBe("making")
  })

  it("with an app of before this release", async () => {
    deps.oldApp.mockReturnValue(true)
    voice.press()
    await settle()
    expect(reason()).toBe("unavailable")
    expect(calls).toEqual([])
    expect(deps.openMicrophone).not.toHaveBeenCalled()
  })

  it("without a model", async () => {
    answers.GET = [{ body: { ready: false } }]
    voice.press()
    await settle()
    expect(reason()).toBe("unavailable")
    expect(deps.openMicrophone).not.toHaveBeenCalled()
  })

  it.each([
    ["NotAllowedError", "blocked"],
    ["NotFoundError", "noMicrophone"],
    ["NotReadableError", "unavailable"],
  ])("when the browser says %s", async (name, why) => {
    deps.openMicrophone.mockRejectedValue(new DOMException("", name))
    voice.press()
    await settle()
    expect(reason()).toBe(why)
    expect(phase()).toBe("off")
    expect(posts()).toEqual([])
    expect(deletes()).toEqual([])
  })

  it("when it is allowed after the learner left", async () => {
    let allow = () => {}
    const real =
      deps.openMicrophone.getMockImplementation() as VoiceDeps["openMicrophone"]
    deps.openMicrophone.mockImplementation(async () => {
      await new Promise<void>((ok) => (allow = ok))
      return real()
    })
    voice.press()
    await settle()
    voice.leave()
    allow()
    await settle()
    over()
    voice.back()
    expect(reason()).toBeNull()
  })

  it("when no sound comes for 5 s", async () => {
    voice.press()
    await vi.advanceTimersByTimeAsync(4_900)
    expect(phase()).toBe("asking")
    await vi.advanceTimersByTimeAsync(200)
    expect(reason()).toBe("unavailable")
    over()
  })
})

describe("nobody heard (T008)", () => {
  const silent = () => voice.get().silent
  const nobody = { body: { state: "listening", anybody: false } }
  const seconds = async (n: number) => {
    for (let i = 0; i < n; i++) {
      hear(RATE)
      await settle()
    }
  }

  it("is said from 5 s of sound that was sent, until somebody is heard", async () => {
    answers.POST = [nobody]
    await listen()
    await seconds(4)
    expect(silent()).toBe(false)
    await seconds(1)
    expect(silent()).toBe(true)
    answers.POST = [{ body: { state: "listening", anybody: true } }]
    await seconds(1)
    expect(silent()).toBe(false)
  })

  it("goes when an answer no longer knows", async () => {
    answers.POST = [nobody]
    await listen()
    await seconds(5)
    expect(silent()).toBe(true)
    answers.POST = [listening]
    await seconds(1)
    expect(silent()).toBe(false)
  })

  it("is not brought by an answer that comes after listening stopped", async () => {
    answers.POST = [nobody]
    await listen()
    await seconds(4)
    hear(RATE)
    voice.press()
    expect(phase()).toBe("making")
    answers.POST = [{ body: { state: "text", text: "One." } }]
    const seen: boolean[] = []
    voice.subscribe(() => seen.push(silent()))
    await settle()
    expect(phase()).toBe("off")
    expect(seen).not.toContain(true)
  })

  it.each([
    ["a failure", [{ body: { state: "failed" } }]],
    ["a Plato that cannot be reached", ["broken" as const]],
  ])("goes at %s", async (_, after) => {
    answers.POST = [nobody]
    await listen()
    await seconds(6)
    expect(silent()).toBe(true)
    answers.POST = after
    await seconds(1)
    expect(phase()).toBe("off")
    expect(silent()).toBe(false)
  })

  it("goes when the learner leaves", async () => {
    answers.POST = [nobody]
    await listen()
    await seconds(6)
    voice.leave()
    expect(silent()).toBe(false)
  })

  it("goes at 2 minutes", async () => {
    answers.POST = [nobody]
    await listen()
    await seconds(6)
    expect(silent()).toBe(true)
    hear(RATE * 120)
    expect(phase()).toBe("making")
    expect(silent()).toBe(false)
  })
})

describe("what ends it", () => {
  it.each([
    ["nothing was heard", { body: { state: "nothing" } }, "nothing"],
    ["the program fails", { body: { state: "failed" } }, "unavailable"],
    [
      "Plato does not know it",
      { status: 404, body: { error: "No such recording" } },
      "interrupted",
    ],
    [
      "Plato refuses the part",
      { status: 400, body: { error: "Bad part" } },
      "unavailable",
    ],
    ["an answer is none it knows", { body: {} }, "unavailable"],
  ])("%s", async (_, answer, why) => {
    await listen()
    answers.POST = [answer]
    voice.press()
    await settle()
    expect(reason()).toBe(why)
    expect(deps.insert).not.toHaveBeenCalled()
    expect(storage.has(MARK)).toBe(false)
    over()
  })

  it("a program that fails is told before the second tap", async () => {
    await listen()
    answers.POST = [{ body: { state: "failed" } }]
    hear(RATE)
    await settle()
    expect(reason()).toBe("unavailable")
    over()
  })

  it("no text 30 s after listening stopped", async () => {
    await listen()
    answers.POST = ["never"]
    voice.press()
    await vi.advanceTimersByTimeAsync(TEXT_MS - 1)
    expect(phase()).toBe("making")
    await vi.advanceTimersByTimeAsync(1)
    expect(reason()).toBe("unavailable")
    expect(deletes()).toHaveLength(1)
    expect(deps.onLost).not.toHaveBeenCalled()
    over()
  })

  it("a word that is not finished in those 30 s: no text comes later", async () => {
    let typed = () => {}
    deps.whenTyped.mockReturnValue(new Promise<void>((ok) => (typed = ok)))
    await listen()
    answers.POST = [{ body: { state: "text", text: "late" } }]
    voice.press()
    await vi.advanceTimersByTimeAsync(TEXT_MS)
    expect(reason()).toBe("unavailable")
    typed()
    await settle()
    expect(deps.insert).not.toHaveBeenCalled()
  })

  it("a part with no answer after 5 s, but not the last one", async () => {
    await listen()
    answers.POST = ["never"]
    hear(RATE)
    await vi.advanceTimersByTimeAsync(4_900)
    expect(phase()).toBe("listening")
    await vi.advanceTimersByTimeAsync(200)
    expect(deps.onLost).toHaveBeenCalledTimes(1)
    over()
    // Plato is back: said once.
    voice.back()
    expect(reason()).toBe("interrupted")
    voice.changed()
    voice.back()
    expect(reason()).toBeNull()
  })

  it.each([["broken" as const], [{ status: 503, body: {} }]])(
    "Plato cannot be reached: %j",
    async (answer) => {
      await listen()
      answers.POST = [answer]
      voice.press()
      await settle()
      expect(deps.onLost).toHaveBeenCalledTimes(1)
      expect(reason()).toBeNull()
      expect(storage.has(MARK)).toBe(true)
      over()
    }
  )

  it("the passcode has run out: said when the learner is back", async () => {
    await listen()
    answers.POST = [{ status: 401, body: { error: "Unlock Plato first" } }]
    voice.press()
    await settle()
    expect(deps.gone).toHaveBeenCalled()
    expect(deps.onDeleted).not.toHaveBeenCalled()
    expect(storage.has(MARK)).toBe(true)
    over()
  })

  it("the subject is deleted", async () => {
    await listen()
    answers.POST = [{ status: 404, body: { error: "No such chat" } }]
    hear(RATE)
    await settle()
    expect(deps.onDeleted).toHaveBeenCalledTimes(1)
    expect(storage.has(MARK)).toBe(false)
    over()
  })

  it.each([["listening"], ["making"]])(
    "the learner leaves while %s",
    async (when) => {
      await listen()
      hear(RATE)
      await settle()
      if (when === "making") {
        answers.POST = ["never"]
        voice.press()
        await settle()
      }
      voice.leave()
      over()
      const id = /recording=([\w-]+)/.exec(posts()[0].query)![1]
      expect(deletes()).toEqual([
        { method: "DELETE", query: `recording=${id}`, bytes: 0 },
      ])
      // A page loaded anew finds the mark, and removes it.
      const next = new Voice("chat-1")
      next.connect(deps)
      next.back()
      expect(next.get().reason).toBe("interrupted")
      expect(storage.has(MARK)).toBe(false)
    }
  )

  it("nothing is said of a recording that is still under way", async () => {
    await listen()
    voice.back()
    expect(phase()).toBe("listening")
    expect(reason()).toBeNull()
    expect(storage.has(MARK)).toBe(true)
  })
})
