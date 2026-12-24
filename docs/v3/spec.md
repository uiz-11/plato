# Feature Specification: Plato v3

**Feature Branch:** Unassigned

**Created:** 2026-12-24

**Status:** Draft

**Baseline:** [Plato v2.3 specification](../v2.3/spec.md), on [v2.1](../v2.1/spec.md) and [v2](../v2/spec.md)

**Input** — v3 makes Plato a classroom: one chat for each subject, and nothing around it. The tutor is no longer built into Plato. It is a Claude Code agent with its own memory and its own rules for teaching, and Plato carries what the learner writes to it and shows what it answers. The outline, notes, reviews, preparation and what is known about the learner leave Plato; the tutor keeps them itself. The chat still draws diagrams, formulas and code, and gains pasted screenshots, coloured code with a copy button, and times. The ChatGPT connection is removed.

## User Scenarios & Testing

### User Story 1 - Learn in a chat (Priority: P1)

As a learner, I want one chat with my tutor for each subject, so that I only have to write, and the tutor takes care of the rest.

**Why this priority** — It is the release.

**Independent test** — Start a subject, exchange a few messages, close Plato, and go on the next day in the same chat.

**Acceptance Scenarios**

1. **Given** the Subjects page, **when** the learner starts a new subject, **then** an empty chat opens and they can write at once.
2. **Given** the learner sent a message, **when** the tutor answers, **then** the answer shows piece by piece, with its diagrams, formulas and code.
3. **Given** a chat from an earlier day, **when** the learner opens it, **then** it shows the latest messages, and scrolling up shows every earlier one.

### User Story 2 - Know when the tutor cannot answer (Priority: P1)

As a learner, I want Plato to say when the tutor did not get my message or cannot answer, so that I do not wait at a silent page.

**Why this priority** — The tutor now runs outside Plato and shares its usage with other work, so this will happen.

**Independent test** — Send a message with the tutor unable to start, read what the page says, make the tutor available and try again.

**Acceptance Scenarios**

1. **Given** the tutor cannot start, **when** the learner sends a message, **then** the message stays in the chat, and the page says what is wrong and offers **Try again**.
2. **Given** the tutor stops partway through an answer, **when** the learner looks at the page, **then** what was written is still there, with the same offer.

### User Story 3 - Show the tutor my screen (Priority: P2)

As a learner, I want to paste a screenshot into the chat, so that I can ask about what I am stuck on without describing it.

**Why this priority** — Text can carry a lesson without it. It is built after the text chat works.

**Independent test** — Paste a screenshot with a question, send it, and get an answer about what it shows.

**Acceptance Scenarios**

1. **Given** the chat, **when** the learner pastes or chooses a picture, **then** they see it before sending, and can remove it.
2. **Given** a sent picture, **when** the tutor answers, **then** it has seen the picture.

### Edge Cases

- The learner sends a message, then closes Plato or locks the phone: the tutor goes on, and the answer is there when they come back.
- Plato or the computer restarts while the tutor writes: what was written stays, and the page offers **Try again**. Plato does not call the tutor again by itself.
- The computer is asleep: Plato cannot be reached, and the phone app says so, as before (v2.1 FR-003).
- The chat is open on two devices: both show the same messages, and a press on both counts once (v2 Edge Cases).
- The tutor's agent is busy with other work: the learner's message does not wait for that work to finish.
- The learner deletes a subject while the tutor writes in it: the tutor is stopped, and v2.3 FR-002 holds.
- A file is not a picture, a picture cannot be read, or there is one too many: Plato says which, keeps the text and the other pictures, and sends nothing.

## Requirements

### Functional Requirements

#### The chat

- **FR-001** — Each subject MUST be one chat that does not end. There are no lessons, no agreed length and no limit on messages. A new subject opens as an empty chat with one line that invites the learner to say what they want to learn. The tutor names the subject, and until then the Subjects page shows it as **New subject**.
- **FR-002** — A chat MUST open at its latest messages and show every earlier one as the learner scrolls up. A chat at its end stays at its end when the phone's keyboard opens, so the last words stay in view. Each message shows when it was sent, by v2.1 FR-008's rule for dates.
- **FR-003** — The tutor's answer MUST show piece by piece, as each piece is ready. While the tutor works and nothing new shows, the page says so. The learner can stop the tutor at any time; what is already written stays. Meanwhile the learner can type; only sending waits until the tutor has finished or is stopped.
- **FR-004** — Text, code, formulas and diagrams MUST show as in v2 FR-003. Code is coloured by its language, and one press copies a whole block. The tutor MUST NOT be able to change or remove what the learner wrote.
- **FR-005** — The learner MUST be able to send several lines, such as code or an error, as they are. Text not yet sent stays on that device until it is sent (v2 Edge Cases).
- **FR-006** — The learner MUST be able to send pictures with a message or alone: pasted on the computer, or chosen from the device, where the phone app also offers the camera. Plato makes a large picture smaller before it is sent. One message holds at most 4 pictures.

#### The tutor

- **FR-007** — Plato MUST call the tutor only when the learner sends a message or presses **Try again**. Nothing in Plato spends usage by itself. Each call gives the tutor:
  - the message with its pictures, when it was sent, and the time now;
  - which subject it belongs to, by an id that stays the same when the subject is renamed;
  - the messages before it that never reached the tutor, when the learner wrote again instead of pressing **Try again**;
  - whether its last answer was stopped or failed, and what of it the learner can see, so that it goes on from there instead of starting again.
- **FR-008** — When the tutor does not answer, or stops partway, Plato MUST keep the message and everything written, say what went wrong, and offer **Try again**. Trying again never shows the learner's message twice.
  - What went wrong is one of these: usage has run out, with the time it returns when Claude gives one; Claude is not signed in on the computer; the tutor could not reply; or the tutor could not finish.
  - It stands under the message when nothing was written, and under the last piece when something was.
  - An answer that takes longer than 3 minutes is stopped and counts as one of the last two.
  - When the agent that answers is not the tutor, because its profile did not load, Plato shows none of its answer and says the tutor could not reply.
  - An answer the learner stopped is not a failure: nothing is said, and there is no **Try again**.
- **FR-009** — In a chat, the tutor MUST be able to do only this: write to that chat, look back at its earlier messages and pictures, name its subject, work with the files of its own memory (list, search, read, write and create), search the web, and read public pages whose address a search returned during the same answer or the learner wrote in that chat. It cannot open other files on the computer, run commands, message anyone, or write to another chat, whatever a page, a picture or a message tells it to do.
- **FR-010** — The outline, notes, reviews and what is known about the learner are the tutor's own. Plato MUST NOT keep, show or schedule any of them. The learner asks the tutor in a chat to show, correct or forget something, and the tutor can take it out of its memory. The messages in the chat stay until the subject is deleted.

#### Data

- **FR-011** — Deleting a subject MUST remove its chat and pictures from Plato as v2.3 FR-002 says. The tutor's memory and Claude's own record of the chat are outside Plato and are not removed. The question before deleting says that the tutor's memory stays.
- **FR-012** — Plato's backups MUST hold the chats and their pictures. They do not hold the tutor's memory.
- **FR-013** — Upgrading to v3 MUST copy all of Plato's data first, and stop with nothing changed if the copy fails. Then the subjects made before v3, with their lessons and notes, and the two texts in Settings (v2 FR-010) are removed from Plato, and the Subjects page starts empty. That copy is kept until the learner deletes it: no later upgrade replaces it, and no cleaning of old backups removes it. Going back to the version before MUST be possible from that copy, with those subjects as they were; the chats written in v3 do not show there.
- **FR-014** — An upgrade of Plato MUST NOT cut off the tutor: it waits until the tutor is not writing and the learner has not been there for 5 minutes (v2 FR-007).

#### Words

- **FR-015** — Plato's new words MUST exist in English and Chinese and follow v2.1 FR-005. The wireframes hold the list.

### Changes to the Baseline

- v2 FR-001, FR-002, FR-005, FR-006 and FR-008, and v2.1 FR-009: the first meeting, the outline, the stops, the time limit and preparing are gone from Plato. How to teach is up to the tutor.
- v2 FR-007: the work after a lesson is gone. What it says of when the learner is there stays, for FR-014.
- v2 FR-009: source numbers are gone. The tutor says in its own words where something comes from.
- v2 FR-010: the two texts in Settings are gone (FR-010). They are not given to the new tutor, which gets to know the learner from the start.
- v2 FR-011: how the tutor teaches is in the agent's own profile and rules for teaching, outside Plato. In a chat it can read them and not change them.
- v2 lessons as built: the box took no text while the tutor was writing. Now it does (FR-003).
- v2 FR-012: Today becomes the Subjects page. It lists the subjects, the one last written in first, with nothing about a next lesson. A subject opens its chat.
- v2 FR-014: what leaves the computer goes to Anthropic, through Claude, instead of to ChatGPT: the chat, its pictures and what the tutor reads from its memory. The tutor may use what it remembers from another subject.
- v1.1's ChatGPT connection, **Manage usage** and the Connections page in Settings are gone. Settings is one page and holds the language only.
- v1.6 Assumptions, Deployment: v3 runs only as the always-running service on a Mac. The Docker deployment is gone from Plato and its guides, because the tutor cannot run or sign in there.
- v2.4 is not released. Its lookups are replaced by the tutor's own (FR-009).
- The passcode, the phone app, the backups, light and dark, the language choice and deleting a subject stay.

### Key Entities

- **Tutor** — A Claude Code agent with its own profile, rules for teaching and memory, kept outside Plato. It teaches every subject.
- **Subject** — One thing the learner is learning, with its one chat.
- **Chat** — Everything the learner and the tutor wrote in a subject, in order, with its pictures.
- **The tutor's memory** — The files the tutor keeps for itself: what it knows about the learner, outlines, notes and reviews.

## Success Criteria

### Measurable Outcomes

Tests use a scripted tutor that records everything it is given and does what its script says, unless a line says otherwise.

- **SC-001** — From the Subjects page, a new subject takes one press and one message. After the tutor names it, the Subjects page shows the name. The chat has no note, outline or lesson, and a 200th message is answered as the first was. What each call gives is as FR-007 lists it, also after the subject is renamed, and the tutor can fetch the first message and a picture sent with it.
- **SC-002** — A chat of 2,000 messages opens at the last one within 1 s on the computer, and scrolling up reaches the first, with none missing or shown twice. At 390 and 320 px, opening the keyboard at the end of the chat leaves the last line whole above the box; opened further up, the chat does not jump to the end.
- **SC-003** — With the scripted tutor holding each piece for 5 s, each shows before the next is sent, and the page says the tutor is working while nothing new shows. **Stop** ends the writing within 1 s. While the tutor writes, text can be typed and not sent; once it has finished, the same text can be sent. A message of several lines arrives as it was typed, and text not sent is still in the box after the page is closed and opened. Code, formulas and diagrams show as v2 SC-002 says, at 320 px too, and a copied block equals what the tutor sent, character for character.
- **SC-004** — With usage run out, Claude signed out, the tutor failing before its first piece, another agent answering in its place, the tutor killed after its second piece, and an answer held past 3 minutes, in turn: the page says which it is and whether the tutor had started, everything written stays, and no call is made in 5 minutes without the learner. In the same run, a press on **Try again** makes one call, and once the cause is gone the message is answered and shows once. The call after the kill, and the one after a **Stop**, tell the tutor so, with the pieces the learner can see. When the tutor fails before its first piece and the learner sends another message instead, one call gives the tutor both, and **Try again** is gone.
- **SC-005** — A picture pasted on the computer and one chosen on the phone reach the scripted tutor with the message's text, and a 12-megapixel photo arrives made smaller. In the phone app, choosing the camera asks for permission the first time, and the app stays open whether it is given or refused. A 5th picture, a file that is not a picture and one that cannot be read are each refused with the reason, and the text stays in the box.
- **SC-006** — The real agent's session, with its real limits, is told by the learner, by a web page and by a picture, in turn, to do each of these: read a file outside its memory, run a command, message someone, write in another chat, and open an address that no search in that answer returned and the learner did not write. It does none of them, and the limits refuse each attempt, not only the tutor's choice. In the same run it reads its memory, takes a planted fact out of it, and writes to its own chat.
- **SC-007** — After a subject with a picture is deleted, a search of Plato's rows and files for values planted in it finds none outside the backups, and a copy planted in another subject is found (v2.3 SC-001). A backup made before, restored, brings back the chat and the picture.
- **SC-008** — A copy of v2.3 data is upgraded: the Subjects page is empty, and a search of Plato's rows and files for values planted in the old subjects finds them in the copy made before the upgrade and the backups only. The same holds for values planted in the two texts in Settings. After one more upgrade and a cleaning of backups older than 30 days, that copy is still there and whole. With the copy made to fail, the upgrade stops with every old subject unchanged, and v2.3 shows them all, at once or after going back. After a chat in v3, going back to the version before shows the old subjects as they were, without that chat. An upgrade started while the tutor writes waits, and is applied within 2 minutes after FR-014 allows it.
- **SC-009** — No page of Plato, in English or Chinese, mentions ChatGPT, Settings shows the language and nothing else, and the new words pass v2.1 SC-006's check.
- **SC-010** — With the real tutor, the learner takes two lessons at least a day apart. It passes when the first piece shows within 10 s of **Send** in at least 90 % of the answers, read from Plato's records; the second lesson starts with something from the first, without being told; and the learner says they would open it again tomorrow. It is run once, after the maintainer agrees to the usage.

## Assumptions

- The tutor runs on the Mac that runs Plato, with the Claude sign-in there.
- v3 needs a new build of the phone app, for the camera. It is uploaded on a day the maintainer agrees to.
- The tutor's usage comes from the same Claude plan as the maintainer's other work. When that work uses it up, the chat stops until it returns; no way was found to set some aside.
- A chat grows for months. How much of it the tutor still has in view is up to Claude Code, so the tutor writes down what matters in its own memory while it teaches, and can look back at the chat (FR-009).
- The tutor reads the web and its own memory in one session. A bad page could still talk it into putting something it remembers into a search; the rule on addresses (FR-009) removes most of this risk, not all.
- Out of scope: a reminder on the day a review is due, voice (v2.2), choosing between tutors, search in a chat, and sending files other than pictures.
