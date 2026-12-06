import { readFileSync } from "node:fs"

import { afterEach, describe, expect, it, vi } from "vitest"

import { DRILL_STEP, ghApi, GhError, greenCommit, type Api } from "./green"
import recorded from "./green.runs.json"

// The green-commit check (tasks T005; spec FR-005) against recorded runs: the
// `gh api` answers for this repository's CI on 2026-12-05, trimmed to the
// fields the check reads. f0bcae4 stands in for the first deployable commit
// that T012 sets; the failed and cancelled runs predate it, so those cases
// use the older 3d327f1.

const runs = recorded as Record<string, unknown>
const SUCCESS_RUNS =
  "repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=100&status=success&page=1"

/** Answers from the recording; `from` drops the newer passed runs. */
function replay(from?: string): Api {
  return async (path) => {
    if (!(path in runs)) throw new Error(`Not recorded: ${path}`)
    const body = runs[path] as {
      error?: { status: number; message: string }
      workflow_runs?: { head_sha: string }[]
    }
    if (body.error) throw new GhError(body.error.message, body.error.status)
    if (path === SUCCESS_RUNS && from && body.workflow_runs) {
      const i = body.workflow_runs.findIndex((r) => r.head_sha.startsWith(from))
      if (i < 0) throw new Error(`Not recorded: ${from}`)
      return { workflow_runs: body.workflow_runs.slice(i) }
    }
    return body
  }
}

const env = {}
const check = (commit?: string, first = "f0bcae4", api = replay()) =>
  greenCommit(commit, { env, api, firstDeployable: first })

describe("greenCommit with CI", () => {
  it("takes the newest passed push run on main with the Docker drill", async () => {
    expect(await check()).toEqual({
      ok: true,
      commit: "af12cadea16c9c8b8a2f4dd433d96f1ec82d4ded",
    })
  })

  it("passes over a docs-only commit for the newest", async () => {
    // 0606d7e's run passed but skipped the drill; bcb0b85 came before it.
    expect(await check(undefined, "f0bcae4", replay("0606d7e"))).toEqual({
      ok: true,
      commit: "bcb0b856c1b3ddb6d0f977c93174799b779bee85",
    })
  })

  it("stops at the first deployable commit", async () => {
    expect(await check(undefined, "f0bcae4", replay("7bcacb4"))).toEqual({
      ok: false,
      reason: expect.stringMatching(/No green commit on main since .*f0bcae4/),
    })
  })

  it("takes a named green commit by its full hash", async () => {
    expect(await check("68038ef")).toEqual({
      ok: true,
      commit: "68038efdb0d2e62e60d01dfe66b2d4b78fb2cf11",
    })
  })

  it.each([
    ["b9e177a", "f0bcae4", /skipped the Docker drill/],
    ["dddd2b0", "f0bcae4", /older than the first deployable commit, f0bcae4/],
    ["dddd2b0", "3d327f1", /did not pass \(failure\)/],
    ["03429df", "3d327f1", /did not pass \(cancelled\)/],
    ["25e3006", "f0bcae4", /25e3006 is not on main/],
    ["deadbee", "f0bcae4", /No commit deadbee/],
    ["68038ef", "fffffff", /first deployable commit, fffffff, is not in/],
    ["68038ef", "main", /first deployable commit, main, is not a commit hash/],
  ])("refuses %s (first deployable %s)", async (commit, first, reason) => {
    expect(await check(commit, first)).toEqual({
      ok: false,
      reason: expect.stringMatching(reason),
    })
  })

  it("refuses a commit with no common ancestor as off main, not as no CI access", async () => {
    const sha = "68038efdb0d2e62e60d01dfe66b2d4b78fb2cf11"
    const recordedApi = replay()
    const api: Api = (path) =>
      path === `repos/{owner}/{repo}/compare/${sha}...main?per_page=1`
        ? Promise.reject(new GhError("gh: Not Found (HTTP 404)", 404))
        : recordedApi(path)
    expect(await check("68038EF", "f0bcae4", api)).toEqual({
      ok: false,
      reason: expect.stringMatching(/68038ef is not on main/),
    })
  })

  it("refuses at once when the first deployable commit is off main", async () => {
    const first = "f0bcae42dc6efc4998c18c0ce7718a6503745fe7"
    const recordedApi = replay()
    const api = vi.fn<Api>((path) =>
      path === `repos/{owner}/{repo}/compare/${first}...main?per_page=1`
        ? Promise.resolve({ status: "diverged" })
        : recordedApi(path)
    )
    expect(await check(undefined, "f0bcae4", api)).toEqual({
      ok: false,
      reason: expect.stringMatching(/f0bcae4, is not on main/),
    })
    expect(api).toHaveBeenCalledTimes(2)
  })

  it("names the drill step CI runs", async () => {
    const { jobs } = runs[
      "repos/{owner}/{repo}/actions/runs/47461585123/jobs?per_page=100"
    ] as { jobs: { steps: { name: string }[] }[] }
    expect(jobs[0].steps.map((s) => s.name)).toContain(DRILL_STEP)
    // The workflow as it is now, so renaming the step fails here rather
    // than refusing every deploy.
    const ci = readFileSync(
      new URL("../../../.github/workflows/ci.yml", import.meta.url),
      "utf8"
    )
    expect(ci).toContain(`- name: ${DRILL_STEP}\n`)
  })

  it("refuses without asking CI until a first deployable commit is set", async () => {
    const api = vi.fn<Api>()
    expect(
      await greenCommit("68038ef", { env, api, firstDeployable: undefined })
    ).toEqual({
      ok: false,
      reason: expect.stringMatching(/No first deployable commit/),
    })
    expect(api).not.toHaveBeenCalled()
  })

  it("refuses an all-hex branch or tag name, which moves", async () => {
    // GitHub resolves a ref named cafe123 to the commit it points at.
    const api: Api = async (path) =>
      path.endsWith("/commits/cafe123")
        ? { sha: "68038efdb0d2e62e60d01dfe66b2d4b78fb2cf11" }
        : replay()(path)
    expect(await check("cafe123", "f0bcae4", api)).toEqual({
      ok: false,
      reason: expect.stringMatching(/No commit cafe123/),
    })
  })

  it("refuses a name that is not a commit hash", async () => {
    const api = vi.fn<Api>()
    for (const commit of ["main", "HEAD~1", "68038e", "../../x"])
      expect(await check(commit, "f0bcae4", api)).toMatchObject({ ok: false })
    expect(api).not.toHaveBeenCalled()
  })
})

describe("greenCommit without CI access", () => {
  afterEach(() => vi.unstubAllEnvs())

  it("refuses when gh fails", async () => {
    const api: Api = () =>
      Promise.reject(
        new GhError("To get started with GitHub CLI, run: gh auth login")
      )
    expect(await check("68038ef", "f0bcae4", api)).toEqual({
      ok: false,
      reason: expect.stringMatching(/Could not ask CI.*gh auth login/),
    })
  })

  it("refuses when gh is not installed", async () => {
    vi.stubEnv("PATH", "/nonexistent")
    expect(await check(undefined, "f0bcae4", ghApi)).toEqual({
      ok: false,
      reason: expect.stringMatching(/Could not ask CI.*gh is not installed/),
    })
  })
})

// The deploy drill's CI-check override (tasks T002; plan: Verification).

const hooks = { PLATO_TEST_HOOKS: "1" }

describe("greenCommit", () => {
  it("takes the named commit as green with PLATO_TEST_HOOKS=1", async () => {
    expect(await greenCommit("abc1234", { env: hooks })).toEqual({
      ok: true,
      commit: "abc1234",
      override: true,
    })
  })

  it("needs a named commit with the override, as there is no CI to ask", async () => {
    expect(await greenCommit(undefined, { env: hooks })).toEqual({
      ok: false,
      reason: expect.stringMatching(/name the commit/),
    })
  })

  it("keeps the override to local runs, never a deploy with --host", async () => {
    expect(
      await greenCommit("abc1234", { host: "me@home", env: hooks })
    ).toEqual({
      ok: false,
      reason: expect.stringMatching(/Unset it to deploy with --host/),
    })
  })

  it("never skips CI without PLATO_TEST_HOOKS=1", async () => {
    const api: Api = () => Promise.reject(new GhError("offline"))
    for (const env of [{}, { PLATO_TEST_HOOKS: "" }, { PLATO_TEST_HOOKS: "0" }])
      expect(
        await greenCommit("abc1234", { env, api, firstDeployable: "f0bcae4" })
      ).toMatchObject({ ok: false })
  })
})
