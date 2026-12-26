import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { checkEnvOrExit, startupProblems } from "./env"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-env-"))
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

  it("passes development with nothing set", () => {
    expect(startupProblems({ NODE_ENV: "development" })).toEqual([])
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

})

describe("the teacher's settings", () => {
  const problems = (env: Record<string, string>) =>
    startupProblems({ ...production(), ...env })

  it("may be unset or empty", () => {
    expect(problems({ PLATO_TEACHER: "", PLATO_CLAUDE: "" })).toEqual([])
    expect(
      problems({ PLATO_TEACHER: "a-teacher_2", PLATO_CLAUDE: "/bin/claude" })
    ).toEqual([])
  })

  it("has a name that stays inside its folders, and a full path", () => {
    expect(problems({ PLATO_TEACHER: "../x" })).toEqual([
      expect.stringMatching(/PLATO_TEACHER must be an agent's name/),
    ])
    expect(problems({ PLATO_CLAUDE: "claude" })).toEqual([
      expect.stringMatching(/PLATO_CLAUDE must be a full path/),
    ])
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
