// The builder's fixture evaluation (tasks T006; spec FR-017–FR-019). A
// scripted model plays each task from a fixture course, so the evaluation
// exercises the real stages, gates, evidence and step store without plan
// usage. Scenarios cover passing builds, declines, gate failures, scoped
// fixes that recheck only what changed, publication of the exact checked
// course, and replay after an interruption.

import { randomUUID } from "node:crypto"
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { and, asc, eq } from "drizzle-orm"
import { parse, stringify } from "yaml"

import { runBuilder } from "@/lib/builder/builder"
import { loadDraft } from "@/lib/builder/evidence"
import {
  citedBlocks,
  htmlToText,
  readPassages,
  UNCONFIRMED,
} from "@/lib/builder/passages"
import { applyEvent, createBuild } from "@/lib/builder/store"
import { BUILD_STAGES, type BuildStage } from "@/lib/builder/types"
import type { BuildSnapshot } from "@/lib/builder/machine"
import { WebError } from "@/lib/builder/web"
import { Workspace } from "@/lib/builder/workspace"
import { saveSources } from "@/lib/builds/sources"
import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import { validateCourse } from "@/lib/content/validate"
import type { Db } from "@/lib/db/client"
import {
  answerNote,
  attempt,
  buildActivity,
  buildStep,
  courseRequest,
  draft,
} from "@/lib/db/schema"
import { createTestDb } from "@/test/db"
import { CHECKPOINTS, LESSONS, PARTIAL_ID, partialRoot } from "@/test/partial"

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

/**
 * The published outline course of the part scenarios (the fixture with
 * `built` done) and its source store, copied into the workspace.
 */
function seedPart(ws: Workspace, knobs: Knobs): void {
  const part = knobs.part!
  const all = [...LESSONS, ...CHECKPOINTS]
  const root = partialRoot(
    part.built.map((id) => all.find((t) => t.id === id)!)
  )
  try {
    cpSync(
      join(root, "courses", PARTIAL_ID),
      join(ws.root, "courses", PARTIAL_ID),
      { recursive: true }
    )
    const c = loadCourseDir(join(root, "courses", PARTIAL_ID), null, root)
    const sources = c.course.sources.map((s) => ({
      ...s,
      position: s.position ?? null,
      keyQuestions: [],
      learnerNamed: false,
      textPath: `sources/${s.id}.txt`,
      notesPath: `sources/${s.id}.notes.md`,
    }))
    for (const s of sources) {
      // As Research saves a page (D15).
      const page = fixturePage(s.url)
      ws.write(
        s.textPath,
        /html/.test(page.contentType) ? htmlToText(page.text) : page.text
      )
      ws.write(s.notesPath, `# ${s.title}\n`)
    }
    const json = (path: string, v: unknown) => ws.write(path, JSON.stringify(v))
    json("stages/key-questions.json", {
      title: c.course.title,
      questions: c.course.keyQuestions.map((q) => q.text),
      policies: c.course.policies,
    })
    json("stages/scope.json", { modules: c.course.modules })
    json("stages/sources.json", sources)
    json("stages/course.json", { courseId: PARTIAL_ID })
    knobs.published?.(ws)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** What a learner leaves behind, which no part build may send (FR-005). */
const LEARNER = "LEARNER-DATA"

function addLearnerData(db: Db, courseId: string): void {
  db.insert(answerNote)
    .values({
      id: "n1",
      courseId,
      keyQuestionId: "q1",
      text: `${LEARNER} note`,
      createdAt: 1,
      updatedAt: 1,
    })
    .run()
  db.insert(draft)
    .values({
      key: `recall:${courseId}:x`,
      text: `${LEARNER} draft`,
      updatedAt: 1,
    })
    .run()
  db.insert(attempt)
    .values({
      id: "a1",
      sessionId: "s1",
      context: "recall",
      courseId,
      response: `${LEARNER} answer`,
      day: "2026-11-29",
      answeredAt: 1,
    })
    .run()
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
  createBuild(
    t.db,
    {
      id: "b1",
      requestId,
      origin: "app",
      ...(knobs.outline ? { targetKind: "outline" as const } : {}),
      ...(knobs.part
        ? {
            targetKind: knobs.part.kind,
            targetId: knobs.part.id,
            courseId: fixture.id,
          }
        : {}),
    },
    now()
  )
  applyEvent(t.db, "b1", { type: "start" }, now())
  if (knobs.part) addLearnerData(t.db, fixture.id)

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
    ...(knobs.part ? { seed: (w: Workspace) => seedPart(w, knobs) } : {}),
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

/** An outline build that passed: no Write or Check, published once. */
const outlinePassed = (r: EvalRun) => [
  ...fail(
    r.snap.state === "done",
    `ended ${r.snap.state}: ${r.snap.notBuiltReason ?? ""}`
  ),
  ...fail(
    BUILD_STAGES.every(
      (s) =>
        r.snap.stages[s].status ===
        (s === "write" || s === "check" ? "waiting" : "passed")
    ),
    "the outline's stages did not pass, or Write or Check ran"
  ),
  ...fail(
    r.published.length === 1 && r.published[0].courseId === r.snap.courseId,
    "the outline was not published exactly once"
  ),
]

const attemptsOf = (r: EvalRun, stage: BuildStage, attempts: number) =>
  fail(
    r.snap.stages[stage].attempts === attempts,
    `${stage} made ${r.snap.stages[stage].attempts} attempts, not ${attempts}`
  )

/** The refused first Research attempt fetched nothing (v1.2 D27). */
const refusedUnfetched = (r: EvalRun) =>
  fail(
    !r.steps.some(
      (s) =>
        s.stage === "research" && s.attempt === 1 && s.name === "fetch source"
    ),
    "a page was fetched in the refused attempt"
  )

const draftOf = (r: EvalRun) =>
  loadCourseDir(join(r.ws.root, "courses", r.snap.courseId!), null, r.ws.root)

const OUTLINE_SCENARIOS: Scenario[] = [
  {
    name: "An outline publishes a partial course with the whole outline and no lesson",
    fixture: "how-encryption-works",
    knobs: { outline: true },
    expect: (r) => {
      const problems = [...outlinePassed(r), ...logged(r)]
      if (problems.length) return problems
      const c = draftOf(r)
      const f = r.fixture.course
      const files = [...r.ws.files().keys()].filter((p) =>
        p.startsWith("courses/")
      )
      const same = (a: string[], b: string[]) => a.join() === b.join()
      return [
        ...fail(
          same(files.map((p) => p.split("/").slice(2).join("/")).sort(), [
            "built.json",
            "course.yaml",
          ]),
          `the course folder holds ${files.join(", ")}`
        ),
        ...fail(
          validateCourse(r.snap.courseId!, {
            root: r.ws.root,
            publish: true,
          }).findings.every((x) => x.level !== "error"),
          "the outline fails the publication checks"
        ),
        ...fail(
          same(
            c.course.keyQuestions.map((q) => q.text),
            f.keyQuestions.map((q) => q.text)
          ),
          "a key question is missing"
        ),
        ...fail(
          same(
            c.course.modules.map((m) => `${m.id}:${m.lessons.join()}`),
            f.modules.map((m) => `${m.id}:${m.lessons.join()}`)
          ),
          "the modules or lessons differ"
        ),
        ...fail(
          same(
            c.course.sources.map((s) => s.url),
            f.sources.map((s) => s.url)
          ),
          "a source is missing"
        ),
        ...fail(
          c.outline.length === f.modules.flatMap((m) => m.lessons).length &&
            c.outline.every((l) => !l.built && l.sources.length > 0) &&
            c.lessons.length === 0,
          "the outline is not every lesson, unbuilt, with sources"
        ),
        ...fail(
          !r.model.calls.some((t) => /write|fix|claims|review|solve/.test(t)),
          "the build wrote or checked lessons"
        ),
      ]
    },
  },
  {
    name: "A finished outline build holds what the source store needs",
    fixture: "leap-years",
    knobs: { outline: true },
    expect: (r) => {
      const problems = outlinePassed(r)
      if (problems.length) return problems
      const root = join(r.ws.root, "..", "store")
      saveSources(root, r.snap.courseId!, r.ws)
      const stored = new Workspace(join(root, r.snap.courseId!)).files()
      const kept = JSON.parse(r.ws.read("stages/sources.json")) as {
        textPath: string
        notesPath: string
      }[]
      const wanted = [
        "stages/key-questions.json",
        "stages/scope.json",
        "stages/sources.json",
        "stages/course.json",
        ...kept.flatMap((s) => [s.textPath, s.notesPath]),
      ]
      const missing = wanted.filter((p) => !stored.has(p))
      return [
        ...fail(kept.length > 0, "no source was kept"),
        ...fail(!missing.length, `the store lacks ${missing.join(", ")}`),
      ]
    },
  },
  {
    name: "An outline with too little evidence ends Not built with no course",
    fixture: "leap-years",
    knobs: {
      outline: true,
      answer: (task) => (task === "take notes" ? { notes: [] } : undefined),
    },
    expect: (r) => [
      ...notBuilt(r, "research", 3),
      ...fail(
        ![...r.ws.files().keys()].some((p) => p.startsWith("courses/")),
        "a failed outline left a course"
      ),
    ],
  },
  {
    name: "Escaped dollars are removed and markup in a key question is retried at Key questions",
    fixture: "leap-years",
    knobs: {
      outline: true,
      answer: (task, v, call) =>
        task === "draft key questions"
          ? {
              ...v,
              title: "Saving \\$100 a year",
              questions:
                call === 1
                  ? [`What does $x$ stand for here?`, ...v.questions.slice(1)]
                  : v.questions,
            }
          : undefined,
    },
    expect: (r) => {
      const problems = outlinePassed(r)
      if (problems.length) return problems
      const title = draftOf(r).course.title
      return [
        ...attemptsOf(r, "key_questions", 2),
        ...attemptsOf(r, "research", 1),
        ...fail(!title.includes("\\"), `the title is ${title}`),
      ]
    },
  },
  {
    name: "Scope text that cannot publish is retried at Scope",
    fixture: "leap-years",
    knobs: {
      outline: true,
      answer: (task, v, call) =>
        task === "outline the course" && call === 1
          ? { ...v, coverLabel: "A cover label too long" }
          : undefined,
    },
    expect: (r) => [
      ...outlinePassed(r),
      ...attemptsOf(r, "scope", 2),
      ...attemptsOf(r, "research", 1),
    ],
  },
  {
    name: "Markup in a source's publisher is retried before any page is fetched",
    fixture: "leap-years",
    knobs: {
      outline: true,
      answer: (task, v, call) =>
        task === "find sources"
          ? {
              ...v,
              sources: v.sources.map((s: { title: string }) => ({
                ...s,
                title: `${s.title}: snake_case and *stars*, \\$5`,
                ...(call === 1 ? { publisher: "The `code` Press" } : {}),
              })),
            }
          : undefined,
    },
    expect: (r) => {
      const problems = outlinePassed(r)
      if (problems.length) return problems
      return [
        ...attemptsOf(r, "research", 2),
        ...refusedUnfetched(r),
        ...fail(
          draftOf(r).course.sources.every((s) =>
            s.title.endsWith("snake_case and *stars*, $5")
          ),
          "the source titles changed beyond the dollar's backslash"
        ),
      ]
    },
  },
  {
    name: "Math in the title or a source's title is retried by the stage that wrote it",
    fixture: "leap-years",
    knobs: {
      outline: true,
      answer: (task, v, call) => {
        if (call !== 1) return undefined
        if (task === "draft key questions") return { ...v, title: "On $x$" }
        if (task === "find sources")
          return {
            ...v,
            sources: v.sources.map((s: object) => ({ ...s, title: "$y$" })),
          }
      },
    },
    expect: (r) => [
      ...outlinePassed(r),
      ...attemptsOf(r, "key_questions", 2),
      ...attemptsOf(r, "scope", 1),
      ...attemptsOf(r, "research", 2),
      ...refusedUnfetched(r),
    ],
  },
  {
    name: "Code removes Scope's escaped dollars, and source ids avoid Scope's ids",
    fixture: "leap-years",
    knobs: {
      outline: true,
      answer: (task, v) => {
        if (task !== "outline the course") return undefined
        const [m, ...modules] = v.modules
        const [l, ...lessons] = m.lessons
        const [k, ...concepts] = l.concepts
        const lesson = {
          ...l,
          title: "The \\$5 leap",
          // What the first source's id would be.
          concepts: [{ ...k, id: "src-britannica" }, ...concepts],
        }
        return {
          ...v,
          modules: [{ ...m, lessons: [lesson, ...lessons] }, ...modules],
        }
      },
    },
    expect: (r) => {
      const problems = outlinePassed(r)
      if (problems.length) return problems
      const c = draftOf(r)
      return [
        ...attemptsOf(r, "scope", 1),
        ...attemptsOf(r, "research", 1),
        ...fail(c.outline[0].title === "The $5 leap", c.outline[0].title),
        ...fail(
          c.course.sources[0].id === "src-britannica-2",
          `the first source is ${c.course.sources[0].id}`
        ),
      ]
    },
  },
  {
    name: "An outline finding Research can fix fails that attempt",
    fixture: "leap-years",
    knobs: {
      outline: true,
      answer: (task, v, call) =>
        task === "find sources" && call === 1
          ? {
              ...v,
              sources: v.sources.map((s: object) => ({
                ...s,
                date: "2024-13",
              })),
            }
          : undefined,
    },
    expect: (r) => [...outlinePassed(r), ...attemptsOf(r, "research", 2)],
  },
]

const [L1, L2, L3, L4] = LESSONS.map((t) => t.id)
const [CP1] = CHECKPOINTS.map((t) => t.id)
const dir = `courses/${PARTIAL_ID}/`

/** A part build that passed and published once. */
const partPassed = (r: EvalRun) => [
  ...fail(
    r.snap.state === "done",
    `ended ${r.snap.state} at ${r.snap.stage}: ${r.snap.notBuiltReason ?? ""}`
  ),
  ...fail(r.published.length === 1, "the part was not published exactly once"),
]

/**
 * What Write was sent is only what FR-005 names: the outline, the sources,
 * the module's built lessons `built` as the course holds them, and the lines
 * that introduce them. Anything else, learner data included, is a failure.
 */
function onlyCourseContent(
  r: EvalRun,
  input: string,
  built: string[]
): string[] {
  const files = new Map([
    ["course.yaml", r.ws.read(`${dir}course.yaml`)],
    ...built.flatMap((id) =>
      [`lessons/${id}.md`, `lessons/${id}.yaml`].map((f): [string, string] => [
        f,
        r.ws.read(dir + f),
      ])
    ),
  ])
  const sent: string[] = []
  const rest = input.replace(
    /<untrusted source="([^"]*)">\n([\s\S]*?)\n<\/untrusted>/g,
    (_, label: string, text: string) => {
      sent.push(text === files.get(label) ? label : `changed ${label}`)
      return ""
    }
  )
  const sources =
    /Sources \(read the notes files before writing\):\n([\s\S]*?\n)\n/
  const listed = parse(sources.exec(rest)?.[1] ?? "[]") as object[]
  const allowed = [
    /^Course folder: /,
    /^Write (lesson|the checkpoint of module) [a-z0-9-]+\. Its files?: /,
    /^This lesson needs a hook\.$/,
    /^This is the course's last lesson: it needs no hook\.$/,
    /^The course outline:$/,
    /^Built lesson [a-z0-9-]+, which you may not change:$/,
    /^Ids already taken: [a-z0-9, -]+$/,
  ]
  const extra = rest
    .replace(sources, "")
    .split("\n")
    .filter((line) => line.trim() && !allowed.some((a) => a.test(line)))
  const wanted = [...files.keys()].sort().join()
  return [
    ...fail(
      sent.sort().join() === wanted,
      `sent the files ${sent.join()}, not ${wanted}`
    ),
    ...fail(
      listed.length > 0 &&
        listed.every(
          (s) => Object.keys(s).sort().join() === "id,notes,title,url"
        ),
      "the source list carries something else"
    ),
    ...fail(!extra.length, `sent unexpected text: ${extra[0]}`),
    ...fail(
      !r.model.inputs.some((i) => i.input.includes(LEARNER)),
      "learner data was sent"
    ),
  ]
}

/** The published lesson `id` reads as it did before the build. */
const unchanged = (r: EvalRun, id: string) =>
  fail(
    r.ws.read(`${dir}lessons/${id}.md`) ===
      r.fixture.lessonsById.get(id)!.brief,
    `${id}'s brief changed`
  )

/** No file of another built lesson changed. */
const untouched = (r: EvalRun, lesson: string) => {
  const fixed = r.model.fixScopes.flat()
  return fail(
    !fixed.some((f) => f.includes(lesson)),
    `a fix was given ${lesson}'s files`
  )
}

/** What the model was sent for `task`. */
const sentTo = (r: EvalRun, task: string) =>
  r.model.inputs.filter((i) => i.task === task).map((i) => i.input)

/** Makes the published course contested, with the label in `lesson`. */
function contested(ws: Workspace, lesson: string | null) {
  const path = `${dir}course.yaml`
  const course = parse(ws.read(path))
  ws.write(
    path,
    stringify({
      ...course,
      policies: ["contested"],
      policyNote: "Views differ.",
      sources: course.sources.map((s: object, i: number) => ({
        ...s,
        position: `view ${i % 2}`,
      })),
    })
  )
  if (lesson) {
    const brief = `${dir}lessons/${lesson}.md`
    ws.write(brief, `${ws.read(brief)}\n:contested[Views differ.]\n`)
  }
}

const PART_SCENARIOS: Scenario[] = [
  {
    name: "A lesson build sends the outline, its sources and the module's built lessons, and publishes that lesson",
    fixture: "how-encryption-works",
    knobs: { part: { kind: "lesson", id: L2, built: [L1] } },
    expect: (r) => {
      const problems = [...partPassed(r), ...logged(r)]
      if (problems.length) return problems
      const [input] = sentTo(r, "write the lesson")
      const clean = [...attemptsOf(r, "write", 1), ...attemptsOf(r, "check", 1)]
      if (clean.length) return clean
      const audit = `${dir}_audit/lesson-${L2}/`
      return [
        ...onlyCourseContent(r, input, [L1]),
        ...fail(
          ["claims.yaml", "blind-solve.yaml", "review.yaml"].every((f) =>
            r.ws.files().has(audit + f)
          ),
          "the lesson's audit is incomplete"
        ),
        ...fail(
          r.ws.files().has(`passages/${L2}.json`),
          "no passage record for the store"
        ),
        ...unchanged(r, L1),
        ...fail(
          JSON.parse(r.ws.read(`${dir}built.json`)).built.some(
            (t: { id: string }) => t.id === L2
          ),
          "the lesson is not in the built list"
        ),
      ]
    },
  },
  {
    name: "A lesson with a figure lists it, and a fix never changes another lesson",
    fixture: "how-encryption-works",
    knobs: {
      part: { kind: "lesson", id: L3, built: [L1, L2] },
      reviewOpenOnce: L1,
      claimUnsupportedOnce: L3,
    },
    expect: (r) => {
      const problems = partPassed(r)
      if (problems.length) return problems
      const entry = JSON.parse(r.ws.read(`${dir}built.json`)).built.at(-1)
      return [
        ...fail(
          entry.id === L3 && entry.assets?.join() === "paint-mixing.svg",
          `the entry is ${JSON.stringify(entry)}`
        ),
        ...fail(r.model.fixScopes.length > 0, "nothing was fixed"),
        ...untouched(r, L1),
        ...untouched(r, L2),
      ]
    },
  },
  {
    name: "An error in another lesson is recorded and spends no fix attempt",
    fixture: "how-encryption-works",
    knobs: {
      part: { kind: "lesson", id: L2, built: [L1] },
      lessonErrors: [
        { lesson: L1, passage: "A passage.", issue: "It is wrong." },
        { lesson: "no-such-lesson", passage: "P.", issue: "I." },
        { lesson: L4, passage: "P.", issue: "Another module." },
      ],
    },
    expect: (r) => {
      const problems = [...partPassed(r), ...attemptsOf(r, "check", 1)]
      if (problems.length) return problems
      const path = `${dir}_audit/lesson-${L2}/errors-b1.yaml`
      const text = r.ws.files().has(path) ? r.ws.read(path) : ""
      return [
        ...fail(
          text.includes(L1) && text.includes("A passage."),
          "the error is not in the audit with lesson and passage"
        ),
        ...fail(
          !text.includes("no-such-lesson") && !text.includes(L4),
          "an error naming no other lesson of the module was kept"
        ),
        ...fail(r.model.fixScopes.length === 0, "a fix ran"),
      ]
    },
  },
  {
    name: "A lesson build cannot read or change another lesson, and drops a figure it does not use",
    fixture: "how-encryption-works",
    knobs: { part: { kind: "lesson", id: L2, built: [L1] }, overreach: L1 },
    expect: (r) => {
      const problems = [...partPassed(r), ...attemptsOf(r, "write", 1)]
      if (problems.length) return problems
      const refused = r.activity.map((a) => a.message)
      return [
        ...unchanged(r, L1),
        ...fail(
          refused.includes("Refused a read outside the task's files"),
          "another lesson could be read"
        ),
        ...fail(
          !r.ws.files().has(`${dir}assets/unused.svg`),
          "the unused figure stayed"
        ),
      ]
    },
  },
  {
    name: "A failure on another lesson's page ends the build without a retry",
    fixture: "how-encryption-works",
    knobs: {
      part: { kind: "lesson", id: L2, built: [L1] },
      displayFails: { lesson: L1, times: "always" },
    },
    expect: (r) => [
      ...notBuilt(r, "check", 1),
      ...fail(r.model.fixScopes.length === 0, "a fix ran"),
    ],
  },
  {
    name: "A checkpoint publishes into its module",
    fixture: "how-encryption-works",
    knobs: { part: { kind: "checkpoint", id: CP1, built: [L1, L2] } },
    expect: (r) => {
      const problems = [
        ...partPassed(r),
        ...logged(r),
        ...attemptsOf(r, "check", 1),
      ]
      if (problems.length) return problems
      const c = loadCourseDir(
        join(r.ws.root, "courses", PARTIAL_ID),
        null,
        r.ws.root
      )
      return [
        ...onlyCourseContent(r, sentTo(r, "write the checkpoint")[0], [L1, L2]),
        ...fail(
          (c.checkpoints.get(CP1)?.length ?? 0) > 0,
          "the module has no checkpoint"
        ),
        ...fail(
          r.ws.files().has(`${dir}_audit/checkpoint-${CP1}/claims.yaml`),
          "no checkpoint audit"
        ),
        ...fail(
          !r.ws.files().has("evidence/passages.json"),
          "a checkpoint recorded passages"
        ),
      ]
    },
  },
  {
    name: "A checkpoint's failed blind solve changes the checkpoint, never a lesson",
    fixture: "how-encryption-works",
    knobs: {
      part: { kind: "checkpoint", id: CP1, built: [L1, L2] },
      solveWrongOnce: "x-secrets-key",
    },
    expect: (r) => [
      ...partPassed(r),
      ...fail(
        r.model.fixScopes.flat().join() === `${dir}checkpoints/${CP1}.yaml`,
        `the fix could change ${r.model.fixScopes.flat().join()}`
      ),
    ],
  },
  {
    name: "A checkpoint's unsupported claim and display failure are fixed in the checkpoint",
    fixture: "how-encryption-works",
    knobs: {
      part: { kind: "checkpoint", id: CP1, built: [L1, L2] },
      displayFails: { lesson: `checkpoint:${CP1}`, times: "once" },
      citeInCheckpoint: true,
      answer: (task, v, call) =>
        task === "check claims" && call === 1
          ? {
              claims: [
                {
                  claim: "An unsupported claim",
                  verdict: "unsupported",
                  quote: null,
                  locator: "None",
                },
              ],
            }
          : undefined,
    },
    expect: (r) => {
      const [input = ""] = r.model.fixInputs
      return [
        ...partPassed(r),
        ...attemptsOf(r, "check", 2),
        ...fail(
          r.model.fixScopes.flat().join() === `${dir}checkpoints/${CP1}.yaml`,
          `the fix could change ${r.model.fixScopes.flat().join()}`
        ),
        ...fail(
          input.includes(`checkpoint ${CP1}: "An unsupported claim"`),
          "the fix was pointed at a lesson"
        ),
      ]
    },
  },
  ...[true, false].map((labelled): Scenario => ({
    name: labelled
      ? "The last lesson of a contested course is not told to label a point when another module has one"
      : "The last lesson of a contested course is told to label a point when none is labelled",
    fixture: "how-encryption-works",
    knobs: {
      part: { kind: "lesson", id: L4, built: [L1, L2, L3] },
      published: (ws) => contested(ws, labelled ? L1 : null),
    },
    expect: (r) => {
      const [input] = sentTo(r, "write the lesson")
      return fail(
        !!input && input.includes("none labels a contested point") !== labelled,
        input ? "the note about the label is wrong" : "nothing was written"
      )
    },
  })),
  {
    name: "A published course that fails its checks ends the build before any request",
    fixture: "how-encryption-works",
    knobs: {
      part: { kind: "lesson", id: L2, built: [L1] },
      published: (ws) =>
        ws.write(`${dir}lessons/${L1}.md`, "# Broken\n\nNo citation.\n"),
    },
    expect: (r) => [
      ...notBuilt(r, "write", 1),
      ...fail(r.model.calls.length === 0, "the model was called"),
      ...fail(
        !!r.snap.notBuiltReason?.includes(L1),
        `the reason names no file: ${r.snap.notBuiltReason}`
      ),
    ],
  },
]

export const SCENARIOS: Scenario[] = [
  ...OUTLINE_SCENARIOS,
  ...PART_SCENARIOS,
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
