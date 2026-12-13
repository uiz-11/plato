# Implementation Plan: Plato v1.4

**Branch** — `docs/v1.4-plan` | **Date** — 2026-12-11 | **Spec** — [Plato v1.4](spec.md)

**Input** — [Feature specification](spec.md) and [wireframes](wireframes/index.html)

**Baseline** — `main` at `69c267d`

## Summary

v1.4 has three independent parts. The lesson loses three steps: Warm up's concepts move into the session's reviews, Add to your answers leaves the lesson, and Recall asks two exercises with a short answer rated once. These are player and engine changes with no migration; lessons saved at a removed step are converted when read. A build can be paused at the next model call or source fetch, one at a time or all at once, and an outline build can be rebuilt from a started step. A build the learner pauses leaves the queue; pausing all builds pauses each one that way, and resuming all continues each one. Pause adds one pause reason, a pause request and a queue order; rebuild generalises today's start-over. Deleting a course or request removes every row and file Plato keeps for it, with the built manifest as the commit point.

## Technical Context

As in [v1.3](../v1.3/plan.md#technical-context). Changes:

- **Storage** — Migration `0010`: `build.pause_requested_at`, `build.queue_order`, and the pause reason `learner` added to the `build_pause_reason` CHECK. New keys inside existing JSON: `leadIn` on `session.review_queue` items and on review `attempt.response`, and `rating` on a Recall short answer's `attempt.response`.
- **Builder** — `StepStore.run` checks for a pause request before new work. Stages and prompts are unchanged, so v1.4 needs no real build.

## Constitution Check

- Learner data stays in the local database; nothing new reaches a model.
- A pause keeps the result of the call it waits for, and a rebuild runs only the steps the learner chose, after they confirm (SC-002).
- A deletion leaves no record, file or draft that refers to the course (SC-003); backups are untouched.

## Project Structure

### Documentation (this feature)

```text
docs/v1.4/
├── spec.md          # Learner requirements
├── plan.md          # Design decisions
├── tasks.md         # Implementation and release checks
├── decisions.md     # Decisions made during tasks
├── research/flow/   # The v1.4 learning flow review (R1–R5)
└── wireframes/      # A shorter lesson, build controls, delete
```

### Source Code (repository root)

```text
lib/engine/, lib/content/derive.ts   Lesson steps, lead-in reviews, Recall size, estimates
lib/dal/                             Player events, upgrade conversions, the daily cap, draft guard
lib/builder/, lib/builds/, lib/db/   Pause request, learner reason, rebuild, migration 0010
lib/courses/delete.ts                Deleting a course or request
components/plato/player/, components/plato/builds/, components/plato/course-header.tsx
```

**Structure Decision** — Extend the v1 player and the v1.1 builds; no new route or table.

## Implementation Details

### Lesson ends after Recall

Today the only place a lesson becomes _Completed_ is `complete()` in `lib/dal/player.ts`, reached from the last `note-stick` or `answers-skip` (FR-002).

- The last `answer-next` goes to `done` and calls `complete()`, which keeps its schedules (`lessonCompletionSchedules`) and its `note:` draft cleanup. The `answers` step, its events, `boardsOf` and the board views go.
- The steps row loses Add to your answers; after Warm up goes too (lead-in reviews), it reads Guess first · Read · Recall (A2, A5). `EST.answersBoard` leaves `lessonEstimateSeconds` and `lessonUnitEstimate`.
- The look-back keeps showing notes stuck in a lesson before the upgrade; new sessions make none.

### Recall

- **Two exercises** (FR-003) — `RECALL_EXERCISES_MAX` becomes 2, so `selectRecallExercises` and the estimates follow. `requeueWrongSure` adds retries to the same queue as today, and they do not count toward the two.
- **Rated short answer** (FR-004) — A Recall short answer stores `{ type: "short", text, rating }`, with `rating` right, partly or not. `markExercise` maps it to the self-mark full, partial or none and reuses `gradeFromSelfMark`. The server refuses `rating` in a checkpoint and `ticked` in Recall.
- **Feedback** — After **Submit**, a Recall short answer shows what the learner wrote, the sample answer and **In the brief**, with no explanation and no **Why?** (FR-004): today `ShortAnswer` and its look-back `ShortRead` both pass `explanationOpen` to `Feedback` (`components/plato/player/exercise.tsx`). A Recall short answer stored with a rating shows no explanation in either; one stored with ticks before the upgrade, and every checkpoint short answer, keep it.
- **Screen** — After **Submit**, the three ratings sit in the footer, worst to best, and pressing one moves on (A3, A4). They use `RATING_GUARD_MS`, since they appear where **Submit** was. A checkpoint keeps the checklist (`ShortAnswer`), and the look-back shows whichever the answer stored.

### Lead-in reviews

The Warm up step goes. Its concepts join the session's reviews as **lead-in reviews** (FR-001).

- **Which** — `warmupSource` already finds the last _Completed_ lesson, skipping skipped ones. The lead-in is its first three concepts in order.
- **When** — `assembleSession` adds them only when the session's first target is a lesson at its first step. A later target gets none. **Keep going** calls the same `startSession` action as a normal start, so `StartSession` gains an explicit flag and `startNewSession` adds no lead-in for it.
- **Queue** — The items go after the regular reviews in `session.review_queue`, marked `leadIn` with whether the concept is due. They are removed from the due list first, so each is asked once. `reviewCount` is unchanged, so they sit outside the cap and the reviews' share, and **Full lesson** gets them too.
- **Scoring** — A due item is a normal review. For one not due, `applyReviewEvent` writes the attempt but no `concept_schedule` change and no `advanceVersion`, so mastery stays.
- **Cap** — Lead-in attempts stay context `review`, because the look-back pairs review attempts with the queue by order. `response.leadIn` marks them, and `reviewsAnsweredOn` leaves them out.
- **Screens** — They look like any review (A1). Lesson estimates replace the warm-up's three prompts with up to three `EST.review`, under the same rule: a lesson that gets no lead-in, such as one in a **Keep going** session, counts none.

The exact rule for "at its first step", the JSON shapes and the flag's name are settled in `decisions.md` before T003's code.

### Pause

A learner pause is recorded, not acted on at once (FR-005).

- **Record** — `pause_requested_at` on `build`. _Pausing_ is a _Building_ build with it set. Any transition out of _Building_ clears it.
- **Check** — `StepStore.run` is where every new model call and source fetch starts. Before new work, it applies `pause` with reason `learner` when the build has a pause request, and stops the run. The call already awaited commits as today, so its result is kept, and a replayed step passes without the check.
- **Failures** — `driveBuild` handles a failed call as usual. A retry is new work, so it meets the check and pauses instead of spending. While `driveBuild` waits before a retry (up to 30 s), no call runs: a pause request wakes the wait without aborting a call, and the build pauses at once.
- **Restart** — A _Building_ build with a pause request is paused before it runs again.
- **Reason** — `learner` joins `PAUSE_REASONS` and `CONTINUE_REQUIRED`, so only **Continue** (`continueBuild`) resumes it. It raises no shell notice: `0010` recreates the trigger `build_notice_on_change` so that it skips `learner`.
- **Queued** — A _Queued_ build pauses at once with `learner`, using the machine's `pause` from queued (FR-005). A _Paused_ or ended build cannot be paused.

How migration `0010` widens the CHECK is settled in `decisions.md` after a spike in T004: an in-place change of the stored CHECK, or a hand-written copy of `build` and its four child tables. Never a drizzle-kit rebuild (v1.2 D14).

### The queue

Today the runner takes the lowest `seq` among active builds, and a paused build at the front holds every build behind it (`frontOfQueue`, `lib/builds/queue.ts`; `tick`, `lib/builds/runner.ts`). v1.4 keeps that for Plato's own pauses and changes it for the learner's (FR-005, FR-010, FR-011).

- **Order** — The queue runs in `queue_order`, not `seq`. `seq` stays the order builds were created in, which a request's builds and parts are compared by (a later build, the newest build of a part). A new build and a build the learner continues both get one more than the largest `seq` or `queue_order` so far, so neither can land before a build that joined the queue earlier, and builds continued one after another run in that order.
- **Front** — The front is the first active build in `queue_order` that is not paused with `learner` and has no active build of its own request with a lower `seq`. So a learner-paused build leaves the queue, and the later parts of its course wait behind it until it ends or is cancelled; a continued build at the end of the queue does not deadlock behind a later part of its own request that sits ahead of it. A build paused by Plato (v1.1 FR-008, FR-011) at the front still holds the queue.
- **Continue** — On a build the learner paused, moves it to the end and resumes it when it becomes the front; if nothing else can run first, that is at once. On a build Plato paused (`usage_limit`, `different_account`, `interrupted`), it keeps its `queue_order` and resumes in place, as in v1.1 (FR-011).
- **Pause all** (FR-010) — One server action pauses each active build in its own transaction, as **Pause build** would: a _Queued_ build at once, a _Building_ one by its pause request, and a build Plato paused by changing its reason to `learner`. A build that changed meanwhile, such as one cancelled in another tab, is skipped. Nothing is stored for "all": a build started afterwards runs as usual.
- **Resume all** (FR-011) — One server action continues each _Paused_ build in its own transaction, as **Continue** would, in the order of their `queue_order`, so the builds the learner paused rejoin the end in the order they had before. That includes Plato's pauses whose **Continue** repeats an interrupted call or uses another account. A build that changed meanwhile is skipped; one whose cause remains pauses again with its reason; a _Building_ build with a pause request has the request cleared and keeps running.
- **Sidebar button** — Its state is worked out from the active builds each time, by the wireframes' rule table (B9), so it needs no storage and survives a restart.

### Rebuild from a step

A rebuild is today's start-over (`startOver`) with a chosen step (FR-006).

- **Allowed** — An outline build that is _Paused_ or _Not built_, whose request has no published course and is not held by the operator, from a step that has started (`build_stage.attempts > 0`). The refusals of today's `canStartOver` stay: a request Key questions declined, a request whose later `not-built.json` decision is its outcome, and a build a later build replaced. Steps offered are Key questions, Scope and Research, whichever has started (FR-006); Publish is never offered, so a failed Publish is rebuilt from Research.
- **New build** — `carriedStages` keeps every step before the chosen one, with its result and attempts. `carryWorkspace` clears the outputs (`RESUMABLE`) and gate files of the chosen step and every later one. From Key questions, nothing is kept. The new build joins the back of the queue, so it waits behind another request's build.
- **Paused** — The workspace is copied before the old build is cancelled, since cancelling removes it. Ending the old build and creating the new one happen in one transaction, because a request holds one active outline build. The new build joins the end of the queue.
- **Confirm** (FR-007) — The dialog lists started steps with `stageSummary` of each result and the plan line, with no list of what it keeps or replaces (B5, B8). It opens only from **Rebuild from a step…** in ⋯; on a failed build it starts with the failed step chosen, or Research when Publish failed (B4, B5). A failed row has no **Try again**; a lesson build's **Try again** (v1.2 FR-006) stays. The action uses the AI entry point checks of `startOver`.

The cancel copy for a rebuild whose earlier build was cancelled, not _Not built_, is settled in `decisions.md` before T008's code.

### Delete

There is no course table: a course is files plus its entry in the built manifest. `lib/courses/delete.ts` deletes a course or request (FR-009):

1. **Cancel** — Cancel every active build of the request and wait for each run to end. `runner.cancel` aborts but does not wait, so the runner gains `cancelAndSettle`. Cancelled builds stay cancelled if a later step fails. If a cancel finds the outline's publication already committed, the request now has a course and is deleted as one.
2. **Delete rows** — Under `withPublicationLock`, one transaction. It refuses if the operator holds the request. The lock is not held during step 1, so the transaction checks again that the request has no active build; if one started meanwhile (a rebuild, a queued lesson), it goes back to step 1, a bounded number of times, then fails as any failed delete. It deletes the course's `lesson_progress`, `guess_answer`, `attempt`, `concept_schedule`, `answer_note` and `draft` rows, the request's builds (their stages, steps, activity and notices cascade), and the `course_request` row. Last, it writes the manifest without the course (`writeBuiltManifest`). If that write fails, the transaction rolls back.
3. **Remove files** — After the commit, still under the lock, it removes `built/courses/<id>`, `removeSources`, and the request's `builds/<id>` workspaces. A failure here is swept at the next start by `discardUncommitted`, `discardOrphanStores` and the workspace sweep.

- **Sessions** — Ended sessions on the course are deleted. A session that refers to it by `course_id`, `from_course_id` or a `review_queue` item has the course removed. If open, it is also ended, so its next save is `stale` and lands on Today.
- **Late writes** — `upsertDrafts` drops keys whose course is not in the catalog. `insertNote` already refuses an unknown course. The notes Undo copy (`recentlyDeleted`) is purged.
- **Counts** — Deleting the course's attempts takes its reviews out of `reviewsAnsweredOn`. `shown_up_day` is kept.
- **Browser** — The deleting tab clears its own `plato:draft:` and `plato:short-check:` keys for the course.
- **Offered** — **Delete** shows only for courses with origin `built` and for requests without a course (C1, C8, C9).

If the manifest is renamed and the commit then fails, the course is hidden while its rows stay. This is logged and accepted.

### Upgrade

- **Lessons** — A lesson saved at Warm up opens at Guess first. A lesson saved at Add to your answers, or in Recall past its second exercise, is completed with `complete()` when read, in one transaction, and opens as _Lesson N complete_. A three-exercise queue not yet past its second is trimmed to two.
- **Short answers** — A short answer whose local copy holds ticks asks for the rating instead.
- **Old data** — Old `warmup:` drafts are no longer read or accepted. Warm-up attempts and stuck notes stay for look-backs. Review queues stored before the upgrade have no lead-in items.
- **Builds** — Migration `0010` keeps every build row, and a backup from v1.3 restores through it.

## Complexity Tracking

| Choice | Why | Simpler option rejected |
| --- | --- | --- |
| `build.queue_order` beside `seq` | **Continue** moves a build to the end of the queue (FR-005), while a request's builds are still compared by when they were created | Renumbering `seq`: a continued build would look newer than its request's later parts |
| Migration `0010` may copy `build` and its four child tables by hand | The `build_pause_reason` CHECK cannot change with `ALTER TABLE`, and a drizzle-kit rebuild deletes the child rows (v1.2 D14) | Reusing `interrupted` with a flag: Continue would approve a repeat, and every reader would need the flag |

## Release checks

- CI, and an e2e journey through every story: Lesson 2 the day after Lesson 1, pause with a second request running meanwhile, continue, pause and resume all builds, and a rebuild from Scope with the fixture builder, and a course deleted with a second tab open on it.
- No real build: stages and prompts are unchanged. `npm run builder:eval` runs for the `lib/builder/` changes.
- QA's reserved time is in `tasks.md`; it is not cut.

### Success-criteria evidence (T013)

Run on branch `feat/v1.4-t013` with `main` merged in:

- `npm test`: 2306 passed, 2 failed (the two known `/dev/shm` cases of `lib/env.test.ts`, which fail on macOS only).
- `npm run typecheck` and `npm run lint`: clean.
- `npm run e2e`: 360 passed, 2 skipped (phone-only tests on the desktop project), 0 failed, desktop and phone projects.

Journey 9 (`e2e/journey-9-v1-4.spec.ts`) goes through every story in one run with the fixture builder and no real build. It was mutated at its call sites: six changes, each made it fail (see the PR).

| SC | Evidence |
| --- | --- |
| SC-001 | Journey 9 step "SC-001: Lesson 2 the day after Lesson 1, with one concept due and a short answer in Recall". From Guess first to _Lesson 2 complete_, the step reads, on each screen, the text boxes the page asks for (visible textboxes whose name does not say "optional", D67). It asserts exactly two: Recall's write box and the short answer. The lead-in's optional review answer box is not counted. The estimate is 690 s, at most 11.5 minutes: `lib/content/derive.test.ts` "is exactly 690 s in the flow review's case (SC-001, D25)". |
| SC-002 | **Calls, counted by the fixture model:** `lib/builds/pause.test.ts` "leaves the build Building until the call ends, then commits the step, starts no new step and pauses as learner" (each committed step run once on Continue); `lib/builds/requests.test.ts` "asks Key questions once over pause, continue and rebuild from Scope"; `lib/builds/pause-all.test.ts` "pauses every build as the learner's, then resumes them as X, Y, Z, W with each call made once". **The 5 s and 60 s checks:** `pause.test.ts` "starts another request's build within 5 s of the pause, which then makes its next call"; in the same `pause-all.test.ts` case, no call starts in 60 s once every build is paused, and the first build in the queue makes its next call within 5 s of Resume all. **Journey 9 step "SC-002: pause with a second request running, continue, pause and resume all builds":** two requests through the UI, with the builder gate holding calls. The other build makes its next call while the first is paused; the first rejoins behind it on Continue; after Resume all, the first in the queue makes the next call. **Journey 9 step "SC-002: a rebuild from Scope, confirmed first":** opening the dialog and Not now start nothing; on confirm the new build keeps Key questions' result and runs Scope again. |
| SC-003 | **Unit:** `lib/courses/delete.test.ts` "leaves no record or file that refers to it, and the other course's rows and files as they were" and "deletes a Not built request the same way, and it does not come back as Not started". **Journey 9 step "SC-003: …":** a course with progress, two notes and a due review is deleted from its header while a second tab has its session open at Recall's write box. The second tab's next save lands on Today and writes nothing. A _Not built_ request is deleted from its build page. Today and Library list neither, and the next session starts on the course that is left. T011's sweep (`test/sweep.ts`, D70) is repeated on the e2e database and on Plato's data folders: no row and no file names the course, its request or the _Not built_ request. The other course's rows are as they were. Before the deletes, the same sweep finds a row of the course in every table it classifies as naming a course (`test/sweep.ts` `TABLES`). The notes' in-memory Undo copies are purged as `e2e/delete-course.spec.ts` (T011) shows: an Undo after the delete restores nothing. |

## Open questions

None.
