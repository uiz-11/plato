import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { applyEvent } from "@/lib/builder/store"
import { build, buildStage } from "@/lib/db/schema"
import { createHarness, type Harness } from "@/test/runner"

import { canStartOver, startOver, type ActionDeps } from "./requests"

// What the runner and the learner's actions do with build kinds (v1.2 T002;
// decisions D18, D19).

let h: Harness
beforeEach(() => {
  h = createHarness()
})
afterEach(() => h.close())

const asKind = (buildId: string, targetKind: "outline") =>
  h.db.update(build).set({ targetKind }).where(eq(build.id, buildId)).run()

function actions(): ActionDeps {
  return {
    db: h.db,
    connection: {
      status: () => ({
        state: "connected",
        active: { id: "r1", usageLimited: false },
      }),
      clearUsageLimit: () => {},
    },
    runner: {
      poke: () => {},
      approveRepeat: () => {},
      wakeRetry: () => {},
      cancel: (id) => h.runner.cancel(id),
      carryWorkspace: () => false,
      dropWorkspace: () => {},
      replace: () => Promise.resolve({ cancelled: false, reason: "ended" }),
    },
    catalog: () => ({ published: [], notBuilt: [] }),
    now: () => h.clock.t,
  }
}

describe("Start over by kind (D18)", () => {
  /** A build that failed Key questions on its third attempt. */
  function failed(kind: "outline" | "lesson") {
    const r = h.submit("leap-years")
    if (kind === "outline") asKind(r.buildId, "outline")
    else
      h.db
        .update(build)
        .set({ targetKind: "lesson", targetId: "one", courseId: "c" })
        .where(eq(build.id, r.buildId))
        .run()
    applyEvent(h.db, r.buildId, { type: "start" }, h.clock.t)
    for (let i = 0; i < 3; i++)
      applyEvent(
        h.db,
        r.buildId,
        { type: "gate_failed", reason: "Bad" },
        h.clock.t
      )
    expect(
      h.db
        .select()
        .from(buildStage)
        .where(eq(buildStage.buildId, r.buildId))
        .all()
        .some((s) => s.status === "failed" && s.attempts === 3)
    ).toBe(true)
    return r
  }

  it("keeps an outline build an outline build", () => {
    const r = failed("outline")
    const again = startOver(actions(), r.buildId)
    expect(again.ok).toBe(true)
    const next = h.db
      .select()
      .from(build)
      .where(eq(build.startOverOf, r.buildId))
      .get()!
    expect(next.targetKind).toBe("outline")
  })

  it("is not offered for a lesson build, which has Try again", () => {
    const r = failed("lesson")
    expect(canStartOver(h.db, r.buildId, [])).toBe(false)
  })
})
