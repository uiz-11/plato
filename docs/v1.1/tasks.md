# Tasks: Plato v1.1

**Input** — [Specification](spec.md), [implementation plan](plan.md), and [wireframes](wireframes/index.html)

`[P]` marks work that can run in parallel after its prerequisites. Verify changed screens with keyboard and accessibility checks on desktop and phone.

## Phase 1 — Setup

- [ ] T001 [P] Verify plan-usage eligibility, authorization flows, and Responses behavior for the intended deployments. Record findings and open release decisions in `docs/v1.1/plan.md`.

## Phase 2 — Foundations

- [ ] T002 [P] Add connection, ownership, and checkpoint state in `lib/db/`. Support the second catalog root in `lib/content/`. Verify v1 migration, legacy outcomes, and course ID isolation (FR-008–FR-009, FR-020–FR-022).
- [ ] T003 Implement registration, credential lifecycle, and the Responses contract in `lib/chatgpt/`. Use a fake provider for protocol and failure tests, with test hooks unavailable in production (FR-001–FR-006, FR-011–FR-012).
- [ ] T004 [P] Implement the shared step store, state machine, and bounded tools in `lib/builder/`. Verify durable replay and confinement of file and network access (FR-013, FR-017–FR-019).

## Phase 3 — US1 · Connect my ChatGPT plan (P1)

**Independent test** — Verify cancelled or declined consent, the first plan-enabled sign-in, a cancelled switch, and access to a published course after disconnect.

- [ ] T005 [US1] Add learner-gated authorization, account selection, and plan-usage controls under `app/`. Verify approved branding, the first-use notice, and connection recovery and disconnect messages (FR-001–FR-005).

## Phase 4 — US2 · Request a course and follow it to publication (P1)

**Independent test** — Submit two requests. The first finishes with the browser closed, its course opens as *Ready* without a deploy, and the second follows it in queue order.

- [ ] T006 [P] [US2] Implement stage gates, scoped fixes, and audit evidence in `lib/builder/`. Evaluate passed and failed fixture builds and verify changes trigger the relevant checks (FR-017–FR-019).
- [ ] T007 [P] [US2] Implement the runner, recoverable publication, and authenticated event stream in `lib/builds/` and `app/api/builds/`. Verify recovery across publication and one-time notices across tabs (FR-008–FR-009, FR-014, FR-016, FR-020).
- [ ] T008 [US2] Add request and build actions, progress, and notices in `app/(shell)/` and `components/plato/`. Verify disconnected request preservation, operator ownership messaging, accessible live progress, and notices on return to the shell (FR-005–FR-009, FR-014–FR-016, FR-020, FR-022).
- [ ] T009 [P] [US2] Integrate display verification and protected previews in `scripts/lib/display-check.ts` and `app/dev/preview/`. Run the full *Ready* journey with production packaging. Check display isolation, host responsiveness, and event delivery through the deployed proxy (FR-017, FR-020).

## Phase 5 — US3 · Continue an interrupted build (P1)

**Independent test** — Interrupt a build after a committed step. Verify recovery after a usage limit, reconnect, account switch, and restart.

- [ ] T010 [US3] Complete pause, resume, cancel, and start-over in `lib/builds/` and `app/actions/requests.ts`. Verify queue blocking, usage-limit behavior across entry points and after cancellation, manual versus automatic recovery, and cancellation before publication (FR-004, FR-008, FR-010–FR-013).

## Phase 6 — US4 · Build a course as the operator (P2)

**Independent test** — Export and build a fixture request with a separate connection. Verify exclusive ownership and publish through the v1 workflow.

- [ ] T011 [US4] Implement reservation, release, and the resumable operator workflow in `app/api/pipeline/requests/` and `scripts/`. Verify concurrent ownership, repeat export, release to the app, CLI activity, and the existing publication checks (FR-017, FR-019, FR-021–FR-022).

## Phase 7 — Deployment and release

- [ ] T012 [P] Support secure registration transfer for eligible VMs and document setup in `README.md`. Update backup and restore in `scripts/db-backup.ts` and `scripts/db-restore.ts`. Verify a fresh-volume restore preserves published courses and excludes credentials and unfinished work.
- [ ] T013 Pass CI and verify the supported authorization scope. Run the builder evaluation and publish one real app build and one real CLI build. Record course quality, plan usage, and host behavior in `docs/v1.1/plan.md`.

**Release evidence** — Check claim support, blind solving, judge consistency, and gate failures on fixtures. Confirm deployment eligibility, production display, and restore. Verify SC-001 and SC-006 with T005/T008, SC-002 with T007–T009, SC-003 with T010, SC-004 with T006/T008/T010, and SC-005 with T002/T011.

## Dependencies and Execution Order

| Task | Prerequisites |
| --- | --- |
| T001, T002 | None |
| T003 | T001 protocol findings, T002 |
| T004 | T002 |
| T005 | T003 |
| T006 | T004 |
| T007 | T003, T004 |
| T008 | T005, T006, T007 |
| T009, T010 | T008 |
| T011 | T009 |
| T012 | T001 deployment findings, T009 |
| T013 | T010–T012 |
