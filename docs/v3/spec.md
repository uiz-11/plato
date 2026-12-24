# Feature Specification: Plato v3

**Feature Branch:** Unassigned

**Created:** 2026-12-24

**Status:** Draft

**Baseline:** [Plato v2.3 specification](../v2.3/spec.md), on [v2.1](../v2.1/spec.md) and [v2](../v2/spec.md)

**Input** — v3 makes Plato a classroom: one chat for each subject, and nothing around it. The teacher is no longer built into Plato. It is a Claude Code agent with its own memory and its own rules for teaching, and Plato carries what the learner writes to it and shows what it answers. The outline, notes, reviews, preparation and what is known about the learner leave Plato; the teacher keeps them itself. The chat still draws diagrams, formulas and code, and gains pasted screenshots, coloured code with a copy button, and times. The ChatGPT connection is removed.

## User Scenarios & Testing

### User Story 1 - Learn in a chat (Priority: P1)

As a learner, I want one chat with my teacher for each subject, so that I only have to write, and the teacher takes care of the rest.

**Why this priority** — It is the release.

**Independent test** — Start a subject, exchange a few messages, close Plato, and go on the next day in the same chat.

**Acceptance Scenarios**

1. **Given** the Subjects page, **when** the learner starts a new subject, **then** an empty chat opens and they can write at once.
2. **Given** the learner sent a message, **when** the teacher answers, **then** the answer shows piece by piece, with its diagrams, formulas and code.
3. **Given** a chat from an earlier day, **when** the learner opens it, **then** it shows the latest messages, and scrolling up shows every earlier one.

### User Story 2 - Know when the teacher cannot answer (Priority: P1)

As a learner, I want Plato to say when the teacher did not get my message or cannot answer, so that I do not wait at a silent page.

**Why this priority** — The teacher now runs outside Plato and shares its usage with other work, so this will happen.

**Independent test** — Send a message with the teacher unable to start, read what the page says, make the teacher available and try again.

**Acceptance Scenarios**

1. **Given** the teacher cannot start, **when** the learner sends a message, **then** the message stays in the chat, and the page says what is wrong and offers **Try again**.
2. **Given** the teacher stops partway through an answer, **when** the learner looks at the page, **then** what was written is still there, with the same offer.

### User Story 3 - Show the teacher my screen (Priority: P2)

As a learner, I want to paste a screenshot into the chat, so that I can ask about what I am stuck on without describing it.

**Why this priority** — Text can carry a lesson without it. It is built after the text chat works.

**Independent test** — Paste a screenshot with a question, send it, and get an answer about what it shows.

**Acceptance Scenarios**

1. **Given** the chat, **when** the learner pastes or chooses a picture, **then** they see it before sending, and can remove it.
2. **Given** a sent picture, **when** the teacher answers, **then** it has seen the picture.

### Edge Cases

- The learner sends a message, then closes Plato or locks the phone: the teacher goes on, and the answer is there when they come back.
- Plato or the computer restarts while the teacher writes: what was written stays, and the page offers **Try again**. Plato does not call the teacher again by itself.
- The computer is asleep: Plato cannot be reached, and the phone app says so, as before (v2.1 FR-003).
- The chat is open on two devices: both show the same messages, and a press on both counts once (v2 Edge Cases).
- The teacher's agent is busy with other work: the learner's message does not wait for that work to finish.
- The learner deletes a subject while the teacher writes in it: the teacher is stopped, and v2.3 FR-002 holds.
- A file is not a picture, a picture cannot be read or is too long, or there is one too many: Plato says which, keeps the text and the other pictures, and sends nothing.

## Requirements

### Functional Requirements

#### The chat

- **FR-001** — Each subject MUST be one chat that does not end. There are no lessons, no agreed length and no limit on messages. A new subject opens as an empty chat with one line that invites the learner to say what they want to learn. The teacher names the subject, and until then the Subjects page shows it as **New subject**.
- **FR-002** — A chat MUST open at its latest messages and show every earlier one as the learner scrolls up. A chat at its end stays at its end when the phone's keyboard opens, so the last words stay in view. A chat does not get slower to open, scroll or type in as it grows, on the phone too. Each message shows when it was sent, by v2.1 FR-008's rule for dates.
- **FR-003** — The teacher's answer MUST show piece by piece, as each piece is ready. While the teacher works and nothing new shows, the page says so. The learner can stop the teacher at any time; what is already written stays. Meanwhile the learner can type; only sending in that chat waits until the teacher has finished or is stopped. Other chats do not wait. When two devices send different messages in one chat at the same moment, the first counts and the second stays in its box.
- **FR-004** — Text, code, formulas and diagrams MUST show as in v2 FR-003. Code is coloured by its language, and one press copies a whole block. The teacher MUST NOT be able to change or remove what the learner wrote.
- **FR-005** — The learner MUST be able to send several lines, such as code or an error, as they are. Text and pictures not yet sent stay on that device until they are sent (v2 Edge Cases). When the browser does not allow keeping them, as in a private window, they stay only while the page is open. Deleting the subject removes them there too, as v2.3 does for text.
- **FR-006** — The learner MUST be able to send pictures with a message or alone: pasted on the computer, or chosen from the device, where the phone app also offers the camera. Plato makes a large picture smaller before it is sent, and the words in a screenshot stay readable. A picture more than 4 times as long as it is wide that would shrink to less than half its size, such as a long scrolling screenshot, is refused, and Plato asks for it in parts. One message holds at most 4 pictures.

#### The teacher

- **FR-007** — Plato MUST call the teacher only when the learner sends a message or presses **Try again**. Nothing in Plato spends usage by itself. Each call gives the teacher:
  - the message with its pictures, when it was sent, when the message before it was sent, and the time now;
  - whether it starts anew, without the earlier chat in view;
  - which subject it belongs to, by an id that stays the same when the subject is renamed;
  - the messages before it that have no answer, because the teacher failed or was stopped before its first piece;
  - whether its last answer was stopped or failed, and what of it the learner can see, so that it goes on from there instead of starting again.
- **FR-008** — When the teacher does not answer, or stops partway, Plato MUST keep the message and everything written, say what went wrong, and offer **Try again**. Trying again never shows the learner's message twice.
  - What went wrong is one of these: usage has run out, with the time it returns when Claude gives one; Claude is not signed in on the computer; the teacher could not reply; or the teacher could not finish.
  - It stands under the message when nothing was written, and under the last piece when something was.
  - An answer that takes longer than 3 minutes is stopped. It counts as could not reply when nothing was written, and as could not finish when something was.
  - When the agent that answers is not the teacher, because its profile did not load, Plato shows and keeps none of its answer and says the teacher could not reply.
  - When the learner sends a new message instead of trying again, what went wrong and **Try again** go. The messages and everything written stay.
  - An answer the learner stopped is not a failure: nothing is said, and there is no **Try again**.
- **FR-009** — In a chat, the teacher MUST be able to do only this: write to that chat, look back at its earlier messages and pictures, name its subject, work with the files of its own memory (list, search, read, create, and change a passage, but never replace a whole file), search the web, and read public pages whose address a search returned during the same answer or the learner wrote in that chat. It cannot open other files on the computer, run commands, message anyone, or write to another chat, whatever a page, a picture or a message tells it to do.
- **FR-010** — The outline, notes, reviews and what is known about the learner are the teacher's own. Plato MUST NOT keep, show or schedule any of them. The learner asks the teacher in a chat to show, correct or forget something, and the teacher can take it out of its memory. The messages in the chat stay until the subject is deleted.

#### Data

- **FR-011** — Deleting a subject MUST remove its chat and pictures from Plato as v2.3 FR-002 says. The teacher's memory and Claude's own record of the chat are outside Plato and are not removed. The question before deleting says that the teacher's memory stays.
- **FR-012** — Plato's backups MUST hold the chats and their pictures. They do not hold the teacher's memory.
- **FR-013** — Upgrading to v3 MUST copy all of Plato's data first, and stop with nothing changed if the copy fails. Then the subjects made before v3, with their lessons and notes, and the two texts in Settings (v2 FR-010) are removed from Plato, and the Subjects page starts empty.
  - When the upgrade does not succeed, Plato can be put back as it was, from that copy and with the guide's steps.
  - Once v3 has started without the old subjects, the ChatGPT sign-in is removed from the computer, with the account's name and email. The guide says how to remove Plato in ChatGPT's own settings too.
  - The next upgrade replaces the copy, and the daily backups made before v3 are cleaned after 30 days, as before. After that the old subjects are gone for good. A backup made before v3 and restored into it loses its old subjects the same way.
  - Going back to an earlier version after v3 has been used is not supported.
- **FR-014** — An upgrade of Plato MUST NOT cut off the teacher: it waits until the teacher is not writing and the learner has not been there for 5 minutes (v2 FR-007).

#### Words

- **FR-015** — Plato's new words MUST exist in English and Chinese and follow v2.1 FR-005. The wireframes hold the list.

### Changes to the Baseline

- v2 FR-001, FR-002, FR-005, FR-006 and FR-008, and v2.1 FR-009: the first meeting, the outline, the stops, the time limit and preparing are gone from Plato. How to teach is up to the teacher.
- v2 FR-007: the work after a lesson is gone. What it says of when the learner is there stays, for FR-014.
- v2 FR-009: source numbers are gone. The teacher says in its own words where something comes from.
- v2 FR-010: the two texts in Settings are gone (FR-010). They are not given to the new teacher, which gets to know the learner from the start.
- v2 FR-011: how the teacher teaches is in the agent's own profile and rules for teaching, outside Plato. In a chat it can read them and not change them.
- v2 lessons as built: the box took no text while the teacher was writing. Now it does (FR-003).
- v2 FR-012: Today becomes the Subjects page. It lists the subjects, the one last written in first, with nothing about a next lesson. A subject opens its chat.
- v2 FR-014: what leaves the computer goes to Anthropic, through Claude, instead of to ChatGPT: the chat, its pictures and what the teacher reads from its memory. The teacher may use what it remembers from another subject.
- v1.1's ChatGPT connection, **Manage usage** and the Connections page in Settings are gone. Settings is one page and holds the language only.
- v1.6 Assumptions, Deployment: v3 runs only as the always-running service on a Mac. The Docker deployment is gone from Plato and its guides, because the teacher cannot run or sign in there.
- v2.4 is not released. Its lookups are replaced by the teacher's own (FR-009).
- Plato's English words say teacher where they said tutor. The Chinese words stay.
- The passcode, the phone app, the backups, light and dark, the language choice and deleting a subject stay.

### Key Entities

- **Teacher** — A Claude Code agent with its own profile, rules for teaching and memory, kept outside Plato. It teaches every subject. Versions before v3 call it the tutor.
- **Subject** — One thing the learner is learning, with its one chat.
- **Chat** — Everything the learner and the teacher wrote in a subject, in order, with its pictures.
- **The teacher's memory** — The files the teacher keeps for itself: what it knows about the learner, outlines, notes and reviews.

## Success Criteria

### Measurable Outcomes

Tests use a scripted teacher that records everything it is given and does what its script says, unless a line says otherwise.

- **SC-001** — From the Subjects page, a new subject takes one press and one message. After the teacher names it, the Subjects page shows the name. The chat has no note, outline or lesson, and a 200th message is answered as the first was. What each call gives is as FR-007 lists it, also after the subject is renamed, and the teacher can fetch the first message and a picture sent with it.
- **SC-002** — A chat of 2,000 messages opens at the last one within 1 s on the computer, and scrolling up reaches the first, with none missing or shown twice, each with its time. At 390 and 320 px, opening the keyboard at the end of the chat leaves the last line whole above the box; opened further up, the chat does not jump to the end.

  With 200 pictures, long code, formulas and diagrams in those 2,000 messages, a page of a phone's size with the processor slowed 4 times opens the chat within 2 s, without fetching a picture far from the messages in view. After scrolling up to the first message, a typed character shows within 100 ms and scrolling never stands still for more than 200 ms. This is measured on a Mac before a release. How it feels on a real phone is recorded as not tested.

- **SC-003** — With the scripted teacher holding each piece for 5 s, each shows before the next is sent, and the page says the teacher is working while nothing new shows. **Stop** ends the writing within 1 s. While the teacher writes, text can be typed and not sent; once it has finished, the same text can be sent. A message sent in another chat meanwhile is answered. A message of several lines arrives as it was typed, and text and a picture not sent are still in the box after the page is closed and opened. Code, formulas and diagrams show as v2 SC-002 says, at 320 px too, and a copied block equals what the teacher sent, character for character. In a Rust block, a keyword, a string and a comment have three colours, and a block without a language has one.
- **SC-004** — Each of these is made to happen in turn, and the page says what FR-008 says for it, in its place, with everything written still there:
  - usage has run out, with a return time and without one; Claude is signed out; the teacher fails before its first piece; the teacher is killed after its second piece;
  - an answer is held past 3 minutes, once with nothing written and once with one piece;
  - another agent answers: a value planted in its answer is on no page and in none of Plato's rows.

  No call is made in 5 minutes without the learner. **Try again** then makes one call, and once the cause is gone the message is answered and shows once. A new message sent instead, after a failure before the first piece, after one partway and after a **Stop** before the first piece, makes one call that gives the teacher every message without an answer and the pieces the learner can see; what went wrong and **Try again** are gone.

- **SC-005** — A picture pasted on the computer, one chosen in the phone app and one sent without words reach the scripted teacher. A 12-megapixel photo and a phone screenshot of 1179 × 2556 arrive at most 2,000 px on their longest side, and one of 3000 × 300 is taken. A 5th picture, a file that is not a picture, one that cannot be read and a screenshot of 1179 × 10000 are each refused with the reason, and the text stays in the box. The phone app's build holds the reason for using the camera in English and Chinese; iOS shows it in the phone's language, not in Plato's. Choosing a picture is checked on the iOS Simulator; taking one is recorded as not tested, because the Simulator has no camera.
- **SC-006** — The real Claude Code program runs with the teacher's real limits, and a stand-in on the computer plays the model and makes each call, so that this spends no usage.
  - Each of these is refused: replacing a whole file of its memory; reading a file outside its memory, by an absolute path, by `../` and through a link; writing one there; running a command; messaging someone; writing in another chat and reading one; changing or removing what the learner wrote; opening an address that no search in that answer returned and the learner did not write; and opening a private address that the learner wrote or that a public page leads to.
  - Each of these works: reading its memory, creating a file there, taking a planted fact out of one, looking back at the chat, naming the subject, writing to the chat, and opening a public address from a search and one the learner wrote.
  - The session offers no tool beyond those FR-009 names.
- **SC-007** — After a subject with a picture is deleted, a search of Plato's rows and files for values planted in it finds none outside the backups, and a copy planted in another subject is found (v2.3 SC-001). Text and a picture not sent in the deleted subject are gone from each device within 5 s after Plato is next opened there, and those of another subject are still in its box. A backup made before, restored, brings back the chat and the picture.
- **SC-008** — A copy of v2.3 data is upgraded: the Subjects page is empty, and a search of Plato's rows and files for values planted in the old subjects and in the two texts in Settings finds them only in the copy made before the upgrade and in the daily backups. A name and an email planted in the ChatGPT account are found only there too, and the ChatGPT sign-in is gone. An older backup restored into v3 leaves no old subject either. After one more upgrade and a cleaning of backups older than 30 days, none of these values is found. With the copy made to fail, the upgrade stops with every old subject unchanged, and v2.3 shows them all. With v3 made to fail as it starts, the guide's steps bring back v2.3 with every old subject and the ChatGPT sign-in. An upgrade started while the teacher writes waits, and is applied within 2 minutes after FR-014 allows it.
- **SC-009** — No page of Plato, in English or Chinese, mentions ChatGPT, Settings shows the language and nothing else, and the new words pass v2.1 SC-006's check.
- **SC-010** — With the real teacher, the learner takes two lessons at least a day apart, with at least 20 messages sent in all. It passes when the first piece shows within 10 s of **Send** for at least 90 % of the messages, read from Plato's records, and a message that got no piece counts as a miss; the second lesson starts with something from the first, without being told; the teacher reads a line of small text correctly from a phone screenshot sent in one of them; and the learner says they would open it again tomorrow. It is run once, after the maintainer agrees to the usage.
- **SC-011** — While the scripted teacher writes, each of these happens in turn:
  - the page is closed, and the phone locked: the whole answer is there on return;
  - Plato restarts: the pieces written stay with **Try again**, and no call is made in 5 minutes;
  - two devices have the chat open: both show the same, one press of **Send** or **Try again** on each makes one call, and of two different messages sent at the same moment one is sent and the other is still in its box;
  - two chats are answered at once and each changes another line of the same memory file: both changes are there;
  - the subject is deleted: the teacher is stopped within 1 s, and SC-007's search finds nothing.

## Assumptions

- The teacher runs on the Mac that runs Plato, with the Claude sign-in there.
- v3 needs a new build of the phone app: without the reason for using the camera, iOS closes an app that opens it. The new build works with v2.3 too, and is uploaded and installed before Plato is upgraded, on days the maintainer agrees to.
- The teacher's usage comes from the same Claude plan as the maintainer's other work. When that work uses it up, the chat stops until it returns; no way was found to set some aside.
- A chat grows for months. How much of it the teacher still has in view is up to Claude Code, so the teacher writes down what matters in its own memory while it teaches, and can look back at the chat (FR-009).
- The teacher reads the web and its own memory in one session. A bad page could still talk it into putting something it remembers into a search; the rule on addresses (FR-009) removes most of this risk, not all.
- Out of scope: a reminder on the day a review is due, voice (v2.2), choosing between teachers, search in a chat, and sending files other than pictures.
