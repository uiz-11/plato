import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { applyEvent } from "@/lib/builder/store"
import { createHarness, type Harness } from "@/test/runner"

import { acknowledgeNotices, claimNotices, releaseNotices } from "./notices"
import { buildEventStream } from "./stream"

// Live progress and one-time notices across tabs (tasks T007; spec FR-014,
// FR-016, SC-004; plan: Live progress and notices).

let h: Harness
beforeEach(() => {
  h = createHarness()
})
afterEach(() => h.close())

// Before both the harness clock and the wall clock the stream claims with.
const BOOT = Math.min(Date.now(), Date.parse("2026-12-01T09:00:00Z")) - 60_000
const at = () => h.clock.t

/** A paused build with its notice waiting. */
function pausedBuild() {
  const a = h.submit("leap-years")
  applyEvent(h.db, a.buildId, { type: "pause", reason: "access_lost" }, at())
  return a
}

describe("notices", () => {
  it("are recorded with the state change and wait for the shell", () => {
    const a = pausedBuild()
    const [n] = claimNotices(h.db, "tab-1", at(), BOOT)
    expect(n).toMatchObject({
      buildId: a.buildId,
      kind: "paused",
      pauseReason: "access_lost",
      request: "Teach me about leap-years",
      message:
        "The build paused: ChatGPT access is not available at Key questions",
    })
  })

  it("are shown once across tabs", () => {
    pausedBuild()
    const [n] = claimNotices(h.db, "tab-1", at(), BOOT)
    // A second tab does not get the notice the first is showing.
    expect(claimNotices(h.db, "tab-2", at(), BOOT)).toEqual([])
    acknowledgeNotices(h.db, [n.id], at())
    releaseNotices(h.db, "tab-1")
    expect(claimNotices(h.db, "tab-2", at(), BOOT)).toEqual([])
    expect(claimNotices(h.db, "tab-3", at(), BOOT)).toEqual([])
  })

  it("wait for the next visit when a tab closes before showing them", () => {
    pausedBuild()
    const [n] = claimNotices(h.db, "tab-1", at(), BOOT)
    releaseNotices(h.db, "tab-1")
    expect(claimNotices(h.db, "tab-2", at(), BOOT).map((x) => x.id)).toEqual([
      n.id,
    ])
  })

  it("held by a stream of an earlier process are sent again", () => {
    pausedBuild()
    const [n] = claimNotices(h.db, "old-tab", at(), BOOT)
    expect(claimNotices(h.db, "tab", at(), at() + 1).map((x) => x.id)).toEqual([
      n.id,
    ])
  })

  it("for a pause that has cleared are never shown", () => {
    const a = pausedBuild()
    applyEvent(h.db, a.buildId, { type: "resume" }, at())
    expect(claimNotices(h.db, "tab", at(), BOOT)).toEqual([])
    expect(claimNotices(h.db, "tab-2", at(), BOOT)).toEqual([])
  })

  it("replace the build's earlier unshown notice", () => {
    const a = pausedBuild()
    applyEvent(h.db, a.buildId, { type: "pause", reason: "usage_limit" }, at())
    expect(
      claimNotices(h.db, "tab", at(), BOOT).map((n) => n.pauseReason)
    ).toEqual(["usage_limit"])
  })
})

/** Reads SSE events from a stream until `count` arrive. */
async function readEvents(
  stream: ReadableStream<Uint8Array>,
  count: number
): Promise<{ event: string; data: unknown }[]> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  const out: { event: string; data: unknown }[] = []
  let buf = ""
  while (out.length < count) {
    const { value, done } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i)
      buf = buf.slice(i + 2)
      const event = /^event: (.*)$/m.exec(chunk)?.[1]
      const data = /^data: (.*)$/m.exec(chunk)?.[1]
      if (event && data) out.push({ event, data: JSON.parse(data) })
    }
  }
  reader.releaseLock()
  return out
}

describe("the event stream", () => {
  function open(opts: { buildId?: string; notices?: boolean } = {}) {
    const abort = new AbortController()
    const stream = buildEventStream({
      db: h.db,
      now: at,
      bootAt: BOOT,
      signal: abort.signal,
      pollMs: 10,
      ...opts,
    })
    return { stream, abort }
  }

  it("sends the builds, the build page's detail and notices on connect", async () => {
    const a = pausedBuild()
    const { stream, abort } = open({ buildId: a.buildId })
    const events = await readEvents(stream, 3)
    abort.abort()
    expect(events.map((e) => e.event)).toEqual(["builds", "build", "notice"])
    const [builds, detail] = events.map((e) => e.data) as [
      { builds: { id: string; state: string; pauseReason: string }[] },
      { stages: { stage: string }[]; activity: { message: string }[] },
    ]
    expect(builds.builds).toMatchObject([
      { id: a.buildId, state: "paused", pauseReason: "access_lost" },
    ])
    expect(detail.stages).toHaveLength(6)
    expect(detail.activity.map((x) => x.message)).toEqual([
      "Queued",
      "Paused: ChatGPT access is not available",
    ])
  })

  it("sends changes as they happen, with only the new activity", async () => {
    const a = h.submit("leap-years")
    const { stream, abort } = open({ buildId: a.buildId, notices: false })
    const first = await readEvents(stream, 2)
    expect(first.map((e) => e.event)).toEqual(["builds", "build"])
    applyEvent(h.db, a.buildId, { type: "start" }, at())
    const next = await readEvents(stream, 2)
    abort.abort()
    expect(next.map((e) => e.event)).toEqual(["builds", "build"])
    expect(
      (next[1].data as { activity: { message: string }[] }).activity.map(
        (x) => x.message
      )
    ).toEqual(["Started Key questions"])
  })

  it("leaves notices for the next visit when a tab defers them or closes", async () => {
    pausedBuild()
    // The player's tab defers notices (SC-004).
    const deferring = open({ notices: false })
    expect((await readEvents(deferring.stream, 1))[0].event).toBe("builds")
    deferring.abort.abort()
    // A shell tab gets it, then closes before acknowledging it.
    const shell = open()
    expect((await readEvents(shell.stream, 2))[1].event).toBe("notice")
    shell.abort.abort()
    // The next tab gets it again; once acknowledged, nobody does.
    const next = open()
    const [, notice] = await readEvents(next.stream, 2)
    next.abort.abort()
    expect(notice.event).toBe("notice")
    acknowledgeNotices(h.db, [(notice.data as { id: number }).id], at())
    expect(claimNotices(h.db, "later", at(), BOOT)).toEqual([])
  })
})
