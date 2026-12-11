# Implementation Plan: Plato v1.3

**Branch** — `docs/v1.3-plan` | **Date** — 2026-12-10 | **Spec** — [Plato v1.3](spec.md)

**Input** — [Feature specification](spec.md) and [wireframes](wireframes/index.html)

**Baseline** — `main` at `16b1d32`

## Summary

v1.3 changes only the player and _Syllabus_. Looking back is a read-only layer over the player: it reads what the session already stored, sends no events, and is never saved as the learner's place. Warm-ups and typed answers, the only things a look-back needs that are not stored today, go into existing tables, so there is no migration. The rest are local changes: an answer box in reviews and warm-ups, a checkpoint result listed by lesson, a time-up notice and Recall question, Read resuming at its section, a warm-up that skips reviewed concepts, and rereading a completed lesson from _Syllabus_.

## Technical Context

As in [v1.2](../v1.2/plan.md#technical-context). Changes:

- **Storage** — No migration. A new attempt context, `warmup`; typed text inside the existing `attempt.response` JSON; new keys in the existing `draft` table.
- **Builder** — Unchanged. v1.3 has no real build.

## Constitution Check

- Learner data stays in the local database; nothing new reaches a model.
- Looking back and rereading write nothing (FR-002, FR-014).
- The server still owns the session's place; the player keeps its ordered outbox (v1 plan).

## Project Structure

### Documentation (this feature)

```text
docs/v1.3/
├── spec.md          # Learner requirements
├── plan.md          # Design decisions
├── tasks.md         # Implementation and release checks
├── decisions.md     # Decisions made during tasks
├── research/player/ # The v1.2 player walk-through (O1, P1–P5)
└── wireframes/      # Look-back, answer box, checkpoint result, time up, reread
```

### Source Code (repository root)

```text
lib/engine/          Warm-up selection, attempt context, look-back order
lib/dal/             Warm-up and typed-answer writes, the look-back read, checkpoint result
components/plato/player/  Look-back layer, footer, answer box, result list, time-up notice
app/(player)/, app/(shell)/courses/[courseId]/syllabus/  Player page, Syllabus titles
```

**Structure Decision** — Extend the v1 player; no new route, table or service.

## Implementation Details

### Storage

Today a warm-up stores nothing but its place in `lesson_progress.position`, and a review prompt stores `{ kind: "rating", grade }` in `attempt.response`.

- **Warm-ups** — Each warm-up prompt writes one `attempt` row with context `warmup`, its concept and the prompt shown, and no grade. Every reader of `attempt` already filters by context (the daily review count, checkpoint answered set and score, Recall mastery, the session summary), so these rows change no count, schedule or mastery.
- **Typed answers** — The review rating and the warm-up's next event carry the optional typed text, stored in `response` (FR-006). Events without it are accepted as before.
- **Unrevealed text** — A review or warm-up box saves a draft like a short answer (v1 D1), under new `draft` keys, and the server deletes it when the item is answered.

The JSON shapes and draft keys are settled in `decisions.md` before T001's code.

### Look-back

- **What it shows** (FR-001) — The session's finished items, in the order they happened: its reviews, the warm-ups, guesses, Read, Recall notes and ticks, Recall exercises and Answers notes of each lesson it worked on, and the answered exercises of its checkpoint. For the lesson or checkpoint in front of the learner, finished items from earlier sessions come first. A wrong _Sure_ that came back is two items. Each item carries what FR-002 lists, read from `attempt`, `guess_answer`, `lesson_progress` and `answer_note`.
- **How it opens** — The client drains its outbox, then reads the list from the server, so the last answer is in it. The look-back renders over the current unit, which stays mounted, so unsent text, picks and the outbox are untouched (FR-003). It sends no events; closing it is local. A reload or **×** therefore lands on the real place (spec Edge Cases).
- **Screens** — Each item reuses its unit's answered view, read-only: the answered exercise, the rated prompt with its grade as text, Read with revealed guesses. Lines that are out of date by then, such as _You'll see this again later this session_, are left out (A6). The footer gains **Previous** on every screen, and the confidence buttons move into it (A5).
- **Timer** (FR-004) — Active time keeps counting in the client and reaches the server with the next event, as today. Ends stay where `budgetAllows` decides them.
- **Briefs** — A look-back at Read, or **In the brief** from a looked-back exercise, needs a rendered brief. `renderContent` uses no browser APIs, so the brief can travel as HAST with the list; T002 tries this before relying on it and records the result in `decisions.md`.

The walk order of every item kind is settled in `decisions.md` before T002's code.

### Answer box

`RecallPrompt` serves reviews and warm-ups. It gains the box (J1–J5): **Enter** reveals unless an input method is composing (`isComposing`, or `keyCode` 229 for Safari), and **Shift+Enter** adds a line. The #139 rating guard (`RATING_GUARD_MS`) is unchanged.

### Checkpoint result

The result lists the module's exercises from their attempts in every session (FR-007), grouped by `lessonWithExercise`, extended so an exercise testing two lessons goes under the later one. Right and wrong come from the first non-retry attempt, as `checkpointScore` counts them, so the score is unchanged. `MasterySummary` and `masterySummary` go. **Reread** opens the whole-lesson brief sheet from FR-014.

### Time up

- **Notice** (FR-009) — When the session's remaining time reaches 0, the header and footer change (L1). It is client-side; nothing is stored.
- **Recall question** (FR-010) — The server decides, as today: at `read-done` it runs the Read → Recall budget check (`startsBudgetUnit`, `budgetAllows`, with `lessonUnitEstimate` at Recall) on its own active time. When Recall does not fit and the event carries no answer, it keeps the place at Read and replies with that estimate; the client then asks and sends `read-done` again with the answer. It asks whether or not time is already up; only the wording differs (L2). **Recall now** skips that one check, so Recall and Answers run to the end of the lesson, where `afterTarget` ends the session as usual. **Stop for today**, and **×** on the question, send `read-done` with the stop answer, so the next session starts at Recall (spec Edge Cases). A reload before answering is still at Read, so it asks again.
- **No celebration** (FR-011) — `SessionComplete` celebrates only when no lesson was left partial (`sessionWork().lessonsPartial`).

### Resume Read

The Read unit records the last section heading the learner reached, saved through the draft mechanism (mirrored locally, sent on blur and **×**) and cleared by `read-done`. On a resume, `PickingUp` scrolls to it and offers **Read from the start** (L4). Which headings count as sections, and what "reached" means while scrolling back up, are settled in `decisions.md` before T007's code.

### Warm up

`warmupPrompts` takes the session's reviewed concepts and skips them, taking the source lesson's next concepts in their place (FR-013). `warmupOf` and the lesson estimate pass the same set, so the budget counts the prompts that will show. The set comes from the session's `review` attempts.

### Reread

A _Completed_ lesson's title in _Syllabus_ opens `BriefSheet` in a whole-lesson mode: the lesson's title and reading time in place of **In the brief**, scrolled to the top (M1–M4). The checkpoint result's **Reread** uses the same mode. How the Syllabus page gets the rendered brief (with the page or on open) is settled in `decisions.md` before T009's code.

### Upgrade

No migration and no new setting. Sessions in progress at the upgrade keep working: warm-ups and Read sections from before have nothing stored, so they have no look-back and open at the top (spec Edge Cases). Backups already carry `attempt` and `draft`.

## Complexity Tracking

None.

## Release checks

- CI, and an e2e journey through every story: reviews with typed answers, a warm-up, a lesson looked back at from Recall, time up at Read with **Recall now**, a checkpoint answered over two sessions with three wrong, and a reread from _Syllabus_.
- No real build: v1.3 changes no builder code.
- QA's reserved time is in `tasks.md`; it is not cut.

### Success-criteria evidence (T010)

Run on branch `qa/v1.3-t010-journey` with `main` merged in: `npm test` 2093 passed, 2 failed (the two known `/dev/shm` cases of `lib/env.test.ts`, which fail on macOS only); `npm run typecheck` and `npm run lint` clean; `npm run e2e` 312 passed, 3 skipped (phone-only tests on the desktop project), 0 failed, desktop and phone projects. Journey 8 (`e2e/journey-8-v1-3.spec.ts`) goes through six stories in one session and was mutated at the call sites: three changes made it fail (see the PR).

| SC     | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SC-001 | Journey 8 steps "a typed review is stored, and its look-back reads it and writes nothing" and "a finished lesson opens from Syllabus and writes nothing", reading `attempt`, `concept_schedule`, `lesson_progress`, `guess_answer`, `answer_note` and `draft` before and after; also `e2e/look-back.spec.ts`, `e2e/reread.spec.ts` and `e2e/checkpoint-result.spec.ts` (Reread writes nothing).                                                                                                                                                                                                                                                                        |
| SC-002 | `e2e/look-back.spec.ts`: "Back to Recall returns to the same exercise with its unsent pick" and "... with its unsent text"; journey 8 returns to the review it left.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| SC-003 | Journey 8 step "a checkpoint over two sessions lists all six"; `e2e/checkpoint-result.spec.ts`: the result lists both sessions' exercises under their lessons, wrong first, with the learner's answer. `e2e/journey-4-checkpoint.spec.ts` answers a checkpoint on the page and checks the result ("You picked: The AES source code"); journey 8 seeds its checkpoint answers.                                                                                                                                                                                                                                                                                          |
| SC-004 | Journey 8 steps "Read keeps its place across ×" and "time up at Read asks once, and Recall now goes on"; `e2e/time-up.spec.ts`, `e2e/resume-read.spec.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| SC-005 | `e2e/warmup.spec.ts` "the warm-up skips a concept reviewed in the session", through the player: a session that reviewed one of Lesson 1's first three concepts shows exactly the next two prompts. `lib/dal/warmup.test.ts` "holds over 500 generated sessions", seed 20261210: 500 sessions, 223 in which a concept reviewed in the session was among the source lesson's first three (the test requires at least 100), 222 with a shorter warm-up, 1 with none; the expected prompts come from a reference written in the test. Journey 8 step "a warm-up keeps what was typed and changes no schedule" covers the typed text only; it has no review in the session. |

## Open questions

None.
