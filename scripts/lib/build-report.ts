// One build's timings, retries and token usage as Markdown to paste into the
// v1.1 plan (T014). It reads only the build tables, so no email or account
// identifier can reach the report (FR-015).

import { asc, eq, getTableColumns, sql } from "drizzle-orm"

import { STAGE_LABELS } from "@/lib/builder/machine"
import { BUILD_STAGES } from "@/lib/builder/types"
import type { Db } from "@/lib/db/client"
import { build, buildActivity, buildStage, buildStep } from "@/lib/db/schema"

type Step = typeof buildStep.$inferSelect
type Activity = typeof buildActivity.$inferSelect

const TOKEN_KEYS = ["input", "output", "total", "cached", "reasoning"] as const
type Tokens = Record<(typeof TOKEN_KEYS)[number], number | null>

/** Sums the steps' usage; null where no step reported that count. */
function tokens(steps: Step[]): Tokens {
  const sum: Tokens = {
    input: null,
    output: null,
    total: null,
    cached: null,
    reasoning: null,
  }
  for (const { usage } of steps) {
    if (!usage) continue
    const details = (key: string) =>
      (usage[key] ?? {}) as Record<string, unknown>
    const one: Record<keyof Tokens, unknown> = {
      input: usage.input_tokens,
      output: usage.output_tokens,
      total: usage.total_tokens,
      cached: details("input_tokens_details").cached_tokens,
      reasoning: details("output_tokens_details").reasoning_tokens,
    }
    for (const key of TOKEN_KEYS) {
      const n = one[key]
      if (typeof n === "number") sum[key] = (sum[key] ?? 0) + n
    }
  }
  return sum
}

/**
 * Requests sent: one per model step, plus one for each retry logged against
 * it, whether it repeated after an interruption or in the same process.
 */
function requests(modelSteps: Step[], activity: Activity[]): number {
  const seqs = new Set(modelSteps.map((s) => s.seq))
  const retries = activity.filter(
    (a) => a.kind === "retry" && a.stepSeq !== null && seqs.has(a.stepSeq)
  )
  return modelSteps.length + retries.length
}

/**
 * Steps that ran more than once: repeated after an interruption (`tries`),
 * or retried in the same process, which logs a retry but keeps `tries`.
 */
function retried(steps: Step[], activity: Activity[]): number {
  const logged = new Set(
    activity
      .filter((a) => a.kind === "retry" && a.stepSeq !== null)
      .map((a) => a.stepSeq)
  )
  return steps.filter((s) => s.tries > 1 || logged.has(s.seq)).length
}

/**
 * The build's steps. A database not yet migrated has no `model` column, and
 * the report opens it read-only (D11).
 */
function stepsOf(db: Db, buildId: string): Step[] {
  const { model, ...rest } = getTableColumns(buildStep)
  const hasModel = db
    .all<{ name: string }>(sql`pragma table_info(build_step)`)
    .some((c) => c.name === model.name)
  return db
    .select({ ...rest, model: hasModel ? model : sql<null>`null` })
    .from(buildStep)
    .where(eq(buildStep.buildId, buildId))
    .orderBy(asc(buildStep.seq))
    .all()
}

/** Each model the build's completed requests used, in order of first use. */
function models(modelSteps: Step[]): string {
  const used = new Map<string, number>()
  for (const s of modelSteps) {
    if (s.status !== "committed") continue
    const name = s.model ?? "unknown"
    used.set(name, (used.get(name) ?? 0) + 1)
  }
  return used.size
    ? [...used]
        .map(([name, n]) => `${name} (${n} ${n === 1 ? "step" : "steps"})`)
        .join(", ")
    : "—"
}

const count = (n: number | null) =>
  n === null ? "—" : n.toLocaleString("en-US")

function duration(from: number | null, to: number | null): string {
  if (from === null || to === null) return "—"
  const s = Math.round((to - from) / 1000)
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)]
  return [h ? `${h}h` : "", h || m ? `${m}m` : "", `${s % 60}s`]
    .filter(Boolean)
    .join(" ")
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()

/** Retries, problems, fixes and failed gate attempts. */
function isTrouble(a: Activity): boolean {
  if (a.kind !== "status") return a.kind !== "step"
  const label = a.stage && STAGE_LABELS[a.stage]
  return (
    !!label &&
    (a.message.startsWith(`${label} needs another attempt: `) ||
      a.message.startsWith(`${label} failed: `))
  )
}

export function buildReport(db: Db, buildId: string): string {
  const b = db.select().from(build).where(eq(build.id, buildId)).get()
  if (!b) throw new Error(`No build ${buildId}`)
  const stages = db
    .select()
    .from(buildStage)
    .where(eq(buildStage.buildId, buildId))
    .all()
  const steps = stepsOf(db, buildId)
  const activity = db
    .select()
    .from(buildActivity)
    .where(eq(buildActivity.buildId, buildId))
    .orderBy(asc(buildActivity.id))
    .all()

  const model = steps.filter((s) => s.kind === "model")
  const total = tokens(model)
  const unreported = model.filter(
    (s) => s.status === "committed" && !s.usage
  ).length

  const lines = [
    `### Build ${b.id} (${b.origin})`,
    "",
    `- **Final state** — ${b.state}${b.pauseReason ? ` (${b.pauseReason})` : ""}`,
    ...(b.notBuiltReason
      ? [`- **Not built reason** — ${oneLine(b.notBuiltReason)}`]
      : []),
    `- **Queue wait** (submitted → started) — ${duration(b.createdAt, b.startedAt)}`,
    `- **Build time** (started → finished) — ${duration(b.startedAt, b.finishedAt)}`,
    `- **Submitted → first lesson ready** — ${b.state === "done" ? duration(b.createdAt, b.finishedAt) : "—"}`,
    `- **Model** — ${models(model)}`,
    `- **Model requests** — ${count(requests(model, activity))}`,
    `- **Tokens** — input ${count(total.input)}, output ${count(total.output)}, total ${count(total.total)}`,
    ...(total.cached === null
      ? []
      : [`- **Cached input tokens** — ${count(total.cached)}`]),
    ...(total.reasoning === null
      ? []
      : [`- **Reasoning output tokens** — ${count(total.reasoning)}`]),
    "",
    "| Stage | Status | Gate attempts | Steps | Model requests | Input | Output | Total | Time | Retried steps |",
    "| --- | --- | --: | --: | --: | --: | --: | --: | --: | --: |",
    ...BUILD_STAGES.map((stage) => {
      const row = stages.find((s) => s.stage === stage)
      const own = steps.filter((s) => s.stage === stage)
      const ownModel = own.filter((s) => s.kind === "model")
      const t = tokens(ownModel)
      return `| ${[
        STAGE_LABELS[stage],
        row?.status ?? "—",
        row?.attempts ?? 0,
        own.length,
        requests(ownModel, activity),
        count(t.input),
        count(t.output),
        count(t.total),
        duration(row?.startedAt ?? null, row?.endedAt ?? null),
        retried(own, activity),
      ].join(" | ")} |`
    }),
    "",
    "Token counts are a lower bound: a request that never reached `response.completed` reports no usage." +
      (unreported
        ? ` Completed model steps without usage: ${unreported}.`
        : ""),
    "Model requests count each model step and each retry logged against it, so they are approximate: a request re-sent without a logged retry (after a stopped request, or once more after a session refresh) is not counted, and a retry that failed before reaching ChatGPT is.",
    "Times include any pauses.",
    ...(b.startOverOf
      ? [
          `This build starts over build ${b.startOverOf}: the stages it kept have no steps or usage here.`,
        ]
      : []),
    "",
    "**Retries and failures**",
    "",
  ]
  const trouble = activity.filter(isTrouble)
  lines.push(
    ...(trouble.length
      ? trouble.map(
          (a) =>
            `- ${a.stage ? STAGE_LABELS[a.stage] : "Build"} (${a.kind === "status" ? "gate" : a.kind}): ${oneLine(a.message)}`
        )
      : ["None."])
  )
  return lines.join("\n") + "\n"
}
