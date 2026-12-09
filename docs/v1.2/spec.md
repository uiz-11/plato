# Feature Specification: Plato v1.2

**Feature Branch:** Unassigned

**Created:** 2026-12-07

**Status:** Draft

**Baseline:** [Plato v1.1 specification](../v1.1/spec.md)

**Input** — In-app builds publish the course outline first, then build each lesson when the learner needs it. The learner starts sooner, spends no plan usage on lessons they never reach, and a failed lesson costs only that lesson. Resolves [#70](https://github.com/uiz-11/plato/issues/70).

## User Scenarios & Testing

### User Story 1 - Start learning from an outline (Priority: P1)

As a learner, I want to see my course outline and start Lesson 1 soon after I submit a request, without waiting for the rest of the course.

**Why this priority** — A whole-course build makes the learner wait for every lesson and spends plan usage on lessons they may never open.

**Independent test** — With a test connection and known build results, submit a request for a two-module course. Verify that the outline opens, Lesson 1 becomes openable, and no other lesson is built.

**Acceptance Scenarios**

1. **Given** a connected learner submits a request, **when** the outline build passes, **then** the course is _Ready_ and its *Syllabus*, *Answers* and *Sources* show the key questions, modules, lessons and sources. Each lesson shows its build status.
2. **Given** the outline has published, **when** Lesson 1 finishes building, **then** **Start Lesson 1** opens it. No other lesson is built.
3. **Given** the learner starts Lesson 1, **when** they stop using the course, **then** no plan usage is spent beyond Lesson 2, plus its module's checkpoint if Lesson 1 is the module's only lesson.

### User Story 2 - Build the next lesson when I need it (Priority: P1)

As a learner, I want the next lesson to be ready when I get to it, and to build any lesson I choose.

**Why this priority** — Building on demand only saves usage if the learner does not wait at every lesson.

**Independent test** — Start Lesson 1 of a partial course, then verify which lessons build, in what order, and what Today and the course page offer while a lesson is building.

**Acceptance Scenarios**

1. **Given** the learner starts Lesson N, **when** Lesson N+1 is _Planned_, **then** Plato queues its build.
2. **Given** a lesson is _Planned_, **when** the learner selects **Build lesson** in *Syllabus*, **then** Plato queues its build behind any queued or running build.
3. **Given** the next activity in a course is a lesson that is not built, **when** the learner starts a session, **then** the session takes due reviews first, then picks what to learn again within the remaining session budget (v1 FR-023): if the lesson is built by then, the session goes on to it; otherwise it shows the lesson's build status.

### User Story 3 - Retry one failed lesson (Priority: P1)

As a learner, I want a failed lesson to leave the rest of my course usable, and to retry only that lesson.

**Why this priority** — In a whole-course build, a late failure discards all the usage spent on the course.

**Independent test** — Fail the Write gate of Lesson 2 on all three attempts. Verify the outline and Lesson 1 stay usable, then retry Lesson 2 and finish it.

**Acceptance Scenarios**

1. **Given** a lesson build ends _Not built_, **when** the learner opens the course, **then** the lesson shows a one-line reason and **Try again**. Built lessons, reviews and progress are unchanged.
2. **Given** the learner selects **Try again**, **when** Plato says the retry uses plan usage again and the learner confirms, **then** only that lesson is rebuilt.

### Edge Cases

- If the outline build fails, the request ends _Not built_ as in v1.1, and no course appears.
- A partial course that is backed up, restored or carried across an upgrade can still build its remaining lessons (FR-009). Partial courses stay unfinished for weeks, so this case is common.
- Courses published before v1.2 and operator-built courses are complete when published and show no build status.

## Requirements

### Functional Requirements

#### Outline and lesson builds

- **FR-001** — An in-app build MUST split into an outline build and lesson builds. The outline build runs Key questions, Scope and Research under the v1.1 gates and publishes the course outline. A lesson build runs Write, Check and Publish for one lesson. A checkpoint build does the same for one module checkpoint.
- **FR-002** — Publishing the outline MUST make the course _Ready_ and queue the build of Lesson 1. Each lesson or checkpoint build adds it to the published course. The outline and built lessons and checkpoints MUST NOT change after publication. Publishing the outline counts as publication for v1.1 FR-022, so the remaining lessons are built only in the app.
- **FR-003** — Starting Lesson N MUST queue the build of Lesson N+1 in syllabus order if it is _Planned_. Plato MUST queue a module's checkpoint once the learner has started the module's last lesson and every lesson in the module is built, whichever happens last. A checkpoint whose build the learner cancelled is queued again only from *Syllabus*. The learner MUST be able to build from *Syllabus* any _Planned_ lesson, and any _Planned_ checkpoint whose module's lessons are all built. These builds spend plan usage without a further prompt. If ChatGPT is disconnected, the connection is not eligible, or plan usage has reached a limit, Plato MUST NOT queue them or show an error: built lessons stay usable, and the course shows the connection action needed. Unbuilt lessons and checkpoints show their build status (FR-011) without actions that start a build, and if Today's next activity is not built, Today shows the connection action needed.
- **FR-004** — Lesson and checkpoint builds MUST follow the v1.1 queue, pause and recovery rules (v1.1 FR-008, FR-011–FR-013), except that a request MAY have queued builds for several lessons and checkpoints. Plato still runs one in-app build at a time, and each lesson or checkpoint has at most one active build. Lesson builds start only after the outline publishes.
- **FR-005** — A lesson build MUST send the model the outline, that lesson's sources, the concepts of earlier lessons it builds on, and the text of earlier built lessons in the same module. A checkpoint build MUST send the outline and its module's built lessons. Both MUST exclude learner progress, notes and answers.
- **FR-006** — Each lesson MUST pass the v1.1 gates on its own. A lesson that ends _Not built_ (v1.1 FR-018) MUST NOT affect the outline or other lessons. **Try again** MUST say that the retry uses plan usage again, then rebuild only that lesson with fresh attempts once the learner confirms.
- **FR-007** — Cancelling a lesson or checkpoint build (v1.1 FR-010) MUST cancel only that build and return it to _Planned_, or to its previous _Not built_ reason. Cancelling the outline build behaves as in v1.1.
- **FR-008** — Editorial review MUST run in each lesson and checkpoint build, over the new lesson or checkpoint together with the other built lessons of its module. Issues across lessons, such as inconsistent terms or repeated content, are Check findings: fixes change only the new lesson or checkpoint, and findings still open on the third attempt are kept in the course audit as in v1.1 FR-017. A factual error found in another built lesson MUST be recorded in the course audit at once, naming the lesson and passage, without spending fix attempts. The new lesson MUST NOT repeat the error.
- **FR-009** — Plato MUST keep a partial course's outline and the source text Research kept until every lesson and checkpoint is built. The backup and restore scripts (`npm run db:backup`, `npm run db:restore`) MUST include them, and a partial course MUST be able to build its remaining lessons after a restore or an upgrade. Queued lesson and checkpoint builds MUST survive an upgrade; only a running build must finish or be cancelled first (v1.1 D12).
- **FR-010** — A partial course MUST be a valid published course. Each published lesson and checkpoint, and the partial course that contains it, MUST pass the publication checks.

#### Learning with a partial course

- **FR-011** — *Syllabus* MUST show each unbuilt lesson and checkpoint as _Planned_, _Queued_, _Building_, _Paused_ or _Not built_, with the matching action. The course page's primary action and Today's next activity MUST show the build status in place of starting anything not built.
- **FR-012** — Session planning MUST skip unbuilt lessons and checkpoints. Reviews, mastery and completion count only built content. A course becomes _Complete_ only when every lesson and checkpoint is built and finished. After a session's reviews, session planning MUST pick the next activity again within the remaining session budget, so a lesson built during the reviews is taken in the same session.
- **FR-013** — *Answers* MUST list every key question and the lessons that advance it, including unbuilt lessons. *Sources* MUST list the outline's sources.

#### Scope

- **FR-014** — The operator's `course:build` MUST keep building whole courses and publishing through the v1 PR workflow. Courses published before v1.2 are unchanged.

### Changes to the Baseline

- v1.1 FR-006: queuing Lesson N+1 and a checkpoint (FR-003) becomes an AI entry point started by a learner action.
- v1.1 FR-008: a request can have several queued builds, one per lesson or checkpoint (FR-004).
- v1.1 FR-010: cancelling applies to one lesson or checkpoint build (FR-007).
- v1.1 FR-017: editorial review runs per lesson and checkpoint instead of per course, and factual errors in other lessons are recorded without fix attempts (FR-008).
- v1.1 FR-020: the outline publishes a _Ready_ partial course; lessons publish into it (FR-002, FR-010).
- v1.1 FR-022: publishing the outline counts as publication, so a partial course cannot be exported (FR-002).
- v1 session planning skips unbuilt content and picks the next activity again after reviews; completion counts only built content (FR-012).

### Key Entities

- **Course outline** — The parts of a course that every lesson depends on: key questions, scope note and policy notes, modules, lessons and their concepts, and sources.
- **Partial course** — A published course with at least one unbuilt lesson or checkpoint.
- **Build** — A v1.1 build now targets an outline, one lesson, or one checkpoint.
- **Build status** — _Planned_ (in the outline, not queued or built), _Queued_, _Building_, _Paused_, _Not built_ or built, shown for each lesson and checkpoint of a partial course. It is separate from the v1 lesson statuses (_Not started_, _In progress_, _Completed_, _Skipped_).

## Success Criteria

### Measurable Outcomes

- **SC-001** — For the tides request, the time from submitting it to opening Lesson 1 is at most 9 min 15 s, half the 18 min 30 s whole-course tides build in the [v1.1 release record](../v1.1/plan.md#release-record-t014).
- **SC-002** — A learner who completes only Lesson 1 spends plan usage on at most the outline and two lessons, plus one checkpoint if Lesson 1 is the only lesson of its module.
- **SC-003** — A lesson that ends _Not built_ leaves the outline, every built lesson, and the learner's progress and reviews unchanged. Retrying it spends no plan usage on other lessons.
- **SC-004** — Each time a lesson or checkpoint publishes, it and its partial course pass the v1 publication checks.

## Assumptions

- Scope already assigns every concept to one lesson, so the outline fixes concept IDs and key-question coverage before any lesson is written.
- Corrections to published lessons are planned for v1.3 ([#92](https://github.com/uiz-11/plato/issues/92)). Until then, factual errors found in other lessons stay in the course audit (FR-008).
- Learner-controlled pausing, rewinding and editing of a build ([#63](https://github.com/uiz-11/plato/issues/63)) are outside this release. Automatic pauses follow v1.1 FR-011.
- The v1.2 implementation plan measures how much space the kept Research source text takes (FR-009).
- Sending the module's other built lessons to each lesson build (FR-005, FR-008) trades plan usage for consistency, as the maintainer chose. Later lessons in a long module use more plan usage.
