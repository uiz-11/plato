# Feature Specification: Plato v1.5

**Feature Branch:** Unassigned

**Created:** 2026-12-11

**Status:** Draft

**Baseline:** [Plato v1.4 specification](../v1.4/spec.md)

**Input** — v1.5 fixes mistakes after a lesson is published and gives the learner one more way to steer a build. When a later lesson or checkpoint build finds a factual error in an earlier lesson, Plato adds a correction next to the wrong passage instead of only noting it in the course audit. The learner can edit a request's text before its course publishes and rebuild it from the start. Plato stops showing concept mastery, because it cannot tell how well the learner really knows a concept. The command-line operator build is retired, so courses are built only in the app. Resolves [#92](https://github.com/uiz-11/plato/issues/92), the rest of [#63](https://github.com/uiz-11/plato/issues/63), and [#29](https://github.com/uiz-11/plato/issues/29) by removing the indicator.

## User Scenarios & Testing

### User Story 1 - See corrections to earlier lessons (Priority: P1)

As a learner, I want a lesson I already took to show where it was wrong, so that I don't keep remembering the mistake.

**Why this priority** — Lessons are built one at a time, so a later build can find a factual error in an earlier lesson. Today the error is only written in the course audit, which the learner never sees.

**Independent test** — With a fake builder, build Lesson 3 so that it finds an error in a passage of Lesson 1, then open Lesson 1, Syllabus and the next review.

**Acceptance Scenarios**

1. **Given** the Lesson 3 build finds a factual error in Lesson 1, **when** Lesson 3 publishes, **then** Lesson 1 shows the correction next to the wrong passage, and the passage itself is unchanged.
2. **Given** Lesson 1 is _Completed_ and has a correction, **when** the learner opens Syllabus, **then** Lesson 1 is marked as corrected, and the mark opens it at the correction.
3. **Given** the correction affects a review exercise of Lesson 1, **when** reviews are planned, **then** that exercise is no longer asked, and the concept is reviewed with its other versions.
4. **Given** the correction cannot be backed by a source, **when** Lesson 3 publishes, **then** Lesson 1 shows nothing new and the error stays in the course audit, as in v1.4.

### User Story 2 - Edit a request and rebuild it (Priority: P1)

As a learner, I want to change what I asked for after seeing where the build went, so that I don't have to delete the request and type it again.

**Why this priority** — v1.4 lets the learner rebuild from a step, but always with the text they first typed. A request that was too broad or unclear can only be cancelled.

**Independent test** — With a fake builder, pause an outline build after Scope, edit the request's text and confirm the rebuild, then check every step ran again with the new text.

**Acceptance Scenarios**

1. **Given** an outline build is _Not built_, or _Paused_ after one of its steps started, **when** the learner edits the request's text and saves, **then** Plato says saving rebuilds the build and uses their plan again. Nothing changes until they confirm.
2. **Given** the learner confirms, **when** the rebuild runs, **then** every step runs again with the new text, and the request shows the new text everywhere.
3. **Given** the learner declines, **when** they look at the request, **then** its text and its build are as before.
4. **Given** a request is _Not started_, or its build starts from Key questions and has started no step yet (_Queued_, or paused while queued), **when** the learner edits its text, **then** the new text is saved and the request keeps its place, with nothing rebuilt.

### User Story 3 - No mastery indicator (Priority: P2)

As a learner, I want Plato to stop rating how well I know each concept, so that I'm not misled by a number that doesn't match what I know.

**Why this priority** — The maintainer decided mastery should not be a visible concept: it is worked out from the review schedule and cannot accurately show what a learner knows.

**Independent test** — Open Syllabus for a course with completed lessons and reviewed concepts, and check no mastery shows, then check the next review dates are as before.

**Acceptance Scenarios**

1. **Given** a course has completed lessons, **when** the learner opens Syllabus, **then** each completed lesson shows its status and no mastery: no levels, dots or **Mastery** section.
2. **Given** a concept is due for review, **when** the learner reviews it, **then** its next review date is the same as in v1.4.

### User Story 4 - Build courses only in the app (Priority: P3)

As the maintainer, I want one way to build a course, so that the product has no second path to keep working.

**Why this priority** — Since v1.1 every course can be built in the app. The command-line operator build and its reservations are kept working but no longer used.

**Independent test** — Upgrade a database with operator builds and a request reserved by the operator, then open the courses and build the request in the app.

**Acceptance Scenarios**

1. **Given** the learner has courses before the upgrade, **when** they open them, **then** each opens with its progress, as before.
2. **Given** a request was reserved by the operator before the upgrade, **when** the learner opens it, **then** it is _Not started_ and can be built in the app.

### Edge Cases

- A correction found while the learner is partway through the corrected lesson shows the next time the passage is shown.
- Editing while the build is _Building_ is not offered; the learner pauses it first (v1.4 FR-005).
- Deleting a course deletes its corrections with the rest of its content (v1.4 FR-009).
- Upgrade: errors already in a course audit before v1.5 stay there and get no correction, as the maintainer decided; correcting them would spend plan usage on every course.

## Requirements

### Functional Requirements

#### Corrections

- **FR-001** — When a lesson or checkpoint build finds a factual error in a built lesson (v1.2 FR-008), it MUST ask the model for a correction: the wrong passage, what is right, its source, and the exercises of that lesson the error affects. The source is one the course's Research kept, so it can be checked against the stored text.
  - Term inconsistencies and repeated content are still fixed in the new lesson only (v1.2 FR-008).
  - A correction MUST pass the claims evidence check against its source (v1.1 FR-017), once, in the Check that found it. A correction that fails, cites no kept source, or whose passage is not found exactly once in that lesson, is not published and stays in the course audit as today. A failed correction never makes Check run again.
  - A passage gets at most one correction, ever. A later report on a passage that already has one goes to the course audit.
  - A build publishes at most 3 corrections; further ones go to the course audit.
  - A correction never stops the new lesson or checkpoint from publishing.
  - Corrections spend no extra build: they are part of the build that finds the error.
- **FR-002** — A correction MUST publish with the build that found it.
  - It shows next to the passage it corrects, wherever the lesson's text shows: in the lesson, when rereading (v1.3 FR-014), in a look-back (v1.3 FR-001) and in the lesson text beside an exercise. The passage itself is not changed.
  - Its source is cited as the lesson's citations are, from the course's Sources.
  - Syllabus MUST mark a _Completed_ lesson that has corrections, and opening it from that mark goes to the first correction. Other lessons show their corrections when the learner reaches the passage.
- **FR-003** — Each exercise a correction affects, of any kind, MUST be shown with the correction where it is shown, never scored, and no longer used as a review version, as an exercise that failed the blind solve is (v1.1 FR-017). A short answer, which has no blind solve, is handled the same way: the learner still writes and submits it and sees the sample answer, but is not asked to rate it.
  - It applies from the correction on. Answers and review dates recorded before stay.
  - Only the corrected lesson's own exercises can be affected. Checkpoints already built are not corrected; later ones are built with the corrections (FR-004).
  - A concept whose review versions are all affected is reviewed with its recall prompts only.
- **FR-004** — Later lesson and checkpoint builds MUST be given the corrections of the lessons they are given (v1.2 FR-005), so they do not repeat the error.

#### Edit a request

- **FR-005** — The learner MUST be able to edit the text of a request whose outline has not published, while no build of it is running (_Building_ or pausing). The edited text follows the same rules as when the request was first sent (v1 FR-001: 10–2,000 characters after trimming).
- **FR-006** — Saving changed text MUST:
  - for a _Not started_ request, or an outline build that starts from Key questions and has started no step yet (_Queued_, or _Paused_ while queued): save it. The build, if any, keeps its place and status, and uses the new text when it runs.
  - for every other _Paused_, _Not built_ or _Queued_ outline build, that is, one with a step already started, or one queued by **Rebuild from a step…** from Scope or Research (v1.4 FR-005, FR-006): rebuild from Key questions with the new text. Saving and rebuilding are one step: Plato says saving rebuilds the build and uses the learner's plan again, and does both only after the learner confirms. Unlike v1.4 FR-007, it does not name the step the rebuild starts from. Declining leaves the text and the build as they were.

  Unchanged text saves nothing and rebuilds nothing. If the build changed between opening the edit and saving or confirming, nothing is saved and Plato says why. The new text shows wherever the request's text shows: the build page, Today and Library.

#### Mastery

- **FR-007** — Plato MUST NOT show concept mastery anywhere. Syllabus shows no mastery under a completed lesson. Review scheduling is unchanged (v1 FR-019).

#### Retire the operator build

- **FR-008** — Courses MUST be built only in the app. The command-line build, export, publish and not-built commands and the operator's reservations are removed.
  - No course is published by the operator today (`content/` is empty), so no course changes. Unfinished operator builds are dropped.
  - A request reserved by the operator at the upgrade is released: it shows as _Not started_ and can be built in the app.

### Changes to the Baseline

- v1 FR-021: no mastery in Syllabus or anywhere else (FR-007). v1 FR-015's mastery summary already left the checkpoint result in v1.3 (v1.3 FR-007).
- v1.1 User Story 4, FR-017 (the operator part of the table), FR-021, FR-022: removed (FR-008).
- v1.1 FR-017: exercises affected by a correction are handled as blind-solve failures (FR-003).
- v1.2 FR-002: a published lesson can gain corrections; its text still does not change (FR-002).
- v1.2 FR-008: a factual error in another built lesson gets a correction when it can be backed by a source; otherwise it is recorded as before (FR-001).
- v1.4 FR-006, FR-007: an outline build can also be rebuilt from Key questions with edited text; its confirmation names no step (FR-006).
- v1.4: the edge case on requests the operator holds is removed (FR-008).

### Key Entities

- **Correction** — A note published on an earlier lesson, next to the passage it corrects, saying what is right and citing its source (FR-001, FR-002).

## Success Criteria

### Measurable Outcomes

- **SC-001** — With a fake builder whose Lesson 3 build reports, about a _Completed_ Lesson 1, one backed error (twice), one whose evidence check fails, one citing a source Research did not keep, one whose passage is found 0 times and one found twice:
  - exactly one correction publishes. It shows next to its passage in the lesson, when rereading, in a look-back and in the lesson text beside an exercise, and the Syllabus mark on Lesson 1 opens at it. Lesson 1's text is byte for byte unchanged;
  - the other four errors are in the course audit, and none of them added a Check attempt;
  - the affected exercises, one multiple choice and one short answer, are in no review planned over the next 60 days of a simulated clock and count toward no score; the short answer in Recall asks for no rating; the concept is still reviewed;
  - a later Lesson 4 build reporting the same passage adds no correction, a build reporting 5 backed errors publishes 3, and a checkpoint build reporting a backed error publishes it the same way;
  - the next lesson and checkpoint builds' requests to the model contain the correction.
- **SC-002** — Counted by the fake builder's model calls, for every state in FR-006:
  - a _Not started_ request, a _Queued_ build from Key questions (also one continued after a pause while queued, or rebuilt from Key questions) and one paused while queued, none having started a step, save without a confirmation and make 0 calls; the build's first call after it runs receives the new text;
  - a _Paused_ build after a step started, a _Not built_ one, and _Queued_ ones from **Continue** after a step started and from **Rebuild from a step…** from Scope or Research make no call until confirmed; after confirming, every step's calls receive the new text and none the old one; declining makes 0 calls and leaves the stored text unchanged;
  - unchanged text saves nothing; 9 and 2,001 characters after trimming are refused, 10 and 2,000 saved; a build that starts or is cancelled between opening the edit and confirming saves nothing; a _Building_ or pausing build offers no edit;
  - after saving, the build page, Today and Library show the new text.
- **SC-003** — On a fixture with completed lessons, reviewed concepts and a done checkpoint, Syllabus, the checkpoint result, the lesson pages, Today and Library show no mastery meter and none of the labels Not yet reviewed, Shaky, Good or Strong, and every concept's next review date equals v1.4's for the same answers.
- **SC-004** — After upgrading a fixture database with two courses, operator builds and one reserved request: both courses open with unchanged progress; the request is _Not started_, shows no operator label on Today or Library, and is built in the app with a fake builder; the `course:build`, `course:publish`, `course:not-built` and `requests:export` commands are gone and `/api/pipeline/*` answers 404.

## Assumptions

- A request cannot be edited after its outline publishes: the outline cannot change then (v1.2 FR-002).
- Checking corrections spends some of the learner's plan usage within lesson and checkpoint builds. The release check runs one real lesson build, with the maintainer's approval. It passes when the lesson publishes and every correction it publishes cites a source Research kept; finding an error is not required.
- Out of scope: a lesson summary, "Last time" on resume, and failure reasons in plain words.
