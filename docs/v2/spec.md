# Feature Specification: Plato v2

**Feature Branch:** Unassigned

**Created:** 2026-12-16

**Status:** Draft

**Baseline:** [Plato v1.6 specification](../v1.6/spec.md)

**Input** — v2 turns Plato from a library of prepared courses into a personal tutor. The learner says what they want to learn, and one teacher works with them as a hired tutor does: a first meeting that agrees what to teach, lessons given on a page the teacher writes and draws while the learner answers, and work after each lesson that writes a short note and prepares the next one. The teacher remembers the learner from lesson to lesson. This first version is kept small: one teacher, and three steps. How the teacher teaches is written in instructions that can be changed without changing Plato's code. Courses, and everything that builds and plays them, are removed.

## User Scenarios & Testing

### User Story 1 - Meet the teacher (Priority: P1)

As a learner, I want to tell a teacher what I want to learn and agree on what we will cover, so that I can start the same day without filling in a form or waiting for a course to be built.

**Why this priority** — Everything after it depends on what the teacher learns here.

**Independent test** — Start a new subject, answer the teacher's questions, change one line of the outline, agree, and see the first lesson begin.

**Acceptance Scenarios**

1. **Given** the learner starts a new subject, **when** they say what they want to learn, **then** the teacher asks the rest one question at a time: why, how far, what they know already, and how long a lesson may be.
2. **Given** the teacher knows enough, **when** it shows a short outline of what it will teach and what it leaves out, **then** the learner can agree, or say what to change and see the outline change.
3. **Given** the learner agrees, **when** the meeting ends, **then** the first lesson begins on the same page.

### User Story 2 - Take a lesson (Priority: P1)

As a learner, I want the teacher to explain one thing, ask me, and stop now and then for my questions, so that I can ask without feeling I interrupt.

**Why this priority** — This is what the learner comes for.

**Independent test** — Take one lesson: answer a question, ask one of your own instead of answering, say you don't get it, stop the teacher while it writes, and finish.

**Acceptance Scenarios**

1. **Given** a lesson is prepared, **when** the learner opens Plato, **then** it says what today's lesson is about and about how long it takes, and one press starts it.
2. **Given** the teacher has finished explaining one thing, **when** it stops for questions, **then** the learner can ask, or say it is clear and the teacher goes on.
3. **Given** the teacher has asked the learner something, **when** the learner asks a question of their own instead, **then** the teacher answers it first, and nothing is recorded against the learner for the question they left.
4. **Given** the teacher is writing, **when** the learner stops it, **then** it stops at once, and what is already on the page stays.
5. **Given** the lesson's time is up, **when** what it is explaining is finished, **then** the teacher closes the lesson.

### User Story 3 - Come back to a teacher who remembers (Priority: P1)

As a learner, I want the teacher to sort out the lesson and prepare the next one by itself, so that I never have to take notes, plan, or explain again where we were.

**Why this priority** — It is what a chat does not do: it forgets, and leaves the planning to the learner.

**Independent test** — Finish a lesson and close Plato at once. Later, read the note, start the next lesson, and see it begin from the last one.

**Acceptance Scenarios**

1. **Given** a lesson has ended, **when** the learner opens it later, **then** they see a short note in place of the long page, with what they said themselves one press away.
2. **Given** the learner closed Plato as soon as the lesson ended, **when** they come back, **then** the note and the next lesson are there.
3. **Given** something taught earlier is due for review, **when** the next lesson starts, **then** the teacher begins by asking about it.
4. **Given** the learner told the teacher how they like to learn, **when** a later lesson starts, in this subject or another, **then** the teacher still knows it.

### Edge Cases

- The learner leaves during the first meeting: the next time, it goes on from there.
- The learner leaves a lesson, loses the connection or locks the phone: for 30 minutes the lesson waits and goes on from the same place. After that it counts as ended (FR-007).
- A lesson in which the learner said nothing gets no note and no new preparation. Once they leave its page, or 30 minutes after they were last there, it can be started again as it was.
- ChatGPT's usage runs out during a lesson: what is on the page and what the learner said are kept, Plato says that usage ran out, and the lesson waits for the learner until usage is back, however long. If it runs out after the lesson, the work left to do is done the next time the learner opens the subject.
- ChatGPT is not connected or refuses, or the teacher fails for another reason: what is on the page is kept, Plato says which it is, and the learner can try again. Nothing is tried again by itself. The 30 minutes of FR-007 still count.
- What the learner typed but has not sent is kept on that device, also after a reload, until it is sent or the learner goes to another page of Plato after the lesson has ended. Once the lesson has ended it can be read and copied, not sent, also when the phone loads the page again by itself. If sending fails, the text stays in the box, and it never shows on the page twice.
- The same lesson is open twice, on the phone and the computer or in two tabs: both show the same page as it grows, and what is sent from one shows on the other. Pressing the same thing on both counts once. When the lesson ends, however it ends, it has ended on both.
- The learner comes back before the next lesson is prepared: Plato says the teacher is preparing, and the lesson can be started once it is ready.
- No source can be found for the next lesson, because the account cannot search the web or the search finds nothing that fits: the lesson is prepared without sources and can be started. It has no source numbers, and Plato asks the teacher to say so at its start. Preparing the lesson after it looks for sources again.
- The learner never comes back: one prepared lesson is the most that was spent for nothing (FR-008).

## Requirements

### Functional Requirements

#### The first meeting

- **FR-001** — The learner MUST be able to start a new subject by telling the teacher what they want to learn, typed or dictated with the phone's own keyboard. No form is filled in and no course is built first. ChatGPT has to be connected: until it is, Plato opens on Today with the offer to connect, and no subject can be started.
- **FR-002** — Plato MUST show the outline and have the learner's agreement before the first lesson starts. The learner agrees in their own words; when the teacher is not sure they agreed, it asks again. The outline lists the points to teach and what is left out. The learner can ask for a change at any time, then or in a later lesson. The teacher asks how long a lesson should be; there is no menu for it, and the learner changes it by saying so.

#### The lesson

- **FR-003** — A lesson is one page. The teacher writes text, with code and mathematical formulas where the subject needs them, draws diagrams and asks on it, piece by piece as each is ready, and what the learner says stays on it in their own words. Plato MUST ask the teacher to write in the language the learner writes in, keeping technical names as they are. Code and formulas show as such, in a sentence or on their own; one too wide for the phone scrolls sideways by itself, and a formula that cannot be drawn shows as the teacher wrote it, without the signs that marked it as a formula. An amount of money such as "$5" is not read as a formula. The teacher MUST NOT be able to change or remove what the learner said.
- **FR-004** — When the teacher asks something, it waits. The learner does everything by writing to the teacher: answer, ask something else, say they don't get it, or say to go on. There is no button for any of these. While the teacher writes, the learner can stop it. They can leave at any time.
- **FR-005** — Plato MUST ask the teacher to stop after each thing it explains and ask whether the learner has questions. The question names what was just explained ("Is it clear why all three teams wrote the same code?"). That stop asks nothing else.
- **FR-006** — Plato MUST tell the teacher how much of the lesson's time is left, and MUST end a lesson that reaches 1.5 times its agreed length, or 30 messages from the learner, so that one lesson cannot go on spending usage. Both are counted from the learner's agreement to the outline, so the first meeting takes nothing from the first lesson. Only time the learner is there counts (FR-007). Questions asked after the teacher closed the lesson count towards the same limit. The first message at or past the limit gets the teacher's last turn: the teacher is told to close, the turn is written to the end, and what the learner was typing stays in the box until they leave the page.

#### After the lesson

- **FR-007** — When a lesson ends, Plato MUST have the teacher do two things, whether or not Plato is still open. First it writes the short note with one question to think about, records which points of the outline the learner remembers, partly remembers or forgot, and updates what it knows about the learner. Once that is saved, it prepares the next lesson. Once the teacher has closed the lesson, the learner can still ask, and the lesson ends as soon as they leave its page for another page of Plato. In every other case it ends 30 minutes after the learner was last there, unless usage ran out (Edge Cases): when they leave before the teacher closed it, and whenever they close Plato, lock the phone or lose the connection.
  - The learner is there while the lesson's page is in view on one of their devices and they typed, sent, scrolled or pressed something on it in the last 5 minutes. A tab behind another, or a page left alone on the screen, does not count.
  - A point is taught once the teacher has explained all of it. One the lesson ended partway through is not marked or recorded, and the next lesson goes on with it.
  - A point not yet taught is never recorded, and neither is a question the learner did not answer.
  - The whole page is kept and opens from the note. The question to think about is not chased.
  - If the work is interrupted or preparing fails, only what is missing is done later, and nothing is recorded twice. Work cut off by the computer's sleep or a restart goes on by itself once Plato runs again. Work that usage, the ChatGPT connection or another failure stopped waits for the learner (Edge Cases).
- **FR-008** — Plato MUST prepare one lesson ahead at most. Preparing means giving the next points of the outline their facts and sources, and looking for anything the material leaves out or states too strongly. The passages used are kept with the subject: a later lesson uses them first, and looks for more only when they are not enough. The first lesson has none before it, so its material is prepared from the moment the teacher takes the outline as agreed. The lesson starts without waiting, and uses the material once it is there. When the material disagrees with something the teacher already said, Plato MUST ask it to say so and correct it.
- **FR-009** — A statement with a source number MUST lead to a source kept with that subject. What the teacher says without one is its own knowledge, and Plato MUST ask it to say so when the learner asks something the material does not cover, and where experts disagree. On health, law, money or safety, Plato MUST ask the teacher to say in the first meeting that it teaches the subject and does not advise on the learner's own case.

#### What the teacher knows

- **FR-010** — Plato MUST keep, and give the teacher in every lesson, what it knows about the learner and the teacher's own notes on how to teach them. The learner can read and correct both in Settings, apart from the ChatGPT connection. A change counts from the next lesson. The teacher's own update (FR-007) starts from the text the learner last saved, and MUST NOT replace a change they saved meanwhile.
- **FR-011** — How the teacher teaches (its tone, when it stops for questions, how it corrects) MUST be in instructions kept apart from the code, so that changing them needs no other change to Plato. FR-003, FR-004 and FR-006 are kept by Plato itself and hold whatever the instructions say.

#### Getting around

- **FR-012** — Today MUST show every subject with its next lesson and a way to start it, the one last worked on first. A lesson left partway is continued from there (FR-007). Each subject has its own pages, outline and notes; a lesson in one changes nothing in another, except what the teacher knows about the learner (FR-010). A subject's page shows its outline, with the points already taught marked once that lesson's note is saved, and its notes. A lesson that has ended cannot be started again; its note and whole page stay readable.
  - When every point is taught, the subject stays on Today and can still be started. The teacher then asks what to learn next in it, and adds what the learner agrees to. The lesson then begins on the same page, as after the first meeting. Left before they agree, it goes on from there the next time, as the first meeting does. Until they start it, nothing is prepared.
- **FR-013** — Upgrading to v2 MUST remove the courses, requests and builds made before it, with their answers, notes, progress and reviews. Plato MUST back up its data first, and remove nothing if that backup fails. A removal cut off partway is finished the next time Plato starts. The passcode, the ChatGPT connection and the settings stay. That backup is kept for 30 days, as the daily ones are (v1.6 FR-008), also when Plato is upgraded again meanwhile, and the v1.6 program is kept with it, so that going back is possible. Going back is done by hand, by the README's steps.

#### What leaves the computer, and upgrades

- **FR-014** — To teach and to prepare, Plato sends ChatGPT the lesson so far, the subject's outline with what they remembered, the last note, the material, and what Plato knows about the learner with the teacher's notes (FR-010). It MUST NOT send anything else it keeps, such as the notes, pages or answers of another subject. While ChatGPT is used, the lesson's page says so next to the box, with **Manage usage**.
- **FR-015** — An upgrade of Plato MUST NOT cut off the teacher: it waits until the teacher is not writing, no work after a lesson is running, and the learner is not there in a lesson (FR-007).

### Changes to the Baseline

- v1 to v1.5: courses are gone, and with them requests, builds, lessons of fixed steps, exercises, checkpoints, _Answers_, _Sources_ and Library. Signing in, the ChatGPT connection, Settings and Today stay (FR-012, FR-013).
- v1 FR-018: the session length menu on Today is gone; the teacher asks (FR-002).
- v1 FR-019: the review schedule now serves the points the teacher taught, and the teacher asks about them in the lesson (FR-007).
- v1 FR-020: the daily budget of 30 reviews, the welcome-back message and the count of days the learner came are gone; the teacher chooses how many of the points due to ask about.
- v1 FR-032: the policy note of a course on health, law, money or safety, and the label where sources disagree, are now said by the teacher (FR-009).
- v1.1 FR-005: **Using ChatGPT plan** with **Manage usage** shows on the lesson's page only, not next to **Start**, **Continue** and **+** on Today (FR-014). The offer to connect stays (FR-001).
- v1.1 FR-006: Plato sent no progress, notes or answers to ChatGPT; the teacher is now given those of its subject (FR-014). Work can also start by itself, after a lesson (FR-007). The permission check, the choice of model and the plan as the only way to pay stay.
- v1.6 FR-003 and FR-005: what they say of a running build now holds for the work after a lesson (FR-007) and for the teacher (FR-015).
- v1.6: the always-running Plato, the phone app, the backups and light and dark stay. The "Last time" line, the failure reasons of a build and the short scope note (v1.6 FR-009, FR-010, FR-012) go with the courses.

### Key Entities

- **Teacher** — The one tutor the learner works with. Not a person, and not chosen from a list in this version.
- **Subject** — What the learner asked to learn, with its outline, lessons and notes. It replaces the course.
- **Outline** — The points the teacher will teach, and what is left out, agreed with the learner (FR-002).
- **Point** — One line of the outline; what is marked as taught, recorded and reviewed (FR-007). Teaching a point can take several explanations, each with its stop (FR-005).
- **Note** — The short page a lesson becomes after it ends (FR-007).

## Success Criteria

### Measurable Outcomes

With a scripted teacher unless it says otherwise, on the computer and on the phone's layout. The scripted teacher records everything it is given. Each check that something does not happen is run beside one where it does, with the clock moved by the same time.

- **SC-001** — With ChatGPT not connected, a new Plato opens on Today with the offer to connect, and neither **Start** nor **+** starts a subject; once connected, the teacher's first question comes. A new subject goes from the first sentence to the first lesson with no form and no build. No lesson starts, and no material is looked for, before the teacher takes the outline as agreed; an answer that is neither yes nor a change is asked again. A change asked for in the meeting, and one asked for in the second lesson, both show in the outline, with what is left out. The teacher is given the request to ask the four questions of User Story 1, to ask again when not sure, and to say what FR-009 asks on health, law, money and safety. Left halfway, the meeting goes on from the same question. With the material held for 3 minutes, the first lesson starts at once with no source number, and has them in pieces written after it arrives; when it disagrees with something already on the page, the teacher is given the request to correct it.
- **SC-002** — With the script holding each piece for 1 s, each shows before the next is ready. A script that tries to change and to remove the learner's words leaves them as they were, also after a reload. An answer, a question, "I don't get it" and "go on" each reach the teacher as written, and **Stop** ends the writing within 1 s with the finished pieces kept; what the learner writes next is answered. Code and a formula, each in a sentence and on its own, show as such in the lesson, in the note and on the whole page; at 320 px a long one of each scrolls by itself and the page does not. A formula with a mistake in it shows as FR-003 says, with the rest of the page in place, and "5% of $100 is $5" shows as written. In every turn the teacher is given the request to stop after each thing it explains (FR-005). Enter that picks a word in a Chinese keyboard does not send, and on a phone no press in the box zooms the page.
- **SC-003** — With a script that never closes the lesson, and with one that closes it and keeps answering, Plato ends it after the whole turn that answers the first message at or past the limit: for a 10-minute lesson, a message at 14 minutes goes on and one at 15 is the last; so is the 30th message, and the 29th is not. A first meeting of 20 minutes and 10 messages before it changes none of this. What the learner was typing is still in the box until they leave the page. Time away does not count, nor does time after the first 5 minutes with nothing done on the page. The teacher is given the time left in every turn.
- **SC-004** — A lesson ended in each of the two ways of FR-007, with Plato closed right after it ended, has its note, from which the whole page opens, and one prepared lesson, and no second one after a day. Stopped partway through that work and started again, every point is recorded once, and nobody presses anything. With preparing made to fail, the note and the records are there, and only the preparing is done again. A point not taught and a question left unanswered are not recorded. Left for 29 minutes, a lesson goes on; for 31 minutes, it has ended. The same holds when the teacher has closed the lesson and the phone is locked or Plato is closed; leaving for another page of Plato then ends it at once. Text typed and not sent is still in the box after the phone was locked for 31 minutes, also when the page was loaded again, and cannot be sent. A page in view with nothing done on it ends its lesson 35 minutes after the learner last did something on it (FR-007); one scrolled every 4 minutes does not. With the lesson open on two pages, each shows what is sent from the other, **Try again** pressed on both makes one call, and leaving one after the teacher closed the lesson ends it on both. A point taught, also one the learner was not asked about, is marked in the outline once the note is saved, and not before. One the lesson ended partway through is not marked, and the next lesson is prepared to go on with it. With nothing said by the learner, no call to the teacher is made after the lesson; with one message, there is. An ended lesson has no way to start it, and its address shows the page without the box, unless text typed there was never sent.
- **SC-005** — With usage running out in a lesson and, in another run, after it: everything on the page is kept, Plato says why it stopped, and after usage is back the lesson, also when that is more than 30 minutes later, or the work after it, is completed once. With ChatGPT disconnected, and with the teacher failing for another reason, the page is kept, Plato says which it is, no call is made in 5 minutes without the learner, and trying again goes on from the last thing on the page. Text typed and not sent is there after a reload, and gone once the learner has left a lesson the teacher closed; with saving made to fail, it stays in the box, and sent again it shows on the page once.
- **SC-006** — A marker in what is known about the learner and one in the teacher's notes are both given to the teacher in the next lesson, also in another subject. Corrected by the learner during a lesson, the new text is given from the next lesson and the old text is not; saved while the teacher's update after a lesson is under way, it is still there afterwards. A marker in the notes, pages and answers of another subject is in nothing that is sent. The lesson's page shows **Using ChatGPT plan** with **Manage usage**. A point due for review is given to the teacher at the start of the lesson, and one not due is not.
- **SC-007** — In every lesson the teacher is given the request to say what the material does not cover and where experts disagree. A source number that is not among the subject's sources is not shown; one that is opens its source. When the passages kept with the subject are enough for the next lesson, preparing it looks nothing up; when they are not, it does. With web search refused, and with a search that finds nothing, the next lesson is ready with no source number, the teacher is given the request to say so, and the work after the lesson is not left unfinished; the preparation after that one looks again.
- **SC-008** — A changed teaching instruction is used in the next lesson with no other file of Plato changed. A second scripted teacher does what the instructions say. With instructions to never stop, never close the lesson and rewrite what the learner said, the learner's words, **Stop** and the limit hold as in SC-002 and SC-003.
- **SC-009** — A copy of Plato v1.6 data with a finished course, a half-built one, a paused build and reviews due is upgraded: a backup from before the upgrade exists and, restored to v1.6, has all of them. After the upgrade no page shows any of them, the paused build does not go on, the passcode, light or dark and the ChatGPT connection are as before. With the backup made to fail, nothing is removed. Killed at each step of the removal and started again, Plato finishes it, shows no removed course in between, and the backup is whole. After another upgrade the backup and the v1.6 program are there at 30 learning days and gone at 31; by the README's steps they bring back v1.6 with everything above, and the paused build can go on. An upgrade staged while the teacher writes, while the work after a lesson runs, or while the learner is there waits, and is applied within 2 minutes after. With two subjects, Today shows both, the one last worked on first, each with its own start; with one left partway, that one is continued and the other starts its own lesson; a lesson in one leaves the outline and notes of the other as they were. With every point taught and the last note saved, no call to the teacher is made in a day; started, the first thing asked is what to learn next, the points agreed join the outline, and the lesson begins on the same page. Left before anything is agreed, it goes on from the same question a day later.
- **SC-010** — With the real teacher, the learner meets it and takes two lessons at least a day apart, at least one answer dictated on the phone. It is run once, after the maintainer agrees to the usage; a failed line is brought to her, not run again. It passes when:
  - the first piece shows within 5 s of **Send** in at least 90 % of all turns, read from Plato's own records;
  - QA, reading both pages, finds in each lesson at least one stop that names what was just explained, no turn with two questions waiting, and the learner's language throughout;
  - the second lesson starts with something from the first, without being told;
  - the learner says yes to both: they learned it, and they would open it again tomorrow.

## Assumptions

- The teacher runs on the learner's ChatGPT plan, as the course builder does. In the trial a lesson with its note took about an eighth of the usage of building one lesson in v1. Preparing was not part of the trial. Going by what finding sources took in v1, it costs more than the lesson itself, and the two together about a third of building a lesson. It is tried first, before plan.md is settled.
- The learner's ChatGPT plan takes no sound. Dictation is the phone's own, and the teacher asks when a word looks misheard.
- plan.md sets how diagrams are checked and what the teacher is given in each turn.
- Out of scope: Plato's own buttons and pages in Chinese (a later version; the teacher already writes in the learner's language, FR-003), more than one teacher, a regular talk about how the subject goes, speech inside the app, notes that get shorter as points are mastered, looking things up during a lesson, asking for the exact words of an old lesson, deleting a subject, and the teacher opening a new subject when the learner asks for something outside this one.
