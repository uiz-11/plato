# Feature Specification: Plato v1.4

**Feature Branch:** Unassigned

**Created:** 2026-12-11

**Status:** Draft

**Baseline:** [Plato v1.3 specification](../v1.3/spec.md)

**Input** — v1.4 makes a lesson shorter and gives the learner control over their courses. A lesson drops from about 13 to about 11 minutes: the warm-up becomes part of the reviews, writing notes for the key questions moves to the _Answers_ tab, and Recall asks fewer, simpler follow-ups. The learner can also pause a course build, rebuild it from an earlier step or with an edited request, delete a course, and see corrections when a later lesson finds an error in an earlier one. Resolves [#63](https://github.com/uiz-11/plato/issues/63), [#65](https://github.com/uiz-11/plato/issues/65), [#92](https://github.com/uiz-11/plato/issues/92), and items R1–R3 of the [v1.4 learning flow review](research/flow/index.html) as the maintainer decided them (R1 B, R2 C, R3 B; R4 and R5 keep v1.3).

## User Scenarios & Testing

### User Story 1 - A shorter lesson (Priority: P1)

As a learner, I want each lesson to ask me only what helps me remember, so that a 15-minute session holds a lesson with room to spare.

**Why this priority** — After v1.3 a lesson takes about 13 minutes, so a default session holds one lesson and almost nothing else. Warm-ups look the same as reviews, and the lesson asks for typing four times.

**Independent test** — Start Lesson 2 the day after Lesson 1 with one of its concepts due, and go through the lesson with a short answer among the Recall exercises.

**Acceptance Scenarios**

1. **Given** a session is about to start Lesson 2, **when** its reviews run, **then** they include the first three concepts of Lesson 1 once each, due or not, and the lesson has no Warm up step; only the due one's rating changes its schedule.
2. **Given** the learner finishes Recall, **when** the lesson goes on, **then** it shows **Lesson N complete** with no Add to your answers step, and notes can still be added on the _Answers_ tab.
3. **Given** the learner ticked what they recalled, **when** the Recall exercises start, **then** there are at most two.
4. **Given** a Recall exercise is a short answer, **when** the learner submits it, **then** the sample answer shows and they rate their own answer once, with no checklist.

### User Story 2 - Control a course build (Priority: P1)

As a learner, I want to pause a build, rebuild it from an earlier step, or change my request and rebuild, so that one failed step or a request I'd word differently doesn't mean starting over.

**Why this priority** — Today a failed outline build offers only a start-over at the failed step, and the request can't be changed once submitted.

**Independent test** — With a fake builder, pause a running outline build, continue it, then rebuild it from Scope, then edit the request and rebuild.

**Acceptance Scenarios**

1. **Given** a build is running, **when** the learner pauses it, **then** the build page says it pauses after the model call or source fetch now running, and it pauses once that finishes.
2. **Given** an outline build is _Paused_ or _Not built_ after Key questions and Scope passed, **when** the learner chooses to rebuild from Scope, **then** Plato says that Scope and Research will be replaced and that the rebuild uses their plan again, and after they confirm, Key questions is kept and Scope runs again.
3. **Given** a request has no published course, **when** the learner edits its text and rebuilds, **then** Plato says that every step runs again from Key questions and uses their plan again, and after they confirm, the build starts from Key questions with the new text.

### User Story 3 - Delete a course (Priority: P2)

As a learner, I want to delete a course I no longer want, so that my lists show only what I'm learning.

**Why this priority** — Courses and failed requests pile up in Today and Library with no way to remove them.

**Independent test** — Delete a course with progress, notes and due reviews, and a _Not built_ request, then check Today, Library and the next session.

**Acceptance Scenarios**

1. **Given** a course has progress, **when** the learner chooses to delete it, **then** Plato names the course and says its progress, notes, answers and reviews are deleted too and cannot be restored, and nothing is deleted until they confirm.
2. **Given** the learner confirms, **when** deletion finishes, **then** the course is gone from Today, Library and future sessions, and the learner lands on a page they can keep using.
3. **Given** deletion fails, **when** the learner looks at the course, **then** it is still there with an error and a way to try again.

### User Story 4 - See corrections to earlier lessons (Priority: P2)

As a learner, I want to see when a later lesson found an error in an earlier one, so that I don't keep remembering something wrong.

**Why this priority** — Since v1.2, a lesson build can find a factual error in an earlier published lesson, but it only records it in the course audit, where the learner never sees it.

**Independent test** — With a fake builder, build Lesson 3 so that it finds a factual error in Lesson 1, then open Lesson 1, a checkpoint with an exercise the error affects, and the reviews of its concept.

**Acceptance Scenarios**

1. **Given** a lesson build found a factual error in an earlier lesson, **when** the learner opens that lesson's brief, **then** the correction shows next to the passage it corrects, and the original text is still there.
2. **Given** a lesson has a correction, **when** the learner views _Syllabus_, **then** the lesson is marked as corrected, with a way to its correction.
3. **Given** a correction affects an exercise, **when** the learner meets it in a checkpoint, **then** it shows the correction and is not counted, and reviews ask its concept with another version instead.

### Edge Cases

- A lesson saved at Warm up before the upgrade resumes at Guess first. A warm-up answered before the upgrade still shows in a look-back (v1.3 FR-001) as it was.
- A lesson saved in Recall past its second exercise before the upgrade ends Recall there; a short answer saved at its checklist asks for the rating of FR-004 instead.
- A lesson saved at Add to your answers before the upgrade shows **Lesson N complete** when it is next opened; its notes stay on _Answers_.
- A pause requested while a model call is running costs nothing extra: the call finishes and its result is kept (FR-005). Cancelling a pausing build behaves as cancelling a running one (v1.1 FR-010).
- Rebuilding or editing a request while a build of another request runs queues it behind that build (v1.1 FR-008).
- Deleting a course whose build is queued, running or paused cancels that build first, with the v1.1 FR-010 warning that usage already spent still counts.
- A backup taken before a deletion still holds the course; restoring it brings the course back (`npm run db:restore`).
- An operator-reserved request (v1.1 FR-022) cannot be edited, rebuilt or deleted until the operator releases it.
- Unsent warm-up text from before the upgrade is discarded with the Warm up step.
- A correction published while the learner is in the lesson or on an affected exercise shows the next time it opens.
- Errors recorded in the course audit before v1.4 get a correction only from the course's next lesson or checkpoint build (FR-012). A course with every lesson built gets none.

## Requirements

### Functional Requirements

#### A shorter lesson

- **FR-001** — When a session starts a lesson at its first step, and the course has a _Completed_ lesson, the session MUST first ask the first three concepts (all, if it has fewer) of the course's last _Completed_ lesson, skipped lessons not counting, as reviews, each once in the session, also in **Full lesson** (v1 FR-023). A due concept is reviewed as usual (v1 FR-019). A concept not yet due is asked and rated the same way, but its rating MUST NOT change its review schedule or mastery, as Warm up did. Only a lesson that comes after nothing but the session's reviews gets these: not one taken after a checkpoint or another lesson in the same session, and not one in a session started with **Keep going** (v1 FR-023). They are asked even when the daily review cap is reached, and do not count toward it or the reviews' share of the session (v1 FR-020, FR-022); the lesson's time estimate includes them, as it included Warm up. The lesson MUST NOT have a Warm up step.
- **FR-002** — A lesson MUST end after Recall. Add to your answers MUST NOT be a lesson step; the learner adds notes on the _Answers_ tab (v1 FR-017).
- **FR-003** — Recall MUST ask at most two exercises, choosing them as today: missed points first, then other points. A retry after a wrong **Sure** (v1 FR-012) is not one of the two.
- **FR-004** — A short-answer exercise in Recall MUST show the sample answer after the learner submits, then ask them to rate their answer once as right, partly right or not right, which records full, partial or no recall. It MUST NOT show a checklist or ask for confidence. Short answers in checkpoints keep the checklist (v1 FR-013).

#### Build control

- **FR-005** — The learner MUST be able to pause a _Building_ build. If a model call or source fetch is running, the build page MUST say that the build pauses after it, and the build MUST pause once it finishes, keeping its result. A learner's pause is a _Paused_ build with its own reason and **Continue** (v1.1 FR-011). Like any pause, it keeps the build's place in the queue and later builds wait (v1.1 FR-008); the learner can cancel instead. Continuing MUST resume from where the build paused, without repeating finished work. If the awaited call fails, the build handles the failure as it would without the pause (v1.1 FR-013, FR-018) and then pauses if it is still running. A pause requested before a restart is kept. A _Queued_ build cannot be paused; it can be cancelled.
- **FR-006** — Before an outline build publishes, the learner MUST be able to rebuild a _Paused_ or _Not built_ build from any step that has started: the steps before it are kept, and that step and every later step run again, each gate with its three attempts again (v1.1 FR-018). Only started steps are offered. This extends the start-over of v1.1 FR-010 to any started step.
- **FR-007** — While a request has no published course, the learner MUST be able to edit its text, under the rules of v1 FR-001, and rebuild it. Saving the text and rebuilding are one action, confirmed under FR-008: the rebuild starts from Key questions, and an active build of the request is cancelled under v1.1 FR-010 only then. Not confirming leaves the request and its build as they were. A request that never started is edited and saved without building, and spends nothing.
- **FR-008** — Before any rebuild (FR-006, FR-007), Plato MUST say where it starts, which step results it replaces, and that it uses the learner's plan again, and start only after the learner confirms. A rebuild is an AI entry point (v1.1 FR-006).

#### Delete a course

- **FR-009** — Each course built in the app and each request without a course MUST offer **Delete**; courses published by the operator do not. Before deleting, Plato MUST name it and say that its progress, notes, answers, reviews and built content are deleted and cannot be restored, and delete only after the learner confirms.
- **FR-010** — Deleting MUST remove the course or request and everything Plato keeps for it (progress, answers, drafts, notes, review schedules, builds and their logs, and the course's stored content), including a course's request, which does not come back as _Not started_, and cancel its builds first (v1.1 FR-010). The learner's count of days shown up (v1 FR-020) is kept; the course's reviews done today stop counting toward the daily review cap. After deleting, Plato MUST open Library. A session open on the deleted course, such as in another tab, MUST end at its next save without saving anything, and return to Today. A deletion that fails MUST leave the course or request in place, with any builds cancelled before the failure still cancelled, and say so with a way to try again. Answers or drafts that arrive for a deleted course are dropped.

#### Corrections

- **FR-011** — When a lesson or checkpoint build finds a factual error in another built lesson (v1.2 FR-008), it MUST ask the model for a correction of that passage and check the correction against the course's sources as it checks lesson claims (v1.1 Check). A correction that passes MUST be published with the build; one that does not stays in the course audit only. A correction MUST NOT use a model call of its own outside a lesson or checkpoint build.
- **FR-012** — A lesson or checkpoint build MUST also correct errors already in the course audit, under FR-011. A correction applies only to a passage found exactly once in its lesson, and a passage has at most one correction; otherwise the error stays in the audit only. Affected exercises that do not exist are ignored.
- **FR-013** — A lesson's brief MUST show each correction next to the passage it corrects and keep the original text. _Syllabus_ MUST mark a corrected lesson, with a way to its corrections. Later lesson and checkpoint builds MUST receive the corrections with the lessons they correct (v1.2 FR-005).
- **FR-014** — An exercise that a correction names as affected MUST NOT be scored, as an exercise that fails the blind solve (v1.1 Check): not in the checkpoint score, the first review interval or reviews, from the time it is published. In a checkpoint it MUST show the correction and be marked not counted; reviews MUST NOT ask it, and ask its concept with another version when there is one. Answers, scores and schedules recorded before then are not changed.

### Changes to the Baseline

- v1 FR-006: no Warm up step; its concepts join the reviews (FR-001). Add to your answers is no longer a lesson step (FR-002). Recall asks at most two exercises (FR-003).
- v1 FR-011, FR-013: a short answer in Recall is rated once after the sample answer, without a checklist (FR-004).
- v1 FR-023: Recall alone is the last block of a lesson (FR-002).
- v1 FR-024, FR-027: courses and requests can be deleted (FR-009, FR-010).
- v1.1 FR-010, FR-011: the learner can pause a build (FR-005) and rebuild an outline build from any started step (FR-006).
- v1.1 FR-006: rebuilding and editing a request are AI entry points (FR-007, FR-008).
- v1.2 FR-002, FR-008: a built lesson can gain corrections; its original text does not change (FR-011–FR-014).
- v1.3 FR-005: the answer box stays in reviews only. v1.3 FR-010: **Recall now** continues into Recall only. v1.3 FR-013 is replaced by FR-001.

### Key Entities

- **Correction** — A checked fix to a passage of a built lesson, shown next to it, naming the exercises it affects (FR-011–FR-014).

## Success Criteria

### Measurable Outcomes

- **SC-001** — In the flow review's case (Lesson 2 the day after Lesson 1, one of its three concepts missed, one short answer among the Recall exercises), the lesson's estimate is at most 11.5 minutes (13.3 in v1.3), and the lesson asks for typing twice (Recall's write box and the short answer) instead of four times (plus the two Add to your answers notes); the optional review answer box is not counted.
- **SC-002** — Pausing, continuing and rebuilding never repeat a finished model call except in the steps the learner chose to rebuild, and every rebuild is confirmed first.
- **SC-003** — After a course is deleted, no record, file or draft Plato keeps refers to it, and every other course's data is unchanged.
- **SC-004** — Every correction that passes its check shows in its lesson and _Syllabus_, and no exercise it affects is scored or asked in reviews.

## Assumptions

- Guess first keeps two guesses, and no step explains why it is there (R4 A, R5 A).
- The outline cannot change after it publishes (v1.2 FR-002), so rebuilding from a step and editing a request apply only before then; a lesson build keeps **Try again** (v1.2 FR-006) and gains only pause.
- Deleting courses published by the operator (`content/`) is out of scope: none is published today.
- Replacing a lesson the learner has not taken yet is a separate idea for a later release (#92).
- A lesson summary (O2) and "Last time" on resume (O3) wait for a later release.
