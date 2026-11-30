# Implementation Plan: Plato v1

**Baseline** — `main` at `e6813eb`

**Date** — 2026-11-29

**Status** — Implemented baseline

**Input** — v1 specification

## Summary

Plato v1 lets one learner request a course, study in short sessions, and review what they learned. The operator authors and validates courses offline and publishes them with an app release. The app serves prepared material and records progress without calling an AI model.

## Technical Context

| Area | v1 decision |
| --- | --- |
| Runtime and deployment | TypeScript on Node.js 24 with Next.js 16 App Router. One always-running standalone Linux container serves desktop and phone browsers from a persistent volume. |
| Storage | SQLite in WAL mode stores requests, learner progress, schedules, and settings. Drizzle migrations run at startup. |
| Content | Schema-version-1 courses use YAML and Markdown. Append-only manifests list published courses in `content/published.json` and declined requests in `content/not-built.json`. The catalog loads only published courses. |
| Verification | Vitest covers the engine, content, SQLite, and actions. Playwright exercises the standalone build, publication display, and desktop and phone accessibility. |

## Constitution Check

- Run one app instance with one progress database. Use passcode protection for the app and bearer authentication for request exports.
- Keep learning rules in a framework-free engine with explicit time inputs. Persist learner actions and the schedule. Derive statuses, mastery, and summaries when read.
- Store course content as immutable release files. Require validation, editorial audit evidence, and automated display checks for new publications.
- Run course creation offline. The app exports unresolved requests and serves published content without calling an AI model.

## Project Structure

### Documentation (this feature)

| Document | Role |
| --- | --- |
| `spec.md` | Learner journeys, functional requirements, and success criteria for implemented v1. |
| `plan.md` | Architecture and technical decisions. |
| `tasks.md` | The 22 implementation tasks, mapped to the v1 user stories. |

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

## Implementation Details

### Access and writes

Server Components read through the data access layer. Server Actions authenticate and validate writes in transactions. Production requires a passcode of at least 20 characters and a signing secret. Unlock issues a signed, HTTP-only cookie.

### Learning rules and saved progress

Pure functions run in the browser and server. The server owns saved position, while the player advances locally within a unit and submits actions through an ordered outbox.

- A learning day starts at 04:00 in the configured time zone, which defaults to UTC. A day counts as shown up after the learner records progress. Lesson completion schedules the first review for each concept. It is due in two days if the learner ticked the concept’s key point and no Recall exercise on it was graded *Forgot*. Otherwise it is due in one day.
- Spaced review uses the three recall grades and rotates prepared prompts and exercises. Later-day checkpoint answers can update the schedule and mastery. Warm-ups and retries leave both intact.
- Session budgeting counts active time while the player tab is visible. The budget is checked after the review block and between lesson steps and checkpoint exercises. Recall and answer notes form one block. At those boundaries, the next block starts when at least half its estimated time remains. Full lesson runs only the next lesson, with no time limit.
- The player submits events in order and reuses the event ID after a failed send. The server checks both the ID and expected position before applying the event. Text is mirrored on the device and saved to the server on blur, submission, or exit.

### Operator workflow

1. Run `npm run requests:export` with `PLATO_URL` and `PLATO_PASSCODE`. The bearer-protected endpoint returns the ID, text, and creation time for each unresolved request. The command updates `.pipeline/requests/` to match that list.
2. Derive specific, answerable key questions from the request. Scope the course to the learner’s available time. The offline authoring default is about five hours when the learner gives no time budget. Favor suitable sources named by the learner, then authoritative and open-access material. Record the request ID in the course metadata and keep lesson YAML and Markdown, assets, and audit evidence under `content/courses/<id>/`.
3. Record the evidence below and run `npm run course:validate -- <id> --publish` to check structure and audit coverage. With a standalone build and Playwright Chromium installed, run `npm run course:display-check -- <id>` at desktop and phone sizes. The tool uses the test-only preview, which can load unpublished drafts.
4. Run `npm run course:publish -- <id>` and submit the course and manifest entry for CI and deployment. If the request is unsuitable or the writing or checking stage still fails after three attempts, use `npm run course:not-built -- <request-id> "<reason>"` and ship the updated manifest. A corrected course ships under a new ID with its own learner progress.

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

The structural checks in FR-028–FR-032 enforce the parts that the validator can inspect. The publication audit records the operator’s editorial judgment.
