# Tasks: Plato v1.3

**Input** — [v1.3 design documents](plan.md#documentation-this-feature)

**Prerequisites** — [Specification](spec.md) and [implementation plan](plan.md)

**Tests** — Each story has an independent check. Verify changed screens with keyboard and axe checks on desktop and phone. Each new test fails when the behaviour it covers is removed. "Writes nothing" means a snapshot of `attempt`, `concept_schedule`, `lesson_progress`, `guess_answer`, `answer_note`, `draft` and `session` (except `active_ms`) is equal before and after, the first one taken once unsent text is saved.

**Organization** — Storage precedes the look-back; the answer box needs both, since a look-back shows typed answers; the checkpoint result needs the look-back and the whole-lesson brief sheet. Warm up follows storage, since both change the warm-up code. Time up, Resume Read and Reread are independent. Release checks close the work.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. Story labels map to the specification. Implementation choices a task leaves open are settled in `decisions.md` before its code.

## Phase 1 — Foundational

- [ ] T001 [US2] Store warm-ups and typed answers (plan: [Storage](plan.md#storage)): a warm-up attempt per prompt, typed text in review and warm-up responses, and draft keys for unrevealed text. Settle the JSON shapes and draft keys in `decisions.md`. Verify: a three-prompt warm-up writes exactly three `warmup` attempts with lesson, concept, prompt and typed text, and `concept_schedule`, mastery, the daily review count and the session summary are unchanged; a review rated with typed text stores it and grades and schedules exactly as the same rating without it; a re-sent event writes no second row; a v1.2 event without typed text is accepted; a new-key draft is saved and is deleted when its item is answered; a malformed key is refused (FR-002, FR-006).

## Phase 2 — User Story 1 · Look back at what I've done (Priority: P1)

**Independent Test** — As in the spec's User Story 1.

- [ ] T002 [US1] Read a session's look-back list in `lib/dal/` (plan: [Look-back](plan.md#look-back)). Settle the walk order of each item kind, and how briefs reach the client after trying it, in `decisions.md`. Verify with tests on a seeded database: the list holds, in the settled order, reviews (a retried one as two items), warm-ups, guesses, Read with its guesses, Recall notes and ticks, Recall exercises (a wrong _Sure_ as two items), Answers notes and checkpoint exercises, each with the fields FR-002 lists; a lesson completed earlier in the session is in it, one completed in an earlier session is not; the current lesson's steps and checkpoint exercises from an earlier session are in it; items not reached, a skipped lesson's steps and a warm-up from before v1.3 are not; reading it writes nothing (FR-001, FR-002).
- [ ] T003 [US1] Add the look-back to the player following wireframes A1–A8, B1–B3 and D6: the steps row and phone steps menu, **Previous**, **Next** and **Back to …**, read-only screens, and the confidence buttons in the footer (A5). Verify with e2e on desktop and phone: from Recall, Read opens from the steps row and **Back to Recall** returns to the same phase, exercise and unsent text; **Previous** from a checkpoint exercise walks every earlier item of the session in T002's order to the first, whose **Previous** is disabled; a session walked end to end writes nothing (SC-001); after each kind of look-back the learner returns to the same item and phase with unsent text and an unsent pick intact (SC-002); **×** and reload while looking back reopen the real place; a looked-back exercise answered wrong with _Sure_ does not show _You'll see this again later this session_, while the same answer given live still shows it; active time grows while looking back, and a session whose time runs out there ends at the next boundary after **Back to …**; with two tabs, one looking back does not block the other, and **Back to …** after the other moved on shows the current place (FR-001–FR-004).

## Phase 3 — User Story 2 · Try before I see the answer (Priority: P1)

**Independent Test** — As in the spec's User Story 2.

- [ ] T004 [US2] Add the answer box to review prompts and warm-ups following wireframes J1–J5. Verify on desktop and phone: a typed answer shows above the prepared answer after **Show answer**, and an empty box shows the v1.2 screen; **Enter** reveals, **Shift+Enter** adds a line, and **Enter** during input-method composition (`isComposing` and `keyCode` 229) does not reveal; unrevealed text survives a reload and **×**; the box has focus on open on desktop and not on a phone; a rating within `RATING_GUARD_MS` of the reveal is still ignored; a look-back at a review and a warm-up answered with typed text shows it as _You wrote_, and one answered with an empty box shows none (FR-005, FR-006).

## Phase 4 — User Story 3 · See what I got wrong in a checkpoint (Priority: P2)

**Independent Test** — As in the spec's User Story 3.

- [ ] T005 [US3] Replace the checkpoint mastery summary with the result list following wireframes K1–K4 (plan: [Checkpoint result](plan.md#checkpoint-result)). Verify: a checkpoint answered over two sessions with three of six wrong lists all six under their lessons, an exercise testing two lessons under the later one, wrong ones first, with the learner's answer under each wrong one (SC-003); the score equals `checkpointScore`; **Reread** shows only on lessons with a miss and opens the whole-lesson sheet and writes nothing; each row opens its look-back with **Back to results**, and **Previous** and **Next** walk the checkpoint in the order asked; the line about reviews shows only when an exercise is wrong; the mastery summary is gone (FR-007, FR-008).

## Phase 5 — User Story 4 · End and resume a session without losing my place (Priority: P2)

**Independent Test** — As in the spec's User Story 4.

- [x] T006 [P] [US4] Add the time-up notice, the Recall question and the end screen without a celebration, following wireframes L1–L3, L5 and L6 (plan: [Time up](plan.md#time-up)). Verify: at 0 min the header reads _Time's up_ and the footer line shows, and with the timer hidden only the footer line shows; finishing Read when Recall does not fit asks once, both with time up and with time left, in L2's wording for each, with the estimate `lessonUnitEstimate` gives at Recall; until the answer arrives the place stays at Read and nothing of Recall is recorded, and only `read-done` with the answer moves on, once even if re-sent; when the server's active time is larger than the tab's (a second tab), so that only the server finds Recall does not fit, it still asks and the session does not end; **Recall now** runs Recall and Answers, the lesson completes with its celebration, and the session then ends; **Stop for today**, and **×** on the question, end the session and the next session opens at Recall; a reload on the question asks again; no question shows when Recall fits or at any other boundary; a session cut short inside a lesson ends with no confetti, and one that finished its lesson keeps it (FR-009–FR-011, SC-004).
- [ ] T007 [P] [US4] Resume Read at the last section reached, following wireframe L4 (plan: [Resume Read](plan.md#resume-read)). Settle what counts as a section and as reached in `decisions.md`. Verify: Read left at the third section with **×**, or by a reload, reopens at that section with the picking-up line, and **Read from the start** scrolls to the title; a Read with nothing saved opens at the top; after **Done reading** nothing is kept (FR-012, SC-004).

## Phase 6 — User Story 5 · No repeated question at the start of a lesson (Priority: P3)

**Independent Test** — As in the spec's User Story 5.

- [ ] T008 [P] [US5] Skip concepts reviewed earlier in the session in Warm up (plan: [Warm up](plan.md#warm-up)). Verify with engine tests: a reviewed concept is replaced by the source lesson's next concept; with none left the warm-up is shorter, and with no prompts left it shows _Warm up · none_; the lesson estimate counts the prompts that show. Verify through the player too: in a seeded session whose `review` attempts include a concept the warm-up would ask, the warm-up the player shows skips it. SC-005: over 500 generated sessions with reviews and a warm-up, no concept is both reviewed and warmed up, and in at least 100 of them a reviewed concept was skipped and the warm-up shows the replacement concept or is shorter by exactly the number skipped (FR-013).

## Phase 7 — Reread a completed lesson

- [x] T009 [P] Make a _Completed_ lesson's title in _Syllabus_ open its brief, following wireframes M1–M4, with the whole-lesson mode of `BriefSheet` (plan: [Reread](plan.md#reread)). Settle how the page gets the brief in `decisions.md`. Verify on desktop and phone: only _Completed_ titles open a brief, with the accessible name "Reread Lesson N, title"; the sheet shows the lesson's title and reading time, from the top, with no guesses; **×**, **Esc** and a click outside close it and return focus to the title at the same scroll position; opening and closing it writes nothing (FR-014, SC-001).

## Phase 8 — Release

- [ ] T010 Pass CI and an e2e journey through every story: reviews with typed answers, a warm-up, a lesson looked back at from Recall, time up at Read with **Recall now**, a checkpoint over two sessions with three wrong, and a reread from _Syllabus_. Record in `plan.md` each SC with its evidence.

**Time reserved** — 3 working days for QA after T001–T009 merge, not cut: day 1 the look-back on desktop and phone; day 2 the answer box, checkpoint result, time up, Resume Read and Warm up; day 3 Reread, full regression, mutation checks and phone sizes. Each round of regression after fixes adds 0.5 day.

## Dependencies & Execution Order

| Task                   | Prerequisites |
| ---------------------- | ------------- |
| T001, T006, T007, T009 | None          |
| T002, T008             | T001          |
| T003                   | T002          |
| T004                   | T001, T003    |
| T005                   | T003, T009    |
| T010                   | T001–T009     |

## Notes

- T003 moves the footer's buttons on every player screen; T004 and T006 change footers too, so whichever merges later follows the earlier one's layout.
