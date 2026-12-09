# Feature Specification: Plato v1.3

**Feature Branch:** Unassigned

**Created:** 2026-12-10

**Status:** Draft

**Baseline:** [Plato v1.2 specification](../v1.2/spec.md)

**Input** — v1.3 improves the player. The learner can go back and look at anything they have already done in a session, and can type an answer before seeing it in reviews and warm-ups. It also fixes four rough spots from the v1.3 player walk-through: a repeated warm-up, a checkpoint result that does not say what went wrong, time running out without warning, and resuming Read at the top. Resolves [#31](https://github.com/uiz-11/plato/issues/31), widened by the maintainer to cover every item in a session and rereading completed lessons, and items O1, P1, P3, P4 and P5 of the [v1.3 player walk-through](research/player/index.html). Screens are in the [v1.3 wireframes](wireframes/index.html).

## User Scenarios & Testing

### User Story 1 - Look back at what I've done (Priority: P1)

As a learner, I want to go back to an earlier question or step and look at it, so that moving on never means losing it.

**Why this priority** — Today the player only moves forward. A learner who wants to check an earlier answer cannot, which makes every **Next** feel final.

**Independent test** — In one session, answer two reviews, then in a lesson reach exercise 2 of Recall with text typed. Go back through every earlier item and step, then return. Verify that each looks as it did when it was answered, that nothing is submitted or graded again, and that the learner returns to the same place with the typed text.

**Acceptance Scenarios**

1. **Given** the learner is at Recall, **when** they open Read from the steps row, **then** Read shows the brief and their revealed guesses, and **Back to Recall** returns them to the same Recall phase, exercise and typed text.
2. **Given** the learner is on review 3 of 3, **when** they go back to review 2, **then** it shows their answer and grade, with no way to change either.
3. **Given** the learner is on checkpoint exercise 4, including after resuming the checkpoint in a new session, **when** they go back to exercise 2, **then** it shows their answer, confidence and feedback, read-only.
4. **Given** a lesson was completed in an earlier session, **when** the learner selects **Reread** on it in _Syllabus_, **then** its brief opens to read, and nothing about the lesson changes.

### User Story 2 - Try before I see the answer (Priority: P1)

As a learner, I want to type my answer before I reveal it in a review or warm-up, so that my self-rating is honest.

**Why this priority** — Reviews and warm-ups go straight from the prompt to **Show answer**. Nothing makes the learner commit first, so it is easy to peek and rate "Partly".

**Independent test** — In a review with a recall prompt and in a warm-up, type an answer and reveal; in another review, reveal with the box empty. Verify that the typed answer shows next to the prepared answer, that the empty one reveals as today, and that grading works the same in both.

**Acceptance Scenarios**

1. **Given** a review shows a recall prompt, **when** the learner types an answer and selects **Show answer**, **then** their answer shows next to the prepared answer, and they rate themselves as before.
2. **Given** the box is empty, **when** the learner selects **Show answer**, **then** the answer reveals as in v1.2.
3. **Given** a warm-up prompt, **when** the learner types an answer and reveals it, **then** their answer shows next to the prepared answer, and the warm-up still leaves the review schedule intact.

### User Story 3 - See what I got wrong in a checkpoint (Priority: P2)

As a learner, I want the checkpoint result to tell me which questions I missed and which lesson to reread, so that I know what to work on.

**Why this priority** — The result says "3 of 6 right" without saying which, and lists every concept as _Not yet reviewed_, so the page reads as if nothing was recorded.

**Independent test** — Finish a checkpoint with three wrong answers. Verify that the result lists all six by lesson, shows what the learner answered for the three wrong ones, opens each as it was answered, offers **Reread** for the lessons with a miss, and says the missed concepts come back in reviews.

**Acceptance Scenarios**

1. **Given** the learner answers the last checkpoint exercise, **when** the result shows, **then** it lists every exercise under the lesson it tests, marked right or wrong, with the learner's answer under each wrong one.
2. **Given** a lesson has a wrong exercise, **when** the learner selects **Reread**, **then** that lesson's brief opens without leaving the session.
3. **Given** the result shows, **when** the learner selects an exercise, **then** it opens as it was answered, with its explanation (FR-002).

### User Story 4 - End and resume a session without losing my place (Priority: P2)

As a learner, I want to know when time is up, choose whether to finish Recall now, and come back to Read where I stopped.

**Why this priority** — Time runs out with only a grey "0 min left", and the session can end between Read and Recall, so Recall happens another day after the reading has faded. Back in Read, the page says "Picking up where you stopped" but opens at the top.

**Independent test** — Run a session that reaches 0 min during Read, then leave a later Read halfway with **×** and come back.

**Acceptance Scenarios**

1. **Given** the session reaches 0 min during a step, **when** the learner looks at the step, **then** it says the session ends after this step.
2. **Given** time is up, **when** the learner finishes Read, **then** Plato asks once whether to do Recall now or stop for today.
3. **Given** time ran out before the lesson finished, **when** the session's end screen shows, **then** it has no celebration.
4. **Given** the learner left Read halfway, **when** they resume, **then** Read opens at the section they last reached, with a way back to the top.

### User Story 5 - No repeated question at the start of a lesson (Priority: P3)

As a learner, I want a warm-up not to ask what I was just reviewed on.

**Why this priority** — Reviews and warm-ups both draw on the last completed lesson, so the same question can come twice in a row. The second time is a repeat, not retrieval.

**Independent test** — Seed a session whose reviews include a concept that the next lesson's Warm up would ask. Verify that Warm up skips it.

**Acceptance Scenarios**

1. **Given** a concept was reviewed earlier in the session, **when** the next lesson's Warm up starts, **then** it does not ask that concept and takes another concept from the same lesson when there is one.

### Edge Cases

- Looking back while the session time runs out: the session ends at the next point where it would end today (v1 FR-023), after the learner returns.
- Leaving with **×** or reloading while looking back returns the learner to their real place, as after **×** today (v1 D3). The look-back is not saved as their place. Unsent typed text is kept as today (v1 D1).
- Leaving with **×** on the Recall question (FR-010) counts as **Stop for today**. Reloading on it asks again, since nothing was chosen.
- Two tabs on one session: one tab looking back does not block the other. **Back to …** opens the session's current place, which may have moved on in the other tab.
- A step the learner never did, such as a skipped lesson's steps or a Warm up omitted for Lesson 1, has nothing to look back at.
- Read left halfway before this release has no saved section and opens at the top.
- Double tap after **Show answer** still cannot grade (v1.2 patch, [#139](https://github.com/uiz-11/plato/issues/139)); the answer box does not change this.

## Requirements

### Functional Requirements

#### Look back

- **FR-001** — The player MUST let the learner go back from the current item to any earlier item of the session: a review, a warm-up, a guess, a lesson step, a Recall exercise or a checkpoint exercise. The finished steps of the current lesson and the answered exercises of the current checkpoint are included even if they were done in an earlier session. Items not reached yet MUST NOT open.
- **FR-002** — Looking back MUST be read-only. It shows the item as the learner finished it: their answer, typed text, confidence, grade and feedback, and for Read the brief with the revealed guesses. It MUST NOT submit, grade, reschedule or record anything, and MUST NOT change the review schedule or mastery.
- **FR-003** — From any look-back, one action MUST return the learner to their place: the same item, phase and unsent typed text. The look-back MUST NOT be saved as the learner's place.
- **FR-004** — The session timer MUST keep running while looking back. The session ends only at the points where it ends today (v1 FR-023).

#### Answer before revealing

- **FR-005** — Each review recall prompt and each warm-up MUST offer an optional answer box before **Show answer**. **Show answer** MUST work with the box empty.
- **FR-006** — After the reveal, the learner's typed answer MUST show next to the prepared answer. It MUST NOT be marked or change the grade; the learner rates the review themselves as in v1 FR-019. The typed answer MUST be kept with the review or warm-up so that a look-back shows it (FR-002). An item answered with the box empty, or before this release, shows no typed answer.

#### Checkpoint result

- **FR-007** — The checkpoint result MUST list every exercise under the lesson it tests (the later lesson when it tests two), marked right or wrong, with the learner's answer under each wrong one. Selecting an exercise MUST open its look-back (FR-002). The concept mastery summary leaves this page; mastery stays in _Syllabus_.
- **FR-008** — Each lesson with a wrong exercise MUST offer **Reread**, which opens its brief without leaving the session. When any exercise is wrong, the result MUST say that the missed concepts come back in reviews.

#### Time up and resuming

- **FR-009** — When the session reaches 0 min, the player MUST say that the session ends after the current block or item (v1 FR-023).
- **FR-010** — When time is up at the end of Read, Plato MUST ask once whether to do Recall now, with Recall's estimated time. **Recall now** continues into Recall and Add to your answers beyond the session budget, and the lesson ends as usual. **Stop for today** ends the session as today.
- **FR-011** — The end screen of a session whose time ran out before its lesson finished MUST NOT show a celebration (v1 FR-023).
- **FR-012** — Plato MUST save the last section of the brief the learner reached in Read. Resuming Read MUST open at that section, with a way back to the top.

#### Warm up

- **FR-013** — Warm up MUST skip a concept reviewed earlier in the same session, and take the next concept of the same lesson in its place when one is left. If none is left, Warm up has fewer prompts, or none.

#### Reread a completed lesson

- **FR-014** — _Syllabus_ MUST offer **Reread** on each _Completed_ lesson, which opens its brief to read. Rereading MUST NOT change the lesson's status, progress, reviews or mastery.

### Changes to the Baseline

- v1 FR-006: Warm up and reviews get an optional answer box (FR-005); Warm up skips concepts reviewed earlier in the session (FR-013).
- v1 FR-009: Read also saves the section reached (FR-012).
- v1 FR-015, FR-021: the checkpoint result lists each exercise by lesson in place of the concept mastery summary (FR-007, FR-008).
- v1 FR-023: a notice at 0 min (FR-009); at the end of Read the learner can choose to finish Recall beyond the budget (FR-010); no celebration when time cuts a lesson off (FR-011).
- v1 FR-025: _Syllabus_ offers **Reread** on completed lessons (FR-014).
- New: looking back in the player (FR-001–FR-004).

### Key Entities

- **Look-back** — A read-only view of an item the learner has already finished in the session, or in the current lesson or checkpoint (FR-001). It is not a place in the session and is not saved.
- **Typed answer** — The optional text a learner enters before **Show answer** in a review or warm-up. It is shown, never marked.

## Success Criteria

### Measurable Outcomes

- **SC-001** — From any item in a session, the learner can open every earlier item of the session, and every finished step and checkpoint exercise of the current lesson or checkpoint. Looking back changes no answer, grade, review date or mastery.
- **SC-002** — After any look-back, the learner returns to the same item and phase with their unsent text intact.
- **SC-003** — A typed answer never changes a grade, a review date or mastery; an empty box reveals the answer as in v1.2.
- **SC-004** — Every checkpoint result lists each wrong exercise under its lesson with the learner's answer.
- **SC-005** — A session whose time runs out at the end of Read moves Recall to the next session only after the learner chooses **Stop for today** or leaves.
- **SC-006** — A learner who left Read halfway resumes at the section they last reached.
- **SC-007** — No session asks the same concept as a review and then as a warm-up.
- **SC-008** — Every _Completed_ lesson's brief can be reread from _Syllabus_ without changing any progress, review date or mastery.

## Assumptions

- Looking back covers the current session, including a lesson finished earlier in it, and the current lesson or checkpoint (FR-001). A lesson completed in an earlier session is reread from _Syllabus_ (FR-014), without its earlier answers.
- In a checkpoint, looking back can show an earlier exercise's feedback while the learner is on a later one. That feedback was already on screen when they answered, so the release accepts it.
- Which warm-ups were asked, and typed answers, are not stored today. The v1.3 plan adds them; warm-ups done before the upgrade cannot be looked back at.
- A lesson summary (O2), "Last time" on resume (O3), reading mode (#32), build controls (#63), deleting courses (#65) and corrections (#92) are planned for v1.4.
