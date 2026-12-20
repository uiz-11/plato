// The shared builder (spec FR-017–FR-019): runs a *Building* build stage by
// stage until it ends or stops. The app runner and the builder evaluation
// call it with their own database, connection and publisher; both see the
// same stages and activity log.
//
// Errors from a step (provider failures, `StepNeedsApproval`,
// `BuildNotRunning`, aborts) propagate: the caller decides whether to retry,
// pause or stop. Committed steps replay on the next call.

import type { Db } from "@/lib/db/client"

import type { BuildSnapshot } from "./machine"
import type { BuilderModel } from "./model"
import { STAGES, type DisplayCheck, type Publisher } from "./stages"
import { applyEvent, type DoneHook, loadBuild, StepStore } from "./store"
import { fetchPublic, type FetchedPage } from "@/lib/tutor/web"
import { isPartKind } from "./types"
import type { Workspace } from "./workspace"
import { reasonOf } from "./gates"

export interface BuilderDeps {
  db: Db
  buildId: string
  request: { id: string; text: string }
  model: BuilderModel
  workspace: Workspace
  /** Milliseconds since the epoch. */
  now: () => number
  publish: Publisher
  /** Course ids in use in every catalog root. */
  takenIds: () => ReadonlySet<string>
  displayCheck?: DisplayCheck | null
  /**
   * Write corrections (v1.5 D18): off unless a build, or a test, turns it on.
   */
  corrections?: boolean
  /**
   * Copies the course and its source store into the workspace, for a lesson
   * or checkpoint build (v1.2 D32).
   */
  seed?: (workspace: Workspace) => void
  /** Runs in the transaction that ends the build *Done* (v1.2 D39, D44). */
  onDone?: DoneHook
  fetchPage?: (url: string, signal?: AbortSignal) => Promise<FetchedPage>
  signal?: AbortSignal
  /** The learner chose Continue on an interrupted step (FR-013). */
  approveRepeat?: boolean
  /**
   * The step store to run with. A caller that retries after a temporary
   * failure passes the same store, so the failed step repeats in place as a
   * retry rather than counting as an interruption (FR-013).
   */
  store?: StepStore
}

/**
 * Runs the build until it is no longer *Building*: *Done*, *Not built*, or
 * stopped by the caller. Returns the final snapshot.
 */
export async function runBuilder(deps: BuilderDeps): Promise<BuildSnapshot> {
  const store =
    deps.store ??
    new StepStore(deps.db, deps.buildId, {
      now: deps.now,
      approveRepeat: deps.approveRepeat,
    })
  for (;;) {
    deps.signal?.throwIfAborted()
    const snap = loadBuild(deps.db, deps.buildId)
    if (snap.state !== "building") return snap
    store.beginAttempt()
    const outcome = await STAGES[snap.stage]({
      store,
      model: deps.model,
      signal: deps.signal,
      ws: deps.workspace,
      kind: snap.targetKind,
      target:
        isPartKind(snap.targetKind) && snap.targetId
          ? { kind: snap.targetKind, id: snap.targetId }
          : null,
      buildId: deps.buildId,
      seed: deps.seed,
      request: deps.request,
      attempt: snap.stages[snap.stage].attempts,
      now: deps.now,
      fetchPage:
        deps.fetchPage ?? ((url, signal) => fetchPublic(url, { signal })),
      displayCheck: deps.displayCheck ?? null,
      corrections: deps.corrections ?? false,
      publish: deps.publish,
      takenIds: deps.takenIds,
    })
    const at = deps.now()
    switch (outcome.type) {
      case "passed":
        applyEvent(
          deps.db,
          deps.buildId,
          {
            type: "gate_passed",
            result: outcome.result,
            courseId: outcome.courseId,
          },
          at,
          deps.onDone
        )
        break
      case "failed":
        applyEvent(
          deps.db,
          deps.buildId,
          {
            type: "gate_failed",
            // What cannot be repaired is the reason, whatever else failed.
            reason: reasonOf(
              [...outcome.problems].sort(
                (a, b) => Number(!!b.final) - Number(!!a.final)
              )
            ),
            final: outcome.problems.some((p) => p.final),
          },
          at
        )
        break
      case "declined":
        applyEvent(
          deps.db,
          deps.buildId,
          { type: "decline", reason: outcome.reason },
          at
        )
        break
    }
  }
}
