import { sql } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createHarness, type Harness } from "@/test/runner"

import { claimNotices } from "./notices"
import type { PartNamer } from "./part-label"

// When the second part of a failure sentence is offered (v1.6 T009, FR-010):
// "; you can try again." for a lesson or checkpoint, "; you can edit your
// request or rebuild it from a step." for a course. Each rule has a case with
// a positive control, so removing its line in `failureText` turns one red.

let h: Harness
beforeEach(() => {
  h = createHarness()
})
afterEach(() => h.close())

const TRY_AGAIN =
  "Lesson 1's draft didn't pass Plato's checks; you can try again."
const TRY_AGAIN_NOT = "Lesson 1's draft didn't pass Plato's checks."
const REBUILD =
  "The course outline didn't pass Plato's checks; you can edit your request or rebuild it from a step."
const REBUILD_NOT = "The course outline didn't pass Plato's checks."

const name: PartNamer = () => "Lesson 1: Intro"
let seq = 0

function request(id: string) {
  h.db.run(
    sql`INSERT INTO course_request (id, text, created_at) VALUES (${id}, 'Teach me tides', ${h.clock.t})`
  )
}

/** A build of `requestId`; a `not_built` one also gets its notice. */
function make(
  id: string,
  requestId: string,
  o: {
    state: "queued" | "not_built"
    origin?: "app" | "operator"
    kind?: "outline" | "lesson"
    target?: string
    stage?: string
  }
) {
  const kind = o.kind ?? "outline"
  const origin = o.origin ?? "app"
  const stage = o.stage ?? (kind === "lesson" ? "write" : "scope")
  h.db.run(sql`INSERT INTO build
      (id, seq, request_id, origin, target_kind, target_id, course_id, state,
       stage, progress, created_at, progress_at, updated_at)
    VALUES (${id}, ${++seq}, ${requestId}, ${origin}, ${kind},
      ${kind === "lesson" ? (o.target ?? "l1") : null},
      ${kind === "lesson" ? "tides" : null},
      'queued', ${stage}, 0, ${h.clock.t}, ${h.clock.t}, ${h.clock.t})`)
  if (o.state !== "not_built") return
  h.db.run(sql`UPDATE build SET state = 'not_built',
    not_built_reason = 'a check failed', started_at = ${h.clock.t},
    finished_at = ${h.clock.t + 1}, updated_at = ${h.clock.t + 1}
    WHERE id = ${id}`)
  // The trigger notes app builds only: write what it would have.
  if (origin !== "app")
    h.db.run(
      sql`INSERT INTO build_notice (build_id, kind, created_at) VALUES (${id}, 'not_built', ${h.clock.t})`
    )
}

/** The failed build's sentence, as its notice (and so its toast) shows it. */
function reasonOf(buildId: string, blocked = false): string | null {
  const t = h.clock.t + 10
  // Stale claims, so the same notice can be read again.
  const [n] = claimNotices(h.db, "s", t, t + 1, name, () => blocked).filter(
    (x) => x.buildId === buildId
  )
  return n?.reason ?? null
}

describe("a lesson's Try again", () => {
  it("is offered, and not while ChatGPT cannot build", () => {
    request("r")
    make("b", "r", { state: "not_built", kind: "lesson" })
    expect(reasonOf("b")).toBe(TRY_AGAIN)
    expect(reasonOf("b", true)).toBe(TRY_AGAIN_NOT)
  })

  it("goes when a later build of the same lesson replaced it, not for another lesson", () => {
    request("r")
    make("b", "r", { state: "not_built", kind: "lesson", target: "l1" })
    // Another lesson's build does not replace it.
    make("other", "r", { state: "queued", kind: "lesson", target: "l2" })
    expect(reasonOf("b")).toBe(TRY_AGAIN)
    make("again", "r", { state: "queued", kind: "lesson", target: "l1" })
    expect(reasonOf("b")).toBe(TRY_AGAIN_NOT)
  })
})

describe("a course's edit and rebuild", () => {
  it("is offered for an app outline build", () => {
    request("r")
    make("b", "r", { state: "not_built" })
    expect(reasonOf("b")).toBe(REBUILD)
  })

  it("is not offered for a build that is not an app's", () => {
    request("r")
    make("b", "r", { state: "not_built", origin: "operator" })
    expect(reasonOf("b")).toBe(REBUILD_NOT)
  })

  it("goes when a later build replaced it", () => {
    request("r")
    make("b", "r", { state: "not_built" })
    expect(reasonOf("b")).toBe(REBUILD)
    make("later", "r", { state: "queued" })
    expect(reasonOf("b")).toBe(REBUILD_NOT)
  })
})
