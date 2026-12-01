// npm run course:build -- <request-id>           (spec FR-021, FR-022)
// npm run course:build -- release <request-id>
// npm run course:build -- connect [--switch]
//
// Builds one course request with the shared builder on the operator's own
// ChatGPT connection, showing its stages and activity as it runs (FR-019).
// It claims the request from the app first, so the app cannot build it
// (FR-022). Stop it with Ctrl-C and run it again to resume from the last
// committed step; running it again also continues a paused build.
//
// A build that passes every gate is published through the v1 workflow:
// `course:publish` adds it to `content/`, then commit it and open a pull
// request. One that ends *Not built* can be recorded with
// `course:not-built`, or run again to start over. `release` stops the work
// and returns the request to the app.
//
// Uses PLATO_URL and PLATO_PASSCODE as `requests:export` does, and keeps
// its database, credentials and workspaces in `.pipeline/`
// (PLATO_PIPELINE_DIR moves it; tests only).

import { join, resolve } from "node:path"

import { eq } from "drizzle-orm"

import { connectionModel } from "@/lib/builder/model"
import { Workspace } from "@/lib/builder/workspace"
import { builderFixture } from "@/lib/builds/fixture-hook"
import { providerEndpoints, providerProblem } from "@/lib/chatgpt/provider"
import { contentRoot } from "@/lib/content/load"
import type { Db } from "@/lib/db/client"
import { build } from "@/lib/db/schema"
import {
  FixtureModel,
  fixturePage,
  loadFixture,
} from "@/scripts/lib/builder-fixture"

import {
  connectOperator,
  contentCourseIds,
  formatStages,
  openOperatorDb,
  operatorConnection,
  operatorDisplayCheck,
  operatorPaths,
  operatorPublisher,
  PAUSED,
  prepareBuild,
  runOperatorBuild,
  stopOperatorWork,
  takeLock,
  unusableReason,
} from "./lib/operator"
import { claimRequest, releaseRequest } from "./lib/requests-export"

const USAGE = `usage: PLATO_URL=<app url> PLATO_PASSCODE=<passcode> npm run course:build -- <request-id>
       PLATO_URL=<app url> PLATO_PASSCODE=<passcode> npm run course:build -- release <request-id>
       npm run course:build -- connect [--switch]`

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const repo = join(import.meta.dirname, "..")
const pipelineDir = process.env.PLATO_PIPELINE_DIR
  ? resolve(process.env.PLATO_PIPELINE_DIR)
  : join(repo, ".pipeline")
const paths = operatorPaths(pipelineDir)

function app() {
  const baseUrl = process.env.PLATO_URL
  if (!baseUrl) {
    console.error(USAGE)
    process.exit(2)
  }
  return { baseUrl, passcode: process.env.PLATO_PASSCODE || undefined }
}

function connection(db: ReturnType<typeof openOperatorDb>) {
  const problem = providerProblem()
  if (problem) {
    console.error(problem)
    process.exit(2)
  }
  return operatorConnection(db, paths, providerEndpoints())
}

async function connect(switchAccount: boolean): Promise<number> {
  const db = openOperatorDb(paths.db)
  const conn = connection(db)
  const result = await connectOperator(
    conn,
    (url) =>
      console.log(
        `Open this address to sign in with the operator's ChatGPT account:\n\n${url}\n`
      ),
    { switchAccount }
  )
  switch (result.outcome) {
    case "connected": {
      const who = conn.status().active
      console.log(
        `Connected ${who?.email ?? who?.name ?? "the account"} with plan usage for operator builds.`
      )
      return 0
    }
    case "plan_usage_off":
      console.error(
        "Connected, but plan usage is still off. Run connect again."
      )
      return 1
    case "declined":
      console.error("Sign-in was cancelled; nothing changed.")
      return 1
    default:
      console.error(`Sign-in failed (${result.outcome}); nothing changed.`)
      return 1
  }
}

async function release(requestId: string): Promise<number> {
  const target = app()
  const db = openOperatorDb(paths.db)
  const stopped = await stopOperatorWork(db, paths, requestId, {
    now: Date.now,
  })
  if (!stopped) {
    console.error(
      "The course:build process for this request did not stop. Stop it, then release again."
    )
    return 1
  }
  const released = await releaseRequest(target, requestId)
  if (!released.ok) {
    console.error(`${released.message}\nOperator work stopped; release again.`)
    return 1
  }
  console.log(`Released request ${requestId}: the app can build it now.`)
  return 0
}

async function buildCourse(requestId: string): Promise<number> {
  const claimed = await claimRequest(app(), requestId)
  if (!claimed.ok) {
    console.error(claimed.message)
    return 1
  }
  const request = claimed.request
  const lock = takeLock(paths, request.id)
  if (!lock.ok) {
    console.error(
      `Another course:build (pid ${lock.holder}) is building this request.`
    )
    return 1
  }
  const stop = new AbortController()
  const onSignal = () => {
    console.log("\nStopping; run the command again to resume.")
    stop.abort()
  }
  process.once("SIGINT", onSignal)
  process.once("SIGTERM", onSignal)
  try {
    const db = openOperatorDb(paths.db)
    const fixture = builderFixture()
    const conn = connection(db)
    const root = contentRoot()
    const unusable = (registrationId: string | null) =>
      fixture ? null : unusableReason(conn, registrationId)
    const prepared = prepareBuild(db, conn, {
      request,
      contentRoot: root,
      now: Date.now,
      fixture: Boolean(fixture),
      unusable,
    })
    switch (prepared.kind) {
      case "published":
        console.log(
          `Already in content/ as "${prepared.courseId}". Commit it and open a pull request, if you have not.`
        )
        return 0
      case "not_built":
        console.log(`Recorded as not built: ${prepared.reason}`)
        return 0
      case "paused":
        console.error(PAUSED[prepared.reason])
        return 3
    }
    const buildId = prepared.buildId
    const registrationId = registrationOf(db, buildId)
    console.log(
      `${prepared.kind === "run" && prepared.resumed ? "Resuming" : "Building"} request ${request.id}:\n  ${request.text.split("\n")[0]}\n`
    )
    const snap = await runOperatorBuild({
      db,
      buildId,
      request,
      model: ({ webSearch }) =>
        fixture
          ? new FixtureModel(
              loadFixture(fixture),
              new Workspace(join(paths.builds, buildId)),
              request.id,
              {}
            )
          : connectionModel(conn, registrationId!, webSearch),
      workspaces: paths.builds,
      now: Date.now,
      publish: operatorPublisher({
        contentRoot: root,
        staging: paths.staging,
        now: Date.now,
      }),
      takenIds: () => contentCourseIds(root),
      displayCheck: operatorDisplayCheck(repo),
      fetchPage: fixture ? async (url) => fixturePage(url) : undefined,
      approveRepeat: prepared.approveRepeat,
      resumed: prepared.resumed,
      unusable: () => unusable(registrationOf(db, buildId)),
      signal: stop.signal,
      out: (line) => console.log(line),
    })
    console.log(`\n${formatStages(snap)}\n`)
    switch (snap.state) {
      case "done":
        console.log(
          `Published "${snap.courseId}" to content/ for request ${request.id}.\n` +
            `Commit courses/${snap.courseId}/ and published.json, then open a pull request. ` +
            `The request stays Not started in the app until it deploys.`
        )
        return 0
      case "not_built":
        console.log(
          `Not built: ${snap.notBuiltReason}\n` +
            `Record it with npm run course:not-built ${request.id} "<reason>", ` +
            `run this again to start over, or release the request to the app.`
        )
        return 1
      case "paused":
        console.error(PAUSED[snap.pauseReason!])
        return 3
      default:
        // Stopped: the build stays where it was.
        return 130
    }
  } finally {
    process.off("SIGINT", onSignal)
    process.off("SIGTERM", onSignal)
    lock.release()
  }
}

function registrationOf(db: Db, buildId: string): string | null {
  return (
    db
      .select({ id: build.registrationId })
      .from(build)
      .where(eq(build.id, buildId))
      .get()?.id ?? null
  )
}

async function main(): Promise<number> {
  const args = process.argv.slice(2)
  const [command, ...rest] = args
  if (command === "connect" && rest.every((a) => a === "--switch"))
    return connect(rest.includes("--switch"))
  if (command === "release" && rest.length === 1 && UUID.test(rest[0]))
    return release(rest[0].toLowerCase())
  if (args.length === 1 && UUID.test(command))
    return buildCourse(command.toLowerCase())
  console.error(USAGE)
  return 2
}

process.exitCode = await main()
