// Editing a request (v1.5 FR-005, FR-006; plan "Edit a request"; tasks
// T005). One action with the request, the new text and what the dialog was
// opened on (D41). **Save** only writes the text; **Save and rebuild** also
// rebuilds the outline from Key questions, as v1.4's rebuild does. Every
// check is made again inside one transaction under the publication lock, so
// a refusal writes nothing.

import { randomUUID } from "node:crypto"

import { and, desc, eq, gt, inArray, ne } from "drizzle-orm"

import { applyEvent, type Conn } from "@/lib/builder/store"
import { COURSE_KINDS, type BuildState } from "@/lib/builder/types"
import type { ConnectionState } from "@/lib/chatgpt/state"
import { build, buildStage, courseRequest } from "@/lib/db/schema"

import { enqueueBuild } from "./queue"
import { usable, type ActionDeps, type ActionRunner } from "./requests"

/**
 * What the dialog was opened on (D41): the request's latest outline build as
 * the page rendered it, or all null for a request with no build.
 */
export interface EditSeen {
  buildId: string | null
  state: BuildState | null
  /** Any of the build's stages has `attempts > 0` (plan: Started). */
  started: boolean
}

/** What the dialog's button does for a state (wireframes, table B). */
export type EditOffer = "save" | "rebuild"

export type EditResult =
  /** Saved; `buildId` is the new build when it rebuilt. */
  | { ok: true; buildId: string | null; usageLimited: boolean }
  /** The text is the saved text after trimming: nothing to save. */
  | { ok: false; reason: "unchanged" }
  /** **Save** on a state that needs **Save and rebuild**: nothing saved. */
  | { ok: false; reason: "rebuild" }
  /** _Building_, pausing, ended _Done_, or the outline published. */
  | { ok: false; reason: "not_offered" }
  /**
   * The build changed since the dialog opened (D41), and `now` is what it
   * would be opened on now; null when the request was deleted (D44).
   */
  | { ok: false; reason: "changed"; now: EditSeen | null }
  /** **Save and rebuild** needs a usable connection, as a rebuild does. */
  | { ok: false; reason: "connection"; state: ConnectionState }

/** What editing needs of the runner, besides the other actions' needs. */
export interface EditRunner extends ActionRunner {
  /**
   * Runs `write` under the publication lock and cleans up the build it
   * ended (`BuildRunner.exclusive`).
   */
  exclusive<T>(write: () => { result: T; ended: string | null }): Promise<T>
}

export interface EditDeps extends ActionDeps {
  runner: EditRunner
}

const NONE: EditSeen = { buildId: null, state: null, started: false }

/**
 * The request's build the edit is about (D43): its latest in-app outline
 * build that was not cancelled, since a cancelled build does not count
 * toward the request's status.
 */
export function editSeen(db: Conn, requestId: string): EditSeen {
  const latest = db
    .select({ id: build.id, state: build.state })
    .from(build)
    .where(
      and(
        eq(build.requestId, requestId),
        eq(build.origin, "app"),
        inArray(build.targetKind, [...COURSE_KINDS]),
        ne(build.state, "cancelled")
      )
    )
    .orderBy(desc(build.seq))
    .get()
  if (!latest) return NONE
  const started = db
    .select({ id: buildStage.buildId })
    .from(buildStage)
    .where(and(eq(buildStage.buildId, latest.id), gt(buildStage.attempts, 0)))
    .get()
  return { buildId: latest.id, state: latest.state, started: !!started }
}

/**
 * Which button **Edit request…** offers (wireframes, table B), or null when
 * it is not offered: while _Building_ or pausing, once _Done_, or once the
 * request's outline published.
 */
export function editOffer(
  seen: EditSeen,
  published: boolean
): EditOffer | null {
  if (published) return null
  switch (seen.state) {
    case null:
      return "save"
    case "queued":
    case "paused":
      return seen.started ? "rebuild" : "save"
    case "not_built":
      return "rebuild"
    default:
      return null
  }
}

const same = (a: EditSeen, b: EditSeen) =>
  a.buildId === b.buildId && a.state === b.state && a.started === b.started

/**
 * Saves `text` (already checked by `RequestText`) as the request's text.
 * `rebuild` is **Save and rebuild**, which the learner pressed after reading
 * that it rebuilds and uses their plan; **Save** never starts a build (plan:
 * Changed meanwhile).
 *
 * - The request, its build (D41's three fields) and the catalog are read
 *   again in the transaction; any difference from `seen` writes nothing.
 * - Where the table offers **Save**, only the text changes: the build keeps
 *   its id, state and `queue_order`, and the runner reads the new text when
 *   it runs the build (`runner.ts`, `runBuild`).
 * - Where it offers **Save and rebuild**, the same transaction writes the
 *   text, cancels a _Queued_ or _Paused_ build, and queues a new outline
 *   build at the end of the queue from Key questions with nothing carried. A
 *   _Not built_ build keeps its outcome until the new one ends, as in v1.4's
 *   rebuild (D45).
 */
export async function editRequest(
  deps: EditDeps,
  requestId: string,
  text: string,
  seen: EditSeen,
  rebuild: boolean
): Promise<EditResult> {
  const { db } = deps
  const newId = randomUUID()
  const result = await deps.runner.exclusive(() =>
    db.transaction(
      (): { result: EditResult; ended: string | null } => {
        const refuse = (r: EditResult) => ({ result: r, ended: null })
        const req = db
          .select({ text: courseRequest.text })
          .from(courseRequest)
          .where(eq(courseRequest.id, requestId))
          .get()
        if (!req) return refuse({ ok: false, reason: "changed", now: null })
        const now = editSeen(db, requestId)
        if (!same(now, seen))
          return refuse({ ok: false, reason: "changed", now })
        const published = deps
          .catalog()
          .published.some((p) => p.requestId === requestId)
        const offer = editOffer(now, published)
        if (!offer) return refuse({ ok: false, reason: "not_offered" })
        if (text.trim() === req.text.trim())
          return refuse({ ok: false, reason: "unchanged" })

        const writeText = () =>
          db
            .update(courseRequest)
            .set({ text: text.trim() })
            .where(eq(courseRequest.id, requestId))
            .run()
        // A state that only saves saves, even when asked to rebuild (D46).
        if (offer === "save") {
          writeText()
          return {
            result: { ok: true, buildId: null, usageLimited: false },
            ended: null,
          }
        }
        if (!rebuild) return refuse({ ok: false, reason: "rebuild" })
        const reg = usable(deps)
        if (!reg.ok)
          return refuse({ ok: false, reason: "connection", state: reg.state })

        writeText()
        const old = now.buildId!
        const ends = now.state === "queued" || now.state === "paused"
        if (ends) applyEvent(db, old, { type: "cancel" }, deps.now())
        enqueueBuild(
          db,
          {
            requestId,
            registrationId: reg.id,
            startOverOf: old,
            carry: null,
            targetKind: "outline",
          },
          deps.now(),
          newId
        )
        return {
          result: { ok: true, buildId: newId, usageLimited: reg.usageLimited },
          ended: ends ? old : null,
        }
      }
      // Immediate, as `openDb` starts every transaction (v1.2 D25): no other
      // connection writes between the re-read and the write.
    )
  )
  if (result.ok && result.buildId) deps.runner.poke()
  return result
}
