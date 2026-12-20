import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { checkEnvOrExit, startupProblems, startupWarnings } from "./env"

let dir: string
let content: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-env-"))
  content = join(dir, "content")
  mkdirSync(content)
  writeFileSync(join(content, "published.json"), '{ "courses": [] }')
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const production = () => ({
  NODE_ENV: "production",
  PLATO_DB_PATH: join(dir, "data", "plato.db"),
  PLATO_PASSCODE: "a-passcode-of-twenty-plus",
  PLATO_COOKIE_SECRET: "a-cookie-secret",
  PLATO_CONTENT_DIR: content,
})

describe("startupProblems", () => {
  it("passes a complete production environment", () => {
    expect(startupProblems(production())).toEqual([])
    expect(
      startupProblems({ ...production(), PLATO_TIME_ZONE: "Europe/Berlin" })
    ).toEqual([])
  })

  it("refuses a relative PLATO_BUILT_DIR in production", () => {
    expect(
      startupProblems({ ...production(), PLATO_BUILT_DIR: "built" })
    ).toEqual(['PLATO_BUILT_DIR must be an absolute path, got "built"'])
    expect(
      startupProblems({ ...production(), PLATO_BUILT_DIR: join(dir, "built") })
    ).toEqual([])
  })

  it("refuses the fixture builder outside tests (T009)", () => {
    expect(
      startupProblems({ ...production(), PLATO_BUILDER_FIXTURE: "leap-years" })
    ).toEqual([
      "PLATO_BUILDER_FIXTURE is set without PLATO_TEST_HOOKS=1. It is for tests only; unset it.",
    ])
    const tests = { ...production(), PLATO_TEST_HOOKS: "1" }
    expect(
      startupProblems({ ...tests, PLATO_BUILDER_FIXTURE: "leap-years" })
    ).toEqual([])
    expect(
      startupProblems({ ...tests, PLATO_BUILDER_FIXTURE: "tides" })
    ).toEqual([
      'PLATO_BUILDER_FIXTURE must be one of leap-years, how-encryption-works, got "tides"',
    ])
  })

  it("refuses the tutor's silence limit outside tests (v2 D8)", () => {
    expect(
      startupProblems({ ...production(), PLATO_TUTOR_SILENCE_MS: "300" })
    ).toEqual([
      "PLATO_TUTOR_SILENCE_MS is set without PLATO_TEST_HOOKS=1. It is for tests only; unset it.",
    ])
    const tests = { ...production(), PLATO_TEST_HOOKS: "1" }
    expect(
      startupProblems({ ...tests, PLATO_TUTOR_SILENCE_MS: "300" })
    ).toEqual([])
    expect(
      startupProblems({ ...tests, PLATO_TUTOR_SILENCE_MS: "abc" })
    ).toEqual([
      'PLATO_TUTOR_SILENCE_MS must be a whole number of milliseconds, got "abc"',
    ])
  })

  it("passes development with nothing set but content", () => {
    expect(
      startupProblems({ NODE_ENV: "development", PLATO_CONTENT_DIR: content })
    ).toEqual([])
  })

  it("reports every problem at once", () => {
    expect(
      startupProblems({
        NODE_ENV: "production",
        PLATO_PASSCODE: "short",
        PLATO_TIME_ZONE: "Mars/Olympus",
      })
    ).toEqual([
      "PLATO_PASSCODE must be at least 20 characters; PLATO_COOKIE_SECRET is not set",
      'PLATO_TIME_ZONE is not a known time zone: "Mars/Olympus"',
      "PLATO_DB_PATH is not set",
    ])
  })

  it("asks nothing of the content folder: v2 has no courses to publish (T011 D132)", () => {
    expect(
      startupProblems({
        ...production(),
        PLATO_CONTENT_DIR: join(dir, "nowhere"),
      })
    ).toEqual([])
  })

  it("requires an absolute database path in production", () => {
    expect(
      startupProblems({ ...production(), PLATO_DB_PATH: "plato.db" })
    ).toEqual(['PLATO_DB_PATH must be an absolute path, got "plato.db"'])
  })
})

describe("PLATO_SERVICE", () => {
  const service = () => ({
    ...production(),
    PLATO_SERVICE: "1",
    HOSTNAME: "127.0.0.1",
  })

  it("is 1 or unset", () => {
    expect(startupProblems(service())).toEqual([])
    expect(startupProblems({ ...service(), PLATO_SERVICE: "true" })).toEqual([
      expect.stringMatching(/PLATO_SERVICE must be 1 or unset/),
    ])
  })

  it("refuses a HOSTNAME other than 127.0.0.1", () => {
    for (const HOSTNAME of ["0.0.0.0", "localhost", undefined]) {
      expect(startupProblems({ ...service(), HOSTNAME })).toEqual([
        expect.stringMatching(/needs HOSTNAME=127.0.0.1/),
      ])
    }
    // Without the service any HOSTNAME is the operator's business.
    expect(startupProblems({ ...production(), HOSTNAME: "0.0.0.0" })).toEqual(
      []
    )
  })

  it("gives no warning about mounted volumes", () => {
    mkdirSync(join(dir, "data"))
    expect(startupWarnings(production())).not.toEqual([])
    expect(startupWarnings(service())).toEqual([])
  })
})

describe("startupWarnings", () => {
  it("warns in production when the database is not on a mounted volume", () => {
    // A temp directory is on the same device as its parent.
    mkdirSync(join(dir, "data"))
    const [warning] = startupWarnings(production())
    expect(warning).toMatch(/not on its own mounted volume/)
    expect(warning).toContain(join(dir, "data"))
  })

  it("warns when the built courses are not on a mounted volume", () => {
    // /dev/shm stands in for the database's mounted volume. Nothing is
    // written: the check only reads devices.
    if (statSync("/dev/shm").dev === statSync("/").dev) return
    if (statSync(dir).dev !== statSync("/").dev) return // tmp is a mount here
    const env = { ...production(), PLATO_DB_PATH: "/dev/shm/plato.db" }
    expect(startupWarnings(env)).toEqual([])
    // Its own volume is fine; the container's filesystem is not.
    expect(
      startupWarnings({ ...env, PLATO_BUILT_DIR: "/dev/shm/plato-built" })
    ).toEqual([])
    expect(
      startupWarnings({ ...env, PLATO_BUILT_DIR: join(dir, "built") })
    ).toEqual([
      expect.stringMatching(/PLATO_BUILT_DIR .* is not on a mounted volume/),
    ])
  })

  it("warns when the ChatGPT credentials are not on a mounted volume", () => {
    if (statSync("/dev/shm").dev === statSync("/").dev) return
    if (statSync(dir).dev !== statSync("/").dev) return // tmp is a mount here
    const env = { ...production(), PLATO_DB_PATH: "/dev/shm/plato.db" }
    expect(
      startupWarnings({ ...env, PLATO_CREDENTIALS_DIR: "/dev/shm/creds" })
    ).toEqual([])
    expect(
      startupWarnings({ ...env, PLATO_CREDENTIALS_DIR: join(dir, "creds") })
    ).toEqual([
      expect.stringMatching(
        /PLATO_CREDENTIALS_DIR .* is not on a mounted volume/
      ),
    ])
  })

  it("reports both volumes when neither is mounted", () => {
    if (statSync(dir).dev !== statSync("/").dev) return // tmp is a mount here
    mkdirSync(join(dir, "data"))
    const warnings = startupWarnings({
      ...production(),
      PLATO_BUILT_DIR: join(dir, "built"),
    })
    expect(warnings).toEqual([
      expect.stringMatching(/^PLATO_DB_PATH .* not on its own mounted volume/),
      expect.stringMatching(/^PLATO_BUILT_DIR .* not on a mounted volume/),
    ])
    // Unset, it follows the database, whose warning covers it.
    expect(startupWarnings(production())).toHaveLength(1)
  })

  it("says nothing outside production or when the path is invalid", () => {
    expect(
      startupWarnings({ ...production(), NODE_ENV: "development" })
    ).toEqual([])
    expect(startupWarnings({ NODE_ENV: "production" })).toEqual([])
  })
})

describe("checkEnvOrExit", () => {
  it("exits with the problems listed", () => {
    const exit = vi
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as never)
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
    checkEnvOrExit({ ...production(), PLATO_COOKIE_SECRET: "" })
    expect(exit).toHaveBeenCalledWith(1)
    expect(error.mock.calls[0][0]).toMatch(
      /Plato cannot start[\s\S]*- PLATO_COOKIE_SECRET is not set/
    )
  })

  it("returns when the environment is valid", () => {
    const exit = vi
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as never)
    vi.spyOn(console, "warn").mockImplementation(() => {})
    checkEnvOrExit(production())
    expect(exit).not.toHaveBeenCalled()
  })
})
