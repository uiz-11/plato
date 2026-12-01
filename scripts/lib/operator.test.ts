import { execFileSync, spawn } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { and, eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createBuild, loadBuild } from "@/lib/builder/store"
import { Workspace } from "@/lib/builder/workspace"
import { applyIfAllowed } from "@/lib/builds/drive"
import { FakeChatGPT } from "@/lib/chatgpt/fake"
import { clearJwksCache } from "@/lib/chatgpt/id-token"
import { clearDiscoveryCache } from "@/lib/chatgpt/oauth"
import { readPublished } from "@/lib/content/load"
import { validateCourse } from "@/lib/content/validate"
import type { Db } from "@/lib/db/client"
import { build, buildStep, courseRequest } from "@/lib/db/schema"

import { FixtureModel, fixturePage, loadFixture } from "./builder-fixture"
import { checkContent, gitTree, workTree } from "./content-check"
import {
  connectOperator,
  contentCourseIds,
  lockHolder,
  openOperatorDb,
  operatorConnection,
  operatorDisplayCheck,
  operatorPaths,
  operatorPublisher,
  prepareBuild,
  runOperatorBuild,
  stopOperatorWork,
  takeLock,
  type OperatorPaths,
} from "./operator"

// The operator's builds (tasks T011; spec FR-017, FR-019, FR-021–FR-022):
// the shared builder on the operator's own database, resumable, printing
// its activity, and publishing through `course:publish` into `content/`.

const REQUEST = {
  id: "6f1c2a9e-3b4d-4e5f-8a7b-9c0d1e2f3a4b",
  text: "Teach me: why do we have leap years?",
  createdAt: "2026-11-30T09:00:00.000Z",
}

let dir: string
let repo: string
let content: string
let paths: OperatorPaths
let db: Db
let clock: number
const now = () => ++clock

/** A git repository whose `content/` has empty manifests, as on main. */
function contentRepo(): string {
  const r = join(dir, "repo")
  mkdirSync(join(r, "content", "courses"), { recursive: true })
  writeFileSync(join(r, "content", "published.json"), '{ "courses": [] }\n')
  writeFileSync(join(r, "content", "not-built.json"), "[]\n")
  writeFileSync(join(r, "content", "courses", ".gitkeep"), "")
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: r, stdio: "pipe" })
  git("init", "-q", "-b", "main")
  git("add", ".")
  git(
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.test",
    "commit",
    "-q",
    "-m",
    "base"
  )
  return r
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-operator-"))
  repo = contentRepo()
  content = join(repo, "content")
  paths = operatorPaths(join(dir, "pipeline"))
  db = openOperatorDb(paths.db)
  clock = Date.parse("2026-11-30T12:00:00Z")
})

afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

const noConnection = {
  activeRegistrationId: () => null,
  clearUsageLimit: vi.fn(),
}

function prepare(
  conn: Parameters<typeof prepareBuild>[1] = noConnection,
  unusable: Parameters<typeof prepareBuild>[2]["unusable"] = () => null
) {
  return prepareBuild(db, conn, {
    request: REQUEST,
    contentRoot: content,
    now,
    fixture: true,
    unusable,
  })
}

/** Runs the prepared build on the fixture model, collecting its output. */
async function run(
  buildId: string,
  opts: {
    approveRepeat?: boolean
    resumed?: boolean
    /** Ctrl-C during this model request. */
    stopAt?: number
    /** Sees each request and may change its answer. */
    tap?: (
      task: string,
      req: Parameters<FixtureModel["respond"]>[1],
      res: Awaited<ReturnType<FixtureModel["respond"]>>
    ) => Awaited<ReturnType<FixtureModel["respond"]>>
  } = {}
) {
  const lines: string[] = []
  const stop = new AbortController()
  const models: FixtureModel[] = []
  let requests = 0
  const snap = await runOperatorBuild({
    db,
    buildId,
    request: REQUEST,
    model: () => {
      const m = new FixtureModel(
        loadFixture("leap-years"),
        new Workspace(join(paths.builds, buildId)),
        REQUEST.id,
        {}
      )
      models.push(m)
      return {
        webSearch: m.webSearch,
        respond: (...args: Parameters<FixtureModel["respond"]>) => {
          if (++requests === opts.stopAt) {
            stop.abort()
            throw new DOMException("Stopped", "AbortError")
          }
          const res = m.respond(...args)
          const tap = opts.tap
          return tap ? res.then((r) => tap(args[0], args[1], r)) : res
        },
      }
    },
    workspaces: paths.builds,
    now,
    publish: operatorPublisher({
      contentRoot: content,
      staging: paths.staging,
      now,
    }),
    takenIds: () => contentCourseIds(content),
    displayCheck: async () => ({ failures: [] }),
    fetchPage: async (url) => fixturePage(url),
    approveRepeat: opts.approveRepeat ?? false,
    resumed: opts.resumed,
    unusable: () => null,
    signal: stop.signal,
    out: (line) => lines.push(line),
    log: { error: () => {} },
    printMs: 1,
  })
  return { snap, lines }
}

describe("an operator build", () => {
  it("passes every gate, prints its activity and publishes into content/", async () => {
    const prepared = prepare()
    expect(prepared).toMatchObject({ kind: "run", resumed: false })
    if (prepared.kind !== "run") return
    const { snap, lines } = await run(prepared.buildId)

    expect(snap.state).toBe("done")
    // Every stage and what it did, in order, in the terminal (FR-019).
    const text = lines.join("\n")
    let at = -1
    for (const label of [
      "Key questions",
      "Scope",
      "Research",
      "Write",
      "Check",
      "Publish",
    ]) {
      const i = text.indexOf(label, at + 1)
      expect(i, label).toBeGreaterThan(at)
      at = i
    }
    expect(text).toMatch(/Published the course/)
    expect(text).not.toMatch(/Bearer|access_token|refresh_token/)

    // `course:publish` ran: a fresh suffix, the request id, the manifest.
    const [entry] = readPublished(content, false)
    expect(entry).toMatchObject({ id: snap.courseId, requestId: REQUEST.id })
    expect(entry.id).toMatch(/^[a-z0-9-]+-[a-z0-9]{4}$/)
    expect(validateCourse(entry.id, { root: content, publish: true }).ok).toBe(
      true
    )
    // The release CI gate's content check passes on the operator's change.
    const check = checkContent(gitTree(repo, "HEAD"), workTree(repo))
    expect(check).toEqual({ errors: [], newlyPublished: [entry.id] })
    // The workspace is gone; nothing else was left in content/.
    expect(existsSync(join(paths.builds, prepared.buildId))).toBe(false)
    expect(contentCourseIds(content)).toEqual(new Set([entry.id]))

    // Running the command again finds the course instead of rebuilding.
    expect(prepare()).toEqual({ kind: "published", courseId: entry.id })
  })

  it("resumes from its committed steps after the operator stops it", async () => {
    const first = prepare()
    if (first.kind !== "run") throw new Error(first.kind)
    const stopped = await run(first.buildId, { stopAt: 4 })
    expect(stopped.snap.state).toBe("building")
    const committed = db
      .select()
      .from(buildStep)
      .where(
        and(
          eq(buildStep.buildId, first.buildId),
          eq(buildStep.status, "committed")
        )
      )
      .all().length
    expect(committed).toBeGreaterThan(0)

    // The next run takes the same build.
    const again = prepare()
    expect(again).toEqual({
      kind: "run",
      buildId: first.buildId,
      resumed: true,
      approveRepeat: false,
    })
    const resumed = await run(first.buildId, { resumed: true })
    expect(resumed.snap.state).toBe("done")

    // Committed steps replayed; at most the interrupted step repeated.
    const steps = db
      .select()
      .from(buildStep)
      .where(eq(buildStep.buildId, first.buildId))
      .all()
    expect(steps.filter((s) => s.tries > 1)).toHaveLength(1)
    expect(steps.every((s) => s.status === "committed")).toBe(true)
    // The resumed run shows the stages so far, then only new activity.
    expect(resumed.lines[0]).toMatch(/Key questions +passed\n  Scope +passed/)
    expect(resumed.lines.join("\n")).not.toMatch(/Queued/)
  })

  // Issue #62: a malformed "find sources" answer ended the build as Not
  // built, and the retries were never told what was wrong.
  it("tells the retry what was malformed, and a valid answer goes on to Write", async () => {
    const prepared = prepare()
    if (prepared.kind !== "run") throw new Error(prepared.kind)
    const inputs: string[] = []
    const { snap, lines } = await run(prepared.buildId, {
      tap: (task, req, res) => {
        if (task !== "find sources") return res
        inputs.push(JSON.stringify(req.input))
        if (inputs.length > 1) return res
        // An undated page, and the answer split by a search.
        const text = JSON.stringify(res.output).replace(
          /\\"date\\":\\"[^"\\]*\\"/g,
          '\\"date\\":\\"n.d.\\"'
        )
        return {
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: "Searching." }],
            },
            ...JSON.parse(text),
          ],
        }
      },
    })
    expect(snap.state).toBe("done")
    expect(inputs).toHaveLength(2)
    expect(inputs[1]).toMatch(
      /sources\.0\.date must be YYYY, YYYY-MM or YYYY-MM-DD/
    )
    expect(lines.join("\n")).toMatch(/Find sources: the answer was malformed/)
  })

  it("leaves a Not built request to course:not-built", () => {
    writeFileSync(
      join(content, "not-built.json"),
      JSON.stringify([
        {
          requestId: REQUEST.id,
          reason: "Not a topic to learn",
          decidedAt: "2026-11-30T10:00:00Z",
        },
      ])
    )
    expect(prepare()).toEqual({
      kind: "not_built",
      reason: "Not a topic to learn",
    })
    expect(db.select().from(build).all()).toEqual([])
  })
})

describe("running the command again on a paused build (Continue)", () => {
  function paused(reason: "usage_limit" | "different_account" | "access_lost") {
    db.insert(courseRequest)
      .values({ id: REQUEST.id, text: REQUEST.text, createdAt: 1 })
      .run()
    createBuild(
      db,
      {
        id: "b1",
        requestId: REQUEST.id,
        origin: "operator",
        registrationId: null,
      },
      now()
    )
    applyIfAllowed(db, "b1", { type: "start" }, now())
    applyIfAllowed(db, "b1", { type: "pause", reason }, now())
  }

  it("tries a usage limit again", () => {
    paused("usage_limit")
    const conn = { activeRegistrationId: () => null, clearUsageLimit: vi.fn() }
    expect(prepare(conn)).toMatchObject({ kind: "run", buildId: "b1" })
    expect(loadBuild(db, "b1").state).toBe("building")
  })

  it("moves a build begun on another account to the active one", () => {
    paused("different_account")
    db.$client.pragma("foreign_keys = OFF")
    prepareBuild(
      db,
      { activeRegistrationId: () => "reg-2", clearUsageLimit: vi.fn() },
      {
        request: REQUEST,
        contentRoot: content,
        now,
        unusable: () => null,
      }
    )
    expect(
      db.select().from(build).where(eq(build.id, "b1")).get()?.registrationId
    ).toBe("reg-2")
    expect(loadBuild(db, "b1").state).toBe("building")
  })

  it("runs a build begun before connect on the account connected since", () => {
    paused("access_lost")
    db.$client.pragma("foreign_keys = OFF")
    const seen: (string | null)[] = []
    const prepared = prepareBuild(
      db,
      { activeRegistrationId: () => "reg-1", clearUsageLimit: vi.fn() },
      {
        request: REQUEST,
        contentRoot: content,
        now,
        unusable: (id) => (seen.push(id), id ? null : "access_lost"),
      }
    )
    expect(seen).toEqual(["reg-1"])
    expect(prepared).toMatchObject({ kind: "run", buildId: "b1" })
    expect(
      db.select().from(build).where(eq(build.id, "b1")).get()?.registrationId
    ).toBe("reg-1")
  })

  it("waits while lost access persists, and resumes once it clears", () => {
    paused("access_lost")
    expect(prepare(noConnection, () => "access_lost")).toEqual({
      kind: "paused",
      buildId: "b1",
      reason: "access_lost",
    })
    expect(prepare(noConnection, () => null)).toMatchObject({
      kind: "run",
      buildId: "b1",
    })
    expect(loadBuild(db, "b1").state).toBe("building")
  })
})

describe("operatorPublisher", () => {
  it("is idempotent: a repeat returns the published course", async () => {
    const first = prepare()
    if (first.kind !== "run") throw new Error(first.kind)
    const { snap } = await run(first.buildId)
    const publish = operatorPublisher({
      contentRoot: content,
      staging: paths.staging,
      now,
    })
    await expect(
      publish({
        courseId: "anything-ab12",
        requestId: REQUEST.id,
        root: dir,
        hash: "x",
      })
    ).resolves.toEqual({ courseId: snap.courseId })
    expect(readPublished(content, false)).toHaveLength(1)
  })

  it("refuses a folder that is not the checked course", async () => {
    mkdirSync(join(content, "courses", "tides-ab12"))
    writeFileSync(join(content, "courses", "tides-ab12", "course.yaml"), "x")
    const publish = operatorPublisher({
      contentRoot: content,
      staging: paths.staging,
      now,
    })
    await expect(
      publish({
        courseId: "tides-ab12",
        requestId: REQUEST.id,
        root: dir,
        hash: "not-it",
      })
    ).rejects.toMatchObject({ name: "PublishConflict" })
  })
})

describe("release", () => {
  it("stops the running build process, cancels its build and removes its files", async () => {
    const prepared = prepare()
    if (prepared.kind !== "run") throw new Error(prepared.kind)
    mkdirSync(join(paths.builds, prepared.buildId), { recursive: true })
    mkdirSync(paths.requests, { recursive: true })
    writeFileSync(join(paths.requests, `${REQUEST.id}.json`), "{}")

    // A `course:build` process holding the request's lock.
    mkdirSync(paths.locks, { recursive: true })
    const lock = join(paths.locks, `${REQUEST.id}.pid`)
    const child = spawn(
      process.execPath,
      [
        "-e",
        `process.on("SIGTERM", () => { require("fs").rmSync(${JSON.stringify(lock)}); process.exit(130) }); require("fs").writeFileSync(${JSON.stringify(lock)}, String(process.pid)); setInterval(() => {}, 1000)`,
      ],
      { stdio: "ignore" }
    )
    await vi.waitFor(() =>
      expect(lockHolder(paths, REQUEST.id)).toBe(child.pid)
    )

    expect(await stopOperatorWork(db, paths, REQUEST.id, { now })).toBe(true)
    expect(lockHolder(paths, REQUEST.id)).toBeNull()
    expect(loadBuild(db, prepared.buildId).state).toBe("cancelled")
    expect(existsSync(join(paths.builds, prepared.buildId))).toBe(false)
    expect(existsSync(join(paths.requests, `${REQUEST.id}.json`))).toBe(false)
    // A later claim starts a fresh build.
    expect(prepare()).toMatchObject({ kind: "run", resumed: false })
  })

  it("reports a process that does not stop in time", async () => {
    mkdirSync(paths.locks, { recursive: true })
    const lock = join(paths.locks, `${REQUEST.id}.pid`)
    const child = spawn(
      process.execPath,
      ["-e", `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)`],
      { stdio: "ignore" }
    )
    try {
      writeFileSync(lock, String(child.pid))
      await new Promise((r) => setTimeout(r, 200))
      expect(
        await stopOperatorWork(db, paths, REQUEST.id, { now, waitMs: 300 })
      ).toBe(false)
    } finally {
      child.kill("SIGKILL")
    }
  })
})

describe("request locks", () => {
  it("allow one process per request and clear a dead holder's lock", () => {
    const a = takeLock(paths, REQUEST.id)
    expect(a.ok).toBe(true)
    expect(takeLock(paths, REQUEST.id)).toEqual({
      ok: false,
      holder: process.pid,
    })
    if (a.ok) a.release()
    expect(lockHolder(paths, REQUEST.id)).toBeNull()

    // A pid that no longer runs.
    writeFileSync(join(paths.locks, `${REQUEST.id}.pid`), "999999999")
    expect(takeLock(paths, REQUEST.id).ok).toBe(true)
    expect(readFileSync(join(paths.locks, `${REQUEST.id}.pid`), "utf8")).toBe(
      String(process.pid)
    )
  })
})

describe("connectOperator", () => {
  it("signs in over a loopback callback, asking again for plan usage", async () => {
    clearJwksCache()
    clearDiscoveryCache()
    const fake = new FakeChatGPT("https://chatgpt.fake.test", () => Date.now())
    fake.consent = "no_plan_usage"
    const conn = operatorConnection(db, paths, fake.endpoints, fake.fetch)
    const opened: string[] = []
    const result = await connectOperator(conn, async (url) => {
      opened.push(url)
      const callback = await fake.authorize(url)
      fake.consent = "approve"
      // The browser follows ChatGPT's redirect to the loopback callback.
      const res = await fetch(callback)
      expect(res.status).toBe(200)
    })
    expect(result).toMatchObject({ outcome: "connected" })
    expect(opened).toHaveLength(2)
    expect(new URL(opened[1]).searchParams.get("prompt")).toBe("consent")
    expect(conn.status()).toMatchObject({
      state: "connected",
      active: { planUsage: true },
    })
    // The operator's credentials stay in the pipeline folder.
    expect(existsSync(paths.credentials)).toBe(true)
  })
})

describe("operatorDisplayCheck", () => {
  it("serves the draft from a content root of its own, then removes it", async () => {
    const ws = join(dir, "ws")
    mkdirSync(join(ws, "courses", "tides-ab12"), { recursive: true })
    writeFileSync(join(ws, "courses", "tides-ab12", "course.yaml"), "id: x\n")
    writeFileSync(join(ws, "notes.md"), "not for the server")
    let served = ""
    const stop = vi.fn(async () => {})
    const check = operatorDisplayCheck(repo, {
      start: async ({ contentDir }) => {
        served = contentDir
        // What the server needs to start, and the draft, and nothing else.
        expect(
          readFileSync(join(contentDir, "published.json"), "utf8")
        ).toMatch(/"courses": \[\]/)
        expect(readFileSync(join(contentDir, "not-built.json"), "utf8")).toBe(
          "[]\n"
        )
        expect(
          existsSync(join(contentDir, "courses", "tides-ab12", "course.yaml"))
        ).toBe(true)
        expect(existsSync(join(contentDir, "notes.md"))).toBe(false)
        return { baseURL: "http://127.0.0.1:1", headers: {}, stop }
      },
      check: async ({ courseId }) => ({
        courseId,
        ok: false,
        items: 1,
        failures: [
          {
            viewport: "phone",
            label: "Brief",
            detail: "overflows",
            item: "leap-rule/brief",
          } as never,
        ],
      }),
    })
    expect(await check(ws, "tides-ab12")).toEqual({
      failures: [{ lesson: "leap-rule", message: "phone Brief: overflows" }],
    })
    expect(stop).toHaveBeenCalled()
    expect(existsSync(served)).toBe(false)
  })
})
