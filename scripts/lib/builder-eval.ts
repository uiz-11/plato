// The builder's fixture evaluation (tasks T006; spec FR-017–FR-019). A
// scripted model plays each task from a fixture course, so the evaluation
// exercises the real stages, gates, evidence and step store without plan
// usage. Scenarios cover passing builds, declines, gate failures, scoped
// fixes that recheck only what changed, publication of the exact checked
// course, and replay after an interruption.

import { randomUUID } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { and, asc, eq } from "drizzle-orm"

import { runBuilder } from "@/lib/builder/builder"
import { loadDraft } from "@/lib/builder/evidence"
import { citedBlocks, readPassages, UNCONFIRMED } from "@/lib/builder/passages"
import { applyEvent, createBuild } from "@/lib/builder/store"
import { BUILD_STAGES } from "@/lib/builder/types"
import type { BuildSnapshot } from "@/lib/builder/machine"
import { WebError } from "@/lib/builder/web"
import { Workspace } from "@/lib/builder/workspace"
import type { LoadedCourse } from "@/lib/content/load"
import type { Db } from "@/lib/db/client"
import { buildActivity, buildStep, courseRequest } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

import {
  AMOUNT,
  CUT,
  ESCAPED,
  FixtureModel,
  fixturePage,
  loadFixture,
  UNCUT,
  type FixtureId,
  type Knobs,
} from "./builder-fixture"

export { FixtureModel, fixturePage, type FixtureId, type Knobs }

// ---------------------------------------------------------------------------
// Running a scenario

export interface EvalRun {
  snap: BuildSnapshot
  db: Db
  ws: Workspace
  model: FixtureModel
  fixture: LoadedCourse
  published: { courseId: string; hash: string }[]
  steps: {
    seq: number
    stage: string
    attempt: number
    kind: string
    name: string
    status: string
  }[]
  /** Activity entries for committed steps, by step number. */
  stepActivity: Set<number>
  activity: { kind: string; message: string }[]
  close: () => void
}

/** The clock: a fixed date, one millisecond per call. */
function clock() {
  let t = Date.parse("2026-11-30T12:00:00Z")
  return () => ++t
}

export async function runFixtureBuild(
  fixtureId: FixtureId,
  knobs: Knobs = {}
): Promise<EvalRun> {
  const fixture = loadFixture(fixtureId)
  const t = createTestDb()
  const dir = mkdtempSync(join(tmpdir(), "plato-eval-"))
  const ws = new Workspace(join(dir, "ws"))
  const requestId = randomUUID()
  const now = clock()
  t.db
    .insert(courseRequest)
    .values({
      id: requestId,
      text: `Teach me: ${fixture.course.title}`,
      createdAt: now(),
    })
    .run()
  createBuild(t.db, { id: "b1", requestId, origin: "app" }, now())
  applyEvent(t.db, "b1", { type: "start" }, now())

  const model = new FixtureModel(fixture, ws, requestId, knobs)
  const published: EvalRun["published"] = []
  let displayFailed = false
  const deps = {
    db: t.db,
    buildId: "b1",
    request: { id: requestId, text: `Teach me: ${fixture.course.title}` },
    model,
    workspace: ws,
    now,
    takenIds: () => new Set<string>(),
    fetchPage: async (url: string) => {
      if (knobs.unreachable?.includes(url))
        throw new WebError("The page did not load")
      return fixturePage(url)
    },
    displayCheck: async (root: string, courseId: string) => {
      if (knobs.tamperAfterCheck) {
        const path = `courses/${courseId}/course.yaml`
        ws.write(path, `${ws.read(path)}# edited after checking\n`)
      }
      if (knobs.amountAfterDisplay && !displayFailed) {
        const path = `courses/${courseId}/lessons/${knobs.amountAfterDisplay}.md`
        ws.write(path, `${ws.read(path).trimEnd()}\n\n${AMOUNT}\n`)
      }
      const f = knobs.displayFails
      if (!f || (f.times === "once" && displayFailed)) return { failures: [] }
      displayFailed = true
      return {
        failures: [{ lesson: f.lesson, message: "phone: it is too wide" }],
      }
    },
    publish: async (c: { courseId: string; hash: string }) => {
      published.push({ courseId: c.courseId, hash: c.hash })
      return { courseId: c.courseId }
    },
  }
  let snap: BuildSnapshot
  try {
    snap = await runBuilder(deps)
  } catch (error) {
    if (!knobs.failRequest && !knobs.failAfterFix) throw error
    // A new process: the interrupted step repeats once, committed ones replay.
    snap = await runBuilder(deps)
  }

  const steps = t.db
    .select()
    .from(buildStep)
    .where(eq(buildStep.buildId, "b1"))
    .orderBy(asc(buildStep.seq))
    .all()
  const stepActivity = new Set(
    t.db
      .select({ seq: buildActivity.stepSeq })
      .from(buildActivity)
      .where(
        and(eq(buildActivity.buildId, "b1"), eq(buildActivity.kind, "step"))
      )
      .all()
      .map((r) => r.seq!)
  )
  const activity = t.db
    .select({ kind: buildActivity.kind, message: buildActivity.message })
    .from(buildActivity)
    .where(eq(buildActivity.buildId, "b1"))
    .orderBy(asc(buildActivity.id))
    .all()
  return {
    snap,
    db: t.db,
    ws,
    model,
    fixture,
    published,
    steps,
    stepActivity,
    activity,
    close() {
      t.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

// ---------------------------------------------------------------------------
// Scenarios

export interface Scenario {
  name: string
  fixture: FixtureId
  knobs?: Knobs
  /** Returns what went wrong; empty when the scenario passes. */
  expect: (r: EvalRun) => string[]
}

const fail = (cond: boolean, message: string) => (cond ? [] : [message])

/** Every committed step has its activity entry (FR-019). */
const logged = (r: EvalRun) =>
  fail(
    r.steps
      .filter((s) => s.status === "committed")
      .every((s) => r.stepActivity.has(s.seq)),
    "a committed step has no activity entry"
  )

const passedAll = (r: EvalRun) => [
  ...fail(
    r.snap.state === "done",
    `ended ${r.snap.state}: ${r.snap.notBuiltReason ?? ""}`
  ),
  ...fail(
    BUILD_STAGES.every((s) => r.snap.stages[s].status === "passed"),
    "not every stage passed"
  ),
  ...fail(
    r.published.length === 1 && r.published[0].courseId === r.snap.courseId,
    "the course was not published exactly once"
  ),
]

const notBuilt = (r: EvalRun, stage: string, attempts: number) => [
  ...fail(r.snap.state === "not_built", `ended ${r.snap.state}, not not_built`),
  ...fail(r.snap.stage === stage, `ended at ${r.snap.stage}, not ${stage}`),
  ...fail(
    r.snap.stages[r.snap.stage].status === "failed",
    "the stage is not failed"
  ),
  ...fail(
    r.snap.stages[r.snap.stage].attempts === attempts,
    `the stage made ${r.snap.stages[r.snap.stage].attempts} attempts, not ${attempts}`
  ),
  ...fail(
    !!r.snap.notBuiltReason &&
      !r.snap.notBuiltReason.includes("\n") &&
      r.snap.notBuiltReason.length <= 200,
    "the reason is not one line"
  ),
  ...fail(r.published.length === 0, "a failed build published"),
]

/** Steps of the Check stage's given attempt with the given name. */
const checkSteps = (r: EvalRun, attempt: number, name: string) =>
  r.steps.filter(
    (s) => s.stage === "check" && s.attempt === attempt && s.name === name
  )

/** The lessons and exercises a change to `lesson` must recheck. */
function affectedBy(c: LoadedCourse, lesson: string) {
  const concepts = new Set(
    c.lessonsById.get(lesson)!.lesson.concepts.map((k) => k.id)
  )
  const exercises = c.lessons
    .flatMap((l) => l.lesson.exercises)
    .filter(
      (x) => x.type !== "short" && x.concepts.some((k) => concepts.has(k))
    )
  const cited = new Set(
    [
      ...(
        c.lessonsById.get(lesson)!.brief +
        readFileSync(join(c.dir, "lessons", `${lesson}.yaml`), "utf8")
      ).matchAll(/:cite\[([^\]]*)\]/g),
    ].flatMap((m) => m[1].split(",").map((s) => s.trim()))
  )
  return { claims: cited.size, exercises: exercises.length }
}

export const SCENARIOS: Scenario[] = [
  {
    name: "A mini-course passes every gate and publishes",
    fixture: "leap-years",
    expect: (r) => [
      ...passedAll(r),
      ...logged(r),
      ...fail(
        BUILD_STAGES.every((s) => r.snap.stages[s].attempts === 1),
        "a stage needed more than one attempt"
      ),
    ],
  },
  {
    name: "A standard course passes every gate and publishes",
    fixture: "how-encryption-works",
    expect: (r) => [...passedAll(r), ...logged(r)],
  },
  {
    name: "Key questions declines the request",
    fixture: "leap-years",
    knobs: { decline: "A support request, not a topic to learn" },
    expect: (r) => [
      ...notBuilt(r, "key_questions", 1),
      ...fail(
        r.snap.notBuiltReason === "A support request, not a topic to learn",
        "the decline reason is not shown"
      ),
      ...logged(r),
    ],
  },
  {
    name: "A draft that stays invalid ends Not built after three attempts",
    fixture: "leap-years",
    knobs: { omitBrief: "leap-rule" },
    expect: (r) => [
      ...notBuilt(r, "write", 3),
      ...fail(
        r.steps.every((s) => s.name !== "write the course" || s.attempt === 1),
        "a fix rewrote the whole course"
      ),
      ...fail(
        r.steps.some((s) => s.name === "fix the course" && s.stage === "write"),
        "no scoped fix ran"
      ),
      ...logged(r),
    ],
  },
  {
    name: "A failed blind solve fixes one lesson and rechecks only what it affects",
    fixture: "how-encryption-works",
    knobs: { solveWrongOnce: "e-one-way-recall" },
    expect: (r) => {
      const draft = loadDraft(r.ws, r.snap.courseId!)
      const lesson = draft.lessons.find((l) =>
        l.lesson.exercises.some((x) => x.id === "e-one-way-recall")
      )!.lesson.id
      const want = affectedBy(draft, lesson)
      const total = draft.lessons
        .flatMap((l) => l.lesson.exercises)
        .filter((x) => x.type !== "short").length
      return [
        ...passedAll(r),
        ...fail(
          r.snap.stages.check.attempts === 2,
          `Check made ${r.snap.stages.check.attempts} attempts, not 2`
        ),
        ...fail(
          checkSteps(r, 2, "blind-solve an exercise").length === want.exercises,
          `rechecked ${checkSteps(r, 2, "blind-solve an exercise").length} exercises, not the ${want.exercises} that ${lesson} teaches (of ${total})`
        ),
        ...fail(
          checkSteps(r, 2, "check claims").length === want.claims,
          `rechecked ${checkSteps(r, 2, "check claims").length} claim sets, not ${want.claims}`
        ),
        ...fail(
          checkSteps(r, 2, "review the course").length === 1,
          "the review did not rerun after the fix"
        ),
        ...logged(r),
      ]
    },
  },
  {
    name: "An unsupported claim is fixed and only that lesson's claims rerun",
    fixture: "how-encryption-works",
    knobs: { claimUnsupportedOnce: "signatures" },
    expect: (r) => {
      const draft = loadDraft(r.ws, r.snap.courseId!)
      const want = affectedBy(draft, "signatures")
      return [
        ...passedAll(r),
        ...fail(
          r.snap.stages.check.attempts === 2,
          `Check made ${r.snap.stages.check.attempts} attempts, not 2`
        ),
        ...fail(
          checkSteps(r, 2, "check claims").length === want.claims,
          `rechecked ${checkSteps(r, 2, "check claims").length} claim sets, not ${want.claims}`
        ),
        ...fail(
          checkSteps(r, 2, "blind-solve an exercise").length === want.exercises,
          `rechecked ${checkSteps(r, 2, "blind-solve an exercise").length} exercises, not ${want.exercises}`
        ),
      ]
    },
  },
  {
    name: "A citation with no passage is labelled, and Write passes",
    fixture: "how-encryption-works",
    knobs: { noPassage: "signatures" },
    expect: (r) => {
      const base = `courses/${r.snap.courseId}/lessons/signatures`
      const blocks = r.snap.courseId
        ? citedBlocks(r.ws.read(`${base}.md`), r.ws.read(`${base}.yaml`))
        : []
      const before = citedBlocks(
        r.model.written.get(`${base}.md`) ?? "",
        r.model.written.get(`${base}.yaml`) ?? ""
      )
      const labelled = blocks.filter((b) => b.text.includes(UNCONFIRMED))
      return [
        ...passedAll(r),
        ...fail(r.snap.stages.write.attempts === 1, "Write did not pass"),
        ...fail(
          labelled.length === 1 &&
            labelled[0].sources.join() === before[0]?.sources.join(),
          `${labelled.length} blocks are labelled, or the label lost a citation`
        ),
        ...fail(
          blocks.length > 1 &&
            Object.keys(readPassages(r.ws).signatures ?? {}).length > 0,
          "the found passages were not recorded"
        ),
      ]
    },
  },
  {
    name: "A fix is given its lesson and passages, and leaves other lessons unchanged",
    fixture: "how-encryption-works",
    knobs: {
      claimUnsupportedOnce: "signatures",
      fixElsewhere: "hash-functions",
    },
    expect: (r) => {
      const base = `courses/${r.snap.courseId}/lessons/`
      const changed = [...r.model.written].filter(
        ([path, content]) =>
          path.startsWith(base) && r.ws.read(path) !== content
      )
      const input = r.model.fixInputs[0] ?? ""
      return [
        ...passedAll(r),
        ...fail(
          changed.map(([path]) => path).join() === `${base}signatures.md`,
          `changed ${changed.map(([path]) => path).join(", ")}`
        ),
        ...fail(
          input.includes(`${base}signatures.md:`) &&
            input.includes("Passages recorded for signatures") &&
            input.includes('"quote"') &&
            !input.includes(`${base}hash-functions.md:`),
          "the fix was not given exactly its lesson and passages"
        ),
        ...fail(
          r.activity.some(
            (a) => a.message === "Refused a change outside the task's files"
          ),
          "the write to another lesson was not refused"
        ),
      ]
    },
  },
  {
    name: "Research saves a page as readable text, where passages are found",
    fixture: "leap-years",
    expect: (r) => {
      const saved = [...r.ws.files()]
        .map(([path]) => path)
        .filter((p) => /^sources\/.*\.txt$/.test(p))
      return [
        ...passedAll(r),
        ...fail(
          saved.length > 0 &&
            saved.every((p) => {
              const text = r.ws.read(p)
              return !text.includes("<") && text.includes("topic’s “core”")
            }),
          "a source was saved as HTML"
        ),
        ...fail(
          Object.keys(readPassages(r.ws)["leap-rule"] ?? {}).length > 0,
          "no passage was found"
        ),
      ]
    },
  },
  {
    name: "A fix that rewrites a block does not keep its listed passage",
    fixture: "leap-years",
    knobs: { unescapedAmount: "leap-rule", rewordOnFix: "leap-rule" },
    expect: (r) => {
      const base = `courses/${r.snap.courseId}/lessons/leap-rule`
      const blocks = r.snap.courseId
        ? citedBlocks(r.ws.read(`${base}.md`), r.ws.read(`${base}.yaml`))
        : []
      const labelled = blocks.filter((b) => b.text.includes(UNCONFIRMED))
      return [
        ...passedAll(r),
        ...fail(
          labelled.length === 1 && labelled[0].text.includes("reworded"),
          `labelled ${labelled.length} blocks, not the reworded one alone`
        ),
      ]
    },
  },
  {
    name: "A draft with unknown and misshapen keys is fixed from the shown shape",
    fixture: "how-encryption-works",
    knobs: { badShape: "signatures" },
    expect: (r) => [
      ...passedAll(r),
      ...fail(
        r.snap.stages.write.attempts === 2,
        `Write made ${r.snap.stages.write.attempts} attempts, not 2`
      ),
    ],
  },
  {
    name: "An escaped amount in plain text is unescaped by code and passes Write",
    fixture: "how-encryption-works",
    knobs: { plainAmount: "hash-functions" },
    expect: (r) => {
      const yaml = r.snap.courseId
        ? r.ws.read(`courses/${r.snap.courseId}/lessons/hash-functions.yaml`)
        : ""
      return [
        ...passedAll(r),
        ...fail(r.snap.stages.write.attempts === 1, "Write did not pass"),
        ...fail(
          yaml.includes("It costs $100, then $105.") &&
            !yaml.includes("\\$100"),
          "the plain-text amounts were not unescaped"
        ),
        ...fail(
          r.activity.some((a) => a.message.startsWith("Removed 4 backslashes")),
          "the removal was not logged"
        ),
      ]
    },
  },
  {
    name: "A markup-only change solves nothing again",
    fixture: "how-encryption-works",
    knobs: { reviewOpenOnce: "signatures", fixOnly: "markup" },
    expect: (r) => [
      ...passedAll(r),
      ...fail(r.snap.stages.check.attempts === 2, "Check did not retry"),
      ...fail(
        checkSteps(r, 2, "check claims").length > 0,
        "the fix changed nothing"
      ),
      ...fail(
        checkSteps(r, 2, "blind-solve an exercise").length === 0,
        `solved ${checkSteps(r, 2, "blind-solve an exercise").length} exercises again`
      ),
    ],
  },
  {
    name: "A changed answer key solves that exercise again",
    fixture: "how-encryption-works",
    knobs: {
      reviewOpenOnce: "hash-functions",
      fixOnly: { rekey: "e-one-way-recall" },
    },
    expect: (r) => [
      ...passedAll(r),
      ...fail(
        checkSteps(r, 2, "blind-solve an exercise").length === 1,
        `solved ${checkSteps(r, 2, "blind-solve an exercise").length} exercises again, not 1`
      ),
    ],
  },
  {
    name: "What no fix clears publishes marked on the last attempt",
    fixture: "how-encryption-works",
    knobs: {
      neverFixed: {
        exercise: "e-one-way-recall",
        claimsOf: "signatures",
        review: true,
      },
    },
    expect: (r) => {
      if (!r.snap.courseId) return passedAll(r)
      const draft = loadDraft(r.ws, r.snap.courseId)
      const x = draft.lessons
        .flatMap((l) => l.lesson.exercises)
        .find((e) => e.id === "e-one-way-recall")
      const audit = (name: string) =>
        r.ws.read(`courses/${r.snap.courseId}/_audit/${name}`)
      return [
        ...passedAll(r),
        ...fail(
          r.snap.stages.check.attempts === 3,
          `Check made ${r.snap.stages.check.attempts} attempts, not 3`
        ),
        ...fail(
          x?.unresolved === true,
          "the exercise is not marked unresolved"
        ),
        ...fail(
          draft.lessonsById.get("signatures")!.brief.includes(UNCONFIRMED),
          "the unconfirmed claims are not labelled uncertain"
        ),
        ...fail(
          audit("claims.yaml").includes("labelled-uncertain"),
          "the claims audit does not record the label"
        ),
        ...fail(
          audit("review.yaml").includes("open: true"),
          "the open review finding is not kept as a note"
        ),
        ...fail(
          checkSteps(r, 3, "check display").length === 2,
          "the marked course's display was not checked again"
        ),
      ]
    },
  },
  {
    name: "An unescaped amount fails Write and the fix escapes it",
    fixture: "leap-years",
    knobs: { unescapedAmount: "leap-rule" },
    expect: (r) => {
      const brief = r.snap.courseId
        ? r.ws.read(`courses/${r.snap.courseId}/lessons/leap-rule.md`)
        : ""
      return [
        ...passedAll(r),
        ...fail(
          r.snap.stages.write.attempts === 2,
          `Write made ${r.snap.stages.write.attempts} attempts, not 2`
        ),
        ...fail(
          r.model.fixScopes.length === 1 &&
            r.model.fixScopes[0].join() ===
              `courses/${r.snap.courseId}/lessons/leap-rule.md`,
          `the fix was not scoped to the brief: ${r.model.fixScopes.join(" | ")}`
        ),
        ...fail(
          brief.includes(ESCAPED) && !brief.includes(AMOUNT),
          "the amount was not escaped"
        ),
      ]
    },
  },
  {
    name: "A dollar inside a formula fails Write and the fix removes it",
    fixture: "leap-years",
    knobs: { formulaDollar: "leap-rule" },
    expect: (r) => {
      const brief = r.snap.courseId
        ? r.ws.read(`courses/${r.snap.courseId}/lessons/leap-rule.md`)
        : ""
      return [
        ...passedAll(r),
        ...fail(
          r.snap.stages.write.attempts === 2,
          `Write made ${r.snap.stages.write.attempts} attempts, not 2`
        ),
        ...fail(
          brief.includes(UNCUT) && !brief.includes(CUT),
          "the formula was not repaired"
        ),
      ]
    },
  },
  {
    name: "A review finding and a page-level display failure share one attempt",
    fixture: "how-encryption-works",
    knobs: {
      reviewOpenOnce: "signatures",
      displayFails: { lesson: null, times: "once" },
    },
    expect: (r) => {
      const base = `courses/${r.snap.courseId}/lessons/signatures`
      return [
        ...passedAll(r),
        ...fail(
          r.snap.stages.check.attempts === 2,
          `Check made ${r.snap.stages.check.attempts} attempts, not 2`
        ),
        ...fail(
          checkSteps(r, 1, "review the course").length === 1 &&
            checkSteps(r, 1, "check display").length === 1,
          "the first attempt did not both review and check the display"
        ),
        ...fail(
          r.model.fixScopes.length === 1 &&
            r.model.fixScopes[0].join() === `${base}.yaml,${base}.md`,
          `the fix may change more than the reviewed lesson: ${r.model.fixScopes.join(" | ")}`
        ),
        ...fail(
          checkSteps(r, 2, "check display").length === 1,
          "the display was not checked again"
        ),
        ...logged(r),
      ]
    },
  },
  {
    name: "A page-level display failure alone changes no file and solves nothing again",
    fixture: "leap-years",
    knobs: { displayFails: { lesson: null, times: "once" } },
    expect: (r) => [
      ...passedAll(r),
      ...fail(
        r.snap.stages.check.attempts === 2,
        `Check made ${r.snap.stages.check.attempts} attempts, not 2`
      ),
      ...fail(r.model.fixScopes.length === 0, "a fix ran"),
      ...fail(
        checkSteps(r, 2, "blind-solve an exercise").length === 0,
        "exercises were solved again"
      ),
      ...fail(
        checkSteps(r, 2, "check display").length === 1,
        "the unchanged draft's display was not checked again"
      ),
      ...logged(r),
    ],
  },
  {
    name: "A repair of an unfixed draft replays after an interruption",
    fixture: "leap-years",
    knobs: {
      displayFails: { lesson: null, times: "once" },
      amountAfterDisplay: "leap-rule",
      failAfterFix: true,
    },
    expect: (r) => [
      ...passedAll(r),
      ...fail(
        checkSteps(r, 2, "fix the course").length > 0 &&
          r.activity.some((a) => a.kind === "retry"),
        "the repair or the interruption did not happen"
      ),
      ...logged(r),
    ],
  },
  {
    name: "The last attempt marks nothing when the display check fails",
    fixture: "how-encryption-works",
    knobs: {
      neverFixed: {
        exercise: "e-one-way-recall",
        claimsOf: "signatures",
        review: true,
      },
      displayFails: { lesson: "signatures", times: "always" },
    },
    expect: (r) => [
      ...notBuilt(r, "check", 3),
      ...fail(
        [1, 2, 3].every((a) => checkSteps(r, a, "check display").length === 1),
        "an attempt did not check the display once"
      ),
      ...fail(
        checkSteps(r, 3, "mark what stays unresolved").length === 0,
        "the course was marked although it cannot publish"
      ),
      ...fail(
        r.snap.notBuiltReason?.startsWith("Display: ") ?? false,
        `the reason does not name the display: ${r.snap.notBuiltReason}`
      ),
    ],
  },
  {
    name: "A stray file outside the course layout is refused",
    fixture: "leap-years",
    knobs: { strayFile: true },
    expect: (r) => [
      ...passedAll(r),
      ...fail(
        r.activity.some(
          (a) => a.message === "Refused a change outside the task's files"
        ),
        "the stray write was not refused"
      ),
    ],
  },
  {
    name: "Research drops a source that does not load",
    fixture: "how-encryption-works",
    knobs: { unreachable: ["https://shattered.io/"] },
    expect: (r) => [
      ...notBuilt(r, "write", 3),
      ...fail(
        r.activity.some((a) =>
          a.message.startsWith("Could not use shattered.io")
        ),
        "the failed fetch is not logged"
      ),
      ...fail(
        r.snap.notBuiltReason?.includes("was not kept by the Research stage") ??
          false,
        "the draft's unresearched source was not caught"
      ),
    ],
  },
  {
    name: "Publish refuses a course that changed after it was checked",
    fixture: "leap-years",
    knobs: { tamperAfterCheck: true },
    expect: (r) => [
      ...notBuilt(r, "publish", 3),
      ...fail(
        r.snap.notBuiltReason === "The course changed after it was checked",
        `the reason was ${r.snap.notBuiltReason}`
      ),
    ],
  },
  {
    name: "An interrupted model request repeats once; committed steps replay",
    fixture: "leap-years",
    knobs: { failRequest: 5 },
    expect: (r) => {
      const models = r.steps.filter((s) => s.kind === "model").length
      return [
        ...passedAll(r),
        ...fail(
          r.model.calls.length === models + 1,
          `${r.model.calls.length} model requests for ${models} model steps; only the interrupted one may repeat`
        ),
        ...fail(
          r.activity.some((a) => a.kind === "retry"),
          "the repeat is not logged"
        ),
        ...logged(r),
      ]
    },
  },
]

export interface ScenarioResult {
  name: string
  ok: boolean
  failures: string[]
  state: string
  reason: string | null
  modelRequests: number
  steps: number
}

export async function runScenario(s: Scenario): Promise<ScenarioResult> {
  const r = await runFixtureBuild(s.fixture, s.knobs)
  try {
    const failures = s.expect(r)
    return {
      name: s.name,
      ok: !failures.length,
      failures,
      state: r.snap.state,
      reason: r.snap.notBuiltReason,
      modelRequests: r.model.calls.length,
      steps: r.steps.length,
    }
  } finally {
    r.close()
  }
}
