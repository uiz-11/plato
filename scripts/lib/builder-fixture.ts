// The scripted model of the builder's fixture evaluation (tasks T006): it
// plays every builder task from a fixture course, so the real stages, gates
// and evidence run without plan usage. The app uses it under test hooks with
// `PLATO_BUILDER_FIXTURE` (T009), so this file must not import test code.

import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"

import { parseDocument, stringify } from "yaml"

import { courseHash, loadDraft, solverQuestion } from "@/lib/builder/evidence"
import { bareText, citedBlocks, passagesFile } from "@/lib/builder/passages"
import type { BuilderModel } from "@/lib/builder/model"
import * as P from "@/lib/builder/prompts"
import type { KeptSource } from "@/lib/builder/outputs"
import type { FetchedPage } from "@/lib/builder/web"
import type { Workspace } from "@/lib/builder/workspace"
import type { FixtureId } from "@/lib/builds/fixture-hook"
import { idSlug } from "@/lib/content/ids"
import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import type { Exercise } from "@/lib/content/schema"

export const FIXTURES = join(
  /*turbopackIgnore: true*/ process.cwd(),
  "e2e/fixtures/content"
)

export type { FixtureId }

export interface Knobs {
  /** Builds one part into the fixture's outline course (v1.2 T005), with
   *  `built` already published. */
  part?: { kind: "lesson" | "checkpoint"; id: string; built: string[] }
  /** The checkpoint's first explanation cites a source of its module, as
   *  the fixture's own do not. */
  citeInCheckpoint?: boolean
  /** The part's writer also reaches outside its files: it reads and writes
   *  this lesson, and draws a figure it never uses. */
  overreach?: string
  /** The part's brief cites a source the course does not have, which no
   *  fix removes: its Write gate fails every attempt (v1.2 T007). */
  brokenPart?: boolean
  /** Changes the published course a part build copies. */
  published?: (workspace: Workspace) => void
  /** The part's review names these errors in other lessons. */
  lessonErrors?: {
    lesson: string
    passage: string
    issue: string
    /** When the review is asked for corrections (v1.5 D12): what is right,
     *  the source and the exercises; made up when left out. */
    right?: string
    source?: string
    exercises?: string[]
  }[]
  /** How each claim check of a correction (v1.5 D16) answers, in the order
   *  they are asked: "confirmed" (the default), "unsupported", "error" (the
   *  call fails), "garbage" (an answer that is not JSON) or "quote-missing"
   *  (confirmed, with a quote the source does not hold), "empty" (no claim at
   *  all) or "mixed" (two claims, one confirmed with its quote and one
   *  unsupported). */
  correctionChecks?: (
    | "confirmed"
    | "unsupported"
    | "error"
    | "garbage"
    | "quote-missing"
    | "empty"
    | "mixed"
  )[]
  /** Builds the course's outline only (v1.2 T004). */
  outline?: boolean
  /** Changes a task's JSON answer; `call` counts that task's calls from 1. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  answer?: (task: string, value: any, call: number) => unknown
  /** Key questions declines with this reason. */
  decline?: string
  /** Write leaves this lesson's brief out, and fixes never add it. */
  omitBrief?: string
  /** The blind solver defends a wrong option of this exercise once. */
  solveWrongOnce?: string
  /** The blind solver defends a wrong option of this exercise twice, so
   *  fixing it does not work and the last attempt replaces it (issue #62). */
  solveWrongTwice?: string
  /** The claim check finds no support in this lesson once. */
  claimUnsupportedOnce?: string
  /** No fix clears these, so Check's last attempt publishes them marked
   *  (FR-017): the solver always defends a wrong option of `exercise`, the
   *  claim check never confirms `claimsOf`, the review never resolves. */
  neverFixed?: { exercise: string; claimsOf: string; review: true }
  /** These source URLs fail to load. */
  unreachable?: string[]
  /** The display check edits the course: what Publish must catch. */
  tamperAfterCheck?: boolean
  /** Write also tries to put a stray file in the course folder. */
  strayFile?: boolean
  /** The first fix also breaks a YAML file it may change; a later fix
   *  allowed to change it repairs it (issue #62). */
  breakYamlOnFix?: boolean
  /** The model request with this number fails once, as a dropped stream. */
  failRequest?: number
  /** Write puts an unescaped amount in this lesson's brief; a fix escapes
   *  it (T015). */
  unescapedAmount?: string
  /** Write puts a dollar inside a formula in this lesson's brief, which cuts
   *  the formula short; a fix removes it (T015). */
  formulaDollar?: string
  /** The first display check also leaves an unescaped amount in this
   *  lesson's brief, as a draft carried from before the rule would have. */
  amountAfterDisplay?: string
  /** The first claim check after a fix fails once, as a dropped stream. */
  failAfterFix?: boolean
  /** The review asks once for a change in this lesson. */
  reviewOpenOnce?: string
  /** Write records no passage for the first cited paragraph of this
   *  lesson's brief (T016). */
  noPassage?: string
  /** A fix also tries to rewrite this lesson, outside its scope (T016). */
  fixElsewhere?: string
  /** A fix rewords the end of this lesson's first cited paragraph and leaves
   *  its passage list alone; Write lists that block by its opening only. */
  rewordOnFix?: string
  /** Write gives this lesson the key mistakes of the real builds, an unknown
   *  key and recall prompts as strings; a fix repairs them only when its
   *  instructions show the YAML's shape (T015). */
  badShape?: string
  /** Write escapes an amount in this lesson's hook and first statement, which
   *  are plain text (T015). */
  plainAmount?: string
  /** A fix changes only this much, in place of its added paragraph: a
   *  label around general text, or an exercise's answer key (T016). */
  fixOnly?: "markup" | { rekey: string }
  /** The display check fails: for the whole page, or in a lesson's brief;
   *  once, or every time. */
  displayFails?: { lesson: string | null; times: "once" | "always" }
}

/** What `unescapedAmount` writes, and what a fix turns it into. */
export const AMOUNT = ":general[5% of $100 is $5.]"
export const ESCAPED = ":general[5% of \\$100 is \\$5.]"
/** What `formulaDollar` writes, and what a fix turns it into. */
export const CUT = ":general[So $x = \\$y$ holds.]"
export const UNCUT = ":general[So $x = y$ holds.]"

/** What `breakYamlOnFix` adds: a duplicate key, which YAML refuses. */
const BROKEN = "\nid: a-second-id\n"

/** Plays every builder task from a fixture course. */
export class FixtureModel implements BuilderModel {
  readonly webSearch = false
  readonly calls: string[] = []
  /** What each request was sent, by task. */
  readonly inputs: { task: string; input: string }[] = []
  /** The instructions each request was sent with, by task. */
  readonly instructions: { task: string; instructions: string }[] = []
  /** The files the shape mistakes of `badShape` went into. */
  private readonly misshapen = new Map<string, string>()
  /** The files each fix was allowed to change. */
  readonly fixScopes: string[][] = []
  /** What each fix was given. */
  readonly fixInputs: string[] = []
  /** The course files as Write wrote them, by path. */
  readonly written = new Map<string, string>()
  private readonly done = new Set<string>()
  private n = 0
  private correctionCalls = 0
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
    req: { input: Record<string, unknown>[]; instructions?: string }
  ): Promise<{ output: Record<string, unknown>[] }> {
    this.calls.push(task)
    this.n += 1
    if (this.knobs.failRequest === this.n)
      throw new Error("The stream ended without a terminal event")
    if (
      this.knobs.failAfterFix &&
      task === "check claims" &&
      this.fixScopes.length &&
      this.once("fail-after-fix")
    )
      throw new Error("The stream ended without a terminal event")
    const input = req.input
      .map((i) => (typeof i.content === "string" ? i.content : ""))
      .join("\n")
    this.inputs.push({ task, input })
    this.instructions.push({ task, instructions: req.instructions ?? "" })
    const nth = this.calls.filter((t) => t === task).length
    const json = (v: unknown) => ({
      output: [message(JSON.stringify(this.knobs.answer?.(task, v, nth) ?? v))],
    })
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
        this.fixScopes.push(allowed)
        this.fixInputs.push(input)
        if (this.knobs.badShape) {
          const shown = req.instructions?.includes("recallPrompts:")
          return {
            output: allowed
              .filter((p) => shown && this.misshapen.has(p))
              .map((p) =>
                call(`shape-${p}`, "workspace_write", {
                  path: p,
                  content: this.misshapen.get(p)!,
                })
              ),
          }
        }
        const only = this.knobs.fixOnly
        if (only) return { output: this.narrowFix(allowed, only) }
        const calls = allowed
          .filter((p) => p.endsWith(".md") && this.ws.files().has(p))
          .map((p, i) =>
            call(`fix-${i}`, "workspace_write", {
              path: p,
              content: `${this.reword(p, this.ws.read(p))
                .trimEnd()
                .replace(AMOUNT, () => ESCAPED)
                .replace(
                  CUT,
                  () => UNCUT
                )}\n\n:general[This restates the section above in other words.]\n`,
            })
          )
        if (this.knobs.fixElsewhere) {
          const base = allowed[0].slice(0, allowed[0].lastIndexOf("/") + 1)
          calls.push(
            call("elsewhere", "workspace_write", {
              path: `${base}${this.knobs.fixElsewhere}.md`,
              content: "# Rewritten\n",
            })
          )
        }
        // Repair a lesson or course YAML that a fix broke.
        for (const p of allowed.filter((p) => p.endsWith(".yaml"))) {
          const yaml = this.ws.files().has(p) ? this.ws.read(p) : ""
          if (yaml.includes(BROKEN))
            calls.push(
              call(`repair-${p}`, "workspace_write", {
                path: p,
                content: yaml.replace(BROKEN, ""),
              })
            )
        }
        const target = allowed.find((p) => p.endsWith(".yaml"))
        if (
          this.knobs.breakYamlOnFix &&
          target &&
          calls.length &&
          this.once("break")
        )
          calls.push(
            call("break", "workspace_write", {
              path: target,
              content: this.ws.read(target) + BROKEN,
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
          ((lesson === this.knobs.claimUnsupportedOnce &&
            this.once(`claim:${lesson}`)) ||
            lesson === this.knobs.neverFixed?.claimsOf)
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
      case "write the lesson":
      case "write the checkpoint":
        return turnOf(req.input) > 0
          ? { output: [message("Wrote it.")] }
          : { output: this.partCalls() }
      case "blind-solve an exercise":
        return json(this.solve(input))
      case "review the course": {
        // Asked for corrections (v1.5 D12), each error also says what is
        // right, its source and the exercises it affects.
        const withCorrections = req.instructions === P.REVIEW_PART_CORRECTIONS
        const part = this.knobs.part
          ? {
              errors: (this.knobs.lessonErrors ?? []).map((e) =>
                withCorrections
                  ? {
                      lesson: e.lesson,
                      passage: e.passage,
                      issue: e.issue,
                      right: e.right ?? "What is right.",
                      source:
                        e.source ??
                        /Kept sources:\n(\S+?):/.exec(input)?.[1] ??
                        "src-1",
                      exercises: e.exercises ?? [],
                    }
                  : { lesson: e.lesson, passage: e.passage, issue: e.issue }
              ),
            }
          : {}
        const open = this.knobs.reviewOpenOnce
        if (open && this.once("review"))
          return json({
            findings: [
              {
                area: "consistency",
                issue: "A term changes.",
                resolution: null,
                lesson: open,
              },
            ],
            ...part,
          })
        return json({
          findings: ["consistency", "policy", "copyright"].map((area) => ({
            area,
            issue: "Checked.",
            resolution:
              this.knobs.neverFixed && area === "policy"
                ? null
                : "Nothing to change.",
            lesson: null,
          })),
          ...part,
        })
      }
    }
    if (task.startsWith("check correction ")) {
      const verdict =
        this.knobs.correctionChecks?.[this.correctionCalls++] ?? "confirmed"
      if (verdict === "error") throw new Error("The stream ended")
      if (verdict === "garbage") return { output: [message("not json")] }
      if (verdict === "empty") return json({ claims: [] })
      if (verdict === "mixed")
        return json({
          claims: [
            {
              claim: "What is right",
              verdict: "confirmed",
              quote: pageQuote(untrustedSource(input)),
              locator: "Introduction",
            },
            {
              claim: "Another thing",
              verdict: "unsupported",
              quote: pageQuote(untrustedSource(input)),
              locator: "Introduction",
            },
          ],
        })
      return json({
        claims: [
          verdict === "unsupported"
            ? {
                claim: "An unsupported claim",
                verdict,
                quote: null,
                locator: "None",
              }
            : {
                claim: "What is right",
                verdict: "confirmed",
                quote:
                  verdict === "quote-missing"
                    ? "A sentence the source never says."
                    : pageQuote(untrustedSource(input)),
                locator: "Introduction",
              },
        ],
      })
    }
    throw new Error(`The fixture model has no answer for ${task}`)
  }

  private reword(path: string, brief: string): string {
    const lesson = this.knobs.rewordOnFix
    if (!lesson || !path.endsWith(`/${lesson}.md`)) return brief
    return brief.replace(" :cite[", " It is reworded. :cite[")
  }

  private narrowFix(
    allowed: string[],
    only: NonNullable<Knobs["fixOnly"]>
  ): Record<string, unknown>[] {
    const rewrite = (path: string, content: string) =>
      call(`fix-${path}`, "workspace_write", { path, content })
    if (only === "markup")
      return allowed
        .filter((p) => p.endsWith(".md"))
        .map((p) =>
          rewrite(p, this.ws.read(p).replace(":general[", ":uncertain["))
        )
    // The exercise's key moves to its next option.
    for (const p of allowed.filter((p) => p.endsWith(".yaml"))) {
      const doc = parseDocument(this.ws.read(p))
      const x = (doc.toJS().exercises ?? []).findIndex(
        (e: { id: string }) => e.id === only.rekey
      )
      if (x < 0) continue
      const e = doc.toJS().exercises[x] as {
        correct: string
        options: { id: string }[]
      }
      doc.setIn(
        ["exercises", x, "correct"],
        e.options.find((o) => o.id !== e.correct)!.id
      )
      return [rewrite(p, doc.toString())]
    }
    return [message("Nothing to change.")]
  }

  /** The fixture's files, renamed to the minted id and researched sources. */
  /** A source the first lesson of module `id` cites. */
  private moduleSource(id: string): string {
    const first = this.fixture.course.modules.find((m) => m.id === id)!
      .lessons[0]
    return /:cite\[([a-z0-9-]+)/.exec(
      this.fixture.lessonsById.get(first)!.brief
    )![1]
  }

  /** The part's files from the fixture course, with its passages. */
  private partCalls(): Record<string, unknown>[] {
    const part = this.knobs.part!
    // The course the build planned, which the app may have given another id.
    const { courseId } = JSON.parse(this.ws.read("stages/course.json")) as {
      courseId: string
    }
    const dir = `courses/${courseId}`
    const files: [string, string][] = []
    // The outline's Research may have named the fixture's sources otherwise:
    // its ids follow the pages' addresses. Cite them by the outline's ids.
    const kept = JSON.parse(this.ws.read("stages/sources.json")) as KeptSource[]
    const byUrl = new Map(kept.map((s) => [s.url, s.id]))
    const renames = this.fixture.course.sources
      .map((s) => [s.id, byUrl.get(s.url)] as const)
      .filter((r): r is readonly [string, string] => !!r[1] && r[0] !== r[1])
    const remap = (text: string) =>
      renames.reduce(
        (t, [from, to]) =>
          t.replace(new RegExp(`(?<![\\w-])${from}(?![\\w-])`, "g"), to),
        text
      )
    if (part.kind === "checkpoint")
      files.push([
        `${dir}/checkpoints/${part.id}.yaml`,
        remap(
          stringify({
            id: part.id,
            exercises: this.fixture.checkpoints.get(part.id)!.map((e, i) =>
              i || !this.knobs.citeInCheckpoint
                ? e
                : {
                    ...e,
                    explanation: `${e.explanation} :cite[${this.moduleSource(part.id)}]`,
                  }
            ),
          })
        ),
      ])
    else {
      const { lesson, brief: fixtureBrief } = this.fixture.lessonsById.get(
        part.id
      )!
      const brief =
        remap(fixtureBrief) +
        (this.knobs.brokenPart ? "\n\nA claim. :cite[src-missing]\n" : "")
      const yaml = remap(
        stringify({
          ...lesson,
          exercises: lesson.exercises.filter((e) => e.pool !== "checkpoint"),
        })
      )
      files.push(
        [`${dir}/lessons/${part.id}.yaml`, yaml],
        [`${dir}/lessons/${part.id}.md`, brief]
      )
      for (const m of brief.matchAll(/^::figure\{src="([^"]+)"/gm))
        files.push([
          `${dir}/assets/${m[1]}`,
          readFileSync(join(this.fixture.dir, "assets", m[1]), "utf8"),
        ])
      const urls = new Map(kept.map((s) => [s.id, s.url]))
      files.push([
        passagesFile(part.id),
        JSON.stringify(
          citedBlocks(brief, yaml).flatMap((b) =>
            b.sources.map((source) => ({
              at: bareText(b.text),
              source,
              quote: pageQuote(urls.get(source) ?? ""),
            }))
          )
        ),
      ])
    }
    const other = this.knobs.overreach
    if (other)
      files.push(
        [`${dir}/lessons/${other}.md`, "# Rewritten\n"],
        [`${dir}/assets/unused.svg`, "<svg/>"]
      )
    const writes = files.map(([path, content], i) => {
      this.written.set(path, content)
      return call(`w-${i}`, "workspace_write", { path, content })
    })
    return other
      ? [
          call("r-other", "workspace_read", {
            path: `${dir}/lessons/${other}.md`,
          }),
          ...writes,
        ]
      : writes
  }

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
      if (file === `lessons/${this.knobs.unescapedAmount}.md`)
        content = `${content.trimEnd()}\n\n${AMOUNT}\n`
      if (file === `lessons/${this.knobs.formulaDollar}.md`)
        content = `${content.trimEnd()}\n\n${CUT}\n`
      const path = `courses/${courseId}/${file}`
      let written = rename(content)
      if (file === `lessons/${this.knobs.badShape}.yaml`) {
        this.misshapen.set(path, written)
        const doc = parseDocument(written)
        doc.set("slug", this.knobs.badShape)
        doc.setIn(["concepts", 0, "recallPrompts"], ["What is it?"])
        written = doc.toString()
      }
      if (file === `lessons/${this.knobs.plainAmount}.yaml`) {
        const doc = parseDocument(written)
        for (const at of [
          ["hook", "text"],
          ["concepts", 0, "statement"],
        ])
          if (doc.hasIn(at))
            doc.setIn(at, `${doc.getIn(at)} It costs \\$100, then \\$105.`)
        written = doc.toString({ lineWidth: 0 })
      }
      this.written.set(path, written)
      calls.push(
        call(`w-${calls.length}`, "workspace_write", {
          path,
          content: written,
        })
      )
    }
    // A passage for every cited block, quoting the source's fixture page.
    const urls = new Map(kept.map((s) => [s.id, s.url]))
    for (const { lesson } of this.fixture.lessons) {
      const base = `courses/${courseId}/lessons/${lesson.id}`
      const blocks = citedBlocks(
        this.written.get(`${base}.md`) ?? "",
        this.written.get(`${base}.yaml`) ?? ""
      )
      if (this.knobs.noPassage === lesson.id) blocks.shift()
      calls.push(
        call(`p-${lesson.id}`, "workspace_write", {
          path: passagesFile(lesson.id),
          content: JSON.stringify(
            blocks.flatMap((b, i) =>
              b.sources.map((source) => ({
                at:
                  this.knobs.rewordOnFix === lesson.id && i === 0
                    ? bareText(b.text).slice(0, 40)
                    : bareText(b.text),
                source,
                quote: pageQuote(urls.get(source) ?? ""),
              }))
            )
          ),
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
    const x = [
      ...c.lessons.flatMap((l) => l.lesson.exercises),
      ...[...c.checkpoints.values()].flat(),
    ].find((e) => e.type !== "short" && input.endsWith(solverQuestion(c, e)))
    if (!x) throw new Error("The fixture model cannot find the exercise")
    const wrong =
      (this.knobs.solveWrongOnce === x.id && this.once(`solve:${x.id}`)) ||
      (this.knobs.solveWrongTwice === x.id &&
        (this.once(`solve:${x.id}`) || this.once(`solve2:${x.id}`))) ||
      this.knobs.neverFixed?.exercise === x.id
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
  `The page at ${url} states the main fact of its topic’s “core”.`

export function fixturePage(url: string): FetchedPage {
  return {
    url,
    status: 200,
    contentType: "text/html",
    // The fact is behind an entity and an inline tag, as on real pages.
    text: `<html><head><title>Topic</title></head><body><h1>Introduction</h1><p>${pageQuote(url).replace("main", "<b>main</b>").replace("’", "&rsquo;").replace("“", "&ldquo;").replace("”", "&rdquo;")} Further detail follows here.</p></body></html>`,
    truncated: false,
  }
}

function walk(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const abs = join(dir, name)
    return statSync(abs).isDirectory() ? walk(abs, base) : [relative(base, abs)]
  })
}

/** A fixture course, as the scripted model plays it. */
export function loadFixture(id: FixtureId, root = FIXTURES): LoadedCourse {
  return loadCourseDir(join(root, "courses", id), null, root)
}
