# Tasks: Plato v1.1

**Input** — [v1.1 design documents](plan.md#documentation-this-feature)

**Prerequisites** — [Specification](spec.md) and [implementation plan](plan.md)

**Tests** — Each story has an independent check. Verify changed screens with keyboard and accessibility checks on desktop and phone.

**Organization** — Setup and foundations precede the learner and operator stories. Deployment and release checks close the work.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. Story labels map to the specification.

## Path Conventions

Paths are repository-relative. App code lives in `app/`, shared logic in `lib/`, operator commands in `scripts/`, and browser checks in `e2e/`.

## Phase 1 — Setup

**Purpose** — Establish the provider and deployment assumptions for implementation.

- [x] T001 [P] Confirm server installs follow OpenAI's self-hosted VM flow. Verify authorization flows, web search availability, and Responses behavior against OpenAI's docs. Record findings and open release decisions in `docs/v1.1/research.md`.

## Phase 2 — Foundational

**Purpose** — Establish the shared connection, data, and builder components.

- [x] T002 [P] Add connection, ownership, and checkpoint state in `lib/db/schema.ts`. Support the second catalog root in `lib/content/`. Verify v1 migration, legacy outcomes, and course ID isolation (FR-008–FR-009, FR-020–FR-022).
- [x] T003 Implement registration, credential lifecycle, and the Responses contract in `lib/chatgpt/`, with transport in `lib/chatgpt/responses.ts`. Use a fake provider for protocol and failure tests, with test hooks unavailable in production (FR-001–FR-006, FR-011–FR-012).
- [x] T004 [P] Implement the shared step store, state machine, and bounded tools in `lib/builder/`, with transitions in `lib/builder/machine.ts`. Verify durable replay and confinement of file and network access (FR-013, FR-017–FR-019).

## Phase 3 — User Story 1 · Connect my ChatGPT plan (Priority: P1)

**Goal** — Connect and manage the account that supplies plan usage.

**Independent Test** — Verify cancelled or declined consent, the first plan-enabled sign-in, a cancelled switch, and access to a published course after disconnect.

### Implementation for User Story 1

- [x] T005 [US1] Add learner-gated authorization, account selection, and plan-usage controls in the shell and `app/actions/settings.ts`. Verify approved branding, the first-visit offer, the first-use notice, server-install guidance, and connection recovery and disconnect messages (FR-001–FR-005).

## Phase 4 — User Story 2 · Request a course and follow it to publication (Priority: P1)

**Goal** — Build and publish a requested course in the app.

**Independent Test** — Submit two requests. The first finishes with the browser closed, its course opens as *Ready* without a deploy, and the second follows it in queue order.

### Implementation for User Story 2

- [x] T006 [P] [US2] Implement stage gates, scoped fixes, and audit evidence in `lib/builder/`. Add the fixture evaluation in `scripts/builder-eval.ts`. Evaluate passed and failed fixture builds and verify changes trigger the relevant checks (FR-017–FR-019).
- [x] T007 [P] [US2] Implement the runner, recoverable publication, and authenticated event stream in `lib/builds/` and `app/api/builds/events/route.ts`. Verify recovery across publication and one-time notices across tabs (FR-008–FR-009, FR-014, FR-016, FR-020).
- [x] T008 [US2] Add request and build actions, progress, and notices in the shell and `app/actions/requests.ts`. Verify disconnected request preservation, operator ownership messaging, accessible live progress, and notices on return to the shell (FR-005–FR-009, FR-014–FR-016, FR-020, FR-022).
- [x] T009 [P] [US2] Integrate display verification and protected previews in `scripts/lib/display-check.ts` and `app/dev/preview/[courseId]/page.tsx`. Add Chromium to the `Dockerfile` and document the server memory it needs in `README.md`. Run the full *Ready* journey with production packaging. Check display isolation, host responsiveness, and event delivery through the deployed proxy (FR-017, FR-020).

## Phase 5 — User Story 3 · Continue an interrupted build (Priority: P1)

**Goal** — Recover saved work and control when the build uses more of the learner’s plan.

**Independent Test** — Interrupt a build after a committed step. Verify recovery after a usage limit, reconnect, account switch, and restart.

### Implementation for User Story 3

- [x] T010 [US3] Complete pause, resume, cancel, and start-over in `lib/builds/` and `app/actions/requests.ts`. Verify queue blocking, usage-limit behavior across entry points and after cancellation, manual versus automatic recovery, and cancellation before publication (FR-004, FR-008, FR-010–FR-013).

## Phase 6 — User Story 4 · Build a course as the operator (Priority: P2)

**Goal** — Build a reserved request with the operator’s connection and publish through the v1 workflow.

**Independent Test** — Export and build a fixture request with a separate connection. Verify exclusive ownership and publish through the v1 workflow.

### Implementation for User Story 4

- [x] T011 [US4] Implement reservation, release, and the resumable operator workflow in the pipeline API and `scripts/build-course.ts`. Verify concurrent ownership, repeat export, release to the app, CLI activity, and the existing publication checks (FR-017, FR-019, FR-021–FR-022).

## Phase 7 — Polish & Cross-Cutting Concerns

**Purpose** — Verify the release on the intended deployment and document operational recovery.

- [x] T012 [P] Retire the Fly.io deployment. Remove `fly.toml`. Rewrite the deployment, backup, and restore sections of `README.md` for a server the learner runs: one always-on container from the `Dockerfile`, the database on a persistent volume, the host's own snapshots or scheduled `npm run db:backup` copies, and restore by staging a file and restarting. Leave the v1 docs unchanged as the v1 record. Verify the documented steps with `scripts/docker-drill.sh`.
- [x] T013 [P] Add the connect-and-transfer command for server installs and verify the server builds with the transferred session and refreshes it. Document setup and the post-upgrade export in `README.md`. Update backup and restore in `scripts/db-backup.ts` and `scripts/db-restore.ts`, including the built catalog in `PLATO_BUILT_DIR` (T002), whose *Done* builds and learner progress the database refers to. Verify a fresh-volume restore preserves published courses and excludes credentials and unfinished work.
- [x] T014 Pass CI and verify the supported authorization scope. Run the builder evaluation and publish one real app build and one real CLI build. Record course quality, plan usage, and host behavior in `docs/v1.1/plan.md`. The CLI build ended *Not built*; its publication moves to T015 (D5).

**Release evidence** — Check claim support, blind solving, judge consistency, and gate failures on fixtures. Confirm admission from the server, production display, and restore. Verify SC-001 and SC-006 with T005/T008, SC-002 with T007–T009, SC-003 with T010, SC-004 with T006/T008/T010, and SC-005 with T002/T011.

## Phase 8 — Check cost

**Purpose** — Fix the builder defects that the T014 builds found, and cut Check's retries and plan usage, with T014 as the baseline.

- [x] T015 Keep currency amounts from rendering as math, with the renderer and published courses unchanged: Write's gate refuses an unescaped amount, and Write and fixes escape it as `\$`. Run the display check on every Check attempt, and settle in `decisions.md` which files a fix may change for a page-level failure. State the `keyQuestions` shape in the Write prompt, and show the model each build used in `build:report`. Test currency in render tests: `5% of \$100 is \$5` renders as text, and fixture math such as `$2^{128}$` renders as before. Add builder evaluation scenarios for an unescaped amount, and for one attempt that reports a review finding and a page-level display failure together. Verify one real CLI build of the T014 compound-interest request after T016 merges, run once without interruption: it publishes, and `content:check` reports one newly published course, left uncommitted (D2). Record the result and the model in `docs/v1.1/plan.md`. If the build does not publish, record why and ask the maintainer.
- [x] T016 Ground Write in the source text Research kept (FR-017): Write records a verified passage for each cited paragraph and source, outside the course files, and says only what the passage states. A citation with no passage keeps its source and is labelled uncertain. Scope each Check fix to the files its finding names and the lessons that teach the concepts involved, with those files and their passages inline. Hash each blind solve on the text the solver sees plus the answer key. Settle the passage record, labelling and fix scope in `decisions.md` before coding, and note in README that builds must finish or be cancelled before an upgrade. Add builder evaluation scenarios: a missing passage is labelled and Write passes, while a found one keeps its citation; a fix leaves other lessons unchanged; a markup-only change re-solves nothing, while a changed brief or key re-solves. Verify one real app build of the T014 tides request, run once without interruption or start-over, with its first result counting: Check passes within two attempts and uses at most 436k tokens, and the build uses at most 877k (T014: three attempts, 872k, 1.17M). Of the brief body paragraphs (FR-028), at least 7 cite a source without being labelled uncertain, and at most 4 are labelled uncertain (T014: 22 paragraphs, 7, 2). Record the result and the model in `docs/v1.1/plan.md`. If a target is missed, record why and ask the maintainer.

## Dependencies & Execution Order

### Phase Dependencies

| Task | Prerequisites |
| --- | --- |
| T001, T002, T012 | None |
| T003 | T001 protocol findings, T002 |
| T004 | T002 |
| T005 | T003 |
| T006 | T004 |
| T007 | T003, T004 |
| T008 | T005, T006, T007 |
| T009, T010 | T008 |
| T011 | T009 |
| T013 | T001 deployment findings, T009, T012 |
| T014 | T010–T013 |
| T015 | T014; its real CLI build runs after T016 (D13) |
| T016 | T015 code (D13) |

### User Story Dependencies

US2 integrates the connection from US1. US3 uses the build path from US2. US4 uses the shared builder and display checks from US2.

### Within Each User Story

Verify the independent test against a fixture before moving to the integrated release run.

### Parallel Opportunities

T001, T002, and T012 can start together. After the shared builder is available, T006 and T007 can run in parallel. T009 and T010 can run after T008.

## Parallel Example

After T004 and the transport work in T003, one track can implement stage gates in T006 while another implements the runner and publication in T007. T008 integrates both.

## Implementation Strategy

### MVP First

Validate US1 independently to confirm account selection, consent, and disconnect before exercising a live build.

### Incremental Delivery

Validate request-to-publication in US2, then recovery in US3 and the operator workflow in US4. Release after the deployment and real-build checks in T014.

### Parallel Delivery

After T009, operator publication and deployment recovery can be verified separately. T014 joins both tracks with the learner recovery checks.

## Notes

Use the fake provider for repeatable story tests. Real account behavior and admission from the server are release evidence.
