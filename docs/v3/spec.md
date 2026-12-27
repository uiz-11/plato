# Feature Specification: Plato v3

**Feature Branch:** Unassigned

**Created:** 2026-12-24

**Status:** Draft

**Baseline:** [Plato v2.3 specification](../v2.3/spec.md), on [v2.1](../v2.1/spec.md) and [v2](../v2/spec.md)

**Input** — v3 makes Plato a classroom: one chat for each subject, and nothing around it. The teacher is no longer built into Plato. It is a Claude Code agent with its own memory and its own rules for teaching. Plato passes on what the learner writes and shows what the teacher answers. The outline, notes, reviews, preparation and what is known about the learner leave Plato. The teacher keeps them. The chat still draws diagrams, formulas and code. New in the chat are pasted screenshots, coloured code with a copy button, and times. The ChatGPT connection is removed.

## User Scenarios & Testing

### User Story 1 - Learn in a chat (Priority: P1)

As a learner, I want one chat with my teacher for each subject, so that I only have to write, and the teacher takes care of the rest.

**Why this priority** — It is the release.

**Independent test** — Start a subject, exchange a few messages, and close Plato. Go on the next day in the same chat.

**Acceptance Scenarios**

1. **Given** the Subjects page, **when** the learner starts a new subject, **then** an empty chat opens and they can write at once.
2. **Given** the learner sent a message, **when** the teacher answers, **then** the answer shows piece by piece, with its diagrams, formulas and code.
3. **Given** a chat from an earlier day, **when** the learner opens it, **then** it shows the latest messages, and scrolling up shows every earlier one.

### User Story 2 - Know when the teacher cannot answer (Priority: P1)

As a learner, I want Plato to tell me when the teacher cannot answer, so that I do not wait at a silent page.

**Why this priority** — The teacher now runs outside Plato and shares its usage with other work, so this will happen.

**Independent test** — Stop the teacher from starting and send a message. Read what the page says. Let the teacher start and try again.

**Acceptance Scenarios**

1. **Given** the teacher cannot start, **when** the learner sends a message, **then** the message stays in the chat, and the page says what is wrong and offers **Try again**.
2. **Given** the teacher stops partway through an answer, **when** the learner looks at the page, **then** the part already written is still there, and the page says what is wrong and offers **Try again**.

### User Story 3 - Show the teacher my screen (Priority: P2)

As a learner, I want to paste a screenshot into the chat, so that I can ask about a problem without describing it.

**Why this priority** — A lesson works with text alone. Pictures are built after the text chat works.

**Independent test** — Paste a screenshot, write a question and send both. The answer is about what the screenshot shows.

**Acceptance Scenarios**

1. **Given** the chat, **when** the learner pastes or chooses a picture, **then** they see it before sending, and can remove it.
2. **Given** a sent picture, **when** the teacher answers, **then** it has seen the picture.

### Edge Cases

- The learner sends a message, then closes Plato or locks the phone: the teacher goes on, and the answer is there when they come back.
- Plato or the computer restarts while the teacher writes: the part already written stays, and the page offers **Try again**. Plato does not call the teacher again by itself.
- The computer is asleep: Plato cannot be reached, and the phone app says so, as before (v2.1 FR-003).
- The chat is open on two devices: both show the same messages. A press on both counts once (v2 Edge Cases).
- The teacher's agent is busy with other work: the learner's message does not wait for that work.
- The learner deletes a subject while the teacher writes in it: the teacher is stopped, and v2.3 FR-002 holds.
- Plato cannot take a picture (FR-006): it says why, keeps the text and the other pictures, and sends nothing.

## Requirements

### Functional Requirements

#### The chat

- **FR-001** — Each subject MUST be one chat that does not end. There are no lessons, no agreed length and no limit on messages. A new subject opens as an empty chat. One line there asks the learner what they want to learn. The teacher names the subject. Until then, the Subjects page shows **New subject**.
- **FR-002** — A chat MUST open at its latest messages. Scrolling up shows every earlier one.
  - When the chat is at its end and the phone's keyboard opens, the chat stays at its end. The last words stay in view.
  - A long chat opens, scrolls and takes typing as quickly as a short one, on the phone too.
  - Each message shows when it was sent. Dates follow v2.1 FR-008.
- **FR-003** — The teacher's answer MUST show piece by piece, as each piece is ready.
  - While the teacher works and nothing new shows, the page says that the teacher is working.
  - The learner can stop the teacher at any time. The part already written stays.
  - The learner can type while the teacher writes. They can send in that chat once the teacher has finished or is stopped. Other chats do not wait.
  - Two devices can send different messages in one chat at the same moment. The first one is sent. The second one stays in the box on its device.
- **FR-004** — Text, code, formulas and diagrams MUST show as in v2 FR-003. Code is coloured by its language. One press copies a whole block. The teacher MUST NOT be able to change or remove what the learner wrote.
  - A table in the teacher's answer MUST show as rows and columns, also in messages sent before this rule. Text, code and formulas in its cells show as in the rest of the answer. The table fits the width of the chat, and long text in a cell takes more lines. When the columns still do not fit, the table alone scrolls sideways, not the page. No cell is cut, and none is left out.
- **FR-005** — The learner MUST be able to send several lines, such as code or an error, exactly as they are.
  - Unsent text and pictures stay on that device until they are sent (v2 Edge Cases).
  - Some browsers do not allow this, for example in a private window. There, unsent text and pictures stay only while the page is open.
  - Deleting the subject also removes its unsent text and pictures, as v2.3 does for text.
- **FR-006** — The learner MUST be able to send pictures, with or without text.
  - On the computer, the learner can paste a picture or choose one. In the phone app, they can choose one or take one with the camera.
  - Plato makes a large picture smaller before it is sent. The words in a screenshot stay readable.
  - Plato refuses a picture that is too long, such as a long scrolling screenshot, and asks for it in parts. A picture is too long when both are true:
    - it is more than 4 times as long as it is wide;
    - Plato would have to shrink it to less than half its size.
  - Plato also refuses a file that is not a picture, and a picture it cannot read.
  - One message holds at most 4 pictures.

#### The teacher

- **FR-007** — Plato MUST call the teacher only when the learner sends a message or presses **Try again**. Nothing in Plato spends usage by itself. Each call tells the teacher:
  - the message and its pictures;
  - when this message and the one before it were sent, and the time now;
  - whether the teacher starts a new session, in which it cannot see the earlier chat;
  - which subject this is, by an id that stays the same when the subject is renamed;
  - the earlier messages that have no answer, because the teacher failed or was stopped before its first piece;
  - whether its last answer was stopped or failed, and which part of it the learner can see. The teacher can then go on from there.
- **FR-008** — When the teacher does not answer or stops partway, Plato MUST keep the message and the part already written, say what went wrong, and offer **Try again**.
  - There are four reasons:
    - usage has run out. When Claude gives the time that usage returns, Plato shows it;
    - Claude is not signed in on the computer;
    - the teacher could not reply: nothing was written;
    - the teacher could not finish: something was written.
  - The reason shows under the message when nothing was written. Otherwise it shows under the last piece.
  - Plato stops an answer after 3 minutes. The reason is then that the teacher could not reply or could not finish, as above.
  - Sometimes the teacher's profile does not load and another agent answers. Plato does not show or keep that answer. It says the teacher could not reply.
  - Trying again never shows the learner's message twice.
  - The learner can also send a new message instead. The reason and **Try again** then go away. The messages and the part already written stay.
  - When the learner stops an answer, nothing went wrong. Plato gives no reason and no **Try again**.
- **FR-009** — In a chat, the teacher MUST be able to do these things and nothing else:
  - write to that chat, look back at its earlier messages and pictures, and name its subject;
  - list, search and read the files of its own memory, create a file there, and change a passage in one. It cannot replace a whole file;
  - search the web;
  - read a public page, when a search in the same answer returned its address or the learner wrote the address in that chat.

  It cannot open other files on the computer, run commands, message anyone, or write to another chat. No page, picture or message can change this.

- **FR-010** — The outline, notes, reviews and what is known about the learner belong to the teacher. Plato MUST NOT keep, show or schedule them. In a chat, the learner can ask the teacher to show, correct or forget something. The teacher can then take it out of its memory. The messages in the chat stay until the subject is deleted.

#### Data

- **FR-011** — Deleting a subject MUST remove its chat and pictures from Plato, as in v2.3 FR-002. The teacher's memory and Claude's own record of the chat are outside Plato. They are not removed. The question before deleting says that the teacher's memory stays.
- **FR-012** — Plato's backups MUST hold the chats and their pictures. They do not hold the teacher's memory.
- **FR-013** — Upgrading to v3 MUST copy all of Plato's data first. If the copy fails, the upgrade stops and nothing changes.
  - After the copy, the upgrade removes the subjects made before v3, with their lessons and notes. It also removes the two texts in Settings (v2 FR-010). The Subjects page starts empty.
  - If the upgrade does not succeed, the guide's steps put Plato back as it was, from that copy.
  - After v3 has started without the old subjects, the ChatGPT sign-in is removed from the computer, with the account's name and email. The guide also says how to remove Plato in ChatGPT's own settings.
  - The next upgrade replaces the copy. Daily backups made before v3 are removed after 30 days, as before. Once the copy is replaced and those backups are removed, the old subjects are gone for good.
  - When a backup made before v3 is restored into v3, Plato removes the same things as at the upgrade: the old subjects, the two texts in Settings, and the ChatGPT account's name and email. The backup itself does not change.
  - After v3 has been used, going back to an earlier version is not supported.
- **FR-014** — An upgrade of Plato MUST NOT cut off the teacher. It waits until the teacher is not writing and the learner has been away for 5 minutes (v2 FR-007).

#### Words

- **FR-015** — Plato's new words MUST exist in English and Chinese and follow v2.1 FR-005. The wireframes hold the list.

### Changes to the Baseline

- v2 FR-001, FR-002, FR-005, FR-006 and FR-008, and v2.1 FR-009: the first meeting, the outline, the stops, the time limit and preparing are gone from Plato. The teacher decides how to teach.
- v2 FR-007: the work after a lesson is gone. Its rule for when the learner is there stays, for FR-014.
- v2 FR-009: source numbers are gone. The teacher says in its own words where something comes from.
- v2 FR-010: the two texts in Settings are gone (FR-010). The new teacher does not get them. It gets to know the learner from the start.
- v2 FR-011: the way the teacher teaches is in the agent's own profile and rules for teaching, outside Plato. In a chat, the teacher can read them and not change them.
- v2 lessons as built: the box took no text while the teacher was writing. Now it does (FR-003).
- v2 FR-012: Today becomes the Subjects page. It lists the subjects. The one with the latest message comes first. It says nothing about a next lesson. A subject opens its chat.
- v2 FR-014: the chat, its pictures and what the teacher reads from its memory now go to Anthropic, through Claude. Nothing goes to ChatGPT. The teacher may use what it remembers from another subject.
- v1.1's ChatGPT connection, **Manage usage** and the Connections page in Settings are gone. Settings is one page and holds the language only.
- v1.6 Assumptions, Deployment: v3 runs only on a Mac, as the always-running service. The Docker deployment is gone from Plato and its guides, because the teacher cannot run or sign in there.
- v2.4 is not released. The teacher's own search and reading (FR-009) replace its lookups.
- Plato's English words say teacher where they said tutor. The Chinese words stay.
- These stay: the passcode, the phone app, the backups, light and dark, the language choice and deleting a subject.

### Key Entities

- **Teacher** — A Claude Code agent with its own profile, rules for teaching and memory, kept outside Plato. It teaches every subject. Versions before v3 call it the tutor.
- **Subject** — One thing the learner is learning, with its one chat.
- **Chat** — Everything the learner and the teacher wrote in a subject, in order, with its pictures.
- **The teacher's memory** — The files the teacher keeps for itself: what it knows about the learner, outlines, notes and reviews.

## Success Criteria

### Measurable Outcomes

Tests use a scripted teacher, unless a line says otherwise. It records everything it is given and does what its script says.

- **SC-001** — A new subject takes one press on the Subjects page and one message.
  - After the teacher names the subject, the Subjects page shows the name.
  - The chat has no note, outline or lesson. The 200th message is answered like the first.
  - Each call gives what FR-007 lists, also after the subject is renamed.
  - The teacher can fetch the first message and a picture sent with it.
- **SC-002** — A chat of 2,000 messages opens at the last one within 1 s on the computer. Scrolling up reaches the first. No message is missing or shown twice, and each has its time.
  - This is checked at 390 and 320 px. If the chat is at its end when the keyboard opens, the last line stays whole above the box. If the learner has scrolled up, the chat does not jump to the end.
  - The next checks use a page of a phone's size with the processor slowed 4 times. The 2,000 messages hold 200 pictures, long code, formulas and diagrams. The chat opens within 2 s and does not fetch pictures far from the messages in view. After scrolling up to the first message, a typed character shows within 100 ms, and scrolling never stops for more than 200 ms.
  - The checks at phone speed run on a Mac before a release. How it feels on a real phone is recorded as not tested.
- **SC-003** — The scripted teacher waits 5 s after each piece.
  - Each piece shows before the next is sent. While nothing new shows, the page says the teacher is working.
  - **Stop** ends the writing within 1 s.
  - While the teacher writes, text can be typed and not sent, and a message in another chat is answered. Once the teacher has finished, the same text can be sent.
  - A message of several lines arrives as it was typed. Unsent text and an unsent picture are still in the box after the page is closed and opened.
  - Code, formulas and diagrams show as in v2 SC-002, at 320 px too. A copied block equals what the teacher sent, character for character.
  - A table of 2 columns with a long sentence in a cell, one of 8 columns, and one with code and a formula in its cells show as rows and columns, at 320 px too. No `|` or `---` of the table's own marks shows. The table of 2 columns needs no scrolling sideways. The one of 8 columns scrolls to its last column, and the page does not move sideways. A row with more cells than the header shows all of them. A table that is still being written ends up the same as one that comes whole. A `|` in a sentence or in a code block shows as typed.
  - In a Rust block, a keyword, a string and a comment have three colours. A block without a language has one.
- **SC-004** — Each case below is made to happen. The page shows the reason that FR-008 gives, in the right place, and everything written is still there.
  - Usage has run out, once with a return time and once without.
  - Claude is signed out.
  - The teacher fails before its first piece.
  - The teacher is killed after its second piece.
  - An answer takes more than 3 minutes, once with nothing written and once with one piece.
  - Another agent answers. A value planted in its answer is on no page and in none of Plato's rows.

  In each case, no call is made in 5 minutes without the learner. **Try again** then makes one call. Once the cause is gone, the message is answered and shows once.

  A new message is also sent instead of **Try again**: after a failure before the first piece, after a failure partway, and after a **Stop** before the first piece. Each time it makes one call. The call gives the teacher every message without an answer and the pieces the learner can see. The reason and **Try again** are gone.

- **SC-005** — These pictures reach the scripted teacher: one pasted on the computer, one chosen in the phone app, one sent without text, and one of 3000 × 300.
  - A 12-megapixel photo and a phone screenshot of 1179 × 2556 arrive with a longest side of at most 2,000 px.
  - Each of these is refused with its reason, and the text stays in the box: a 5th picture, a file that is not a picture, a picture that cannot be read, and a screenshot of 1179 × 10000.
  - The phone app's build holds the reason for using the camera, in English and Chinese. iOS shows it in the phone's language, not in Plato's.
  - Choosing a picture is checked on the iOS Simulator. The Simulator has no camera, so taking a picture is recorded as not tested.
- **SC-006** — The real Claude Code program runs with the teacher's real limits. A stand-in on the computer plays the model and makes each call, so this spends no usage.
  - These are refused: replacing a whole file of its memory; reading a file outside its memory, by an absolute path, by `../` and through a link; writing a file outside its memory.
  - These are refused too: running a command; messaging someone; reading another chat; writing in another chat; changing or removing what the learner wrote.
  - These addresses are refused: one that no search in that answer returned and the learner did not write; a private one that the learner wrote; a private one that a public page leads to.
  - These work: reading its memory, creating a file there, taking a planted fact out of one, looking back at the chat, naming the subject, writing to the chat, opening a public address from a search, and opening a public address the learner wrote.
  - The session offers only the tools that FR-009 needs.
- **SC-007** — A subject with a picture is deleted. A search of Plato's rows and files for values planted in it finds them only in the backups. The same search finds a copy planted in another subject (v2.3 SC-001).
  - Its unsent text and picture are gone from each device within 5 s after Plato is next opened there. Those of another subject are still in its box.
  - Restoring a backup made before the deletion brings back the chat and the picture.
- **SC-008** — A copy of v2.3 data is upgraded. Before that, values are planted in the old subjects, in the two texts in Settings, and in the ChatGPT account's name and email.
  - The Subjects page is empty, and the ChatGPT sign-in is gone. A search of Plato's rows and files finds the planted values only in the copy made before the upgrade and in the daily backups.
  - A backup made before v3, with the same values planted, is restored into v3. The Subjects page is empty. A search of Plato's rows and files finds the planted values only in the backups and in the copy made before the upgrade.
  - After one more upgrade and the removal of backups older than 30 days, no planted value is found.
  - The copy is made to fail: the upgrade stops, and v2.3 shows every old subject unchanged.
  - v3 is made to fail as it starts: the guide's steps bring back v2.3 with every old subject and the ChatGPT sign-in.
  - An upgrade is started while the teacher writes: it waits, and is applied within 2 minutes after FR-014 allows it.
- **SC-009** — No page of Plato mentions ChatGPT, in English or Chinese. Settings shows the language and nothing else. The new words pass the check of v2.1 SC-006.
- **SC-010** — The learner takes two lessons with the real teacher, at least a day apart, and sends at least 20 messages in all. This runs once, after the maintainer agrees to the usage. It passes when all of these are true:
  - For at least 90 % of the messages, the first piece shows within 10 s of **Send**, by Plato's records. A message that got no piece counts as a miss.
  - The second lesson starts with something from the first. Nobody tells the teacher to do this.
  - The learner sends a phone screenshot in one of the lessons. The teacher reads a line of its small text correctly.
  - The learner says they would open it again tomorrow.
- **SC-011** — Each of these happens while the scripted teacher writes:
  - The page is closed, or the phone is locked: in both cases, the whole answer is there on return.
  - Plato restarts: the written pieces stay, with **Try again**. No call is made in 5 minutes.
  - Two devices have the chat open: both show the same. **Send** or **Try again** pressed on both makes one call. When they send two different messages at the same moment, one is sent and the other is still in the box on its device.
  - Two chats are answered at once, and each changes another line of the same memory file: both changes are there.
  - The subject is deleted: the teacher is stopped within 1 s, and SC-007's search finds nothing outside the backups.

## Assumptions

- The teacher runs on the same Mac as Plato, with the Claude sign-in there.
- v3 needs a new build of the phone app. An app must give iOS a reason for using the camera. Without one, iOS closes the app when it opens the camera. The new build also works with v2.3. It is uploaded and installed before Plato is upgraded, on days the maintainer agrees to.
- The teacher and the maintainer's other work share one Claude plan. When its usage runs out, the chat stops until it returns. No way was found to set some usage aside for the teacher.
- A chat grows for months. Claude Code decides how much of it the teacher still sees. So the teacher writes what matters into its own memory while it teaches, and can look back at the chat (FR-009).
- The teacher reads the web and its own memory in one session. A bad page could talk it into putting something it remembers into a search. FR-009's rule on addresses removes most of this risk, not all.
- Out of scope: a reminder on the day a review is due, voice (v2.2), choosing between teachers, search in a chat, and sending files other than pictures.
