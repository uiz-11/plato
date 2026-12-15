# Implementation Plan: Plato v1.5

**Branch** — `docs/v1.5-plan` | **Date** — 2026-12-12 | **Spec** — [Plato v1.5](spec.md)

**Input** — [Feature specification](spec.md) and [wireframes](wireframes/index.html)

**Baseline** — Plato v1.4 as its [plan](../v1.4/plan.md) describes it: pause, the queue order, rebuild from a step and delete. Line references are to `main` at `e9a8803`, where only v1.4 T001 is merged; v1.5 work starts after v1.4 T013.

## Summary

v1.5 has four parts. The operator build is retired first on its line, beside corrections: its commands, routes and reservations are deleted, and migration `0011` drops the reservation and its triggers, which removes the operator branches from the code that requests and rebuilds use. Corrections are added to the editorial review that already finds errors in other lessons: the review also writes the correction, a check after the last Check attempt verifies each against its source once, and publishing the part writes the passing ones to a corrections file in the course folder; the player draws them in `Brief`, and a load-time flag reuses today's handling of unresolved exercises. Editing a request is one server action that either updates the text or rebuilds from Key questions with v1.4's rebuild. Mastery is deleted from Syllabus and the engine.

## Technical Context

As in [v1.4](../v1.4/plan.md#technical-context). Changes:

- **Storage** — Migration `0011`: delete operator builds, drop the triggers `build_app_needs_unreserved_request` and `course_request_reserve_needs_no_app_build`, then drop `course_request.operator_reserved_at`. New file `corrections.yaml` in a built course folder (`built/courses/<id>/`).
- **Builder** — The editorial review prompt and its `errors` schema gain the correction's fields; one model call per checked correction, at most 6 per build. Prompts change, so v1.5 runs one real build (spec Assumptions).

## Constitution Check

- Learner data stays in the local database; a correction sends the model only the lesson text and kept sources it already sees.
- A correction adds at most 6 model calls to a build and never a Check attempt or a build (FR-001).
- A rebuild after an edit runs only after the learner confirms (FR-006).
- Deleting a course removes its corrections with its folder (v1.4 FR-009).

## Project Structure

### Documentation (this feature)

```text
docs/v1.5/
├── spec.md          # Learner requirements
├── plan.md          # Design decisions
├── tasks.md         # Implementation and release checks
├── decisions.md     # Decisions made during tasks
└── wireframes/      # Corrections, editing a request, no mastery
```

### Source Code (repository root)

```text
scripts/, app/api/pipeline/, lib/dal/pipeline.ts   Deleted with the operator build
lib/db/migrations/0011_*                            Drop the reservation and its triggers
lib/builder/stages.ts, prompts.ts, outputs.ts       Corrections in the review and after Check
lib/builds/publication.ts, lib/db/files.ts          Write and keep corrections.yaml
lib/content/load.ts, schema.ts, validate.ts         Read corrections, flag affected exercises
components/plato/content.tsx                        Draw a correction after its block
lib/builds/requests.ts, app/actions/requests.ts     Edit a request
components/plato/builds/                            Edit request… and its dialog
lib/engine/mastery.ts, components/plato/mastery-*   Deleted
```

**Structure Decision** — No new route or table: corrections are a file of the course, as its lessons are.

## Implementation Details

### Retire the operator build

FR-008: "Courses MUST be built only in the app. The command-line build, export, publish and not-built commands and the operator's reservations are removed."

- **Deleted** — `scripts/build-course.ts`, `course-publish.ts`, `course-not-built.ts`, `requests-export.ts` and their `package.json` scripts; `scripts/lib/operator.ts`, `requests-export.ts`, `manifest.ts` and their tests; `app/api/pipeline/` and `lib/dal/pipeline.ts`, so `/api/pipeline/*` answers 404; `e2e/pipeline-export.spec.ts`; the operator sections of `README.md` and `docs/deployment.md`. `connectOperator`, which `chatgpt:connect` uses (`scripts/lib/connect.ts:27`), and `formatNotBuilt`/`formatPublished`, which `content-check.test.ts` uses, move before their files go.
- **Kept** — The deployed content root and its loader: every e2e and unit fixture is a deployed-root course (`PLATO_CONTENT_DIR`, `playwright.config.ts:62`). `course:validate`, `content:check` and `course:display-check` stay for those fixtures. `build.origin` and its CHECK stay: narrowing the CHECK means copying `build` and its child tables by hand (v1.2 D14), and `origin = 'app'` filters stay harmless.
- **Removed branches** — The reservation: `RequestReserved` and the `reserved` refusal (`queue.ts:24-28`, `:157`; `requests.ts:88`, `:243`), *With the operator* and the toast (`request-tile.tsx:28-53`, `start-build.tsx:126`), `reservedByOperator` in `status.ts` and `today.ts`, and v1.4's operator refusals in rebuild and delete. `not-built.json` decisions: `readNotBuilt` and `laterByOperator` (`builds.ts:62-65`, `:152-171`) go, since nothing writes the file any more.
- **Migration `0011`** — Hand-written, after v1.4's `0010`. It deletes `build` rows with `origin = 'operator'` (their stages, steps, activity and notices cascade), so none can hold `build_one_active_per_request` (0009) against an app build. It drops the two 0003 triggers, then `operator_reserved_at` with `ALTER TABLE … DROP COLUMN` (SQLite 3.54, already used in 0004); SQLite refuses the drop while a trigger names the column. The drizzle schema and snapshot follow, so the next generate has no diff.
- **Before editing a request** — The request, queue and rebuild code that editing a request changes loses its reservation branches first. Corrections touch none of them and run beside it.

### Corrections in the build

FR-001: "When a lesson or checkpoint build finds a factual error in a built lesson (v1.2 FR-008), it MUST ask the model for a correction: the wrong passage, what is right, its source, and the exercises of that lesson the error affects."

- **Today** — The editorial review `reviewPart` (`stages.ts:1141-1191`) reads the part, course.yaml and every other built lesson of the module, and returns `errors: [{lesson, passage, issue}]` (`outputs.ts:140-142`). A code step keeps errors naming one of those lessons and writes them to `errors-<buildId>.yaml` in the part's audit folder (`:1173-1189`). The review runs in each Check attempt whose fixes changed the files (`:1240`, `:1395-1398`), so one build can report one error several times. Errors name only lessons of the same module, so corrections do too.
- **Asked** — `REVIEW_PART` asks each error also for `right` (what is right), `source` (the id of a kept source) and `exercises` (ids of that lesson's exercises it affects). The review's input gains the list of kept sources by id and title. `PartReviewOut` and the audit's `ErrorsAudit` (`audit.ts:94-100`) gain the three fields, optional so v1.4 audits still validate.
- **Checked once** — After the gate passes on the last Check attempt, one step takes the build's errors in the order found, deduplicated by lesson and passage, and keeps a candidate only if:
  - its passage occurs exactly once in the lesson's `.md`, counted as raw text; a passage only in the lesson's `.yaml` does not count;
  - no correction in the course has that lesson and passage;
  - its `source` is a kept source of the course (`sourceReader` gives its stored text, and `""` for an unknown id, `stages.ts:628-635`);
  - and its `exercises`, filtered to that lesson's exercise ids, may be empty.
  It then checks candidates in order with one `P.CLAIMS` call each (`prompts.ts:105-107`): the claim is `right`, the input the source's stored text, and the code check is `quoteFound` (`passages.ts:116`), as Check does. It stops when 3 pass or 6 have been checked. A failed check is written to the audit next to its error and is never a Check problem, so no attempt is added. Each check is a replayable step keyed by lesson and passage.
- **Published** — `publishPartLocked` (`publication.ts:365-412`) appends the passing corrections to `corrections.yaml` in the live course folder before it rewrites `built.json`, each with `lesson`, `passage`, `right`, `source`, `exercises`, `by` (the target, `<kind>-<id>`) and `at` (publish time). The loader keeps only corrections whose `by` is in `built.json`, so a write before a failed commit shows nothing. A part that does not publish publishes no correction; its errors stay in the audit (`:466-495`).
- **Files** — The validator's stray-file check allows `corrections.yaml` in an in-app course (`validate.ts:314-340`), and `copyListed` (`files.ts:425-452`) copies it, so backups and later part builds keep it. Delete removes the course folder, so corrections go with it.
- **Off until shown** — The maintainer learns from `main`, and every lesson or checkpoint build she starts is real. Until T004 merges, correction writing is off: the review asks for no correction fields, no claim check runs and nothing is written to `corrections.yaml`, unless a test turns it on. T004, the last of the three parts, turns it on, so no correction is published that no screen shows or whose exercises are still scored.
- **Later builds** — `lessonText` (`stages.ts:912-915`) appends the lesson's corrections after its `.yaml`, as "Corrections to this lesson", so Write, fix and the review of every later lesson and checkpoint see them (FR-004).

### Showing corrections

FR-002: "It shows next to the passage it corrects, wherever the lesson's text shows: in the lesson, when rereading (v1.3 FR-014), in a look-back (v1.3 FR-001) and in the lesson text beside an exercise."

- **One place** — Every surface ends in `Brief` (`content.tsx:134-146`): `LessonBrief` in Read, reread and the look-back, and `briefNodes` beside an exercise and in the checkpoint result's reread (`nodes.tsx:47-63`), which shows lesson text too and so shows corrections. A HAST transform in `Brief`, from the lesson's corrections, draws them on every surface.
- **Where** — The passage's source offsets in the `.md` locate it: remark keeps `position` on HAST nodes (tried on main's pipeline without `remarkPlato`: text in paragraphs, emphasis, links, tables and blockquotes keeps its offsets; inline math has them only on its element), so the text nodes and inline elements inside the passage's range get the underline, and the box goes after the block the wireframes' correction table names for the passage's start (A1): the list item, inside its list, for a passage in a list; the whole blockquote, figure or table for a passage inside one; otherwise the paragraph, heading, code or display-math block. Two passages in one block, or overlapping, follow the wireframes' order.
- **Memo** — `getRenderedLesson` is memoized without a stamp (`render.ts:867`), so the transform runs after it, on each view, from corrections read with the `built.json` stamp (`load.ts:681-688`).
- **Box** — The wireframes' Correction box: `right`, rendered as a lesson sentence, then the source's chip, numbered as the lesson's citations are from the course's Sources.
- **Syllabus** — Lesson and checkpoint rows of `syllabus/page.tsx` change layout, by the wireframes' Syllabus rows table: on desktop a 200 px status column, left-aligned, and a 112 px action column on every row; on a phone the status moves under the title, the mark follows it, and a 44 px ⋯ column stays on every row. Rows with a build under way keep v1.2 WF-I2. A _Completed_ lesson with corrections shows *N correction(s)* in the action column, where Mastery was (A2, A4, C2). It opens the reread sheet at the first correction: `BriefSheet` takes a lesson and an anchor together, which today it takes as either one (`brief-sheet.tsx:40-55`), and scrolls the anchor's block to `RESUME_GAP_PX` (48 px) below its header (A3, A5).

### Affected exercises

FR-003: "Each exercise a correction affects, of any kind, MUST be shown with the correction where it is shown, never scored, and no longer used as a review version, as an exercise that failed the blind solve is (v1.1 FR-017). A short answer, which has no blind solve, is handled the same way: the learner still writes and submits it and sees the sample answer, but is not asked to rate it." "It applies from the correction on. Answers and review dates recorded before stay."

- **Flag** — `loadById` (`load.ts:678-689`) sets `affectedAt` (the earliest correction's `at`) on each exercise a correction names. Code that reads `unresolved` reads "unresolved, or affected" from that time:
  - review versions (`schedule.ts:192-216`): an affected exercise is no version, so a concept with only recall prompts left keeps them;
  - answering (`player.ts:1757-1758`, `:2167-2170`): an affected exercise answered at or after `affectedAt` writes no review event and is never requeued, also when a review block saved before the correction holds it; the concept's schedule stays as it was;
  - the first interval at completion (`player.ts:1827-1829`): an affected exercise counts only if it was answered strictly before `affectedAt`, so an answer recorded before the correction keeps its weight.
- **Cursor** — A concept's `version_cursor` picks `versions[cursor % n]` (`schedule.ts:218`); with one version fewer the next one shown may differ. Accepted: every remaining version is still asked in turn.
- **Short answers** — A short answer has no blind solve and can never be `unresolved` (`validate.ts:984-989`), but it can be affected. An affected Recall short answer is written, submitted and shows its sample answer as today, then shows no ratings (v1.4's right, partly, not): **Next** moves on, and the attempt stores its text with no `rating` and is not marked.
- **Screen** — An affected exercise shows the wireframes' line (*A correction affects this exercise…*) where the ambiguous line is today (`exercise.tsx:162-171`), then the Correction box, above the prompt, answered or not (wireframes A6–A8).
- **Checkpoints** — A checkpoint's exercises are never affected (FR-003), so `checkpointScore` is unchanged.

### Edit a request

FR-005, FR-006. One server action, `editRequest`, with the request, the new text and what the dialog was opened on: the build's id and state, and whether a step had started.

- **Rules** — The text is checked by today's `RequestText` (`app/actions/requests.ts:26-34`). Unchanged text after trimming saves nothing.
- **Started** — A build has started a step when any of its `build_stage` rows has `attempts > 0`, carried stages included (`machine.ts:105-108`; v1.4's `carriedStages`). A build Plato paused right after it started counts as started.
- **Save** — For a request with no active build, or a _Queued_ or _Paused_ outline build that has started no step: one transaction updates `course_request.text`. The runner reads the text when it runs a build (`runner.ts:527-545`), so the build uses it.
- **Save and rebuild** — For every other _Paused_, _Not built_ or _Queued_ outline build: one transaction updates the text and rebuilds from Key questions as v1.4's rebuild does (new build, nothing carried, the old one cancelled, the new one at the end of the queue). A _Queued_ build is cancelled the same way. It is an AI entry point (v1.1 FR-006). Of the refusals v1.4's rebuild takes from `canStartOver` (`requests.ts:353-364`: only after a gate used all its attempts, never after Key questions declined the request, only while it is the request's latest outcome), only the last stays: a build a later build replaced is never offered the edit. Any _Not built_ outline build is rebuilt (FR-006), and new text is how the learner answers a decline; the `not-built.json` refusal is gone with T001. The dialog says only that saving rebuilds and uses the learner's plan, and names no step (FR-006, wireframes B2).
- **Changed meanwhile** — Inside the transaction the action reads the build again; if its id, state or "started" differs from what the dialog was opened on, it saves nothing and returns the new state, and the dialog shows B6. **Save** never starts a build: when the new state needs a rebuild, it returns that, and only **Save and rebuild** rebuilds.
- **Offered** — **Edit request…** in the build page's ⋯ and on a not-started tile (B1, B4), never while _Building_ or pausing, and not once the outline published: the built manifest lists a course with the request's id (`deps.catalog().published`, as `startOver` checks it, `requests.ts:464-465`). The action checks the same inside its transaction.
- **Shown** — The build page, Today and Library read the text from `course_request` on each render; the build page refreshes on build events (`build-events.tsx:158`), and the action revalidates the three paths.

### No mastery

FR-007. `MasteryMeter`, `MasteryDisclosure` (used only by `syllabus/page.tsx:203-219`), `lib/engine/mastery.ts`, `MASTERY_LABEL` in `labels.ts`, and `SyllabusLesson.mastery` with the `concept_schedule` query that only feeds it (`course.ts:297-305`) are deleted. Scheduling never read them. The checkpoint result already shows none.

### Upgrade

- **Migration `0011`** — As above. A backup from v1.4 restores through it; operator builds in it are dropped.
- **Corrections** — Errors in audits before v1.5 get none (spec Edge Cases). A course with no `corrections.yaml` has none.
- **Old audits** — `errors-*.yaml` without the new fields still validate.

## Complexity Tracking

| Choice | Why | Simpler option rejected |
| --- | --- | --- |
| Corrections in a file of the course | Deleted, backed up and seeded into later builds with the course, and committed by `built.json` like a part | A table: delete's row list, backup and part seeding would each need it |
| A HAST transform after the render memo | One place covers the four surfaces, and corrections change after a lesson is rendered | Rewriting the lesson: FR-002 keeps its text unchanged |

## Release checks

- CI, and an e2e journey: a fixture course where Lesson 3's build publishes a correction to Lesson 1, shown in Read, reread from the Syllabus mark, a look-back and beside an exercise, with the affected exercise out of reviews; a request edited and rebuilt from a paused build; Syllabus with no mastery; an upgrade from a v1.4 database with an operator build and a reserved request.
- One real lesson build with the maintainer's approval, because the review prompt changed and corrections spend plan usage. It passes when the lesson publishes and every correction it publishes cites a source Research kept; finding an error is not required (spec Assumptions). `npm run builder:eval` runs for the `lib/builder/` changes.
- QA's reserved time is in `tasks.md`; it is not cut.

### Release check results (T008)

Run on `main` at `725e688`, whose push CI run passed.

- `npm run lint` and `npm run typecheck`: clean.
- `npm test`: 2285 passed, 2 failed (the two known `/dev/shm` cases of `lib/env.test.ts`, which fail on macOS only).
- `npm run e2e` (built first with `npm run build`): 425 passed, 2 skipped (phone-only tests on the desktop project), 0 failed, desktop and phone projects.
- `npm run builder:eval`: 45 of 45 scenarios passed (scripted model, no plan usage).
- Upgrade: a copy of the maintainer's v1.4 database (6 builds, all `app`) migrated to the v1.5 schema with every build row kept (6 before, 6 after); the real database was backed up first and then migrated by starting the app.

**One real build, with the maintainer's approval** (one request, three builds, because a correction can only come from a lesson build that has an earlier lesson of its module to review). The request was the stored text of the earlier tides request, unchanged (299 characters). Submitted at 15:08:24; the last build finished at 15:33:05 (24 min 41 s). No build paused or ended _Not built_, nothing was retried or restarted, and no build was queued beyond these three.

| Build | Target | State | Time | Model requests | Tokens (input / output / total) |
| --- | --- | --- | --: | --: | --: |
| 7 | outline (2 lessons: `moon-and-daily-tides`, `sun-and-tidal-range`) | done | 2 min 6 s | 8 | 25,689 / 4,878 / 30,567 |
| 8 | lesson `moon-and-daily-tides` | done | 13 min 54 s | 62 | 325,822 / 35,255 / 361,077 |
| 9 | lesson `sun-and-tidal-range` | done | 7 min 46 s | 28 | 238,915 / 20,244 / 259,159 |

- Build 9 ran the editorial review on the second lesson with the first published: its activity log reads "Reviewed the lesson: 1 changes needed", then "Reviewed the lesson: 0 changes needed", "Planned 0 corrections to check" and "Kept 0 corrections". Build 8 had no earlier lesson to review and also kept 0.
- The corrections step ran in both lesson builds, and the review of the second lesson read the published first lesson; the review found no error, so nothing was planned, checked or published. The course has no `corrections.yaml`, and the rule that each published correction cites a source Research kept had no correction to apply to. This run does not show a correction being written or shown on a real course. Finding an error is not required (spec Assumptions), so the check passes by the plan's rule.
- The first lesson was entered by a script to queue the second lesson's build; the script answered the four reviews that were due from an earlier course and part of the lesson, and left the lesson unfinished.

## Open questions

None.
