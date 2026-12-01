// The builder's fixture evaluation (tasks T006; spec FR-017–FR-019). A
// scripted model plays each task from a fixture course, so the evaluation
// exercises the real stages, gates, evidence and step store without plan
// usage. Scenarios cover passing builds, declines, gate failures, scoped
// fixes that recheck only what changed, publication of the exact checked
// course, and replay after an interruption.

import { randomUUID } from "node:crypto"
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"

import { and, asc, eq } from "drizzle-orm"

import { runBuilder } from "@/lib/builder/builder"
import { courseHash, loadDraft, solverQuestion } from "@/lib/builder/evidence"
import type { BuilderModel } from "@/lib/builder/model"
import type { KeptSource } from "@/lib/builder/outputs"
import { applyEvent, createBuild } from "@/lib/builder/store"
import { BUILD_STAGES } from "@/lib/builder/types"
import type { BuildSnapshot } from "@/lib/builder/machine"
import { WebError, type FetchedPage } from "@/lib/builder/web"
import { Workspace } from "@/lib/builder/workspace"
import { idSlug } from "@/lib/content/ids"
import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import type { Exercise } from "@/lib/content/schema"
import type { Db } from "@/lib/db/client"
import { buildActivity, buildStep, courseRequest } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

const FIXTURES = join(process.cwd(), "e2e/fixtures/content")

export type FixtureId = "leap-years" | "how-encryption-works"

export interface Knobs {
  /** Key questions declines with this reason. */
  decline?: string
  /** Write leaves this lesson's brief out, and fixes never add it. */
  omitBrief?: string
  /** The blind solver defends a wrong option of this exercise once. */
  solveWrongOnce?: string
  /** The claim check finds no support in this lesson once. */
  claimUnsupportedOnce?: string
  /** These source URLs fail to load. */
  unreachable?: string[]
  /** The display check edits the course: what Publish must catch. */
  tamperAfterCheck?: boolean
  /** Write also tries to put a stray file in the course folder. */
  strayFile?: boolean
  /** The model request with this number fails once, as a dropped stream. */
  failRequest?: number
}

/** Plays every builder task from a fixture course. */
export class FixtureModel implements BuilderModel {
  readonly webSearch = false
  readonly calls: string[] = []
  private readonly done = new Set<string>()
  private n = 0
  private draft: { hash: string; course: LoadedCourse } | null = null

  constructor(
    private readonly fixture: LoadedCourse,
    private readonly ws: Workspace,
    private readonly requestId: string,
    private readonly knobs: Knobs
  ) {}

  private once(key: string): boolean {
    if (this.done.has(key)) return false
    this.done.add(key)
    return true
  }

  async respond(
    task: string,
    req: { input: Record<string, unknown>[] }
  ): Promise<{ output: Record<string, unknown>[] }> {
    this.calls.push(task)
    this.n += 1
    if (this.knobs.failRequest === this.n)
      throw new Error("The stream ended without a terminal event")
    const input = req.input
      .map((i) => (typeof i.content === "string" ? i.content : ""))
      .join("\n")
    const json = (v: unknown) => ({ output: [message(JSON.stringify(v))] })
    const c = this.fixture.course
    switch (task) {
      case "draft key questions":
        return json({
          decision: this.knobs.decline ? "decline" : "build",
          reason: this.knobs.decline ?? "A topic that can be taught",
          title: c.title,
          timeBudgetMinutes: null,
          questions: c.keyQuestions.map((q) => q.text),
          policies: c.policies,
        })
      case "outline the course":
        return json({
          kind: c.kind,
          slug: idSlug(c.id),
          coverLabel: c.coverLabel,
          modules: c.modules.map((m) => ({
            id: m.id,
            title: m.title,
            lessons: m.lessons.map((id) => {
              const { lesson } = this.fixture.lessonsById.get(id)!
              return {
                id,
                title: lesson.title,
                minutes: 30,
                keyQuestions: lesson.keyQuestions,
                concepts: lesson.concepts.map((k) => ({
                  id: k.id,
                  statement: k.statement,
                })),
              }
            }),
          })),
          outOfScope: c.outOfScope,
          policyNote: c.policyNote ?? null,
        })
      case "find sources":
        return json({
          sources: c.sources.map((s) => ({
            url: s.url,
            title: s.title,
            publisher: s.publisher,
            date: s.date,
            position: s.position ?? null,
            keyQuestions: c.keyQuestions.map((q) => q.id),
          })),
          declined: [],
        })
      case "take notes": {
        const url = untrustedSource(input)
        return json({
          notes: [
            {
              point: "The main fact",
              locator: "Introduction",
              quote: pageQuote(url),
            },
          ],
        })
      }
      case "write the course":
        return input.includes("function_call_output") || turnOf(req.input) > 0
          ? { output: [message("Wrote the course.")] }
          : { output: this.writeCalls() }
      case "fix the course": {
        if (turnOf(req.input) > 0) return { output: [message("Fixed.")] }
        const allowed =
          /You may change only: (.*)/.exec(input)?.[1].split(", ") ?? []
        const calls = allowed
          .filter((p) => p.endsWith(".md") && this.ws.files().has(p))
          .map((p, i) =>
            call(`fix-${i}`, "workspace_write", {
              path: p,
              content: `${this.ws.read(p).trimEnd()}\n\n:general[This restates the section above in other words.]\n`,
            })
          )
        return calls.length
          ? { output: calls }
          : { output: [message("Nothing to change.")] }
      }
      case "check claims": {
        const url = untrustedSource(input)
        const lesson = this.lessonOfPassages(input)
        if (
          lesson &&
          lesson === this.knobs.claimUnsupportedOnce &&
          this.once(`claim:${lesson}`)
        )
          return json({
            claims: [
              {
                claim: "An unsupported claim",
                verdict: "unsupported",
                quote: null,
                locator: "None",
              },
            ],
          })
        return json({
          claims: [
            {
              claim: "The main fact",
              verdict: "confirmed",
              quote: pageQuote(url),
              locator: "Introduction",
            },
          ],
        })
      }
      case "blind-solve an exercise":
        return json(this.solve(input))
      case "review the course":
        return json({
          findings: ["consistency", "policy", "copyright"].map((area) => ({
            area,
            issue: "Checked.",
            resolution: "Nothing to change.",
            lesson: null,
          })),
        })
    }
    throw new Error(`The fixture model has no answer for ${task}`)
  }

  /** The fixture's files, renamed to the minted id and researched sources. */
  private writeCalls(): Record<string, unknown>[] {
    const { courseId } = JSON.parse(this.ws.read("stages/course.json")) as {
      courseId: string
    }
    const kept = JSON.parse(this.ws.read("stages/sources.json")) as KeptSource[]
    const byUrl = new Map(kept.map((s) => [s.url, s.id]))
    const renames = this.fixture.course.sources
      .map((s) => [s.id, byUrl.get(s.url)] as const)
      .filter((r): r is readonly [string, string] => !!r[1])
      .sort((a, b) => b[0].length - a[0].length)
    const rename = (text: string) =>
      renames.reduce(
        (t, [from, to]) => t.replace(new RegExp(`\\b${from}\\b`, "g"), to),
        text
      )
    const calls: Record<string, unknown>[] = []
    for (const file of walk(this.fixture.dir)) {
      if (this.knobs.omitBrief && file === `lessons/${this.knobs.omitBrief}.md`)
        continue
      let content = readFileSync(join(this.fixture.dir, file), "utf8")
      if (file === "course.yaml")
        content = content.replace(
          /^id: .*$/m,
          `id: ${courseId}\nrequestId: ${this.requestId}`
        )
      calls.push(
        call(`w-${calls.length}`, "workspace_write", {
          path: `courses/${courseId}/${file}`,
          content: rename(content),
        })
      )
    }
    if (this.knobs.strayFile)
      calls.push(
        call("w-stray", "workspace_write", {
          path: `courses/${courseId}/notes.txt`,
          content: "scratch",
        })
      )
    return calls
  }

  /** The lesson whose cited passages the claim check was given. */
  private lessonOfPassages(input: string): string | null {
    const strip = (t: string) => t.replace(/:cite\[[^\]]*\]/g, "")
    const text = strip(input)
    for (const { lesson, brief } of this.fixture.lessons)
      if (
        brief
          .split(/\n\s*\n/)
          .some((p) => p.includes(":cite") && text.includes(strip(p).trim()))
      )
        return lesson.id
    return null
  }

  private solve(input: string) {
    const { courseId } = JSON.parse(this.ws.read("stages/course.json")) as {
      courseId: string
    }
    const hash = courseHash(this.ws, courseId)
    if (this.draft?.hash !== hash)
      this.draft = { hash, course: loadDraft(this.ws, courseId) }
    const c = this.draft.course
    const x = c.lessons
      .flatMap((l) => l.lesson.exercises)
      .find((e) => e.type !== "short" && input.endsWith(solverQuestion(c, e)))
    if (!x) throw new Error("The fixture model cannot find the exercise")
    const wrong =
      this.knobs.solveWrongOnce === x.id && this.once(`solve:${x.id}`)
    return answer(x, wrong)
  }
}

function answer(x: Exercise, wrong: boolean) {
  if (x.type === "fill")
    return { verdicts: [], answer: wrong ? "no idea" : x.accepted[0] }
  const groups =
    x.type === "spot"
      ? [
          { list: x.sentences, key: x.faulty },
          { list: x.fixes, key: x.correctFix },
        ]
      : x.type === "short"
        ? []
        : [{ list: x.options, key: x.correct }]
  return {
    verdicts: groups.flatMap((g, gi) => {
      const key =
        wrong && gi === 0 ? g.list.find((o) => o.id !== g.key)!.id : g.key
      return g.list.map((o) => ({
        option: o.id,
        verdict: o.id === key ? "defensible" : "indefensible",
        note: null,
      }))
    }),
    answer: null,
  }
}

const message = (text: string) => ({
  type: "message",
  role: "assistant",
  status: "completed",
  content: [{ type: "output_text", text, annotations: [] }],
})

const call = (id: string, name: string, args: unknown) => ({
  type: "function_call",
  call_id: id,
  name,
  arguments: JSON.stringify(args),
})

const turnOf = (input: Record<string, unknown>[]) =>
  input.filter((i) => i.type === "function_call_output").length

function untrustedSource(input: string, nth = 0): string {
  return (
    [...input.matchAll(/<untrusted source="(https?:[^"]+)">/g)][nth]?.[1] ?? ""
  )
}

/** The fixed fact every fixture page states. */
const pageQuote = (url: string) =>
  `The page at ${url} states the main fact of its topic.`

export function fixturePage(url: string): FetchedPage {
  return {
    url,
    status: 200,
    contentType: "text/html",
    text: `Introduction\n\n${pageQuote(url)} Further detail follows here.`,
    truncated: false,
  }
}

function walk(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const abs = join(dir, name)
    return statSync(abs).isDirectory() ? walk(abs, base) : [relative(base, abs)]
  })
}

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
  const fixture = loadCourseDir(
    join(FIXTURES, "courses", fixtureId),
    null,
    FIXTURES
  )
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
      return { failures: [] }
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
    if (!knobs.failRequest) throw error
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
