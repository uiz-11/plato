// The operator's course builds (spec FR-017, FR-019, FR-021–FR-022; plan:
// Operator workflow and request ownership). `course:build` runs the shared
// builder on a request the operator claimed, with the operator's own ChatGPT
// connection, database and workspaces under `.pipeline/`, never the app's.
// A build resumes from its committed steps when the command runs again, and
// its Publish stage hands the checked course to the v1 release workflow:
// `course:publish` adds it to `content/`, and the operator opens the PR.

import { randomUUID } from "node:crypto"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { and, asc, desc, eq, gt, inArray } from "drizzle-orm"

import { courseHash } from "@/lib/builder/evidence"
import { STAGE_LABELS, type BuildSnapshot } from "@/lib/builder/machine"
import type { BuilderModel } from "@/lib/builder/model"
import type { DisplayCheck, Publisher } from "@/lib/builder/stages"
import { appendActivity, createBuild, loadBuild } from "@/lib/builder/store"
import {
  ACTIVE_BUILD_STATES,
  CONTINUE_REQUIRED,
  type PauseReason,
} from "@/lib/builder/types"
import type { FetchedPage } from "@/lib/builder/web"
import { Workspace } from "@/lib/builder/workspace"
import { displayProblems } from "@/lib/builds/display"
import { applyIfAllowed, defaultSleep, driveBuild } from "@/lib/builds/drive"
import { PublishConflict } from "@/lib/builds/publication"
import {
  ChatGPTConnection,
  pauseReasonOf,
  type AuthorizationResult,
} from "@/lib/chatgpt/connection"
import { CredentialStore } from "@/lib/chatgpt/credentials"
import {
  callbackUri,
  CALLBACK_PATH,
  type Endpoints,
} from "@/lib/chatgpt/provider"
import { readNotBuilt, readPublished } from "@/lib/content/load"
import { openDb, type Db } from "@/lib/db/client"
import { migrate } from "@/lib/db/migrate"
import { build, buildActivity, courseRequest } from "@/lib/db/schema"

import { displayCheck, startApp } from "./display-check"
import { formatFindings } from "./findings"
import { publishCourse } from "./manifest"
import type { OpenRequest } from "./requests-export"

// ---------------------------------------------------------------------------
// Where the operator's state lives

export interface OperatorPaths {
  /** The operator's database: builds, checkpoints and the connection. */
  db: string
  /** The operator's ChatGPT credentials, apart from the app's (FR-021). */
  credentials: string
  /** One workspace per build. */
  builds: string
  /** One file per request a `course:build` process is working on. */
  locks: string
  /** Where a checked course is copied before it moves into `content/`. */
  staging: string
  /** `requests:export`'s request files. */
  requests: string
}

export function operatorPaths(pipelineDir: string): OperatorPaths {
  return {
    db: join(pipelineDir, "operator.db"),
    credentials: join(pipelineDir, "credentials"),
    builds: join(pipelineDir, "builds"),
    locks: join(pipelineDir, "locks"),
    staging: join(pipelineDir, "staging"),
    requests: join(pipelineDir, "requests"),
  }
}

/** Opens and migrates the operator's database. */
export function openOperatorDb(path: string): Db {
  const db = openDb(path)
  migrate(db)
  return db
}

export function operatorConnection(
  db: Db,
  paths: OperatorPaths,
  endpoints: Endpoints,
  fetch?: typeof globalThis.fetch
): ChatGPTConnection {
  return new ChatGPTConnection({
    db,
    store: new CredentialStore(paths.credentials),
    endpoints,
    fetch,
  })
}

// ---------------------------------------------------------------------------
// Connecting the operator's account

/**
 * Signs the operator in on this machine (FR-021): a loopback callback, as in
 * the app, then a second consent if the account has not enabled plan usage.
 * `open` shows the operator the URL; tests play the browser there.
 */
export async function connectOperator(
  conn: ChatGPTConnection,
  open: (url: string) => void | Promise<void>,
  opts: { switchAccount?: boolean; timeoutMs?: number } = {}
): Promise<AuthorizationResult> {
  const active = opts.switchAccount ? null : conn.status().active
  let result = await authorizeOnce(conn, open, {
    registrationId: active?.id,
    timeoutMs: opts.timeoutMs,
  })
  if (result.outcome === "plan_usage_off")
    result = await authorizeOnce(conn, open, {
      registrationId: result.registrationId,
      enablePlanUsage: true,
      timeoutMs: opts.timeoutMs,
    })
  return result
}

async function authorizeOnce(
  conn: ChatGPTConnection,
  open: (url: string) => void | Promise<void>,
  opts: {
    registrationId?: string
    enablePlanUsage?: boolean
    timeoutMs?: number
  }
): Promise<AuthorizationResult> {
  let finish: (r: AuthorizationResult) => void
  let fail: (e: unknown) => void
  const done = new Promise<AuthorizationResult>((resolve, reject) => {
    finish = resolve
    fail = reject
  })
  // Rejected before it is awaited if the sign-in fails while `open` runs.
  done.catch(() => {})
  let attempt: string | null = null
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1")
    if (
      url.pathname !== CALLBACK_PATH ||
      url.searchParams.get("state") !== attempt
    ) {
      res.writeHead(404).end()
      return
    }
    conn.completeAuthorization(url.searchParams).then(
      (r) => {
        res
          .writeHead(200, { "Content-Type": "text/plain; charset=utf-8" })
          .end("Plato: you can close this tab and return to the terminal.\n")
        finish(r)
      },
      (e) => {
        res.writeHead(500).end()
        fail(e)
      }
    )
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const timer = setTimeout(
    () => fail(new Error("Timed out waiting for ChatGPT's sign-in")),
    opts.timeoutMs ?? 15 * 60 * 1000
  )
  try {
    const port = (server.address() as { port: number }).port
    const { url, state } = conn.beginAuthorization({
      redirectUri: callbackUri(port),
      registrationId: opts.registrationId,
      enablePlanUsage: opts.enablePlanUsage,
    })
    attempt = state
    await open(url)
    return await done
  } finally {
    clearTimeout(timer)
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
}

// ---------------------------------------------------------------------------
// Request locks: one `course:build` process per request

function lockFile(paths: OperatorPaths, requestId: string): string {
  return join(paths.locks, `${requestId}.pid`)
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

/** The pid of a live process building the request, if any. */
export function lockHolder(
  paths: OperatorPaths,
  requestId: string
): number | null {
  let pid: number
  try {
    pid = Number(readFileSync(lockFile(paths, requestId), "utf8"))
  } catch {
    return null
  }
  return Number.isInteger(pid) && pid > 0 && alive(pid) ? pid : null
}

/** Takes the request's lock, or returns the pid of the live holder. */
export function takeLock(
  paths: OperatorPaths,
  requestId: string,
  pid = process.pid
): { ok: true; release: () => void } | { ok: false; holder: number } {
  mkdirSync(paths.locks, { recursive: true })
  const file = lockFile(paths, requestId)
  for (let tries = 0; tries < 2; tries++) {
    try {
      writeFileSync(file, String(pid), { flag: "wx" })
      return {
        ok: true,
        release: () => {
          if (lockHolder(paths, requestId) === pid)
            rmSync(file, { force: true })
        },
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
      const holder = lockHolder(paths, requestId)
      if (holder !== null) return { ok: false, holder }
      // Left by a process that died.
      rmSync(file, { force: true })
    }
  }
  return { ok: false, holder: lockHolder(paths, requestId) ?? -1 }
}

// ---------------------------------------------------------------------------
// Starting or resuming a build

export type Prepared =
  | { kind: "run"; buildId: string; resumed: boolean; approveRepeat: boolean }
  /** `content/` already has the request's course: `course:publish` ran. */
  | { kind: "published"; courseId: string }
  /** `content/not-built.json` has the request. */
  | { kind: "not_built"; reason: string }
  /** The build stays paused: its account is still not usable. */
  | { kind: "paused"; buildId: string; reason: PauseReason }

/**
 * Finds the request's active operator build, or starts one (FR-021). Running
 * the command again is the operator's Continue: a usage limit is tried again,
 * a build begun on another account moves to the active one, and an
 * interrupted step repeats (FR-011, FR-013).
 */
export function prepareBuild(
  db: Db,
  conn: Pick<ChatGPTConnection, "activeRegistrationId" | "clearUsageLimit">,
  opts: {
    request: OpenRequest
    contentRoot: string
    now: () => number
    /** Builds without the connection (test hooks: the fixture model). */
    fixture?: boolean
    /** Why a registration cannot be used now, or null when it can. */
    unusable: (registrationId: string | null) => PauseReason | null
  }
): Prepared {
  const { request, contentRoot, now } = opts
  const entry = readPublished(contentRoot, false).find(
    (e) => e.requestId === request.id
  )
  if (entry) return { kind: "published", courseId: entry.id }
  const declined = readNotBuilt(contentRoot).find(
    (n) => n.requestId === request.id
  )
  if (declined) return { kind: "not_built", reason: declined.reason }

  // The operator's database mirrors the requests it builds.
  db.insert(courseRequest)
    .values({
      id: request.id,
      text: request.text,
      createdAt: Date.parse(request.createdAt),
    })
    .onConflictDoNothing()
    .run()

  const registrationId = opts.fixture ? null : conn.activeRegistrationId()
  const active = db
    .select()
    .from(build)
    .where(
      and(
        eq(build.requestId, request.id),
        eq(build.origin, "operator"),
        inArray(build.state, [...ACTIVE_BUILD_STATES])
      )
    )
    .get()

  if (!active) {
    const buildId = randomUUID()
    createBuild(
      db,
      {
        id: buildId,
        requestId: request.id,
        origin: "operator",
        registrationId,
      },
      now()
    )
    applyIfAllowed(db, buildId, { type: "start" }, now())
    return { kind: "run", buildId, resumed: false, approveRepeat: false }
  }

  // Begun before the operator connected: it runs on the account now active.
  if (!active.registrationId && registrationId) {
    db.update(build)
      .set({ registrationId, updatedAt: now() })
      .where(eq(build.id, active.id))
      .run()
    active.registrationId = registrationId
  }

  let approveRepeat = false
  if (active.state === "queued")
    applyIfAllowed(db, active.id, { type: "start" }, now())
  if (active.state === "paused") {
    const reason = active.pauseReason!
    if (!CONTINUE_REQUIRED.has(reason)) {
      // Lost access or ineligibility resumes once the account is usable.
      const why = opts.unusable(active.registrationId)
      if (why) return { kind: "paused", buildId: active.id, reason: why }
      applyIfAllowed(db, active.id, { type: "resume" }, now())
      return { kind: "run", buildId: active.id, resumed: true, approveRepeat }
    }
    db.transaction(() => {
      if (reason === "different_account" && registrationId)
        db.update(build)
          .set({ registrationId, updatedAt: now() })
          .where(eq(build.id, active.id))
          .run()
      applyIfAllowed(db, active.id, { type: "continue" }, now())
    })
    if (reason === "usage_limit" && active.registrationId)
      conn.clearUsageLimit(active.registrationId)
    approveRepeat = reason === "interrupted"
  }
  return { kind: "run", buildId: active.id, resumed: true, approveRepeat }
}

// ---------------------------------------------------------------------------
// Publishing through the v1 release workflow

/** Course ids `content/` uses: published entries and course folders. */
export function contentCourseIds(contentRoot: string): Set<string> {
  const ids = new Set(readPublished(contentRoot, false).map((e) => e.id))
  const dir = join(contentRoot, "courses")
  if (existsSync(dir))
    for (const e of readdirSync(dir, { withFileTypes: true }))
      if (e.isDirectory()) ids.add(e.name)
  return ids
}

/**
 * The operator's `Publisher` (FR-017, FR-021): copies the exact checked
 * course into `content/courses/` and runs `course:publish` on it, which
 * validates it again, gives it a fresh random suffix and adds its
 * `published.json` entry. The request stays *Not started* in the app until
 * the operator's PR passes CI and deploys. Idempotent: once the entry is
 * written, a repeat returns it.
 */
export function operatorPublisher(deps: {
  contentRoot: string
  staging: string
  now: () => number
}): Publisher {
  return async ({ courseId, requestId, root, hash }) => {
    const { contentRoot } = deps
    const published = readPublished(contentRoot, false)
    const done = published.find((e) => e.requestId === requestId)
    if (done) return { courseId: done.id }
    if (published.some((e) => e.id === courseId))
      throw new PublishConflict(
        `The course id ${courseId} is already published`
      )

    const target = join(contentRoot, "courses", courseId)
    // A folder from an interrupted attempt: keep it only if it is the course.
    if (
      existsSync(target) &&
      courseHash(new Workspace(contentRoot), courseId) !== hash
    )
      throw new PublishConflict(`content/courses/${courseId} already exists`)
    if (!existsSync(target)) {
      // Copied whole, then renamed in, so `content/` never holds half a course.
      const stage = join(deps.staging, randomUUID())
      try {
        cpSync(
          join(root, "courses", courseId),
          join(stage, "courses", courseId),
          { recursive: true, dereference: true }
        )
        if (courseHash(new Workspace(stage), courseId) !== hash)
          throw new Error("The copied course differs from the checked one")
        mkdirSync(join(contentRoot, "courses"), { recursive: true })
        renameSync(join(stage, "courses", courseId), target)
      } finally {
        rmSync(stage, { recursive: true, force: true })
      }
    }

    const result = publishCourse(contentRoot, courseId, new Date(deps.now()))
    if (!result.ok)
      throw new Error(
        [result.message, formatFindings(result.findings)]
          .filter(Boolean)
          .join("\n") || `course:publish refused ${courseId}`
      )
    return { courseId: result.entry.id }
  }
}

// ---------------------------------------------------------------------------
// The display check, against the operator's own copy of the app

/**
 * Desktop and phone display checks of a draft (FR-017), as
 * `course:display-check` runs them on a draft in `content/`: the standalone
 * server (`npm run build` first) serves a content root of empty manifests
 * and a copy of the draft, never the rest of the workspace.
 */
export function operatorDisplayCheck(
  repo: string,
  deps: { start?: typeof startApp; check?: typeof displayCheck } = {}
): DisplayCheck {
  const start = deps.start ?? startApp
  const check = deps.check ?? displayCheck
  return async (root, courseId, signal) => {
    const contentDir = mkdtempSync(join(tmpdir(), "plato-operator-display-"))
    try {
      writeFileSync(join(contentDir, "published.json"), '{ "courses": [] }\n')
      writeFileSync(join(contentDir, "not-built.json"), "[]\n")
      cpSync(
        join(root, "courses", courseId),
        join(contentDir, "courses", courseId),
        { recursive: true, dereference: true }
      )
      const app = await start({ contentDir, repo })
      try {
        const result = await check({ app, courseId, outDir: null, signal })
        return { failures: displayProblems(result) }
      } finally {
        await app.stop()
      }
    } finally {
      rmSync(contentDir, { recursive: true, force: true })
    }
  }
}

// ---------------------------------------------------------------------------
// Running a build and showing it in the terminal

/** What the operator reads when a build pauses (FR-011), and what to do. */
export const PAUSED: Record<PauseReason, string> = {
  usage_limit:
    "Paused: the operator's ChatGPT plan reached its usage limit. Run the command again to continue.",
  access_lost:
    "Paused: ChatGPT access is not available. Run `npm run course:build -- connect`, then run the command again.",
  not_eligible:
    "Paused: this ChatGPT account or workspace cannot use its plan here. Connect another with `npm run course:build -- connect --switch`.",
  different_account:
    "Paused: the build began on another account. Run the command again to continue on the active one.",
  interrupted:
    "Paused: a step was interrupted. Run the command again to repeat it.",
  // Only the app's learner pauses a build this way (v1.4); an operator build never does.
  learner: "Paused: the build was paused. Run the command again to continue.",
  // The app's learner pauses all builds (v1.4 FR-010); an operator build never waits on that.
  all: "Paused: all builds are paused. Run the command again to continue.",
}

/** Prints a build's activity as it is appended (FR-019). */
export class ActivityPrinter {
  private last = 0

  constructor(
    private readonly db: Db,
    private readonly buildId: string,
    private readonly out: (line: string) => void
  ) {}

  /** Skips what an earlier run already showed. */
  skipShown(): void {
    this.last =
      this.db
        .select({ id: buildActivity.id })
        .from(buildActivity)
        .where(eq(buildActivity.buildId, this.buildId))
        .orderBy(desc(buildActivity.id))
        .get()?.id ?? 0
  }

  /** Prints the entries appended since the last call. */
  flush(): void {
    const rows = this.db
      .select()
      .from(buildActivity)
      .where(
        and(
          eq(buildActivity.buildId, this.buildId),
          gt(buildActivity.id, this.last)
        )
      )
      .orderBy(asc(buildActivity.id))
      .all()
    for (const r of rows) {
      this.last = r.id
      const stage = r.stage ? STAGE_LABELS[r.stage] : ""
      const mark = r.kind === "problem" ? "! " : ""
      this.out(`${time(r.at)}  ${stage.padEnd(13)} ${mark}${r.message}`)
    }
  }
}

const time = (at: number) => new Date(at).toISOString().slice(11, 19)

/** Each stage and its status, as the build page lists them (FR-015). */
export function formatStages(snap: BuildSnapshot): string {
  return Object.entries(STAGE_LABELS)
    .map(([stage, label]) => {
      const s = snap.stages[stage as keyof typeof STAGE_LABELS]
      const tries = s.attempts > 1 ? ` (attempt ${s.attempts})` : ""
      return `  ${label.padEnd(13)} ${s.status}${tries}`
    })
    .join("\n")
}

export interface RunDeps {
  db: Db
  buildId: string
  request: OpenRequest
  model: (opts: { webSearch: boolean }) => BuilderModel
  workspaces: string
  now: () => number
  publish: Publisher
  takenIds: () => ReadonlySet<string>
  displayCheck: DisplayCheck | null
  fetchPage?: (url: string, signal?: AbortSignal) => Promise<FetchedPage>
  approveRepeat: boolean
  /** An earlier run printed the activity so far: show the stages instead. */
  resumed?: boolean
  /** Why the operator's account cannot be used now, or null. */
  unusable: () => PauseReason | null
  /** Aborting stops the build where it is; the next run resumes it. */
  signal: AbortSignal
  out: (line: string) => void
  log?: Pick<Console, "error">
  /** How often new activity is printed. */
  printMs?: number
}

/**
 * Runs the build until it ends, pauses or the signal aborts, printing its
 * activity as it goes. A stopped build stays *Building*; the next run
 * replays its committed steps and repeats at most the interrupted one.
 */
export async function runOperatorBuild(deps: RunDeps): Promise<BuildSnapshot> {
  const { db, buildId, now } = deps
  const printer = new ActivityPrinter(db, buildId, deps.out)
  if (deps.resumed) {
    deps.out(`${formatStages(loadBuild(db, buildId))}\n`)
    printer.skipShown()
  }
  const timer = setInterval(() => printer.flush(), deps.printMs ?? 250)
  let controller: AbortController | null = null
  const stop = () => controller?.abort()
  deps.signal.addEventListener("abort", stop, { once: true })
  try {
    const why = deps.unusable()
    if (why) {
      applyIfAllowed(db, buildId, { type: "pause", reason: why }, now())
    } else if (!deps.signal.aborted) {
      const workspace = new Workspace(join(deps.workspaces, buildId))
      await driveBuild({
        db,
        buildId,
        request: deps.request,
        model: deps.model,
        workspace,
        now,
        publish: deps.publish,
        takenIds: deps.takenIds,
        displayCheck: deps.displayCheck,
        fetchPage: deps.fetchPage,
        approveRepeat: deps.approveRepeat,
        unusable: deps.unusable,
        halted: () => deps.signal.aborted,
        onController: (c) => {
          controller = c
          if (deps.signal.aborted) c.abort()
        },
        sleep: defaultSleep,
        log: deps.log,
      })
    }
  } finally {
    deps.signal.removeEventListener("abort", stop)
    clearInterval(timer)
    printer.flush()
  }
  const snap = loadBuild(db, buildId)
  if (
    snap.state === "done" ||
    snap.state === "not_built" ||
    snap.state === "cancelled"
  )
    rmSync(join(deps.workspaces, buildId), { recursive: true, force: true })
  return snap
}

/** Why the connection cannot run a build on `registrationId` now. */
export function unusableReason(
  conn: Pick<ChatGPTConnection, "assertUsable">,
  registrationId: string | null
): PauseReason | null {
  if (!registrationId) return "access_lost"
  try {
    conn.assertUsable(registrationId)
    return null
  } catch (error) {
    const reason = pauseReasonOf(error)
    if (reason) return reason
    throw error
  }
}

// ---------------------------------------------------------------------------
// Releasing a request

/**
 * Stops the operator's work on a request before the app gets it back
 * (FR-022): a running `course:build` for it is told to stop, its active
 * build is cancelled, and its workspace and exported request file go.
 * Returns false if the running process did not stop in time.
 */
export async function stopOperatorWork(
  db: Db,
  paths: OperatorPaths,
  requestId: string,
  opts: {
    now: () => number
    waitMs?: number
    sleep?: (ms: number) => Promise<void>
  }
): Promise<boolean> {
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  const holder = lockHolder(paths, requestId)
  if (holder !== null) {
    try {
      process.kill(holder, "SIGTERM")
    } catch (error) {
      // It exited meanwhile.
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error
    }
    const until = Date.now() + (opts.waitMs ?? 30_000)
    while (lockHolder(paths, requestId) !== null) {
      if (Date.now() >= until) return false
      await sleep(100)
    }
  }
  const active = db
    .select({ id: build.id })
    .from(build)
    .where(
      and(
        eq(build.requestId, requestId),
        eq(build.origin, "operator"),
        inArray(build.state, [...ACTIVE_BUILD_STATES])
      )
    )
    .all()
  for (const b of active) {
    if (applyIfAllowed(db, b.id, { type: "cancel" }, opts.now()))
      appendActivity(db, b.id, opts.now(), "status", "Released to the app")
    rmSync(join(paths.builds, b.id), { recursive: true, force: true })
  }
  rmSync(join(paths.requests, `${requestId}.json`), { force: true })
  return true
}
