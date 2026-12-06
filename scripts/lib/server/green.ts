// The green-commit check of `npm run server -- deploy` (spec FR-005; plan:
// Green commits). A green commit is on `main`, its push run of CI passed with
// the Docker drill run rather than skipped (docs-only commits skip it), and it
// is no older than the first deployable commit. The check asks GitHub through
// `gh api`, for the checkout's repository; no CI access means *Refused*.
// With PLATO_TEST_HOOKS=1 the deploy drill replaces it (tasks T002): there is
// no CI to ask about fixture commits, so the named commit counts as green.
// The drill runs on the server itself, so the override refuses --host: a
// variable left set from tests never skips CI for a deploy over SSH.

import { execFile } from "node:child_process"

export type GreenCheck =
  /** Deploy this commit; `override` when PLATO_TEST_HOOKS=1 skipped CI. */
  | { ok: true; commit: string; override?: true }
  /** *Refused*: nothing changed. */
  | { ok: false; reason: string }

/**
 * The first commit with the deploy command and FR-013 (spec: Key Entities).
 * T012 names it here and in the README; until then nothing deploys.
 */
export const FIRST_DEPLOYABLE: string | undefined = undefined

/** CI's step that runs `scripts/docker-drill.sh` (.github/workflows/ci.yml). */
export const DRILL_STEP = "Restart and restore drill"

/** GET a `gh api` path; rejects with GhError. `{owner}/{repo}` is the checkout's. */
export type Api = (path: string) => Promise<unknown>

export class GhError extends Error {
  constructor(
    message: string,
    /** The HTTP status, when GitHub answered. */
    readonly status?: number
  ) {
    super(message)
  }
}

const REPO = "repos/{owner}/{repo}"
/** A commit named by its hash, as the command and the constant take it. */
const HASH = /^[0-9a-f]{7,40}$/i
/** Pages of push runs the newest-commit search reads before giving up. */
const MAX_PAGES = 10
/** How long one `gh api` call may take before the check refuses. */
const GH_TIMEOUT_MS = 60_000

export const ghApi: Api = (path) =>
  new Promise((resolve, reject) => {
    execFile(
      "gh",
      ["api", path],
      { maxBuffer: 64 * 1024 * 1024, timeout: GH_TIMEOUT_MS },
      (error, stdout, stderr) => {
        if (!error) {
          try {
            return resolve(JSON.parse(stdout))
          } catch {
            return reject(new GhError("gh api answered with invalid JSON"))
          }
        }
        if ((error as NodeJS.ErrnoException).code === "ENOENT")
          return reject(new GhError("gh is not installed"))
        if (
          (error as NodeJS.ErrnoException).code ===
          "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
        )
          return reject(new GhError("gh api answered with too much output"))
        if (error.killed)
          return reject(
            new GhError(`gh api took over ${GH_TIMEOUT_MS / 1000} seconds`)
          )
        const lines = stderr.trim().split("\n")
        const last = lines[lines.length - 1] || error.message
        const status = /\(HTTP (\d{3})\)/.exec(stderr)?.[1]
        reject(new GhError(last, status ? Number(status) : undefined))
      }
    )
  })

type Run = { id: number; head_sha: string; conclusion: string | null }
type Job = {
  conclusion: string | null
  steps?: { name: string; conclusion: string | null }[]
}

/** The commit to deploy: `commit`, or the newest green one when undefined. */
export async function greenCommit(
  commit: string | undefined,
  opts: {
    host?: string
    env?: Partial<Record<string, string>>
    api?: Api
    firstDeployable?: string
  } = {}
): Promise<GreenCheck> {
  const { host, env = process.env, api: rawApi = ghApi } = opts
  // Every answer the check reads is a JSON object; anything else (`null`, a
  // number) refuses like any other unexpected shape rather than crashing.
  const api: Api = async (path) => {
    const body = await rawApi(path)
    if (typeof body !== "object" || body === null)
      throw new GhError("gh api answered in an unexpected shape")
    return body
  }
  const first =
    "firstDeployable" in opts ? opts.firstDeployable : FIRST_DEPLOYABLE
  if (env.PLATO_TEST_HOOKS === "1") {
    if (host !== undefined)
      return {
        ok: false,
        reason:
          "PLATO_TEST_HOOKS=1 turns the CI check off, which only the local deploy drill may do. Unset it to deploy with --host.",
      }
    return commit
      ? { ok: true, commit, override: true }
      : {
          ok: false,
          reason:
            "With PLATO_TEST_HOOKS=1 the CI check is off, so name the commit.",
        }
  }
  if (first === undefined)
    return {
      ok: false,
      reason: "No first deployable commit is set yet (tasks T012).",
    }
  // A branch or tag name would resolve to a moving commit, not a fixed one.
  if (!HASH.test(first))
    return {
      ok: false,
      reason: `The first deployable commit, ${first}, is not a commit hash.`,
    }
  if (commit !== undefined && !HASH.test(commit))
    return {
      ok: false,
      reason: `"${commit}" is not a commit: name it by its hash, 7 to 40 hex digits.`,
    }
  try {
    // A mistyped constant would otherwise read as every commit failing.
    const firstSha = await resolve(api, first)
    if (firstSha === undefined)
      return {
        ok: false,
        reason: `The first deployable commit, ${first}, is not in the repository, or more than one commit starts with it.`,
      }
    // Off main (a force-push rewrote it), every run would read as diverged
    // and the newest-commit search would read every page before refusing.
    if (!(await descends(api, "main", firstSha)))
      return {
        ok: false,
        reason: `The first deployable commit, ${first}, is not on main.`,
      }
    return commit === undefined
      ? await newest(api, firstSha)
      : await named(api, commit.toLowerCase(), firstSha)
  } catch (error) {
    if (!(error instanceof GhError)) throw error
    return {
      ok: false,
      reason: `Could not ask CI with gh, so no commit counts as green: ${error.message}`,
    }
  }
}

async function named(
  api: Api,
  ref: string,
  first: string
): Promise<GreenCheck> {
  const sha = await resolve(api, ref)
  if (sha === undefined)
    return {
      ok: false,
      reason: `No commit ${ref} in the repository, or more than one starts with it: give more of its hash.`,
    }
  const short = sha.slice(0, 7)
  if (!(await descends(api, "main", sha)))
    return { ok: false, reason: `${short} is not on main.` }
  const since = await compare(api, sha, first)
  if (since !== "ahead" && since !== "identical")
    return {
      ok: false,
      reason:
        since === "behind"
          ? `${short} is older than the first deployable commit, ${first.slice(0, 7)}.`
          : `${short} does not descend from the first deployable commit, ${first.slice(0, 7)}.`,
    }
  const runs = await pushRuns(api, `head_sha=${sha}`)
  if (runs.length === 0)
    return {
      ok: false,
      reason: `${short} has no CI run from a push to main: only the newest commit of a push gets one.`,
    }
  const passed = runs.filter((r) => r.conclusion === "success")
  if (passed.length === 0)
    return {
      ok: false,
      reason: `${short}'s CI run did not pass (${runs[0].conclusion ?? "still running"}).`,
    }
  for (const run of passed)
    if (await drillPassed(api, run)) return { ok: true, commit: sha }
  return {
    ok: false,
    reason: `${short}'s CI run skipped the Docker drill, as it does for docs-only changes.`,
  }
}

async function newest(api: Api, first: string): Promise<GreenCheck> {
  // Commits already found off main or diverged from the first deployable
  // commit; another passed run of a commit on main is still checked.
  const skip = new Set<string>()
  const onMain = new Set<string>()
  for (let page = 1; page <= MAX_PAGES; page++) {
    const runs = await pushRuns(api, `status=success&page=${page}`)
    for (const run of runs) {
      const sha = run.head_sha
      if (skip.has(sha)) continue
      if (!onMain.has(sha)) {
        // Runs come newest first, so the first commit older than the first
        // deployable commit ends the search. One that diverged from it (a
        // force-push rewrote main) is passed over, not taken as older.
        // GitHub answers 404 for a commit it no longer has or one with no
        // common ancestor; the runs were readable, so that is no CI access
        // problem, and the commit is passed over like a diverged one.
        const status = await compare(api, sha, first)
        if (status === "behind") return noneGreen(first)
        if (
          (status !== "ahead" && status !== "identical") ||
          !(await descends(api, "main", sha))
        ) {
          skip.add(sha)
          continue
        }
        onMain.add(sha)
      }
      if (await drillPassed(api, run)) return { ok: true, commit: sha }
    }
    if (runs.length < 100) return noneGreen(first)
  }
  return {
    ok: false,
    reason: `No green commit in the newest ${MAX_PAGES * 100} passed runs on main; name a commit.`,
  }
}

/** The full hash of `ref`, or undefined when GitHub knows no such commit. */
async function resolve(api: Api, ref: string): Promise<string | undefined> {
  try {
    const body = (await api(`${REPO}/commits/${ref}`)) as { sha?: unknown }
    const sha = shaped(body.sha, "string")
    // A branch or tag with an all-hex name resolves too, to a moving commit.
    return sha.startsWith(ref.toLowerCase()) ? sha : undefined
  } catch (error) {
    // GitHub answers 422 for an unknown or ambiguous hash. A 404 means the
    // repository itself cannot be seen: no CI access rather than no commit.
    if (error instanceof GhError && error.status === 422) return undefined
    throw error
  }
}

function noneGreen(first: string): GreenCheck {
  return {
    ok: false,
    reason: `No green commit on main since the first deployable commit, ${first.slice(0, 7)}.`,
  }
}

/** CI's runs for pushes to main, newest first. */
async function pushRuns(api: Api, query: string): Promise<Run[]> {
  const body = (await api(
    `${REPO}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=100&${query}`
  )) as { workflow_runs?: unknown }
  const runs = shaped(body.workflow_runs, "array")
  for (const run of runs) {
    const r = run as Partial<Run> | null
    if (typeof r?.id !== "number" || typeof r.head_sha !== "string")
      throw new GhError("gh api answered in an unexpected shape")
  }
  return runs as Run[]
}

/** Whether `head` is `base` or descends from it. */
async function descends(
  api: Api,
  head: string,
  base: string
): Promise<boolean> {
  const status = await compare(api, head, base)
  return status === "ahead" || status === "identical"
}

/**
 * GitHub's compare status of `head` against `base`: ahead, behind, identical
 * or diverged, or missing when GitHub answers 404 (a commit it no longer has,
 * or no common ancestor). Callers have already read from the repository, so a
 * 404 here is about the commits, not CI access.
 */
async function compare(api: Api, head: string, base: string): Promise<string> {
  try {
    const { status } = (await api(
      `${REPO}/compare/${base}...${head}?per_page=1`
    )) as { status?: unknown }
    return shaped(status, "string")
  } catch (error) {
    if (error instanceof GhError && error.status === 404) return "missing"
    throw error
  }
}

/** Whether every job of the run passed and the Docker drill step ran in one. */
async function drillPassed(api: Api, run: Run): Promise<boolean> {
  const body = (await api(
    `${REPO}/actions/runs/${run.id}/jobs?per_page=100`
  )) as { jobs?: unknown }
  const jobs = shaped(body.jobs, "array") as (Job | null)[]
  if (
    jobs.some(
      (j) =>
        typeof j !== "object" ||
        j === null ||
        (j.steps !== undefined && !Array.isArray(j.steps))
    )
  )
    throw new GhError("gh api answered in an unexpected shape")
  return (
    jobs.length > 0 &&
    jobs.every((j) => j?.conclusion === "success") &&
    jobs.some((j) =>
      j?.steps?.some(
        (s) => s?.name === DRILL_STEP && s.conclusion === "success"
      )
    )
  )
}

/** `value` when it has the type; otherwise GhError, so the check refuses. */
function shaped(value: unknown, type: "string"): string
function shaped(value: unknown, type: "array"): unknown[]
function shaped(value: unknown, type: "string" | "array"): unknown {
  if (type === "array" ? Array.isArray(value) : typeof value === type)
    return value
  throw new GhError("gh api answered in an unexpected shape")
}
