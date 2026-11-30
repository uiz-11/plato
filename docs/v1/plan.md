# Implementation Plan: Plato v1

**Baseline** — `main` at `e6813eb`

**Date** — 2026-11-29

**Status** — Implemented baseline

**Input** — [v1 specification](spec.md)

## Summary

Plato v1 lets one learner request a course, study in short sessions, and review what they learned. The operator authors and validates courses offline and publishes them with an app release. The app serves prepared material and records progress without calling an AI model.

## Technical Context

| Area | v1 decision |
| --- | --- |
| Language and runtime | TypeScript on Node.js 24, with Next.js 16 App Router. |
| Dependencies | Drizzle and `better-sqlite3` for persistence, Zod and `yaml` for course validation, remark/rehype and KaTeX for rendering, and shadcn components for the UI. |
| Storage | One SQLite database in WAL mode for requests, settings, and learner progress. Versioned YAML and Markdown for courses, with publication and rejection manifests. |
| Deployment target | One always-running Linux container on a persistent volume, serving desktop and phone browsers. Fly.io configuration is included. |
| Testing | Vitest for engine, content, SQLite, and actions. Playwright against the standalone build for learner journeys and content display, with axe checks on desktop and phone. |
| Performance | Mark and advance within a player unit locally. Use server round trips at unit boundaries. Keep rendered course content in process in production. |
| Scope | One learner with passcode access, one application instance, prepared courses, and an operator-run publishing workflow. |

## Constitution Check

- Run one app instance with one progress database. Use passcode protection for the app and bearer authentication for request exports.
- Keep learning rules in a framework-free engine with explicit time inputs. Persist learner actions and the schedule. Derive statuses, mastery, and summaries when read.
- Store course content as immutable release files. Require validation, editorial audit evidence, and automated display checks for new publications.
- Run course creation offline. The app exports unresolved requests and serves published content without calling an AI model.

## Project Structure

### Documentation (this feature)

| Document | Role |
| --- | --- |
| [spec.md](spec.md) | Learner journeys, functional requirements, and success criteria for implemented v1. |
| [plan.md](plan.md) | Architecture, integration boundaries, and delivery checks. |
| [tasks.md](tasks.md) | The 22 implementation tasks, mapped to the v1 user stories. |

### Source Code (repository root)

```text
app/                 shell, player, unlock, Server Actions, pipeline export
components/plato/    course, Today, note, and player components
lib/auth/            learner passcode and signed session handling
lib/db/              SQLite schema, client, and migrations
lib/dal/             learner-protected reads and transactional writes
lib/engine/          marking, lesson state, reviews, session sizing, and mastery
lib/content/         course schema, loading, rendering, and validation
content/             release content and publication manifests
scripts/             request export, publication, display checks, backup, and restore
e2e/                 browser journeys, accessibility checks, and fixture courses
```

One Next.js project serves the shell and the player. Shared learning rules and content tooling live in repository-level libraries so the browser, server, and operator tools apply the same rules.

## Design and Contracts

| Boundary | Implementation and contract |
| --- | --- |
| Progress | SQLite stores requests, lesson positions, guesses, attempts, concept schedules, notes, drafts, sessions, settings, and shown-up days. Migrations run at server startup. |
| Shell and access | Server Components read through the data access layer. Server Actions authenticate the learner, validate input, and write in transactions. Production requires a passcode of at least 20 characters and a signing secret. Unlock issues a signed, HTTP-only cookie. |
| Player | The server owns the saved position. The client advances within a rendered unit and submits events through an ordered outbox. |
| Learning engine | Pure functions handle answer marking, three-grade spaced review, course and checkpoint status, mastery, and the soft session budget. The same marking rules run in the browser and on the server. |
| Offline pipeline | The bearer-protected `GET /api/pipeline/requests` exports unresolved requests. The operator returns a validated course or a not-built outcome through the release manifests. New courses pass content and display checks before release. |
| Course files | Published courses use schema version 1 and are listed in `content/published.json`. Declined requests are listed in `content/not-built.json`. Both manifests are append-only. The learner-facing catalog loads only published courses. |
| Operations | Deploy a standalone image with the database on a persistent volume. Use daily volume snapshots and the backup and staged restore commands. |

### Learning rules and saved progress

- A learning day starts at 04:00 in the configured time zone, which defaults to UTC. A day counts as shown up after the learner records progress. Lesson completion schedules the first review for each concept. It is due in two days if the learner ticked the concept’s key point and no Recall exercise on it was graded *Forgot*. Otherwise it is due in one day.
- Spaced review uses the three recall grades and rotates prepared prompts and exercises. Later-day checkpoint answers can update the schedule and mastery. Warm-ups and retries leave both intact. [Scheduling](../../lib/engine/schedule.ts) · [Mastery](../../lib/engine/mastery.ts)
- Session budgeting counts active time while the player tab is visible. The budget is checked after the review block and between lesson steps and checkpoint exercises. Recall and answer notes form one block. At those boundaries, the next block starts when at least half its estimated time remains. Full lesson runs only the next lesson, with no time limit. [Session rules](../../lib/engine/session.ts)
- The player submits events in order and reuses the event ID after a failed send. The server checks both the ID and expected position before applying the event. Text is mirrored on the device and saved to the server on blur, submission, or exit. [Player writes](../../lib/dal/player.ts) · [Outbox](../../components/plato/player/outbox.ts)

### Operator workflow

1. Run `npm run requests:export` with `PLATO_URL` and `PLATO_PASSCODE`. The bearer-protected endpoint returns the ID, text, and creation time for each unresolved request. The command updates `.pipeline/requests/` to match that list.
2. Derive specific, answerable key questions from the request. Scope the course to the learner’s available time. The offline authoring default is about five hours when the learner gives no time budget. Favor suitable sources named by the learner, then authoritative and open-access material. Record the request ID in the course metadata and keep lesson YAML and Markdown, assets, and audit evidence under `content/courses/<id>/`.
3. Record the evidence below and run `npm run course:validate -- <id> --publish` to check structure and audit coverage. With a standalone build and Playwright Chromium installed, run `npm run course:display-check -- <id>` at desktop and phone sizes. The tool uses the test-only preview, which can load unpublished drafts.
4. Run `npm run course:publish -- <id>` and submit the course and manifest entry for CI and deployment. If the request is unsuitable or the writing or checking stage still fails after three attempts, use `npm run course:not-built -- <request-id> "<reason>"` and ship the updated manifest. A corrected course ships under a new ID with its own learner progress.

[Course schema](../../lib/content/schema.ts) · [Publication validation](../../lib/content/validate.ts) · [Audit schema](../../lib/content/audit.ts) · [Release checks](../../scripts/content-check.ts)

### Publication evidence

| File under the course’s `_audit/` directory | What to record |
| --- | --- |
| `claims.yaml` | Cover every source cited by each lesson. Record the claim, its location in the source, and the verdict. Verify against the source itself. Label unresolved claims as uncertain or remove them. |
| `blind-solve.yaml` | Have a solver use the rendered briefs to answer every automatically marked exercise. Record which options the brief supports or, for a fill-in exercise, the solver’s answer. |
| `review.yaml` | Record findings and resolutions for consistency, topic policy, and copyright. Include a record for each area, even when it needs no correction. |

### Editorial policies

| Topic | Operator review |
| --- | --- |
| Broad or narrow | Choose a slice of a broad topic that fits the time available and explain what the course leaves out. Use a one- or two-lesson mini-course for a narrow topic. |
| Fast-moving or unsettled | Prefer recent sources for a fast-moving topic and include an as-of date. For unsettled questions, explain what is known and what remains open. |
| Contested or political | Use sources across positions, attribute each major position in its strongest form, and label disagreements. Exercises assess understanding of the positions independently of agreement. |
| Health, legal, financial, or safety | Prefer authoritative sources, keep the course educational, and point to qualified professionals where relevant. |
| Limited research or practical skills | Label general knowledge and disclose the limited evidence in the syllabus. Teach skill topics as theory and state that scope in the syllabus. |

The structural checks in [FR-028–FR-032](spec.md#publication-quality-and-topic-policies) enforce the parts that the validator can inspect. The publication audit records the operator’s editorial judgment.

## Delivery and Validation

1. **Foundations** — Set up the standalone build, CI, database, passcode gate, course schema, fixtures, renderer, and learning engine. Verify the app starts with an empty catalog. The deployment track adds the persistent volume and backup and restore tooling.
2. **Learnable** — Connect the shell and player to the engine. Verify on fixture courses that a learner can request a course, start and resume a lesson, skip and undo, finish a checkpoint and course, and maintain notes.
3. **Launch** — Verify keyboard and phone access, request export, and the desktop and phone publication display check. The display check must pass on the fixtures and catch an overflowing formula.

[Task checklist](tasks.md)

### Release verification

- Run lint, type checks, unit tests, the standalone build, and desktop and phone browser tests. Verify keyboard operation, focus, and reduced motion, and check the audited screens for serious or critical accessibility findings.
- Smoke-test the container with production settings and check that migrations apply at startup. Run the content checks on newly published courses and the restart-and-restore drill on a persistent volume.
- Configure `PLATO_DB_PATH`, `PLATO_PASSCODE`, and `PLATO_COOKIE_SECRET` for the deployed app. Keep one instance running with daily volume snapshots. Use `npm run db:backup` for a manual copy and `npm run db:restore -- <file>` to stage a restore for the next startup. The repository includes the automated container drill. A live restore remains unverified.

[CI workflow](../../.github/workflows/ci.yml) · [Deployment and recovery commands](../../README.md#deployment)

## Risks and Mitigations

| Risk | Mitigation |
| --- | --- |
| Slow or interrupted connections | Keep item transitions local within a unit. Retry saved events in order and restore typed progress after reload. |
| Packaging or migration failures | Build the standalone image in CI, smoke-test startup, and exercise the standalone server in browser tests. |
| Validated content overflows on smaller screens | Render every new course at desktop and phone sizes before release. |
| Review intervals produce an unmanageable backlog | Simulate learning and a break in study. Keep scheduling constants centralized so changes apply from the next review. |
| Progress loss on volume failure | Keep daily volume snapshots and verify restart and restore. A volume failure can lose the work recorded since the last snapshot. |
