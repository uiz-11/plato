// The app's display check (spec FR-017; plan: In-app publication). Headless
// Chromium opens the draft through this server's own preview route, under a
// grant for that build's workspace, and may reach nothing but the app. One
// check runs at a time, each in a browser of its own that closes after it,
// so the host carries at most one browser beside the app.

import type { DisplayCheck } from "@/lib/builder/stages"
import { readAuthConfig } from "@/lib/auth/config"
import {
  displayCheck,
  type DisplayCheckResult,
} from "@/scripts/lib/display-check"

import { grantPreview } from "./preview"

/** The browser could not start: a host problem, not the course's. */
export class DisplayCheckUnavailable extends Error {
  constructor(cause: unknown) {
    super(
      `The display check could not start its browser: ${(cause as Error)?.message ?? cause}`,
      { cause }
    )
  }
}

/** The address this server answers on, from inside the host. */
export function selfURL(
  env: Record<string, string | undefined> = process.env
): string {
  const host = env.HOSTNAME
  const loopback =
    !host || ["0.0.0.0", "::", "[::]", "localhost"].includes(host)
  const name = loopback
    ? "127.0.0.1"
    : host.includes(":") && !host.startsWith("[")
      ? `[${host}]`
      : host
  return `http://${name}:${env.PORT || 3000}`
}

/** Maps the check's failures onto the lessons the builder fixes. */
export function displayProblems(
  result: Pick<DisplayCheckResult, "failures">
): { lesson: string | null; message: string }[] {
  return result.failures.map((f) => ({
    lesson: f.item?.split("/")[0] ?? null,
    message: `${f.viewport} ${f.label}: ${f.detail}`,
  }))
}

let queue: Promise<unknown> = Promise.resolve()

/** Runs `task` after every check before it has finished. */
function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task)
  queue = run.catch(() => {})
  return run
}

export function appDisplayCheck(
  opts: {
    baseURL?: string
    check?: typeof displayCheck
  } = {}
): DisplayCheck {
  const check = opts.check ?? displayCheck
  return (root, courseId, signal) =>
    oneAtATime(async () => {
      signal?.throwIfAborted()
      const auth = readAuthConfig()
      const grant = grantPreview(root, courseId)
      try {
        const result = await check({
          app: {
            baseURL: opts.baseURL ?? selfURL(),
            headers: auth ? { authorization: `Bearer ${auth.passcode}` } : {},
          },
          courseId,
          outDir: null,
          grant: grant.token,
          signal,
        }).catch((error: unknown) => {
          if (signal?.aborted) throw error
          if (/Executable doesn't exist|Failed to launch/.test(String(error)))
            throw new DisplayCheckUnavailable(error)
          throw error
        })
        return { failures: displayProblems(result) }
      } finally {
        grant.end()
      }
    })
}
