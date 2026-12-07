# Tasks: Plato v1

**Input** — [v1 specification](spec.md) and [implementation plan](plan.md)

## Format

Each line starts with a checkbox and task ID. `[P]` identifies work that can run in parallel once its prerequisites are available. `[US1]`–`[US5]` refer to the five journeys in [spec.md](spec.md#user-scenarios--testing). `T001`–`T022` preserve the original numbers with three-digit IDs.

## Path Conventions

Paths are relative to the repository root. The Next.js app lives in `app/`, shared rules and data access in `lib/`, operator commands in `scripts/`, and browser tests in `e2e/`. The [plan](plan.md#source-code-repository-root) describes the project layout.

## Phase 1 — Setup

- [x] T001 Set up Next.js, shared UI, linting, Vitest, Playwright and axe, and standalone CI in `next.config.ts`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `Dockerfile`, and `.github/workflows/ci.yml`. Verify that the image starts and serves the app.

## Phase 2 — Foundations

- [x] T002 [P] Add the SQLite schema, startup migrations, and test clock in `lib/db/schema.ts`, `lib/db/client.ts`, `instrumentation.ts`, `lib/clock.ts`, and `app/api/test/clock/route.ts`. Verify startup migration and clock advancement.
- [x] T003 [P] Add passcode unlock, signed-cookie and bearer authentication, and startup validation in `app/unlock/page.tsx`, `lib/auth/session.ts`, `lib/auth/learner.ts`, `proxy.ts`, and `lib/env.ts`. Verify locked access and the unlock journey.
- [x] T004 [P] Add typed course loading, answer normalization, derived lengths and citation numbering, and publication filtering in `lib/content/schema.ts`, `lib/content/load.ts`, `lib/content/derive.ts`, and `lib/content/normalize.ts`. Verify course loading and validation of the content schema.
- [x] T005 Add the standard and mini-course fixtures listed in `e2e/fixtures/content/published.json`. Verify that both parse and load.
- [x] T006 Render briefs, inline fields, math, code, and sanitized diagrams in `lib/content/render.ts`, `lib/content/svg.ts`, `lib/content/memo.ts`, and `components/plato/content.tsx`. Check the directive snapshots and render both fixture courses.
- [x] T007 Add structural validation, audit checks, publication and not-built commands, and immutability checks in `lib/content/validate.ts`, `scripts/course-validate.ts`, `scripts/course-publish.ts`, `scripts/course-not-built.ts`, and `scripts/content-check.ts`. Verify that invalid content and edits to a published course fail the appropriate checks.
- [x] T008 Trial the schema on the authored lesson at `docs/v1/course-pipeline-example/courses/why-the-sky-is-blue/lessons/scattering-light.md`. Use the findings to refine the schema, validator, and operator workflow. Verify the trial lesson against the schema and validator.
- [x] T009 [P] Implement learner-day calculations, answer marking, spaced scheduling, and mastery in `lib/engine/day.ts`, `lib/engine/marking.ts`, `lib/engine/schedule.ts`, and `lib/engine/mastery.ts`. Check grading and scheduling through unit tests and `lib/engine/simulation.test.ts`.
- [x] T010 Implement lesson progress, skip and resume, status derivation, next targets, session budgeting, Today, and summaries in `lib/engine/lesson.ts`, `lib/engine/status.ts`, `lib/engine/session.ts`, `lib/engine/today.ts`, and `lib/engine/labels.ts`. Verify state transitions, targets, and budget boundaries.
- [x] T011 Connect learner-protected reads and transactional shell actions in `lib/dal/today.ts`, `lib/dal/course.ts`, `lib/dal/library.ts`, and `app/actions/requests.ts`, `app/actions/settings.ts`, and `app/actions/notes.ts`. Test the resulting views and writes on SQLite.
- [x] T012 [P] Build the shell layouts, desktop sidebar, phone navigation, and shared shell components in `app/layout.tsx`, `app/(shell)/layout.tsx`, and `components/plato/shell-nav.tsx`. Verify both viewport layouts.

## Phase 3 — User Story 1 · Request and start a course (P1)

### Tests

**Independent test** — Submit one request, see it on Today, and use a *Ready* fixture to start Lesson 1. Check operator export and the *Not built* outcome separately. Covers FR-001–FR-005 with the course page and player in T014 and T015, and the publication checks in T007 and T021.

### Implementation

- [x] T013 [US1] Build Today, New request, and Library in `app/(shell)/(today)/page.tsx`, `app/(shell)/new/page.tsx`, and `app/(shell)/library/page.tsx`. Verify request submission and invalid input in `e2e/journey-1-request.spec.ts` and seed each Today card state in `e2e/today.spec.ts`.
- [x] T020 [US1] Export unresolved requests through `app/api/pipeline/requests/route.ts` and `scripts/requests-export.ts`. Use `e2e/pipeline-export.spec.ts` to check bearer access, the request export, and the learner’s not-built reason.

## Phase 4 — User Story 3 · Fit learning and reviews into my day (P1)

### Tests

**Independent test** — Seed reviews across fixture courses, select a session length, verify planning on Today, and reload during a review. Covers FR-018–FR-024 with the engine in T009–T010 and Today in T013.

### Implementation

- [x] T015 [US3] Implement the player frame, reviews, timer, start and exit actions, ordered delivery, and draft recovery in `app/(player)/session/[sessionId]/page.tsx`, `app/actions/player.ts`, `lib/dal/player.ts`, `components/plato/player/runtime.tsx`, and `components/plato/player/outbox.ts`. Verify review-only sessions and reload recovery in `e2e/player.spec.ts`.

## Phase 5 — User Story 2 · Learn a lesson and resume where I stopped (P1)

### Tests

**Independent test** — Start a fixture lesson, advance through its steps, stop after reading, and return at Recall. Complete the lesson with the answer-note step skipped. Covers FR-006–FR-014.

### Implementation

- [x] T016 [US2] Add the five exercise formats, confidence submission, feedback with a link to the brief, and retries in `components/plato/player/exercise.tsx`, `components/plato/player/confidence-buttons.tsx`, and `components/plato/player/brief-sheet.tsx`. Verify the exercise flows in `e2e/exercises.spec.ts`.
- [x] T017 [US2] Implement Warm up, Guess first, Read, Recall, optional answer notes, completion, and player skip and undo in `components/plato/player/lesson-steps.tsx`, `components/plato/player/recall-unit.tsx`, and `components/plato/player/recall-exercises.tsx`. Verify lesson resume and player-side skipping in `e2e/journey-2-lesson.spec.ts` and `e2e/journey-3-skip.spec.ts`.

## Phase 6 — User Story 4 · Check my understanding and finish a course (P2)

### Tests

**Independent test** — Seed a module with one unfinished lesson. Finish it to open the checkpoint, resume the checkpoint from saved answers, and check the mastery and completion screens. Covers FR-015–FR-016.

### Implementation

- [x] T018 [US4] Deliver checkpoints, mastery summaries, course completion, and the final session summary in `components/plato/player/checkpoint-unit.tsx`, `components/plato/player/end-screens.tsx`, and `lib/dal/player.ts`. Verify module and course completion in `e2e/journey-4-checkpoint.spec.ts` and `e2e/journey-6-course-complete.spec.ts`.

## Phase 7 — User Story 5 · Revisit my answers and course sources (P3)

### Tests

**Independent test** — Open a fixture course, inspect its syllabus, add, edit, and delete an answer note, and match a brief citation to the Sources tab. Covers FR-017 and FR-025–FR-027 with Library in T013.

### Implementation

- [x] T014 [US5] Implement the header, Syllabus with mastery and skip controls, Answers with note editing, and numbered Sources in `app/(shell)/courses/[courseId]/layout.tsx`, `app/(shell)/courses/[courseId]/syllabus/page.tsx`, `app/(shell)/courses/[courseId]/answers/page.tsx`, and `app/(shell)/courses/[courseId]/sources/page.tsx`. Verify course navigation, syllabus skip and undo, and notes in `e2e/course-page.spec.ts`, `e2e/journey-3-skip.spec.ts`, and `e2e/journey-5-notes.spec.ts`.

## Phase 8 — Release checks and operations

- [x] T019 Audit keyboard operation and desktop and phone accessibility across the shell and player in `e2e/journey-7-keyboard.spec.ts` and `e2e/a11y.spec.ts`. Verify that the covered screens have no serious or critical axe violations.
- [x] T021 Check new course content at both viewports through `app/dev/preview/[courseId]/page.tsx`, `scripts/course-display-check.ts`, `scripts/content-check.ts`, and `e2e/display-check.spec.ts`. Verify both fixtures pass and an overflowing formula fails. Together with T007, this covers FR-028–FR-032.
- [x] T022 Add production setup, persistent volume configuration, backup and staged restore, and the CI restart-and-restore drill in `lib/env.ts`, `fly.toml`, `scripts/db-backup.ts`, `scripts/db-restore.ts`, `scripts/docker-drill.sh`, and `README.md`.

### Release verification

- Run lint, type checks, unit tests, the standalone build, and desktop and phone browser tests. Check keyboard operation, focus, reduced motion, and serious or critical axe findings. Simulate a break in study to check the review backlog. [CI workflow](../../.github/workflows/ci.yml)
- Smoke-test production startup and migrations with an empty catalog. Validate and render new courses at both viewports before release. [Content checks](../../scripts/content-check.ts)
- Configure `PLATO_DB_PATH`, `PLATO_PASSCODE`, and `PLATO_COOKIE_SECRET`. Keep one instance with daily volume snapshots and verify restart and restore on a persistent volume. A volume failure can lose work recorded since the last snapshot. [Deployment](../deployment.md) and [recovery](../../README.md#backups) commands

## Dependencies & Execution Order

### Phase Dependencies

Setup precedes all other work. The shared data layer joins the database, authentication, content, and engine tracks. Release checks follow the relevant learner flows according to the prerequisites below. Deployment setup can start after the database and authentication work.

| Task | Direct prerequisites |
| --- | --- |
| T001 | None |
| T002, T003, T004, T009, T012 | T001 |
| T005 | T004 |
| T006 | T004, T005 |
| T007 | T005, T006 |
| T008 | T007 |
| T010 | T009 |
| T011 | T002, T003, T004, T010 |
| T013 | T011, T012 |
| T014 | T006, T011, T012 |
| T015 | T006, T011, T012, T013 |
| T016 | T015 |
| T017 | T016 |
| T018 | T017 |
| T019 | T013, T014, T017, T018 |
| T020 | T007, T011, T013 |
| T021 | T007, T017, T018 |
| T022 | T002, T003 |

### User Story Dependencies

- US1 and US5 share the shell and data layer. Request submission can be tested on its own after T013. Starting the published course uses the course page in T014 and session player in T015. The course inspection story uses Library to find the course.
- US3 adds the shared player after Today is ready. US2 builds lesson and exercise steps on that player, and US4 adds checkpoints and course completion after the lesson steps work.

### Within Each User Story

Deliver the behavior and its checks together. Published fixtures let reviewers test each journey without running an offline authoring cycle. Exercise the operator export and publication checks separately.

### Parallel Opportunities

After T001, the platform, content, and engine tracks can start in parallel. The longest dependency chain runs T001 → T009 → T010 → T011 → T013 → T015 → T016 → T017 → T018 → T019. T021 finishes at the same depth.

## Parallel Example

Once T006, T011, and T012 are in place, T013 can implement the request and Today pages while T014 implements the course tabs. T020 follows T013 and the publication tooling in T007.

## Implementation Strategy

### MVP First

Verify that a learner can submit a request and open a ready fixture course once the request flow and course page are available. Exercise the export and publication steps before treating the operator workflow as ready.

### Incremental Delivery

1. **Foundations** (T001–T010 and T022) — Validate content and learning rules and bring up the empty app with backups.
2. **Learnable** (T011–T018) — Run a fixture course from start to completion on desktop and phone.
3. **Launch** (T019–T021) — Verify accessibility, operator export, and course display before release.

### Parallel Delivery

The platform track delivers the database, passcode gate, shell, and deployment setup. The content track delivers the loader, fixtures, renderer, validation, and authoring trial. The engine track delivers the learning rules. The data layer integrates the platform, content, and engine prerequisites in T011.

## Notes

A checked task records delivered repository work. T022 includes the automated container drill and the live restore procedure. A restore on a deployed instance remains unverified.
