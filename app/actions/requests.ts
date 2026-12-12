"use server"

import { refresh } from "next/cache"
import { z } from "zod"

import { requireLearner } from "@/lib/auth/learner"
import { actionDeps } from "@/lib/builds/app"
import type { CancelResult } from "@/lib/builds/publication"
import {
  buildPart as queuePart,
  buildSavedRequest,
  cancelAppBuild,
  continueBuild as continuePaused,
  pauseAll,
  pauseBuild as pauseRunning,
  rebuildFromStep,
  REBUILD_STAGES,
  resumeAll,
  startOver,
  submitRequest,
  tryAgain as queueAgain,
  type AllResult,
  type BuildPartResult,
  type ContinueResult,
  type PauseResult,
  type StartResult,
  type TryAgainResult,
} from "@/lib/builds/requests"
import { REQUEST_MAX_CHARS, REQUEST_MIN_CHARS } from "@/lib/dal/requests"

// The learner's request and build actions (spec FR-006–FR-011; tasks T008).
// Each is one of the AI entry points in FR-006: nothing builds without one.

const RequestText = z
  .string()
  .trim()
  .min(
    REQUEST_MIN_CHARS,
    "Describe what you want to learn in at least 10 characters."
  )
  .max(REQUEST_MAX_CHARS, "Keep it under 2,000 characters.")

const Id = z.string().min(1).max(100)

export type CreateRequestResult =
  | { ok: true; requestId: string; build: StartResult }
  | { ok: false; error: string }

/**
 * *Build course* on New request (WF-B1). An invalid length returns an inline
 * error. Otherwise the request is saved, then its build starts or queues
 * while *Connected*; any other state leaves it *Not started*, and `build`
 * says why so the form can explain (FR-007, WF-B2).
 */
export async function createRequest(
  text: unknown
): Promise<CreateRequestResult> {
  await requireLearner()
  const parsed = RequestText.safeParse(text)
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0].message }
  const { requestId, build } = submitRequest(actionDeps(), parsed.data)
  refresh()
  return { ok: true, requestId, build }
}

/** *Build course* on a saved *Not started* request (WF-C1). */
export async function buildRequest(requestId: unknown): Promise<StartResult> {
  await requireLearner()
  const result = buildSavedRequest(actionDeps(), Id.parse(requestId))
  refresh()
  return result
}

/** *Continue build* on a paused build (FR-011, WF-D2, WF-D3). */
export async function continueBuild(buildId: unknown): Promise<ContinueResult> {
  await requireLearner()
  const result = continuePaused(actionDeps(), Id.parse(buildId))
  refresh()
  return result
}

/** *Pause build* on a queued or running build (v1.4 FR-005, D34). */
export async function pauseBuild(buildId: unknown): Promise<PauseResult> {
  await requireLearner()
  const result = pauseRunning(actionDeps(), Id.parse(buildId))
  refresh()
  return result
}

/** *Pause all builds* in the sidebar (v1.4 FR-010, D35). */
export async function pauseAllBuilds(): Promise<AllResult> {
  await requireLearner()
  const result = pauseAll(actionDeps())
  refresh()
  return result
}

/** *Resume all builds* in the sidebar (v1.4 FR-011, D35). */
export async function resumeAllBuilds(): Promise<AllResult> {
  await requireLearner()
  const result = resumeAll(actionDeps())
  refresh()
  return result
}

/** *Cancel build*, after the learner confirmed (FR-010, WF-D4). */
export async function cancelBuild(buildId: unknown): Promise<CancelResult> {
  await requireLearner()
  const result = await cancelAppBuild(actionDeps(), Id.parse(buildId))
  refresh()
  return result
}

/** *Start over* on a failed build, after the learner confirmed (FR-010). */
export async function startOverBuild(buildId: unknown): Promise<StartResult> {
  await requireLearner()
  const result = startOver(actionDeps(), Id.parse(buildId))
  refresh()
  return result
}

/**
 * *Rebuild from a step…* on a paused or failed outline build, after the
 * learner confirmed where it starts (v1.4 FR-006, FR-007): an AI entry point.
 */
export async function rebuildBuildFromStep(
  buildId: unknown,
  stage: unknown
): Promise<StartResult> {
  await requireLearner()
  const result = await rebuildFromStep(
    actionDeps(),
    Id.parse(buildId),
    z.enum(REBUILD_STAGES).parse(stage)
  )
  refresh()
  return result
}

/**
 * *Build lesson* or *Build checkpoint* on *Syllabus* (v1.2 FR-003, D44(c)):
 * queues a _Planned_ part of an in-app course. A refusal is not an error.
 */
export async function buildPart(
  courseId: unknown,
  kind: unknown,
  id: unknown
): Promise<BuildPartResult> {
  await requireLearner()
  const result = queuePart(
    actionDeps(),
    Id.parse(courseId),
    z.enum(["lesson", "checkpoint"]).parse(kind),
    Id.parse(id)
  )
  refresh()
  return result
}

/**
 * *Try again* on a lesson or checkpoint that ended _Not built_, after the
 * learner confirmed it uses plan usage again (v1.2 FR-006, D47).
 */
export async function tryAgain(
  courseId: unknown,
  kind: unknown,
  id: unknown
): Promise<TryAgainResult> {
  await requireLearner()
  const result = queueAgain(
    actionDeps(),
    Id.parse(courseId),
    z.enum(["lesson", "checkpoint"]).parse(kind),
    Id.parse(id)
  )
  refresh()
  return result
}
