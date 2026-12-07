# Feature Specification: Plato v1

**Feature Branch:** Unassigned. Implementation baseline is `main` at `e6813eb`.

**Created:** 2026-11-29

**Status:** Implemented v1 baseline

Plato accepts a description of what the learner wants to study. An operator exports the request, prepares a course offline, and publishes it with a release. The learner studies in short sessions that combine new material with practice recalling it. Spaced reviews continue after course completion. The repository’s default catalog starts empty.

## User Scenarios & Testing

### User Story 1 - Request and start a course (Priority: P1)

As a learner, I want to describe what I want to learn in my own words so I can start a course that answers my questions.

**Why this priority** — A learner needs a course shaped around their goal before they can begin learning.

**Independent Test** — Submit a request, publish a checked course for it, and start the first lesson from its course page.

**Acceptance Scenarios**

1. **Given** a learner has described a topic and goal, **when** they submit the request, **then** Today lists it as *Requested* without asking follow-up questions.
2. **Given** an operator has prepared a course for a request, **when** the course passes publication checks and its release is deployed, **then** the pending request is replaced by a *Ready* course. The course page opens on *Syllabus*, and *Answers* lists the key questions.
3. **Given** a course is *Ready*, **when** the learner selects **Start Lesson 1**, **then** the session queues due reviews within the session limits and starts Lesson 1 when enough time remains. The course becomes *In progress* when the lesson starts.

### User Story 2 - Learn a lesson and resume where I stopped (Priority: P1)

As a learner, I want to make a prediction, read a short brief, and recall the key points so I can tell what I understood and practice what I missed.

**Why this priority** — The lesson is where the learner builds understanding and practices recalling it.

**Independent Test** — Use a published course to complete a lesson with an interruption after reading, then resume at Recall and finish without adding a note.

**Acceptance Scenarios**

1. **Given** the learner has completed a lesson in this course, **when** they begin another, **then** Warm up prompts recall from the last completed lesson. Guess first records their predictions, and Read shows the correct answers with the prepared explanations.
2. **Given** the learner stopped after reading, **when** they resume, **then** Recall starts with the brief hidden. After writing what they remember, they compare it with the key points and practice the points they missed.
3. **Given** the learner has finished Recall, **when** they finish the lesson with or without answer notes, **then** the lesson becomes *Completed* and its concepts become eligible for spaced review.

### User Story 3 - Fit learning and reviews into my day (Priority: P1)

As a learner, I want Today to put due reviews and my next activity into a session I have time for so I can keep learning and remember earlier material.

**Why this priority** — A short, ready-to-start session makes spaced practice workable across days and courses.

**Independent Test** — Seed due reviews across two courses and an unfinished lesson, select a session length, and check the preview, review order, continuation, and summary.

**Acceptance Scenarios**

1. **Given** reviews are due across courses and the learner has an eligible course to continue, **when** they start a session with time for both, **then** the most overdue reviews come first, followed by the next activity in the most recently used eligible course.
2. **Given** the remaining session time is too short for the next block of work, **when** the learner finishes their current block, **then** the session shows a summary, and the next session can resume from the saved position.
3. **Given** all courses are complete and reviews are due within the daily budget, **when** the learner starts a review session, **then** they can complete the queued reviews and revisit their mastery in the course syllabus.

### User Story 4 - Check my understanding and finish a course (Priority: P2)

As a learner, I want to practice across a whole module and see which concepts I remember so I know where I stand as I finish the course.

**Why this priority** — Checkpoints bring the lessons together and give course completion a clear meaning.

**Independent Test** — Use a course with one incomplete lesson and an otherwise finished module. Complete the lesson, pause and resume the checkpoint, then verify when the course becomes *Complete*.

**Acceptance Scenarios**

1. **Given** a module has a skipped lesson, **when** the learner completes the other lessons, **then** the checkpoint stays *Locked*. Completing the skipped lesson opens it.
2. **Given** an *Open* checkpoint with saved answers, **when** the learner resumes and answers the remaining exercises, **then** it becomes *Done* regardless of correctness. The mastery summary identifies concepts that have yet to be reviewed on a later day.
3. **Given** every lesson in the course is *Completed*, **when** the last checkpoint becomes *Done*, **then** the course becomes *Complete*.

### User Story 5 - Revisit my answers and course sources (Priority: P3)

As a learner, I want to find my courses, see how each lesson advances my questions, and revisit my notes and the sources behind the course.

**Why this priority** — The learner can build up their own answers and inspect the material behind them over time.

**Independent Test** — Open a course from Library, add, edit, and delete a note in *Answers*, then match a citation from a brief to the entry in *Sources*.

**Acceptance Scenarios**

1. **Given** Library contains courses and pending or unsuccessful requests, **when** the learner opens it, **then** they can see those items and their statuses.
2. **Given** a learner has added notes during a lesson and directly in *Answers*, **when** they revisit *Answers*, **then** each question shows the lessons that advance it and labels only the notes added during a lesson. Editing or deleting a note leaves learning progress intact.
3. **Given** a brief contains a numbered citation, **when** the learner consults *Sources*, **then** the number identifies a dated source listed under its kind.

### Edge Cases

- A request that will not result in a course appears as *Not built* with a one-line reason.
- Warm up is omitted until the learner has completed a lesson in that course. If Recall shows that the learner remembered every key point, its follow-up exercises can cover any of the lesson’s key points.
- A skipped lesson preserves the learner’s place and offers an immediate undo. Today selects a skipped lesson when there is no *Open* checkpoint and the remaining lessons are all *Skipped*.
- With no course to continue and no welcome-back card, Today offers **Start reviews** if due reviews fit under the daily cap. If no reviews fit, Today offers Lesson 1 of the newest *Ready* course, an invitation to request a first course, or a caught-up message, depending on the catalog and progress.
- After an absence of at least two weeks, the daily review cap spreads a backlog across subsequent days. The total days shown up stays intact.
- A correct *Guess* is graded as forgotten for scheduling. A wrong *Sure* requeues the exercise for one retry within the same session. The session can end before the learner reaches that retry.

## Requirements

### Functional Requirements

#### Request and publish a course

- **FR-001** — Plato MUST accept a request through one free-text field asking what the learner wants to learn and why. The description MUST contain 10–2,000 characters after trimming surrounding whitespace. The learner may include prior knowledge, desired depth, available time, and preferred sources. Plato MUST show an inline error for text outside the accepted range and accept valid requests without follow-up questions.
- **FR-002** — Plato MUST show a submitted request as *Requested*. When the linked course ships, the request MUST leave the request lists on Today and in Library, and the new course MUST appear as *Ready*. If the operator records a *Not built* outcome, the request MUST show the supplied one-line reason.
- **FR-003** — Plato MUST let the operator export pending requests for offline authoring. A publishable course MUST contain 3–5 authored key questions, at least one lesson linked to each question, and a scope note stating what it leaves out.
- **FR-004** — The operator MUST be able to record a validated course for publication and ship it through the normal release process. The release checks cover FR-028–FR-032 and reject changes to already published course content. The learner-facing app serves prepared course content and records progress without calling an AI model.

#### Open, learn, and resume a lesson

- **FR-005** — The course page MUST show the title, lesson count, length, and as-of date, and open on *Syllabus*. Its primary action MUST offer **Start Lesson 1**, **Continue Lesson N**, or **Open Checkpoint N** according to progress. This action starts a session for the selected course, with due reviews first, and makes it the course Today continues. Starting or skipping a lesson moves a *Ready* course to *In progress*. A finished course shows a *Complete* badge in place of the primary action.
- **FR-006** — Plato MUST structure a lesson around the following steps. Reading time varies with the length of the brief.

  | Step | Learner experience |
  | --- | --- |
  | **Warm up** | Recall the first three concepts from the last completed lesson in this course, when one exists. Warm up leaves the review schedule intact. |
  | **Guess first** | Answer 2–3 multiple-choice questions before seeing the brief. The screen says it is fine to be wrong, records predictions without marking them, and leaves the answer reveal for Read. |
  | **Read** | Read the brief and see the answers and explanations for the opening guesses. |
  | **Recall** | With the brief hidden, write keywords or fragments from memory. Compare the response with the revealed key points and tick the points recalled. Then answer 2–3 exercises, prioritizing missed points and using other points when needed. |
  | **Add to your answers** | Optionally view earlier notes and add a note for each key question the lesson advances. |

- **FR-007** — A brief MUST show **Why this matters** before the body and render the prepared citations and misconception corrections. The guess reveal MUST show the learner’s choice, the correct answer, and the prepared explanation.
- **FR-008** — When authored simplifications or omissions exist, the brief MUST end with **Beyond this lesson** and show them there. Each authored **Go deeper** link MUST appear under the relevant item with what it adds, its estimated effort, its level, and a recommendation badge when designated.
- **FR-009** — Plato MUST save progress at each lesson step so the learner can stop and continue at the next step. The learner MUST be able to skip an incomplete lesson, undo the skip, or return to the saved position later. Concepts enter spaced review only after that lesson is *Completed*.
- **FR-010** — Plato MUST show **Lesson N complete** and a brief celebration that respects reduced-motion settings. When completing the lesson opens the module checkpoint, the celebration MUST announce the checkpoint. Otherwise it shows the authored hook when a next lesson and a hook exist.

#### Answer and mark practice exercises

- **FR-011** — Practice in Recall, reviews, and checkpoints MUST use prepared exercises from the following formats. Guess first uses the separate prediction and reveal flow in FR-006 and FR-007.

  | Format | Answering and marking |
  | --- | --- |
  | **Multiple choice** | Pick one option. Mark automatically. |
  | **Fill in the blank** | Type a term. Match against accepted answers while ignoring case, spacing, and punctuation. |
  | **Spot the error** | Pick the faulty sentence and then its fix. Both picks must be correct. |
  | **Scenario** | Read a short scenario and pick the outcome or action. Mark automatically. |
  | **Short answer** | Aim for about 25 words or fewer. Compare the response with a sample answer and tick the checklist points it includes. Available in Recall and checkpoints. |

- **FR-012** — Automatically marked exercises MUST use **Sure**, **Not sure**, or **Guess** to submit the answer and confidence in the same action. A correct *Guess* MUST be graded as forgotten. A wrong *Sure* MUST be queued for a retry later in the practice block, at most once per exercise per session.
- **FR-013** — A short-answer checklist MUST contain 2–4 points from the sample answer. Ticking all, some, or none MUST record full, partial, or no recall respectively.
- **FR-014** — Every exercise MUST have a prepared explanation that points to the relevant part of the brief. It opens automatically after a wrong answer, a *Guess*, a *Not sure*, or a short answer, and is available in one click after a correct *Sure* answer.

#### Checkpoints, notes, and course completion

- **FR-015** — Each module MUST end with a checkpoint containing cumulative exercises across its lessons. The checkpoint MUST stay *Locked* until all its lessons are *Completed*, then become *Open*. After the checkpoint exercises, Plato MUST show the score and concept mastery summary.
- **FR-016** — Plato MUST save checkpoint answers across sessions and mark the checkpoint *Done* once every exercise has an answer, regardless of score. A course MUST become *Complete* once all lessons and checkpoints are finished. The course completion screen shows the lesson and checkpoint totals, confirms that reviews continue, and lists the learner’s key questions and note counts.
- **FR-017** — The *Answers* tab MUST show every key question, the lessons that advance it, and the learner’s own notes as sticky notes. Notes from the optional lesson step carry the lesson label. Notes added directly in *Answers* are unlabeled. The learner MUST be able to add, edit, or delete notes at any time. Notes are ungraded and independent of course completion.

#### Today and spaced review

- **FR-018** — The **Your session** card MUST preview the review count and upcoming lesson or checkpoint. Whenever **Start session** is offered, the learner MUST be able to choose a remembered length of 10, 15, 20, or 30 minutes, initially 15 minutes.
- **FR-019** — On lesson completion, Plato MUST set each concept’s initial review due date 1–2 days later. Subsequent reviews MUST be scheduled according to recall. Plato MUST rotate prepared versions, including a recall prompt the learner rates **Forgot**, **Partly**, or **Remembered**, and automatically marked exercises.
- **FR-020** — Session planning MUST use a shared daily budget of 30 first-attempt reviews across all courses. Reviews beyond the budget remain due on later days. After a break of at least two weeks, Today MUST show a welcome-back message when reviews are due or a lesson or checkpoint is available. Today MUST show a cumulative count of days the learner has shown up. Missed days leave that count intact, with no streak to maintain.
- **FR-021** — Plato MUST show concept mastery under each completed lesson in *Syllabus* and in checkpoint summaries. It MUST show *Not yet reviewed* until the concept has been reviewed on a day after its lesson, then show *Strong*, *Good*, or *Shaky*. A first-attempt checkpoint answer counts as a review for the concepts it tests if their lessons were completed on an earlier day.
- **FR-022** — A standard session MUST take due reviews from all courses in most-overdue-first order, subject to the daily cap. When there is a lesson or checkpoint to continue, reviews use up to half the estimated session time. Otherwise they can use the full budget. Today selects the most recently used eligible course. Any *In progress* course is eligible, as is a *Ready* course that was the target of an earlier session. The course’s next activity is its first *Open* checkpoint, then its first *Not started* or *In progress* lesson in syllabus order if there is no open checkpoint. If only skipped lessons remain, the session takes the first one.
- **FR-023** — Plato MUST check the remaining session budget between blocks of work and between checkpoint exercises, so the learner can finish the current block or item. Recall and optional answer notes are one block for budgeting. Leaving early with **×** saves progress and returns to where the session started (Today or the course page), after the course completion screen if the session completed the course. A session that ends because its budget or work runs out, or through a skip, shows what the learner did and what comes next, then returns to where it started. The celebration respects reduced-motion settings. When available, **Reviews only** takes up to six due reviews within the daily cap. **Full lesson** starts or resumes the next available lesson without reviews or a session time limit and ends when that lesson is complete.
- **FR-024** — Below the primary card, Today MUST list *In progress* courses most recent first, *Ready* courses, and requests marked *Requested* or *Not built*.

#### Inspect courses and sources

- **FR-025** — *Syllabus* MUST show the authored scope exclusions and any policy note above the modules. It MUST show lessons in order, with a status for each lesson and checkpoint.
- **FR-026** — *Sources* MUST show the course’s sources grouped by kind and numbered to match the brief citations. Each row displays the source date as a year.
- **FR-027** — Library MUST list all courses and their statuses alongside requests that are *Requested* or *Not built*.

#### Publication quality and topic policies

- **FR-028** — Publication validation MUST check brief body paragraphs and list items for a citation or a *general knowledge*, *uncertain*, or *contested* label. Analogy blocks are exempt from that check. The course MUST include audit evidence for every source cited by each lesson.
- **FR-029** — Publication validation MUST check the prepared exercise answers and require a blind-solve audit for every automatically marked exercise. Short answers MUST include a sample and checklist. Each concept MUST have a Recall exercise, a recall prompt, and an automatically marked review exercise. Every module checkpoint MUST cover each lesson in its module.
- **FR-030** — Publication validation MUST reject reused concept and misconception IDs and require resolved editorial review records covering consistency, policy, and copyright. Quoted blocks are limited to 40 words.
- **FR-031** — The new-course release checks MUST run the content validator and render each brief, exercise, and recall prompt for automated display checks at desktop and phone sizes.
- **FR-032** — The validator MUST require narrow courses to use the one-module, one- or two-lesson mini-course format. Contested courses MUST label disagreement and identify sources from at least two positions. Courses tagged for health, legal, financial, or safety topics, skill theory, or limited research MUST supply a policy note for *Syllabus*.

### Key Entities

- **Course request** — A learner’s description and the course built for it, if any. Statuses are *Requested*, *Published*, and *Not built*.
- **Course and key question** — A course has an as-of date, an ordered syllabus, sources, and 3–5 authored questions. A question links to the lessons that advance it and the learner’s answer notes. Course statuses are *Ready*, *In progress*, and *Complete*.
- **Module, lesson, and concept** — A module groups related lessons and ends in a checkpoint. A lesson has a brief and teaches concepts, each expressed as a one-sentence key point. Lesson statuses are *Not started*, *In progress*, *Completed*, and *Skipped*.
- **Exercise and review** — An exercise is a practice question with a prepared answer and explanation. A review is a scheduled prompt on one concept, selected from prepared variants. The result informs the concept’s next review and displayed mastery.
- **Checkpoint** — A saved set of cumulative exercises for one module with a concept mastery summary. Statuses are *Locked*, *Open*, and *Done*.
- **Answer note** — A learner’s personal addition to one key question, optionally linked to the lesson where it was written.
- **Session** — One sitting on Today or launched from a course, with due reviews, lesson steps, or a checkpoint depending on the session type and available work.

## Success Criteria

### Measurable Outcomes

- **SC-001** — A learner can submit a course request in one free-text interaction. Every published course has 3–5 key questions, each advanced by at least one lesson.
- **SC-002** — A learner who stops after a completed lesson step can resume at the saved position on desktop or phone without redoing completed steps.
- **SC-003** — Today remembers one of four session lengths spanning 10–30 minutes. Starting a **Your session** preview under the same conditions queues the displayed number of reviews and plans the displayed activity, which starts if enough time remains after the review block.
- **SC-004** — A completed lesson’s concepts first come due within 1–2 days. After a break of at least two weeks, a backlog larger than 30 scheduled reviews spans multiple days. Due reviews can still be taken after all courses are complete.
- **SC-005** — A course reaches *Complete* only after 100% of its lessons and checkpoints are finished. A learner can reach completion with zero answer notes.
- **SC-006** — A new course passes the release checks only if structural validation and the required audit evidence pass, and the desktop and phone display checks report no errors. A release check rejects edits to any already published course.

## Assumptions

- V1 serves one self-directed adult learner. It is a desktop-first web experience that also supports the full learning flow on a phone.
- Courses cover text-based knowledge, using formatted text, math notation, code blocks, and simple diagrams. Skill topics are in scope as theory only.
- The operator handles research, authoring, and editorial review offline. A request may remain pending while that work is underway. This repository includes test courses separately from the release catalog.
