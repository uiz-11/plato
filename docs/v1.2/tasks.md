---

description: "Task list for Plato v1.2"
---

# Tasks: Plato v1.2

**Input**: Design documents from `docs/v1.2/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md)

**Tests**: Story checks run in `scripts/deploy-drill.sh`. Operator-side logic has Vitest tests beside the code.

**Organization**: Tasks are grouped by user story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: The user story the task belongs to

## Path Conventions

Operator side: `scripts/server.ts`, `scripts/lib/server/`. Server side: `scripts/server/plato.sh`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: The command and its drill

- [x] T001 Add `npm run server` (`deploy`, `set`, `status`, `--host`) in `scripts/server.ts`. Run `scripts/server/plato.sh` through `bash -c`, locally or over SSH via `scripts/lib/connect.ts`, with stdin for secrets, answers and the go-ahead. Verify no secret reaches arguments, logs or records, nothing is copied to the server, and an unreachable server fails without changes (FR-001, FR-002).
- [x] T002 [P] Add `scripts/deploy-drill.sh`: fixture commits layered on `plato:ci` (unchanged, exiting at start-up, adding a migration) and the `PLATO_TEST_HOOKS=1` CI-check override. Run it in `.github/workflows/ci.yml`, locally and over SSH to `localhost`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: State, commit checks and image identity

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [ ] T003 [P] Refuse unknown migrations at start-up in `lib/db/migrate.ts`, with its own exit code, reusing the check in `lib/db/files.ts`. Verify with a database from a newer migrations folder (FR-013).
- [ ] T004 [P] Add the commit label in `Dockerfile` and to the README's manual build. Verify it survives a build from `git archive`.
- [ ] T005 [P] Implement the green-commit check in `scripts/lib/server/green.ts`: on `main`, passed push run, docs-only fallback, first deployable commit, no CI access. Test against recorded runs (FR-005).
- [ ] T006 Implement the lock, records and *Interrupted* detection in `scripts/server/plato.sh`. Verify a concurrent run is *Refused*, a killed run blocks nothing, and its record reads *Interrupted* (FR-003, FR-019).

**Checkpoint**: Foundation ready

---

## Phase 3: User Story 1 - First deploy to the home server (Priority: P1) 🎯 MVP

**Goal**: One command puts Plato on a fresh server

**Independent Test**: Deploy to a fresh server locally and over SSH. Each app unlocks with its passcode and serves after a reboot.

### Implementation for User Story 1

- [ ] T007 [US1] Implement the first deploy in `scripts/server/plato.sh` and `scripts/lib/server/`: checked time zone, generated secrets, build, start, health check, passcode shown once. Verify a failure leaves nothing running, a retry reuses the settings, and the app survives a Docker daemon restart (FR-006, FR-007, FR-014, FR-015).

**Checkpoint**: User Story 1 works independently

---

## Phase 4: User Story 2 - Upgrade to a green commit (Priority: P1)

**Goal**: Upgrade to the newest or a named green commit

**Independent Test**: With data on the volume, deploy a newer green commit. It runs and the data is unchanged.

### Implementation for User Story 2

- [ ] T008 [US2] Implement the upgrade in `scripts/server/plato.sh`: *Already running*, build before stop, rename the old container, pre-deploy backup, pruning, and the final report. Verify a named commit, a refused commit, unchanged settings and data, and downtime under 2 minutes (FR-005, FR-006, FR-008, FR-011, FR-012, FR-016, SC-002).

**Checkpoint**: User Stories 1 and 2 work independently

---

## Phase 5: User Story 3 - Recover from a failed upgrade (Priority: P1)

**Goal**: A failed upgrade leaves the previous version serving the same data

**Independent Test**: Deploy a fixture commit that adds a migration and exits at start-up. The previous version serves the pre-deploy data and the command reports the failure.

### Implementation for User Story 3

- [ ] T009 [US3] Implement the detached worker and rollback in `scripts/server/plato.sh`. Verify each US3 scenario, power loss between stop and start, *App down*, and an in-app build interrupted by a restart and by a rollback (FR-009, FR-010, SC-003).

**Checkpoint**: All P1 stories work

---

## Phase 6: User Story 4 - Change a setting (Priority: P2)

**Goal**: Change the passcode, cookie secret or time zone without editing server files

**Independent Test**: Change each setting on a running server. The app restarts with the new value, the data is unchanged, and the old passcode no longer unlocks.

### Implementation for User Story 4

- [ ] T010 [US4] Implement `set` in `scripts/lib/server/settings.ts` and `scripts/server/plato.sh`: generate or prompt, check, recreate, revert if unhealthy. Verify an invalid value changes nothing, a new passcode signs the learner out, and only a new passcode is ever printed (FR-017, FR-018).

**Checkpoint**: User Story 4 works independently

---

## Phase 7: User Story 5 - View deploy status (Priority: P2)

**Goal**: See the running commit and recent results without changing anything

**Independent Test**: After a successful and a rolled-back deploy, status shows the running commit and both results.

### Implementation for User Story 5

- [ ] T011 [US5] Implement `status` in `scripts/server.ts` and `scripts/server/plato.sh`: running commit, last 20 records, any deploy in progress. Verify a hand-built upgrade shows its commit but no record (FR-019).

**Checkpoint**: All user stories work

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Documentation and release evidence

- [ ] T012 Rewrite the deployment sections of `README.md`: server preparation, deploy, setting changes, status, and the manual fallback with the commit label. Name the first deployable commit and set it in `scripts/lib/server/green.ts` (FR-004, FR-020).
- [ ] T013 On a real home server, run a first deploy over SSH and on the server, an upgrade, a failed upgrade, a setting change and a reboot. Record downtime and results in `docs/v1.2/plan.md` (SC-001–SC-003).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup**: None
- **Foundational**: T006 needs T001. T003–T005 can start at once.
- **User Stories**: Need Setup and Foundational
- **Polish**: T012 needs T011. T013 needs everything.

### User Story Dependencies

- **US1**: After Foundational
- **US2**: Extends US1
- **US3**: Adds rollback to US2
- **US4**: Needs US1
- **US5**: After Foundational

### Within Each User Story

- Add the story's drill cases with its implementation

### Parallel Opportunities

- T001 and T002 (T002's CI run needs T001)
- T003, T004 and T005

---

## Parallel Example: Foundational

```bash
Task: "Refuse unknown migrations in lib/db/migrate.ts"
Task: "Add the commit label in Dockerfile"
Task: "Implement the green-commit check in scripts/lib/server/green.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Setup and Foundational
2. User Story 1
3. **STOP and VALIDATE**: first deploy in the drill, locally and over SSH

### Incremental Delivery

1. US1: first deploy
2. US2 with US3: safe upgrades. Don't upgrade a real server before US3.
3. US4 and US5: settings and status
4. T012 and T013: release

---

## Notes

- Real-server runs are release evidence (T013)
- Commit after each task
