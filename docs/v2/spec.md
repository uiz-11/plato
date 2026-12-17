# Feature Specification: Plato v2

**Feature Branch:** Unassigned

**Created:** 2026-12-16

**Status:** Draft

**Baseline:** [Plato v1.6 specification](../v1.6/spec.md)

**Input** — v2 turns Plato from a library of prepared courses into a personal tutor. The learner says what they want to learn, and one tutor works with them as a hired one does: a first meeting that agrees what to teach, lessons given on a page the tutor writes and draws while the learner answers, and work after each lesson that writes a short note and prepares the next one. The tutor remembers the learner from lesson to lesson. This first version is kept small: one tutor, and three steps. How the tutor teaches is written in instructions that can be changed without changing Plato's code. Courses, and everything that builds and plays them, are removed.

## User Scenarios & Testing

### User Story 1 - Meet the tutor (Priority: P1)

As a learner, I want to tell a tutor what I want to learn and agree on what we will cover, so that I can start the same day without filling in a form or waiting for a course to be built.

**Why this priority** — Everything after it depends on what the tutor learns here.

**Independent test** — Start a new subject, change one line of the outline, agree, and see the first lesson begin.

**Acceptance Scenarios**

1. **Given** the learner said what they want to learn, **when** the tutor has asked its questions, **then** it shows a short outline, and the learner can agree or say what to change.
2. **Given** the learner agrees, **when** the meeting ends, **then** the first lesson begins on the same page.

### User Story 2 - Take a lesson (Priority: P1)

As a learner, I want the tutor to explain one thing, ask me, and stop now and then for my questions, so that I can ask without feeling I interrupt.

**Why this priority** — This is what the learner comes for.

**Independent test** — Take one lesson: answer a question, ask one of your own instead of answering, stop the tutor while it writes, and finish.

**Acceptance Scenarios**

1. **Given** a lesson is prepared, **when** the learner opens Plato, **then** one press starts it.
2. **Given** the tutor has explained one thing, **when** it stops for questions, **then** the learner can ask, or say it is clear and the tutor goes on.
3. **Given** the tutor has asked something, **when** the learner asks a question of their own instead, **then** the tutor answers it first.
4. **Given** the lesson's agreed time is up, **when** what the tutor is explaining is finished, **then** it closes the lesson.

### User Story 3 - Come back to a tutor who remembers (Priority: P1)

As a learner, I want the tutor to sort out the lesson and prepare the next one by itself, so that I never have to take notes, plan, or explain again where we were.

**Why this priority** — It is what a chat does not do: it forgets, and leaves the planning to the learner.

**Independent test** — Finish a lesson and close Plato at once. Later, read the note, start the next lesson, and see it begin from the last one.

**Acceptance Scenarios**

1. **Given** the learner closed Plato as soon as the lesson ended, **when** they come back, **then** a short note and the next lesson are there.
2. **Given** something taught earlier is due for review, **when** the next lesson starts, **then** the tutor begins by asking about it.
3. **Given** the learner told the tutor how they like to learn, **when** a later lesson starts, in this subject or another, **then** the tutor still knows it.

### Edge Cases

- The learner leaves during the first meeting: the next time, it goes on from there.
- The learner says nothing in a lesson: it gets no note and no new preparation. Once they leave its page, or 30 minutes after they were last there, it can be started again as it was.
- ChatGPT's usage runs out during a lesson: the page is kept, Plato says that usage ran out, and the lesson waits until usage is back, however long. If it runs out after the lesson, the work left is done the next time the learner opens the subject.
- ChatGPT is not connected or refuses, or the tutor fails for another reason: the page is kept, Plato says which it is, and the learner can try again. Nothing is tried again by itself. The time limit of FR-007 still counts.
- The learner typed something and has not sent it: it is kept on that device, also after a reload, until it is sent or they go to another page of Plato after the lesson has ended. Once the lesson has ended it can be read and copied, not sent. If sending fails, the text stays in the box, and it never shows on the page twice.
- The same lesson is open twice, on two devices or in two tabs: both show the same page as it grows, pressing the same thing on both counts once, and when it ends, it has ended on both.
- The learner comes back before the next lesson is prepared: Plato says the tutor is preparing, and the lesson can be started once it is ready.
- No source can be found for the next lesson: it is prepared without sources and can be started. It has no source numbers, and Plato asks the tutor to say so at its start. Preparing the lesson after it looks again.

## Requirements

### Functional Requirements

#### The first meeting

- **FR-001** — The learner MUST be able to start a new subject by telling the tutor what they want to learn, typed or dictated with the phone's own keyboard. No form is filled in and no course is built first. Plato MUST ask the tutor to find out, one question at a time: why, how far, what they know already, and how long a lesson may be. ChatGPT has to be connected: until it is, Plato opens on Today with the offer to connect, and no subject can be started.
- **FR-002** — Plato MUST show the outline and have the learner's agreement before the first lesson starts. The learner agrees in their own words; when the tutor is not sure they agreed, it asks again. The outline lists the points to teach and what is left out. The learner can ask for a change at any time, then or in a later lesson. The length of a lesson is changed the same way; there is no menu for it.

#### The lesson

- **FR-003** — A lesson is one page. The tutor writes text, with code and mathematical formulas where the subject needs them, draws diagrams and asks on it, piece by piece as each is ready, and what the learner says stays on it in their own words. Plato MUST ask the tutor to write in the language the learner writes in, keeping technical names as they are. Code and formulas show as such, in a sentence or on their own; one too wide for the phone scrolls sideways by itself, and a formula that cannot be drawn shows as the tutor wrote it, without the signs that marked it as a formula. An amount of money such as "$5" is not read as a formula. The tutor MUST NOT be able to change or remove what the learner said.
- **FR-004** — When the tutor asks something, it waits. The learner does everything by writing to the tutor: answer, ask something else, say they don't get it, or say to go on. There is no button for any of these. While the tutor writes, the learner can stop it at once, and what is already on the page stays. They can leave at any time.
- **FR-005** — Plato MUST ask the tutor to stop after each thing it explains and ask whether the learner has questions. The question names what was just explained ("Is it clear why all three teams wrote the same code?"). That stop asks nothing else.
- **FR-006** — Plato MUST tell the tutor how much of the lesson's time is left, and MUST end a lesson that reaches 1.5 times its agreed length, or 30 messages from the learner, so that one lesson cannot go on spending usage. A lesson that begins on the page of a meeting (FR-002, FR-012) is counted from the learner's agreement. Only time the learner is there counts (FR-007). Questions asked after the tutor closed the lesson count towards the same limit. The first message at or past the limit gets the tutor's last turn: the tutor is told to close, the turn is written to the end, and what the learner was typing stays in the box until they leave the page.

#### After the lesson

- **FR-007** — When a lesson ends, Plato MUST have the tutor do two things, whether or not Plato is still open. First it writes the short note with one question to think about, records which points of the outline the learner remembers, partly remembers or forgot, and updates what it knows about the learner. Once that is saved, it prepares the next lesson. Once the tutor has closed the lesson, the learner can still ask, and the lesson ends as soon as they leave its page for another page of Plato. In every other case, also when they close Plato, lock the phone or lose the connection, it ends 30 minutes after they were last there, unless usage ran out (Edge Cases). Until then it waits and goes on from the same place.
  - The learner is there while the lesson's page is in view on one of their devices and they typed, sent, scrolled or pressed something on it in the last 5 minutes. A tab behind another, or a page left alone on the screen, does not count.
  - A point is taught once the tutor has explained all of it. One the lesson ended partway through is not marked or recorded, and the next lesson goes on with it.
  - A point not yet taught is never recorded, and neither is a question the learner did not answer.
  - The whole page is kept and opens from the note. The question to think about is not chased.
  - If the work is interrupted or preparing fails, only what is missing is done later, and nothing is recorded twice. Work cut off by the computer's sleep or a restart goes on by itself once Plato runs again. Work that usage, the ChatGPT connection or another failure stopped waits for the learner (Edge Cases).
- **FR-008** — Plato MUST prepare one lesson ahead at most. Preparing means giving the next points of the outline their facts and sources, and looking for anything the material leaves out or states too strongly. The passages used are kept with the subject: a later lesson uses them first, and looks for more only when they are not enough. The first lesson has none before it, so its material is prepared from the moment the tutor takes the outline as agreed. The lesson starts without waiting, and uses the material once it is there. When the material disagrees with something the tutor already said, Plato MUST ask it to say so and correct it.
- **FR-009** — A statement with a source number MUST lead to a source kept with that subject. What the tutor says without one is its own knowledge, and Plato MUST ask it to say so when the learner asks something the material does not cover, and where experts disagree. On health, law, money or safety, Plato MUST ask the tutor to say in the first meeting that it teaches the subject and does not advise on the learner's own case.

#### What the tutor knows

- **FR-010** — Plato MUST keep, and give the tutor in every lesson, what it knows about the learner and the tutor's own notes on how to teach them. The learner can read and correct both in Settings, apart from the ChatGPT connection. A change counts from the next lesson. The tutor's own update (FR-007) starts from the text the learner last saved, and MUST NOT replace a change they saved meanwhile.
- **FR-011** — How the tutor teaches (its tone, when it stops for questions, how it corrects) MUST be in instructions kept apart from the code, so that changing them needs no other change to Plato. FR-003, FR-004 and FR-006 are kept by Plato itself and hold whatever the instructions say.

#### Getting around

- **FR-012** — Today MUST show every subject with its next lesson and a way to start it, the one last worked on first. A prepared lesson also says what it is about and about how long it takes. A lesson left partway is continued (FR-007). Each subject has its own pages, outline and notes; a lesson in one changes nothing in another, except what the tutor knows about the learner (FR-010). A subject's page shows its outline, with the points already taught marked once that lesson's note is saved, and its notes. A lesson that has ended cannot be started again; its note and whole page stay readable.
  - When every point is taught, the subject stays on Today and can still be started. The tutor then asks what to learn next in it, and adds what the learner agrees to. The lesson then begins on the same page, as after the first meeting. Left before they agree, it goes on from there the next time, as the first meeting does. Until they start it, nothing is prepared.
- **FR-013** — Upgrading to v2 MUST remove the courses, requests and builds made before it, with their answers, notes, progress and reviews. Plato MUST back up its data first, unfinished builds too, and remove nothing if that backup fails. A removal cut off partway is finished the next time Plato starts, and no page shows a removed course meanwhile. The passcode, the ChatGPT connection and the settings stay. That backup is kept for 30 days, as the daily ones are (v1.6 FR-008), also when Plato is upgraded again meanwhile, and the v1.6 program is kept with it, so that going back is possible. Going back is done by hand, by the README's steps.

#### What leaves the computer, and upgrades

- **FR-014** — To teach and to prepare, Plato sends ChatGPT the lesson so far, the subject's outline with what they remembered, the last note, the material, and what Plato knows about the learner with the tutor's notes (FR-010). It MUST NOT send anything else it keeps, such as the notes, pages or answers of another subject. While ChatGPT is used, the lesson's page says so next to the box, with **Manage usage**.
- **FR-015** — An upgrade of Plato MUST NOT cut off the tutor: it waits until the tutor is not writing, no work after a lesson is running, and the learner is not there in a lesson (FR-007).

### Changes to the Baseline

- v1 to v1.5: courses are gone, and with them requests, builds, lessons of fixed steps, exercises, checkpoints, _Answers_, _Sources_ and Library. Signing in, the ChatGPT connection, Settings and Today stay (FR-012, FR-013).
- v1 FR-018: the session length menu on Today is gone; the tutor asks (FR-001).
- v1 FR-019: the review schedule now serves the points the tutor taught, and the tutor asks about them in the lesson (FR-007).
- v1 FR-020: the daily budget of 30 reviews, the welcome-back message and the count of days the learner came are gone; the tutor chooses how many of the points due to ask about.
- v1 FR-032: the policy note of a course on health, law, money or safety, and the label where sources disagree, are now said by the tutor (FR-009).
- v1.1 FR-005: **Using ChatGPT plan** with **Manage usage** shows on the lesson's page only, not next to **Start**, **Continue** and **+** on Today (FR-014). The offer to connect stays (FR-001).
- v1.1 FR-006: Plato sent no progress, notes or answers to ChatGPT; the tutor is now given those of its subject (FR-014). Work can also start by itself, after a lesson (FR-007). The permission check, the choice of model and the plan as the only way to pay stay.
- v1.6 FR-003 and FR-005: what they say of a running build now holds for the work after a lesson (FR-007) and for the tutor (FR-015).
- v1.6: the always-running Plato, the phone app, the backups and light and dark stay. The "Last time" line, the failure reasons of a build and the short scope note (v1.6 FR-009, FR-010, FR-012) go with the courses.

### Key Entities

- **Tutor** — The one who teaches the learner, in every subject. Not a person, and not chosen from a list in this version.
- **Subject** — What the learner asked to learn, with its outline (FR-002), lessons and notes (FR-007). It replaces the course.
- **Point** — One line of the outline; what is marked as taught, recorded and reviewed (FR-007). Teaching a point can take several explanations, each with its stop (FR-005).

## Success Criteria

### Measurable Outcomes

With a scripted tutor that records everything it is given, unless it says otherwise, on the computer and on the phone's layout. Each check that something does not happen is run beside one where it does, with the clock moved by the same time. plan.md lists the cases to run for each line.

- **SC-001** — With ChatGPT not connected, no subject can be started. Once connected, a new subject goes from the first sentence to the first lesson with no form and no build, and nothing is taught or looked for before the outline is agreed. A change asked for, then or in a later lesson, shows in the outline. The first lesson starts at once, also when its material takes 3 minutes.
- **SC-002** — Each piece shows before the next is ready, **Stop** ends the writing within 1 s, and nothing the tutor sends changes what the learner said. Code and formulas show as FR-003 says, also at 320 px. Enter that picks a word in a Chinese keyboard does not send, and on a phone no press in the box zooms the page.
- **SC-003** — Whatever the tutor does, a 10-minute lesson goes on after a message at 14 minutes, and the answer to one at 15 minutes, or to the 30th, is its last. Time the learner is not there does not count.
- **SC-004** — A lesson left for 29 minutes goes on; left for 31, it has ended. However it ended, also with Plato closed or the work after it cut off, it has one note, each answer is recorded once, and one next lesson is prepared, with nothing pressed. With nothing said by the learner, no call is made after it.
- **SC-005** — When usage runs out, ChatGPT is disconnected or the tutor fails, in a lesson and after it, nothing on the page or in the box is lost, Plato says which it is, and no call is made in 5 minutes without the learner. Once it works again, the lesson or the work after it is completed once. With the lesson open twice, a press on both makes one call.
- **SC-006** — What the learner corrects in Settings is given to the tutor from the next lesson, in every subject, and the tutor's own update does not undo it. Nothing from the notes, pages and answers of another subject is sent. A point due for review is given to the tutor at the start of a lesson, and one not due is not. The lesson's page shows **Using ChatGPT plan** with **Manage usage**.
- **SC-007** — Every source number shown opens a source kept with the subject. Preparing looks nothing up when the passages kept are enough. When no source is found, the next lesson is still ready, with no source number.
- **SC-008** — A changed teaching instruction is used in the next lesson with no other file of Plato changed. With a second scripted tutor, which does what its instructions say, instructions to never stop, never close the lesson and rewrite what the learner said do not get past FR-003, FR-004 and FR-006. Everything this spec says Plato asks of the tutor is in what the tutor is given.
- **SC-009** — A copy of v1.6 data with a finished course, a half-built one, a paused build and reviews due is upgraded: no page shows any of them, and what FR-013 keeps is as before. With the backup made to fail, nothing is removed. Killed at each step of the removal and started again, Plato finishes it, and the backup is whole. The README's steps bring back v1.6 with all four, and the paused build can go on. After another upgrade, the backup and the v1.6 program are there at 30 learning days and gone at 31. An upgrade waits as FR-015 says, and is applied within 2 minutes after. With two subjects, a lesson in one leaves the other as it was. With every point taught, nothing is prepared until the learner starts the subject, and the tutor then asks what to learn next.
- **SC-010** — With the real tutor, the learner meets it and takes two lessons at least a day apart, at least one answer dictated on the phone. It is run once, after the maintainer agrees to the usage; a failed line is brought to her, not run again. It passes when:
  - the first piece shows within 5 s of **Send** in at least 90 % of all turns, read from Plato's own records;
  - QA, reading both pages, finds in each lesson at least one stop that names what was just explained, no turn with two questions waiting, and the learner's language throughout;
  - the second lesson starts with something from the first, without being told;
  - the learner says yes to both: they learned it, and they would open it again tomorrow.

## Assumptions

- The tutor runs on the learner's ChatGPT plan, as the course builder does. In the trial a lesson with its note took about an eighth of the usage of building one lesson in v1. Preparing was not part of the trial. Going by what finding sources took in v1, it costs more than the lesson itself, and the two together about a third of building a lesson. It is tried first, before plan.md is settled.
- The learner's ChatGPT plan takes no sound. Dictation is the phone's own, and the tutor asks when a word looks misheard.
- plan.md sets how diagrams are checked and what the tutor is given in each turn.
- Out of scope: Plato's own buttons and pages in Chinese (a later version; the tutor already writes in the learner's language, FR-003), more than one tutor, a regular talk about how the subject goes, speech inside the app, notes that get shorter as points are mastered, looking things up during a lesson, asking for the exact words of an old lesson, deleting a subject, and the tutor opening a new subject when the learner asks for something outside this one.
