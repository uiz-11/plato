# Feature Specification: Plato v2.3

**Feature Branch:** Unassigned

**Created:** 2026-12-20

**Status:** Draft

**Baseline:** [Plato v2.2 specification](../v2.2/spec.md), on [v2.1](../v2.1/spec.md) and [v2](../v2/spec.md)

**Input** — The learner can delete a subject, on the computer and in the phone app. v1.4 let them delete a course; v2 replaced courses with subjects and left this out. Plato names the subject and says what goes with it, and deletes only after the learner confirms. What Plato knows about the learner, which they can read and correct in Settings, stays.

## User Scenarios & Testing

### User Story 1 - Delete a subject (Priority: P1)

As a learner, I want to delete a subject I no longer want, such as one I started twice, so that Today shows only what I am learning.

**Why this priority** — It is the whole release.

**Independent test** — With two subjects, delete one that has lessons, notes and a prepared next lesson, then check Today, the other subject and Settings.

**Acceptance Scenarios**

1. **Given** a subject's page, **when** the learner chooses **Delete**, **then** Plato names the subject and says that its outline, lessons, notes and sources are deleted and cannot be brought back.
2. **Given** that question, **when** the learner cancels, **then** nothing changes.
3. **Given** that question, **when** the learner confirms, **then** Today opens without the subject and says it was deleted, naming it, and the other subjects are as before.
4. **Given** a subject is deleted, **when** the learner opens Settings, **then** what Plato knows about them and the tutor's notes are as before.

### Edge Cases

- The tutor is preparing the subject's next lesson, or doing its end-of-lesson work (v2 FR-007), when the learner deletes it: that work stops and is not tried again. A ChatGPT call already sent is cancelled, and anything that still comes back is dropped.
- The subject is open in a lesson or its first meeting on another device or tab: at its next send or reload, that page says the subject was deleted elsewhere (on another device or tab) and opens Today. If the tutor is writing on that page when the subject is deleted, the tutor stops and the page says the same at once, not v2's failure line with **Try again**. Its unsent text there goes with the subject, and nothing it sends is kept.
- The phone app was closed by the phone before the delete: it opens on Today, not on the lesson. Any page of Plato that loads on a device drops the unsent text of every subject that no longer exists, so the text does not stay on the phone.
- Deleting fails, or Plato is stopped, partway: see FR-002.
- The subject is the only one: Today then has no subject, and a new one can be started (v2 FR-001), or ChatGPT connected first if it is not.
- The daily backups made before the deletion still hold the subject for their 30 days (v1.6 FR-008), and so do the copies kept before an upgrade. Restoring one brings it back.

## Requirements

### Functional Requirements

- **FR-001** — Each subject's page MUST offer **Delete**, on the computer and in the phone app. Plato deletes only after the learner confirms a question that names the subject and says what goes and that it cannot be brought back.
  - While deleting, Plato shows that it is deleting, and a second press does nothing.
  - Afterwards Today opens and says which subject was deleted, once: a reload or another page clears it. After two deletions in a row, it names the last.
- **FR-002** — Deleting MUST remove the subject and everything Plato keeps only for it: its outline and points with their review schedule (v2 Changes to the Baseline, v1 FR-019), the first meeting, every lesson's page and note, the learner's answers and unsent text, its material and sources, and its prepared or unfinished work.
  - It first stops that subject's work in progress (v2 FR-007, FR-008), so no usage is spent on it afterwards.
  - It keeps what Plato knows about the learner and the tutor's notes (v2 FR-010), the ChatGPT connection, and every other subject.
  - The database rows go first, all together or not at all; a failure there leaves the subject whole, and Plato says so with a way to try again. The subject's files go next; if Plato is stopped before they are gone, the next start removes them.
- **FR-003** — Plato's new words MUST exist in English and Chinese and follow v2.1 FR-005. The wireframes hold the list.

### Changes to the Baseline

- v2 FR-012: a subject's page gains **Delete** (FR-001).

## Success Criteria

### Measurable Outcomes

Tests use made-up data with three subjects: one with two lessons, notes, sources and a prepared next lesson; one in its first meeting; one untouched. ChatGPT is a fake that records every call.

- **SC-001** — After the first subject is deleted, a search of the database's rows and of the data folder's files for values planted in it (its title, an answer, a source address, six digits found nowhere else) finds none outside what Plato knows about the learner, the tutor's notes, the daily backups and the copies kept before an upgrade, and a copy planted in the untouched subject is still found. A daily backup made just before the deletion still holds the subject (Edge Cases). Both learner texts (what Plato knows about the learner and the tutor's notes) carry the deleted subject's title on purpose; they and the other two subjects are unchanged, byte for byte, and Today lists those two in the same order as before (v2 FR-012).
- **SC-002** — In the same run, the fake records that a call for the subject was due, the subject is deleted while its next lesson is being prepared, and within 5 minutes no further call is made for it while a call for another subject is still made. A call held open when **Delete** is confirmed is cancelled, and an answer sent after that changes nothing.
- **SC-003** — Cancelling the question changes nothing. With the database step made to fail through a test hook, off in the real app, the subject is whole afterwards and Plato offers to try again; trying again deletes it. With Plato killed after the database step and after each file removed, the next start leaves none of the subject's files, and SC-001 passes.
- **SC-004** — With the subject open in a lesson in a second tab, in its first meeting in a third, and in a lesson in the phone app, each with unsent text: after deleting it, a send or a reload on each page says it was deleted elsewhere and opens Today, the unsent text is no longer stored on that device, and the sent text is stored nowhere. A fourth tab where the tutor is writing (the fake holds its answer open) says it was deleted elsewhere within 5 seconds of the delete, shows no failure line and no **Try again**, and opens Today. In a second run the phone app, with unsent text in a lesson, is killed before the delete and opened after it: it opens Today, and within 5 seconds no unsent text of the subject is stored on the phone; the unsent text of another subject, typed the same way, is still there.
- **SC-005** — On the computer and in the phone app, **Delete** is on each subject's page, the question names the subject, a second press while deleting starts nothing more, Today then names the deleted subject and no longer does after a reload, and the new words pass v2.1 SC-006's check in both languages.

## Assumptions

- The learner deletes their own subjects only; there is no undo, apart from restoring a backup.
- Out of scope: archiving or hiding a subject, deleting a single lesson or note, and deleting what Plato knows about the learner (Settings already lets them change it).
