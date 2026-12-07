import { eq, sql } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  build,
  buildActivity,
  buildStage,
  buildStep,
  chatgptRegistration,
  courseRequest,
} from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

import { buildReport } from "./build-report"

// The build report (T014).

let t: ReturnType<typeof createTestDb>

beforeEach(() => {
  t = createTestDb()
  const db = t.db
  db.insert(courseRequest)
    .values({ id: "r1", text: "Tides", createdAt: 0 })
    .run()
  db.insert(chatgptRegistration)
    .values({
      id: "account-1",
      clientId: "oaiapp_secret",
      subject: "subject-1",
      email: "learner@example.com",
      createdAt: 0,
      updatedAt: 0,
    })
    .run()
  db.insert(build)
    .values({
      id: "b1",
      seq: 1,
      requestId: "r1",
      origin: "app",
      registrationId: "account-1",
      state: "not_built",
      stage: "scope",
      notBuiltReason: "No lesson fits",
      createdAt: 1_000,
      startedAt: 6_000,
      finishedAt: 3_731_000,
      updatedAt: 3_731_000,
    })
    .run()
  db.insert(buildStage)
    .values([
      {
        buildId: "b1",
        stage: "key_questions",
        status: "passed",
        attempts: 1,
        startedAt: 6_000,
        endedAt: 71_000,
        updatedAt: 71_000,
      },
      {
        buildId: "b1",
        stage: "scope",
        status: "failed",
        attempts: 3,
        startedAt: 71_000,
        endedAt: 3_731_000,
        updatedAt: 3_731_000,
      },
    ])
    .run()
  const step = {
    buildId: "b1",
    stage: "key_questions" as const,
    attempt: 1,
    kind: "model" as const,
    name: "draft",
    status: "committed" as const,
    startedAt: 6_000,
    committedAt: 7_000,
  }
  db.insert(buildStep)
    .values([
      {
        ...step,
        seq: 1,
        tries: 2,
        usage: {
          input_tokens: 1000,
          output_tokens: 200,
          total_tokens: 1200,
          input_tokens_details: { cached_tokens: 400 },
          output_tokens_details: { reasoning_tokens: 50 },
        },
      },
      { ...step, seq: 2, kind: "tool", name: "check" },
      {
        ...step,
        seq: 3,
        stage: "scope",
        usage: { input_tokens: 30, output_tokens: 5, total_tokens: 35 },
      },
      // Interrupted: no response, so no usage.
      {
        ...step,
        seq: 4,
        stage: "scope",
        status: "running",
        committedAt: null,
      },
    ])
    .run()
  const entry = { buildId: "b1", at: 8_000 }
  db.insert(buildActivity)
    .values([
      {
        ...entry,
        kind: "retry",
        stage: "key_questions",
        stepSeq: 1,
        message: "Repeating draft after an interruption",
      },
      {
        ...entry,
        kind: "step",
        stage: "key_questions",
        stepSeq: 1,
        message: "Drafted",
      },
      {
        ...entry,
        kind: "problem",
        stage: "scope",
        stepSeq: 4,
        message: "draft did not finish",
      },
      {
        ...entry,
        kind: "retry",
        stage: "scope",
        stepSeq: 4,
        message: "Retrying after a temporary problem reaching ChatGPT",
      },
      {
        ...entry,
        kind: "status",
        stage: "scope",
        message: "Scope needs another attempt: Too long",
      },
      {
        ...entry,
        kind: "status",
        stage: "scope",
        message: "Scope failed: No lesson fits",
      },
    ])
    .run()
})
afterEach(() => t.close())

describe("build report", () => {
  it("sums timings, requests and tokens overall and per stage", () => {
    const report = buildReport(t.db, "b1")
    for (const line of [
      "- **Final state** — not_built",
      "- **Not built reason** — No lesson fits",
      "- **Queue wait** (submitted → started) — 5s",
      "- **Build time** (started → finished) — 1h 2m 5s",
      "- **Submitted → first lesson ready** — —",
      "- **Model requests** — 5",
      "- **Tokens** — input 1,030, output 205, total 1,235",
      "- **Cached input tokens** — 400",
      "- **Reasoning output tokens** — 50",
      "| Key questions | passed | 1 | 2 | 2 | 1,000 | 200 | 1,200 | 1m 5s | 1 |",
      "| Scope | failed | 3 | 2 | 3 | 30 | 5 | 35 | 1h 1m 0s | 1 |",
      "| Research | — | 0 | 0 | 0 | — | — | — | — | 0 |",
    ])
      expect(report).toContain(line)
    expect(report).not.toContain("without usage")
  })

  it("lists retries, problems and failed gates, and no account details", () => {
    const report = buildReport(t.db, "b1")
    expect(report.split("**Retries and failures**\n\n")[1]).toBe(
      [
        "- Key questions (retry): Repeating draft after an interruption",
        "- Scope (problem): draft did not finish",
        "- Scope (retry): Retrying after a temporary problem reaching ChatGPT",
        "- Scope (gate): Scope needs another attempt: Too long",
        "- Scope (gate): Scope failed: No lesson fits",
        "",
      ].join("\n")
    )
    expect(report).not.toMatch(/learner@|account-1|oaiapp|subject-1/)
  })

  it("refuses an unknown build", () => {
    expect(() => buildReport(t.db, "nope")).toThrow("No build nope")
  })

  it("lists the models the completed requests used (T015)", () => {
    const line = () =>
      buildReport(t.db, "b1")
        .split("\n")
        .find((l) => l.startsWith("- **Model** "))
    expect(line()).toBe("- **Model** — unknown (2 steps)")
    t.db
      .update(buildStep)
      .set({ model: "m-1" })
      .where(eq(buildStep.seq, 1))
      .run()
    expect(line()).toBe("- **Model** — m-1 (1 step), unknown (1 step)")
  })

  it("reads a database from before the model was kept (T015)", () => {
    t.db.run(sql`alter table build_step drop column model`)
    expect(buildReport(t.db, "b1")).toContain("- **Model** — unknown (2 steps)")
  })
})
