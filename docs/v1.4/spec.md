# Feature Specification: Plato v1.4

**Feature Branch:** Unassigned

**Created:** 2026-12-11

**Status:** Draft

**Baseline:** [Plato v1.3 specification](../v1.3/spec.md)

**Input** — v1.4 makes a lesson shorter and gives the learner more control over their courses. A lesson drops from about 13 to about 11 minutes: the warm-up becomes part of the reviews, notes move to the _Answers_ tab, and Recall asks fewer, simpler follow-ups. The learner can also pause one course build or all builds, rebuild a build from an earlier step, and delete a course. Resolves [#63](https://github.com/uiz-11/plato/issues/63), [#65](https://github.com/uiz-11/plato/issues/65), and items R1–R3 of the [v1.4 learning flow review](research/flow/index.html) as the maintainer decided them (R1 B, R2 C, R3 B; R4 and R5 keep v1.3).

## User Scenarios & Testing

### User Story 1 - A shorter lesson (Priority: P1)

As a learner, I want each lesson to ask me only what helps me remember, so that a 15-minute session holds a lesson with room to spare.

**Why this priority** — After v1.3 a lesson takes about 13 minutes, so a default session holds one lesson and almost nothing else. Warm-ups look the same as reviews, and the lesson asks for typing four times.

**Independent test** — Start Lesson 2 the day after Lesson 1 with one of its concepts due, and go through the lesson with a short answer among the Recall exercises.

**Acceptance Scenarios**

1. **Given** a session is about to start Lesson 2, **when** its reviews run, **then** they ask the first three concepts of Lesson 1 once each, whether due for review or not, and the lesson has no Warm up step. Only the due concept's rating changes when it comes back.
2. **Given** the learner finishes Recall, **when** the lesson goes on, **then** it shows **Lesson N complete** with no Add to your answers step. Notes can still be added on the _Answers_ tab.
3. **Given** the learner ticked what they recalled, **when** the Recall exercises start, **then** there are at most two.
4. **Given** a Recall exercise asks for a short answer, **when** the learner submits it, **then** Plato shows the sample answer and the learner rates their own answer once. There is no checklist of points to tick.

### User Story 2 - Control course builds (Priority: P1)

As a learner, I want to pause one build or all builds, and rebuild a build from an earlier step, so that one paused or failed build doesn't hold up the rest or mean starting over.

**Why this priority** — Today a failed outline build offers only a start-over at the failed step, and a paused build holds up every build behind it.

**Independent test** — With a fake builder and two requests, pause the running build, see the other start, continue the first, pause and resume all builds, then rebuild from Scope.

**Acceptance Scenarios**

1. **Given** a build is running, **when** the learner pauses it, **then** the build page says it pauses after the model call or source fetch now running, and it pauses once that finishes.
2. **Given** another request's build is queued, **when** the learner pauses the running build, **then** the queued build starts once the pause takes effect. When the learner continues the paused build, it joins the end of the queue.
3. **Given** one build is running and another is queued, **when** the learner pauses all builds, **then** the running build pauses after the model call or source fetch now running, and no build starts until they resume. On resume, builds run again in the same order.
4. **Given** an outline build is _Paused_ or _Not built_ after Key questions and Scope passed, **when** the learner chooses to rebuild from Scope, **then** Plato says the rebuild starts at Scope and uses their plan again. After they confirm, Key questions is kept and Scope runs again.

### User Story 3 - Delete a course (Priority: P2)

As a learner, I want to delete a course I no longer want, so that my lists show only what I'm learning.

**Why this priority** — Courses and failed requests pile up in Today and Library with no way to remove them.

**Independent test** — Delete a course with progress, notes and due reviews, and a _Not built_ request, then check Today, Library and the next session.

**Acceptance Scenarios**

1. **Given** a course has progress, **when** the learner chooses to delete it, **then** Plato names the course and says its progress, notes, answers and reviews are deleted too and cannot be restored. Nothing is deleted until they confirm.
2. **Given** the learner confirms, **when** deletion finishes, **then** the course is gone from Today, Library and future sessions, and Library opens.
3. **Given** deletion fails, **when** the learner looks at the course, **then** it is still there with an error and a way to try again.

### Edge Cases

- A lesson saved at Warm up before the upgrade resumes at Guess first. A warm-up answered before the upgrade still shows in a look-back (v1.3 FR-001) as it was.
- A lesson saved in Recall past its second exercise before the upgrade ends Recall there. A short answer saved at its checklist asks for the rating of FR-004 instead.
- A lesson saved at Add to your answers before the upgrade shows **Lesson N complete** when it is next opened. Its notes stay on _Answers_.
- Unsent warm-up text from before the upgrade is discarded with the Warm up step.
- A pause requested while a model call runs costs nothing extra: the call finishes and its result is kept (FR-005). Cancelling a pausing build works as cancelling a running one (v1.1 FR-010).
- A rebuild requested while a build of another request runs waits behind it in the queue (v1.1 FR-008).
- Deleting a course whose build is queued, running or paused cancels that build first, with the v1.1 FR-010 warning that usage already spent still counts.
- A backup taken before a deletion still holds the course. Restoring it brings the course back (`npm run db:restore`).
- A request the operator holds (v1.1 FR-022) cannot be rebuilt or deleted until the operator releases it.

## Requirements

### Functional Requirements

#### A shorter lesson

- **FR-001** — The Warm up step MUST be removed. Instead, the session's reviews ask concepts from the previous lesson:
  - When: a session's first lesson gets them, if it starts from its beginning and only reviews (or nothing) came before it.
  - Not when the learner has just studied. These lessons get none:
    - a lesson after a checkpoint or another lesson in the same session;
    - a lesson that resumes partway through;
    - any lesson in a session started with **Keep going** (v1 FR-023).
  - Which concepts: the first three concepts (all, if fewer) of the course's last _Completed_ lesson. Skipped lessons do not count. Each is asked once in the session, also in **Full lesson** (v1 FR-023).
  - Scoring: a concept due for review is reviewed as usual (v1 FR-019). A concept not yet due is asked and rated the same way, but its rating MUST NOT change its review schedule or mastery, as Warm up did.
  - Time: they are asked even when the daily review cap is reached. They do not count toward the cap or the reviews' share of the session (v1 FR-020, FR-022). The lesson's time estimate includes them, as it included Warm up.
- **FR-002** — A lesson MUST end after Recall. Add to your answers is no longer a lesson step. The learner adds notes on the _Answers_ tab (v1 FR-017).
- **FR-003** — Recall MUST ask at most two exercises. It chooses them as today: missed points first, then other points. A retry after a wrong **Sure** (v1 FR-012) does not count toward the two.
- **FR-004** — For a short answer in Recall, Plato MUST show, after the learner submits, what they wrote, the sample answer and where it is in the brief. It shows no explanation (v1 FR-014). The learner then rates their answer once: right, partly right or not right. This records full, partial or no recall. There is no checklist and no confidence question. Short answers in checkpoints keep the checklist (v1 FR-013).

#### Build control

- **FR-005** — The learner MUST be able to pause a _Building_ build, or a build paused because all builds are paused (FR-010). That one takes the learner's reason at once and leaves the queue.
  - If a model call or source fetch is running, the build page says the build pauses after it. The build pauses once it finishes, and its result is kept. If none is running, such as while waiting to retry, it pauses at once.
  - If that call fails, the build handles the failure as usual (v1.1 FR-013, FR-018), then pauses if it is still running.
  - The paused build is _Paused_ with its own reason and **Continue** (v1.1 FR-011). It leaves the queue, so the next build of another request starts. Later builds of the same request, such as the course's other lessons, wait until it ends or is cancelled. It is still the request's one active build (v1.1 FR-008). The learner can cancel or rebuild it instead.
  - **Continue** puts the build back at the end of the queue, in the order the learner continues builds. If no other build is running or can run first, it starts at once. It resumes where it paused, without repeating finished work.
  - A pause requested before a restart is kept.
  - A _Queued_ build cannot be paused; it can be cancelled.
- **FR-006** — Before an outline build publishes, the learner MUST be able to rebuild a _Paused_ or _Not built_ build from Key questions, Scope or Research, whichever has started. The steps before it are kept. That step and every later step run again, each gate with its three attempts (v1.1 FR-018). This extends the start-over of v1.1 FR-010 to these steps.
- **FR-007** — Before a rebuild, Plato MUST say where it starts and that it uses the learner's plan again. It starts only after the learner confirms. A rebuild is an AI entry point (v1.1 FR-006).

#### Delete a course

- **FR-008** — Every course built in the app and every request without a course MUST offer **Delete**. Courses published by the operator do not. Before deleting, Plato MUST name the course or request and say that its progress, notes, answers, reviews and built content are deleted and cannot be restored. It deletes only after the learner confirms.
- **FR-009** — Deleting MUST:
  - cancel the course's builds first (v1.1 FR-010);
  - remove the course or request and everything Plato keeps for it: progress, answers, drafts, notes, review schedules, builds and their logs, the course's stored content, and the course's request, which does not come back as _Not started_;
  - keep the learner's count of days shown up (v1 FR-020), and stop counting the course's reviews done today toward the daily review cap;
  - open Library afterwards.

  A session open on the deleted course, such as in another tab, ends at its next save without saving anything and returns to Today. Answers or drafts that arrive later for the deleted course are dropped. If deletion fails, the course or request stays, builds cancelled before the failure stay cancelled, and Plato says so with a way to try again.

#### Pause all builds

- **FR-010** — The learner MUST be able to pause all builds and resume them.
  - While paused, no build starts. The running build pauses after its current model call or source fetch (FR-005). It becomes _Paused_ with the reason that all builds are paused and keeps the front of the queue.
  - Queued builds stay _Queued_, in order. New builds, rebuilds and builds the learner paused and continues join the end.
  - Resuming all builds continues every paused build, as **Continue** does for each (FR-005, v1.1 FR-011). This includes the pauses whose **Continue** repeats an interrupted call or uses another account's usage (v1.1 FR-013). The build it stopped continues first. Builds the learner paused rejoin the end in their earlier queue order.
- **FR-011** — Pausing all builds MUST work with the other pauses:
  - The learner can still pause, cancel or rebuild the build it stopped (FR-005).
  - A pause Plato makes still holds up the queue (v1.1 FR-008). If its cause remains at a resume, it pauses again with the same reason.
  - If the running call fails or Plato pauses the build, the usual rules apply first (v1.1 FR-013, FR-018).
- **FR-012** — While all builds are paused, the app's navigation and the page of each queued or running build MUST say so. Other places show the build's own status. The pause is kept after a restart.

### Changes to the Baseline

- v1 FR-006: no Warm up step; its concepts join the reviews (FR-001). Add to your answers is no longer a lesson step (FR-002). Recall asks at most two exercises (FR-003).
- v1 FR-011, FR-013: a short answer in Recall is rated once after the sample answer, without a checklist (FR-004).
- v1 FR-014: a short answer in Recall opens no explanation (FR-004).
- v1 FR-023: Recall alone is the last block of a lesson (FR-002).
- v1 FR-024, FR-027: courses and requests can be deleted (FR-008, FR-009).
- v1.1 FR-010, FR-011: the learner can pause a build (FR-005) and rebuild an outline build from Key questions, Scope or Research (FR-006).
- v1.1 FR-008: a build the learner paused leaves the queue instead of holding it up (FR-005). The learner can pause all builds (FR-010). A pause Plato makes itself still holds up the queue (FR-011).
- v1.1 FR-006: a rebuild is an AI entry point (FR-007).
- v1.3 FR-005: the answer box stays in reviews only. v1.3 FR-010: **Recall now** continues into Recall only. v1.3 FR-013 is replaced by FR-001.

### Key Entities

None new: v1.4 adds no build status. A learner's pause is a _Paused_ build with its own reason (FR-005). Pausing all builds is a switch for the whole app, not a build status. The build it stops is _Paused_ with its own reason (FR-010).

## Success Criteria

### Measurable Outcomes

- **SC-001** — In the flow review's case (Lesson 2 the day after Lesson 1, one of its three concepts missed, one short answer among the Recall exercises), the lesson's estimate is at most 11.5 minutes (13.3 in v1.3). The lesson asks for typing twice (Recall's write box and the short answer) instead of four times (plus the two Add to your answers notes). The optional review answer box is not counted.
- **SC-002** — Pausing one or all builds, continuing, resuming and rebuilding never repeat a finished model call except in the steps the learner chose to rebuild, and every rebuild is confirmed first. Counted by the fake builder's model calls, with two requests: within 5 s after a learner's pause takes effect, the other build makes its next call; while all builds are paused, no call starts in 60 s; within 5 s after a resume, the build at the front makes its next call.
- **SC-003** — After a course is deleted, no record, file or draft Plato keeps refers to it, and every other course's data is unchanged.

## Assumptions

- Guess first keeps two guesses, and no step explains why it is there (R4 A, R5 A).
- The outline cannot change after it publishes (v1.2 FR-002), so rebuilding from a step applies only before then. A lesson build keeps **Try again** (v1.2 FR-006) and gains only pause.
- Deleting courses published by the operator (`content/`) is out of scope: none is published today.
- Planned for v1.5: corrections to earlier lessons found by later lesson builds ([#92](https://github.com/uiz-11/plato/issues/92) and v1.2 FR-008); editing a request's text and rebuilding it; retiring the operator build (v1.1 User Story 4); a lesson summary (O2) and "Last time" on resume (O3).
