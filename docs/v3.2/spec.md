# Feature Specification: Plato v3.2

**Feature Branch:** Unassigned

**Created:** 2026-12-26

**Status:** Draft

**Baseline:** [Plato v3 specification](../v3/spec.md)

**Input** — The teacher can give options with a question, and the learner answers with one press. Typing still works for every question. Opening a chat and going back to Subjects change the page at once, also when its content takes a moment. This release needs no new phone app. It does not wait for [v3.1](../v3.1/spec.md), and v3.1 does not wait for it.

## User Scenarios & Testing

### User Story 1 - Answer with one press (Priority: P1)

As a learner, I want to press an option instead of typing it, so that a quick question gets a quick answer, on the phone above all.

**Why this priority** — It is the release.

**Independent test** — Let the teacher ask a question with options. Press one. The teacher answers it.

**Acceptance Scenarios**

1. **Given** a question with options, **when** the learner presses one, **then** it is sent as their message, the options fold into one line, and the teacher answers.
2. **Given** a question with options, **when** the learner types an answer and sends it, **then** the typed answer is sent, and the options fold and can no longer be pressed.
3. **Given** a question the learner cannot answer, **when** they press **Not sure**, **then** the teacher knows that they do not know it yet.

### User Story 2 - See the page change at once (Priority: P2)

As a learner, I want the page to change when I press, so that I know that Plato noticed.

**Why this priority** — The page changes today too, but only when its content is ready.

**Independent test** — Make Plato answer slowly. Open a chat, then go back to Subjects. Each time the page changes at once, and the content follows.

**Acceptance Scenarios**

1. **Given** the Subjects page, **when** the learner opens a chat, **then** the chat's page shows at once with the subject's name, and the messages follow.
2. **Given** a chat, **when** the learner goes back, **then** the Subjects page shows at once, and the subjects follow.

### Edge Cases

- The box holds unsent text or pictures when the learner presses an option: they stay in the box and are not sent.
- The same option is pressed twice, or on two devices: one message is sent.
- Different options are pressed on two devices at the same moment: the first one is sent. The other device then marks that one as chosen.
- Plato cannot be reached when the learner presses: the page says so as for **Send**, and the options can be pressed again. An option that did arrive is not sent twice.
- The teacher fails after the learner pressed: v3 FR-008 holds. **Try again** does not send the option a second time.
- Questions from before this release have no options and look as before.

## Requirements

### Functional Requirements

#### Options

- **FR-001** — The teacher MUST be able to give 2 to 4 options with the question that ends its answer.
  - Plato adds **Not sure** after them. It does not count as one of the 4. It is sent in the language that Plato has at that moment, and stays so in the chat.
  - An option is plain text without line breaks, at most 40 wide: 40 letters, or 20 Chinese characters. On a narrow screen a long option may take two lines. It is never cut.
  - Plato refuses options that are empty, too wide, the same as another one, or the same as **Not sure** in English or Chinese. The teacher can then write the question again.
- **FR-002** — Pressing an option MUST send it at once as the learner's message, with the option's whole text. What is in the box stays there.
  - Options show when the teacher's answer is complete, not while it is being written.
  - An option can be pressed when a message can be sent (v3 FR-003).
  - The learner can always type an answer instead.
- **FR-003** — Options MUST be open only while no message follows their question. After that they cannot be pressed.
  - Once the learner's message is in the chat, pressed or typed, the options fold into one line that gives their number, **Not sure** included. When the message is not sent, they stay open.
  - The learner can open the line to read all the options, and close it. The one that was pressed is marked as chosen. Opening it sends nothing.
  - When a chat is opened, every answered question is folded.
  - When the options fold, the question stays where it is on the screen. If the learner's message would then be out of view, the chat scrolls just enough to show it. The teacher's answer fills the space below. When it needs more, the chat follows it as before.
- **FR-004** — When the learner pressed an option, Plato MUST give the teacher the question, all its options, and the one that was pressed. For **Not sure**, it says that the learner does not know. The chat shows only the option's text.
  - When the teacher looks back at earlier messages (v3 FR-009), a question comes with its options and the one that was pressed. So it can understand a typed answer such as "the second one" on a later day.
- **FR-005** — Plato MUST NOT say or show whether an option is right. The teacher does that in its answer.

#### Changing pages

- **FR-006** — When the learner opens a chat or goes back to Subjects, the frame of the new page MUST show within 0.1 s, even when its content is not there yet.
  - The frame of a chat holds the subject's name and the box. The learner can type in the box once the messages are there.
  - The frame alone does not say that the page is loading. When the content takes longer, a loading state shows in its place. Content that comes quickly shows without it. The wireframes set the time.
  - When the content comes, the page does not jump. A chat is at its latest messages (v3 FR-002).
  - The learner can go back before the content is there.
  - When Plato cannot be reached, or does not answer within 5 s, the page says so. The content shows by itself when Plato answers again.

#### Words

- **FR-007** — Plato's new words MUST exist in English and Chinese and follow v2.1 FR-005. The wireframes hold the list.

### Changes to the Baseline

- v3 FR-007: a message that is an option also tells the teacher what FR-004 names.
- v3 FR-003: the learner cannot type in the box until the chat's messages are there (FR-006).

### Key Entities

- **Option** — One of the answers that the teacher gives with a question. The learner sends it with one press.

## Success Criteria

### Measurable Outcomes

All with the scripted teacher, in Chromium and WebKit, on the computer and at 390 and 320 px.

- **SC-001** — Questions with 2, 3 and 4 options each show them all, and **Not sure** last. An option of 20 Chinese characters and one of 40 letters are whole at each width. 1 and 5 options, an empty one, one of 21 Chinese characters, one of 41 letters, two that are the same, and one called **Not sure** in either language are each refused, and nothing of them shows.
- **SC-002** — Each option of a question is pressed, in a chat of its own, and **Not sure** too. One message with exactly that text is in the chat, and the teacher is called once. A text and a picture in the box are still there.
  - The teacher's record holds the question, all options and the pressed one. For **Not sure** it holds that the learner does not know. For a typed answer it holds none of this.
  - In a new session the teacher looks back. It gets the question with all its options, also when the answer was typed, and the pressed one when there is one.
  - An answer is held after its question and before its end. No option shows. When the answer ends, all of them show and can be pressed.
- **SC-003** — After a press, and after a typed answer, no option of that question can be pressed, also after a reload and on a second device. The options are folded into one line with the right number, for 2, 3 and 4 options. Opened, they are all there, and the pressed one is marked. After a typed answer none is marked. No option is marked as right or wrong.
  - Opening and closing the line sends nothing and calls no teacher.
  - In a chat longer than the screen, at its end, the question does not move when an option is pressed, nor while a short answer comes. A long answer is followed to its end. When the learner scrolled up before the press, their message is whole on the screen after it.
- **SC-004** — One message and one call result from each of these: two quick presses on one option, the same option pressed on two devices, two different options pressed on two devices, and a press whose answer is lost and which is then repeated. Both devices then mark the same option.
- **SC-005** — Plato is unreachable at a press: the page says so within the time of **Send**, no message shows as sent, the options stay open, and one can be pressed when Plato is back. The teacher is made to fail after a press: **Try again** gives an answer, and the option is in the chat once.
- **SC-006** — Each option is reached and pressed with the keyboard. A screen reader reads the question, the options as buttons, and which one is chosen. It reads whether the line is open or folded. On the phone, each option and the line can be pressed over a height of at least 44 pt.
- **SC-007** — Plato's answer is held for 3 s. A chat is opened, and the Subjects page is gone back to, 20 times each. The frame shows within 0.1 s of the press every time. The loading state shows later, and the content after the hold. With no hold, the loading state does not show.
  - The name in the chat's header does not change or move when the messages come. The chat is at its end.
  - Going back during the hold shows Subjects, and the chat does not open later.
  - Plato does not answer for 8 s: the page says so after 5 s, and not before. Then Plato answers, and the content shows with nothing pressed.
  - The request is refused at once: the page says that Plato cannot be reached, in the frame or on the whole page.
  - The request is lost on the way while Plato works: the page says so after 5 s, and the content then shows with nothing pressed.
- **SC-008** — A copy of v3 data is upgraded. Every message is as before, and a new question with options works. A backup restored into the new version holds the options and which ones were pressed.
- **SC-009** — The new words pass the check of v2.1 SC-006.

## Assumptions

- When the teacher gives options is a rule of the teacher, kept in its own memory. It gives none when it first asks for the learner's goal, for a review that is due, for explaining in the learner's own words, or for writing code. Plato does not check this.
- On the maintainer's computer the pages are measured before and after, while the computer is not busy: the time to the new page and the time to its content.
- Out of scope: choosing several options, options with pictures or code blocks, taking back a press, and keeping chats on the phone.
