# Tasks: Plato v1.5

**Input** — [v1.5 design documents](plan.md#documentation-this-feature)

**Prerequisites** — [Specification](spec.md), [implementation plan](plan.md), [wireframes](wireframes/index.html), and v1.4 T013 merged

**Tests** — Each story has an independent check. Verify changed screens with keyboard and axe checks on desktop and phone. Each new test fails when the behaviour it covers is removed, including its call site, and each task's Verify goes through the real call path (the session page, the build page, a server action or the fixture builder) at least once. Model calls are counted from the fixture model's own record, never from rows the code writes. Learner and build snapshots are v1.4's; "writes nothing" means the snapshot is equal before and after, with `course_request.text` and `corrections.yaml` added. A Verify that injects a failure uses a fault point named in `decisions.md` before the code.

**Organization** — The operator build goes first on its line, because requests and the queue lose its branches before editing a request changes them. Corrections, which touch none of those branches, start beside it. Corrections are built in three parts: the builder (T002), the screens (T003) and affected exercises (T004). Editing a request has its action (T005) and its screens (T006). Removing mastery (T007) is independent. Release checks close the work.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. Story labels map to the specification. Implementation choices a task leaves open are settled in `decisions.md` before its code.

## Phase 1 — User Story 4 · Build courses only in the app (Priority: P3)

- [x] T001 [US4] Retire the operator build and add migration `0011` (plan: [Retire the operator build](plan.md#retire-the-operator-build)). Settle in `decisions.md` before starting where `connectOperator` and the two manifest formatters move. Verify:
  - On a v1.4 database with two app-built courses with progress, one operator build _Building_, one operator build _Done_ and one request with `operator_reserved_at` set: after `0011`, no `build` row has `origin = 'operator'` and none of their stage, step, activity or notice rows remain; `operator_reserved_at` and both triggers are gone (read from `sqlite_master` and `PRAGMA table_info`); the learner snapshot of both courses is unchanged; the reserved request, the request of the _Building_ operator build and the request of the _Done_ one (which published nothing to the app's roots) each show _Not started_ with no operator label on Today and Library, and **Build course** builds each with the fixture builder.
  - A v1.4 backup restores through `0011` with the same result.
  - `npm run course:build`, `course:publish`, `course:not-built` and `requests:export` are not scripts; `GET` and `POST` on `/api/pipeline/requests` and `/api/pipeline/requests/<id>` answer 404; `npm run chatgpt:connect --help` still runs; `content:check`, `course:validate` and `course:display-check` pass on the e2e fixtures.
  - `git grep -i operator` in `lib/`, `app/`, `components/`, `scripts/`, `e2e/`, `package.json`, `README.md` and `docs/deployment.md` finds only `build.origin`, its CHECK and the migrations; each other hit is listed in the PR with why it stays.
  - `npm run db:generate` produces no diff after the change.

## Phase 2 — User Story 1 · See corrections to earlier lessons (Priority: P1)

**Independent Test** — As in the spec's User Story 1, with the fixture builder.

- [x] T002 [P] [US1] Write and check corrections in the builder, and publish them (plan: [Corrections in the build](plan.md#corrections-in-the-build)). Settle in `decisions.md` before starting the `corrections.yaml` shape, the replay key of each check, the order "in the order found" uses across Check attempts, and where the off switch is read (at the call sites in the review and the step, not in a helper) and how a test turns it on. Verify, with the fixture builder, a module of Lessons 1–4 and a checkpoint, and Lesson 1 _Completed_:
  - The Lesson 3 build's review reports, about Lesson 1: one backed error twice (in two Check attempts), one whose claim check is unsupported, one citing a source Research did not keep, one whose passage occurs 0 times and one 2 times in `lessons/<id>.md`, and one whose passage occurs only in the lesson's `.yaml`. After publishing: `corrections.yaml` holds exactly one correction, with `by` = `lesson-3`; the SHA-256 of Lesson 1's `.md`, its `.yaml` and its `built.json` entry are equal before and after; the other five are in the audit with the reason each failed; the build's Check attempts equal those of the same build with no errors; the fixture model received exactly one claim check per candidate that reached the check (2).
  - Caps: a build reporting 5 backed errors publishes 3 and makes 3 claim checks; one reporting 8 errors that each fail the claim check makes 6 claim checks and publishes none; one reporting 7 whose checks go fail, pass, fail, pass, pass makes 5 checks, publishes the 2nd, 4th and 5th, and never checks the 6th and 7th. With errors from two Check attempts, the ones published are those the decided order puts first.
  - The review request to the fixture model contains the kept sources' ids and titles. A candidate naming one real and one unknown exercise id publishes with only the real one; one with `exercises: []` publishes and affects nothing.
  - Failures never block: a claim-check call that errors, times out or returns output that does not parse leaves the lesson publishing, adds no Check attempt and publishes no correction for that candidate; a build whose Check gate never passes makes 0 claim checks, publishes nothing, and keeps its errors in the audit.
  - A later Lesson 4 build reporting Lesson 1's corrected passage publishes nothing new and records it in the audit; a checkpoint build reporting a backed error in Lesson 2 publishes it with `by` = `checkpoint-<id>`.
  - The Lesson 4 build's and the checkpoint build's Write requests to the model contain Lesson 1's correction (`right` and its passage).
  - A Lesson 3 build that fails Publish (fault point) leaves no correction on Lesson 1; one that fails after writing `corrections.yaml` and before rewriting `built.json` (fault point) shows none, and its retry leaves exactly one entry in the file and one box in Read.
  - With correction writing left off, as on `main` until T004: the same Lesson 3 build writes no `corrections.yaml`, and the fixture model receives no correction claim check and a review request with no correction fields and no list of kept sources.
  - A backup made after the publish restores `corrections.yaml`; deleting the course removes it; `content:check` passes on the published course; a v1.4 `errors-*.yaml` with none of the new fields still validates.
- [x] T003 [US1] Show corrections, following wireframes A1–A5 (plan: [Showing corrections](plan.md#showing-corrections)). Settle in `decisions.md` before starting how the transform finds a passage's offsets through `remarkPlato`'s directives. Verify, on a fixture course with corrections to Lesson 1 in a paragraph, a list item, a heading, a code block, a display-math block, a figure caption, a blockquote, a table cell, a passage spanning emphasis, a link and inline math, two passages in one block and two overlapping passages:
  - In Read, the reread sheet, a look-back, the lesson text beside an exercise and the checkpoint result's reread, each correction's box follows the block the wireframes' table names, in the order the passages start, and the underlined text of each passage, joined, equals the passage; the lesson's rendered text outside the boxes and underlines is unchanged from the same lesson with no `corrections.yaml`.
  - The box shows `right` and the source's chip with the same number the lesson's citations give that source on the Sources page.
  - Syllabus: a _Completed_ Lesson 1 with two corrections shows *2 corrections* and a _Completed_ Lesson 2 with one shows *1 correction*, in the action column; Lesson 3, in progress with a correction, shows no mark; the mark opens the reread sheet with the first correction's block 48 ± 1 px below the sheet's header and focus on its box; the title still opens it at the top. Rows follow the wireframes' Syllabus rows table: on desktop the status column is 200 ± 1 px and the action column 112 ± 1 px on every lesson and checkpoint row, so every status starts at the same x and every mark or ⋯ ends at the same x, with lesson, checkpoint, locked and in-progress rows present; on a phone the mark follows the status on the second line, the ⋯ column is 44 ± 1 px on every row, and with *Completed 99 corrections* on a 320 px screen the mark's box is inside the viewport with no horizontal scroll; the mark is always underlined.
  - A correction published while Read of Lesson 1 is open shows when the passage is next shown, after a refresh.
- [x] T004 [US1] Handle affected exercises, and turn correction writing on (plan: [Affected exercises](plan.md#affected-exercises), [Off until shown](plan.md#corrections-in-the-build)). Verify, through the session page, on Lesson 1 with a correction affecting one multiple-choice review exercise and one short answer of concept K, and a concept J whose only review exercise is affected:
  - Over 60 days of a simulated clock with K and J due, neither affected exercise is in any planned review block, K is still reviewed with its other versions, and J with its recall prompts only.
  - In Recall, the affected multiple-choice exercise shows A6's line and the Correction box above the prompt, is answered with a confidence button and writes no review event; the affected short answer is written, submitted and shows the sample answer unchanged, shows no ratings and one **Next** in their place (A7, A8), and its attempt has no `rating`.
  - An exercise answered before the correction keeps its attempt, its result in the look-back and the review dates it set; Lesson 1 completed after the correction counts that earlier answer toward the first interval, and does not count an answer to an affected exercise given after it.
  - A look-back at an affected exercise answered before the correction shows the learner's answer and result as recorded, with the line and the box above the prompt (A6).
  - A checkpoint score over the same lesson's concepts is unchanged by the correction.
  - A wrong _Sure_ on the affected multiple-choice exercise in Recall adds no retry. A review block saved before the correction with the affected exercise in its queue shows it on resume with the line and the box, writes no review event for it, and leaves the concept's schedule as it was. An answer stamped exactly at the correction's `at` counts as after it.
  - With no test switch, as the app runs: a Lesson 3 build with the fixture builder publishes its correction to Lesson 1, and Read of Lesson 1 shows it.

## Phase 3 — User Story 2 · Edit a request and rebuild it (Priority: P1)

**Independent Test** — As in the spec's User Story 2, with the fixture builder.

- [x] T005 [US2] Add the `editRequest` action (plan: [Edit a request](plan.md#edit-a-request)). Settle in `decisions.md` before starting what the dialog sends as "what it was opened on". Verify, through the server action, counted from the fixture model's calls, for each state of the wireframes' B table:
  - A _Not started_ request, a _Queued_ build from Key questions, one paused while queued by the learner and one by Plato (no usable connection at the front of the queue, `runner.ts:490-492`), and one queued again by **Continue** or **Rebuild from a step…** from Key questions before a step started: the text saves with no rebuild and 0 calls; the build keeps its `queue_order`, state and id; its first call after it runs receives the new text and none the old.
  - A _Paused_ build after a step started (by the learner, and by Plato for a usage limit), a _Not built_ one (failed at Key questions, and at Research), and _Queued_ ones from **Continue** after a step started and from **Rebuild from a step…** from Scope or Research: **Save** saves nothing and returns "rebuild"; **Save and rebuild** cancels the old build, creates one from Key questions with no carried stage at the end of the queue, and every call of every step receives the new text and none the old; declining makes 0 calls and the build snapshot is unchanged.
  - A request Key questions declined (_Not built_): **Save and rebuild** rebuilds it with the new text, and Key questions receives it.
  - Refused with nothing written: unchanged text after trimming; 9 and 2,001 characters after trimming (10 and 2,000 save); a _Building_ or pausing build; a request whose outline published; an older build a later build replaced; a build whose id, state or "started" changed since the dialog opened (started in another tab, cancelled, paused by Plato after starting, and a build Plato paused while queued that resumed by itself after the dialog opened, `runner.ts:481-484`), each returning the new state.
  - With another request's build queued, a rebuild lands behind it. A fault point where creating the new build fails leaves the text and the old build as they were. The same dialog state sent twice makes exactly one new build, and the second is refused as changed. A request deleted in another tab is refused with nothing written.
  - After a save, the build page, Today and Library show the new text on their next render.
- [x] T006 [US2] Add **Edit request…** and its dialog, following wireframes B1–B6. Verify on desktop and phone with the fixture builder: **Edit request…** shows in the build page's ⋯ and the not-started tile's ⋯ for exactly the states of the B table, and not while _Building_ or pausing; the build page's ⋯ and the not-started tile's ⋯ each show their three groups with dividers (tile: **Build course** | **Edit request…** | **Delete request…**), and a group with no item offered shows no divider; the dialog's button and plan line follow the table's row for the state, and the dialog's text contains none of Key questions, Scope, Research, Write, Check or Publish; **Save and rebuild** is disabled until the text changes; **Not now** and Esc change nothing; B5's messages show for 9 and 2,001 characters; with the build started in a second tab, saving shows B6, keeps the text, and the button becomes the new state's; on the phone the buttons stack full width at 44 px; with the keyboard up, checked on QA's phone day (headless Chromium has no keyboard), they stay reachable.

## Phase 4 — User Story 3 · No mastery indicator (Priority: P2)

- [x] T007 [P] [US3] Remove mastery (plan: [No mastery](plan.md#no-mastery)). Verify: on a fixture with completed lessons, reviewed concepts and a done checkpoint, which on v1.4 shows the meter and all four labels, each page loads without error, and Syllabus, the checkpoint result, the lesson pages, Today and Library contain no `mastery-meter` element and none of the texts Not yet reviewed, Shaky, Good or Strong; `git grep -i mastery` in `lib/`, `app/` and `components/` finds no import of the deleted files; for the same answers over 60 days of a simulated clock, every concept's `concept_schedule` rows equal v1.4's.

## Phase 5 — Release

- [x] T008 Pass CI and the plan's [release checks](plan.md#release-checks): the e2e journey through every story, and SC-001–SC-004 from T001–T007. Then, with the maintainer's approval first, one real lesson build; it spends plan usage. Record the results in `plan.md`. If it fails, record why and ask the maintainer before running it again.

**Time reserved** — 3 working days for QA after T001–T007 merge, not cut: day 1 the real build first (it needs the maintainer's approval and the rest depends on its result), then corrections on every surface on desktop and phone; day 2 affected exercises over a simulated month, the upgrade from a v1.4 database, and editing a request in every state of the B table on desktop and phone; day 3 no mastery, full regression and mutation checks. Each round of regression after fixes adds 0.5 day; a failed real build adds up to half a day, decided by the maintainer.

## Dependencies & Execution Order

| Task | Prerequisites |
| ---- | ------------- |
| T001 | v1.4 T013 |
| T002 | v1.4 T013 |
| T003 | T002 |
| T004 | T003 |
| T005 | T001 |
| T006 | T005 |
| T007 | v1.4 T013 |
| T008 | T001–T007 |

Two engineers: one takes T002 → T003 → T004, the other T001 → T005 → T006, then T007. The critical path is T002 → T003 → T004 → T008.

## Notes

- T001 deletes branches in `lib/builds/requests.ts` and `queue.ts`; T005 starts after it merges.
- T001 and T002 both change `lib/content/load.ts` (T001 removes `readNotBuilt`, T002 reads corrections); whichever merges later merges `main`, reruns the full suite and asks for review on the new head.
- T003 and T007 both change the Syllabus page and `lib/dal/course.ts`; whichever merges later merges `main`, reruns the full suite and asks for review on the new head.
- Correction writing stays off on `main` from T002 until T004 turns it on, since the maintainer's own builds from `main` are real.
- Test data uses made-up course and source names.
