# Tasks: Plato v1.2

**Input** — [v1.2 design documents](plan.md#documentation-this-feature)

**Prerequisites** — [Specification](spec.md) and [implementation plan](plan.md)

**Tests** — Each story has an independent check. Verify changed screens with keyboard and accessibility checks on desktop and phone. Each new test fails when the behaviour it covers is removed.

**Organization** — Foundations (content format, build targets, source store) precede the builder, the runner and the learner stories. Release checks close the work.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. Story labels map to the specification. Implementation choices a task leaves open are settled in `decisions.md` before its code.

## Phase 1 — Foundational

- [x] T001 [P] Support partial courses in `lib/content/` (plan: [Partial course format](plan.md#partial-course-format)): the outline's per-lesson fields, the built list, checkpoint files, per-target audit folders, a partial mode in the loader and validator, an outline list beside the built `lessons`, and a catalog memo that sees new lessons. Verify: typecheck passes with code outside `lib/content/` unchanged; course length is the same before and after a lesson publishes; a fixture outline with no lessons, with one lesson, and complete each load and validate; a lesson whose files exist but which is not listed is hidden; a partial course whose built lesson breaks a publication check is refused; every v1 and v1.1 fixture course and `content:check` pass unchanged (FR-010, FR-014).
- [x] T002 [P] Add build targets in migration 0009 and `lib/builds/queue.ts` (plan: [Build targets and queue](plan.md#build-targets-and-queue)): one active build per target, derived build status per lesson and checkpoint, and the v1.1 upgrade path. Verify: two lessons of one request can be queued while one runs; a second active build for the same lesson is refused; a v1.1 database with a *Queued* build at Key questions, a *Queued* start-over at Write, a *Done* and a *Not built* request migrates as the plan says, and the start-over finishes as a whole course; the operator database migrates and builds whole courses; a *Queued* `outline` build ahead of a `course` build stays *Queued* with no model request while the `course` build runs (FR-004, FR-011, FR-014).
- [x] T003 [P] Add the per-course source store and include it in `npm run db:backup` and `npm run db:restore` (FR-009). Verify on a store made by the test: backup and restore carry it and the built lists; a lesson whose files exist but which is not in the built list when the backup reads it is left out of the backup; the removal call deletes it; credentials stay out of the backup; a v1.1 backup, which has no store, restores and its courses load. Record the store's size for each fixture course in `plan.md`.

## Phase 2 — User Story 1 · Start learning from an outline (Priority: P1)

**Independent Test** — As in the spec's User Story 1.

- [x] T004 [US1] Add the outline target to `lib/builder/`: Key questions, Scope, Research, the outline step and Publish. Settle in `decisions.md` how the outline step writes `course.yaml` and the gate it passes. Verify with new `builder:eval` scenarios: an outline publishes a *Ready* partial course whose outline holds every key question, module, lesson and source, and no lesson files; the outline build's result holds the outline, kept source text and notes that the source store needs; a failed outline ends *Not built* with no course, as in v1.1 (FR-001, FR-002, FR-009).

## Phase 3 — User Story 2 · Build the next lesson when I need it (Priority: P1)

**Independent Test** — As in the spec's User Story 2.

- [x] T005 [US2] Add lesson and checkpoint targets to `lib/builder/`: Write, Check and Publish for one target with the inputs in FR-005, review over the module's built lessons, fixes limited to the target's files, factual errors in other lessons recorded in the audit, and passages kept per lesson. Settle the narrowed fix scope (plan: [Builder](plan.md#builder)) in `decisions.md`. Verify with new `builder:eval` scenarios: a lesson build's model input holds the outline, its sources, earlier concepts and the module's built lessons, and no learner data; a fix never changes another lesson; an error in another lesson is in the audit with lesson and passage and spends no fix attempt; a checkpoint publishes into its module (FR-001, FR-005, FR-008).
- [x] T006 [US2] Run lesson and checkpoint builds in `lib/builds/`: lesson publication and its recovery, queuing on lesson start and from **Build lesson**, the connection rules, cancel, and notices and the build page in lesson wording. Verify: starting Lesson N queues Lesson N+1 only if *Planned*; the checkpoint queues once its module's last lesson is started and every lesson is built; disconnected, ineligible or usage-limited, nothing is queued and no error shows; cancelling a lesson build returns it to *Planned* or its previous *Not built* reason; a restart during lesson publication leaves the lesson either published once or absent; a lesson that breaks a publication check is not added to the built list and the course is unchanged; publishing the outline queues Lesson 1; publishing the outline moves its outline and sources into the source store and deletes the build workspace; the source store is removed once every lesson and checkpoint is built. Verify FR-009 end to end: a partial course restored from backup builds its next lesson; a backup taken while a lesson is *Queued* or *Building* restores it as *Planned* or its last *Not built* reason, and it can be queued again; a new server started on the same data after an upgrade keeps a queued lesson build queued and finishes it (FR-002–FR-004, FR-007, FR-009, FR-010).

## Phase 4 — User Story 3 · Retry one failed lesson (Priority: P1)

**Independent Test** — As in the spec's User Story 3.

- [x] T007 [US3] Add **Try again** for a lesson or checkpoint that ends *Not built*: a one-line reason, the plan-usage confirmation, and a rebuild of only that target with fresh attempts. Verify: Lesson 2 failing its Write gate three times leaves the outline, Lesson 1, progress and reviews unchanged (SC-003); retrying it changes no other lesson and finishes it (FR-006).

## Phase 5 — Learning with a partial course

- [x] T008 Make `lib/engine/` and `lib/dal/` work with unbuilt content: session planning skips it and picks again after reviews within the remaining session budget (K1), reviews, mastery and completion count only built content, the course page and Today show the build status of an unbuilt next activity, and *Answers* and *Sources* read the outline. Verify with engine tests and e2e: a lesson built during a session's reviews is taken in the same session; one still building is not, and its status shows; a course is *Complete* only when every lesson and checkpoint is built and finished; *Answers* lists unbuilt lessons under their key questions (FR-011–FR-013).
- [x] T009 Show build status in *Syllabus*, the course page and Today, following the [wireframes](wireframes/index.html): each unbuilt lesson and checkpoint with its status and action, including **Build lesson** and, once its module's lessons are built, **Build checkpoint** (D44), and the connection action once per course when ChatGPT cannot build. Verify on desktop and phone with keyboard and axe checks; a _Planned_ checkpoint whose module's lessons are all built, such as one whose build was cancelled, offers **Build checkpoint**, which queues it; one whose module has an unbuilt lesson offers none (FR-003, FR-011).

## Phase 6 — Polish

- [ ] T010 [P] Give the building light an accent colour ([#69](https://github.com/uiz-11/plato/issues/69)). Verify: the colour meets 3:1 contrast against its background in light and dark modes; queued, building and paused stay distinct without colour; the pulse stops under reduced motion.
- [ ] T011 [P] Straighten the Sources dividers ([#68](https://github.com/uiz-11/plato/issues/68)). Verify with a screenshot of "How encryption keeps secrets": straight dividers between entries, none after a group's last entry, group spacing unchanged.
- [x] T013 Keep exercises from giving their answer away ([#117](https://github.com/uiz-11/plato/issues/117)): add the issue's two rules to every writer and fixer prompt that lesson and checkpoint builds use. Verify: a test fails when either rule is removed from any of those prompts; `builder:eval` passes. The check itself runs in T012.

## Phase 7 — Release

- [ ] T012 Pass CI, `builder:eval` and an e2e journey for a partial course: outline, Lesson 1, Lesson 2 failing then retried, a checkpoint, then backup and restore, after which the restored course builds its next lesson. Then run one real app build of the v1.1 tides request on `main`, once, recorded with `npm run build:report`: SC-001: Lesson 1 is openable within 9 min 15 s of submitting the request. SC-002: complete Lesson 1, wait until the queue is empty, and `build:report` lists exactly the outline, Lesson 1 and Lesson 2 builds, plus the checkpoint only if Lesson 1 is its module's only lesson. Then, with that course still unfinished, take a `db:backup`, restore it into a separate data folder, and check that the restored course loads and holds its source store. Then, only if Lesson 2 is the course's last lesson and its module's checkpoint is not built, start Lesson 2 so that the checkpoint, and nothing else, builds; otherwise stop and ask the maintainer. Record the checkpoint's time and tokens with `build:report`. Read every choice and spot-the-error exercise that build wrote, guesses and checkpoint questions included, against T013's rules, and record how many were read and the ids that break either. Record the times, tokens per build, the model, the source store's size and the T013 count in `plan.md`. If a target is missed or the build fails, record why and ask the maintainer before running anything again.

**Time reserved** — 1.5 working days after T001–T011 and T013 merge, not cut: 1 day for acceptance and 0.5 day for T012, including its single real build and the record. Fixing what is found, and waiting for the maintainer before any rerun, are extra.

## Dependencies & Execution Order

| Task | Prerequisites |
| --- | --- |
| T001, T002, T003, T010, T011 | None |
| T004 | T001, T003 |
| T005 | T004 |
| T006 | T002, T005, T008 |
| T007 | T006 |
| T008 | T001, T002 |
| T009 | T006, T008 |
| T013 | T005 |
| T012 | T001–T011, T013 |

## Notes

- v1.1 T016 already limits a fix to the files its finding names (v1.1 D18); T005 narrows it to the target's own files.
- Use the fake provider and the builder fixture for story tests. The real build is release evidence, run once.
