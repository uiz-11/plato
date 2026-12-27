# Feature Specification: Plato v3.3

**Feature Branch:** Unassigned

**Created:** 2026-12-27

**Status:** Draft

**Baseline:** [Plato v3 specification](../v3/spec.md), with [v3.1](../v3.1/spec.md) and [v3.2](../v3.2/spec.md)

**Input** — **Reviews** is a chat of its own, above the subjects. The learner opens it and presses **Start**, and the teacher asks questions from all subjects for at most 15 minutes. The teacher chooses the questions. The chats of the subjects have no reviews any more. When a lesson or a review is over, Plato leaves the teacher a note, so that the teacher sums it up for the learner and prepares the next lesson. This release needs no new phone app.

## User Scenarios & Testing

### User Story 1 - Review in one place (Priority: P1)

As a learner, I want one place for reviews, so that I do not have to find the subject or remember what is due.

**Why this priority** — Reviews are spread over the subjects today. A subject that was last used long ago is hard to find.

**Independent test** — Let reviews be due in two subjects. Open **Reviews** and press **Start**. The teacher asks about both. After 15 minutes the teacher answers once more and ends the review.

**Acceptance Scenarios**

1. **Given** a review due in any subject, **when** the learner opens Subjects, **then** **Reviews** is above all subjects and says that there is something to review.
2. **Given** a review due, **when** the learner opens **Reviews** and presses **Start**, **then** the teacher asks the first question and names its subject.
3. **Given** a review that runs for 15 minutes, **when** the learner answers the question that is open, **then** the teacher responds to it and asks no other.
4. **Given** nothing due today, **when** the learner opens **Reviews**, **then** the page says so, there is no **Start**, and the teacher is not called.

### User Story 2 - The teacher knows when a lesson or a review is over (Priority: P2)

As a learner, I want the teacher to know that a lesson or a review is over, so that I get a summary without asking for it.

**Why this priority** — The teacher finds out today only when somebody asks.

**Independent test** — Have a short lesson and stop writing. An hour later the teacher's note names the subject and the times. Finish a review: its note is there at once.

**Acceptance Scenarios**

1. **Given** a lesson with at least 3 messages from the learner, **when** an hour passes without a message in that chat, **then** Plato leaves the teacher one note.
2. **Given** a lesson that got its note, **when** the learner writes in that chat again, **then** a new lesson starts.
3. **Given** a review in which the learner answered, **when** it is over, **then** Plato leaves the teacher one note that says that it was a review.

### Edge Cases

- The learner leaves in the middle of a review and comes back within its time: it goes on, and **Start** is not needed. Between 15 and 30 minutes they can still answer the open question. Later, the review is over. What was not asked keeps its date.
- The learner has no subject yet, or no subject has a row in its review file: nothing is due.
- A row in a review file cannot be read: it counts as due, so that it is not forgotten. The teacher corrects it.
- The learner learns something new today: its first review is due on the next learning day.
- A subject is deleted: its rows do not count any more, and the teacher is not told of it.
- **Start** is pressed twice, or on two devices: one review starts.
- The teacher fails after **Start**: v3 FR-008 holds. The time of the review runs on.
- The learning day changes during a review: the review goes on.
- The computer sleeps when a lesson ends: the note is written after it wakes.

## Requirements

### Functional Requirements

#### Reviews

- **FR-001** — Subjects MUST show **Reviews** above all subjects, also when there is no subject. It says one of three things: that there is something to review today, that the learner has reviewed today, or that nothing is due today. It says nothing about how many reviews are due or for how long.
  - From the beginning of a review until the next learning day, it says that the learner has reviewed today, also when another review is due.
  - A review is due when its next date is today or earlier, in the teacher's review file of any subject that the learner has. "Today" is the current learning day, which starts at 04:00, as in v1.6 FR-009.
  - The file is a plain table. Its first line is the heading, `知识点 | 上次日期 | 结果 | 间隔 | 下次日期 | 出自哪节`. Each other line that is not empty is one row with the same six cells. A line right under the heading that holds only `-`, `:`, `|` and spaces is part of the heading, not a row. The fifth cell holds the next date.
  - A date is written as `2027-01-08`. A row with `-` in its place is not due. A row with anything else there, or with nothing, is due. So is a file that is there and cannot be read. A first line that is not the heading counts as a row. A subject without a file has nothing due.
  - Plato reads these files and never writes them. It keeps no copy. From these files, the page is told only which of the three things to say, and whether **Start** shows.
  - A change in a file shows the next time Subjects or **Reviews** is opened.
  - This spends no usage.
- **FR-002** — **Reviews** MUST be one chat that is always there. It works like the chat of a subject, except as this section says.
  - It cannot be renamed or deleted. Earlier reviews stay in it.
  - While no review runs, the learner cannot write in it. When a review is due, it shows **Start**, and says that a review takes at most 15 minutes. When none is due, it says so, and the teacher is not called. Which of the two shows is decided when the page is opened. Coming back from another app or tab counts as opening it.
  - Opening it sends nothing and spends no usage.
  - When a review is due but a message cannot be sent, for example because Plato cannot be reached (v3.2 FR-002), **Start** shows but cannot be pressed.
- **FR-003** — **Start** MUST begin a review. It sends **Start** as the learner's message, in Plato's current language, and the teacher answers with the first question.
  - Only one review runs at a time. Another press, also on another device, starts nothing, and that device shows the review that runs.
  - A press on a page that was opened earlier, when nothing is due any more, starts nothing. The page then says that nothing is due.
  - The review begins when the message is in the chat, not at the press. When it is not sent, the page says so as for **Send**, and the button can be pressed again.
- **FR-004** — A review MUST have a time of 15 minutes. It runs from the beginning of the review, also while the learner is away or the teacher writes.
  - Nothing is interrupted at 15 minutes. From then on, 15:00 included, the learner can still send one message, and the teacher ends the review with its answer to that one.
  - The teacher can end a review earlier, when nothing is left to ask or the learner wants to stop. The review is over when that answer is complete. When it is the answer to a message sent before 15 minutes, and it fails or is stopped, the review goes on. The teacher cannot do this in the chat of a subject.
  - The review is over when the answer to the message after 15 minutes is complete, and 30 minutes after its beginning in any case. When the teacher is writing at 30 minutes, the review is over when that answer has ended.
  - When the learner stops the answer to the message after 15 minutes, the review is over. When that answer fails, **Try again** works until the 30 minutes are over.
  - When a review is over, Plato takes no message in **Reviews** but **Start**, also from a page that was opened earlier. Such a message is not in the chat, and the teacher is not called. That page then looks as after any review, and the text is kept for the next one.
  - When a review is over, the options of its last question cannot be pressed any more, and **Try again** does not show.
  - What is in the box stays there for the next review. When Plato listens or makes the text at that moment, it stops, and what was said is lost. No message says so.
  - The page shows no countdown. Leaving it, or a restart of Plato, changes nothing about the time.
  - When a review is over and the page stays open, neither **Start** nor the words for nothing due appear. They show when **Reviews** is opened next. **Start** can show again on the same day.
- **FR-005** — In a review, Plato MUST give the teacher with each message:
  - that it is a review, when it began, and how many minutes are left, or that the time is up;
  - the id and name of each subject that the learner has, and which of them have a review due. It does not say what is due.
- **FR-006** — Each review MUST begin with a new session of the teacher. The teacher can read and change its memory of every subject. It is not given the messages of earlier reviews or of the subjects' chats, and cannot look them up. This includes a message of the last review that has no complete answer.

#### The end of a lesson or a review

- **FR-007** — When 60 minutes pass in a chat with no new message from the learner and no answer from the teacher, Plato MUST leave the teacher one note about that lesson.
  - The 60 minutes run from the learner's last message or from the end of the teacher's answer, whichever is later. An answer that was stopped or failed has ended too. **Try again** starts a new answer.
  - A lesson is all messages since the chat's last note. A lesson with fewer than 3 messages from the learner gets no note. An option counts as a message from the learner.
  - A lesson that is not due a note goes on when the learner writes again on the same learning day, or before the 60 minutes are over. Otherwise a new lesson starts, and the earlier messages are left out for good.
  - The note holds the subject's id and name, when the first and last messages were sent, and whether the learner's last message still has no complete answer. It holds no text or picture from the chat.
  - A review gets a note when it is over (FR-004), without the 60 minutes. A review in which the learner sent nothing after **Start** gets none. The note says that it was a review, in place of the subject. The other parts are the same, and so are the rules below.
  - Each note is a file of its own in the teacher's folder. Plato writes it and never changes or deletes it. The teacher deletes it after reading it, in its own session and not in a chat of Plato.
  - When the note cannot be written, Plato tries again until it can. A lesson ended when the 60 minutes were over. Messages sent after that belong to a new lesson, and the late note is the same as one written in time.
  - A lesson or a review gets its note once, also when Plato restarts and when the teacher has deleted the note.
  - Messages from before the upgrade to this release, or from before a backup was restored, get no note and do not count.
  - When a subject is deleted, a note that is not written yet is not written. One that is there stays, and the teacher deals with it.
  - Writing it spends no usage.

#### Words

- **FR-008** — Plato's new words MUST exist in English and Chinese and follow v2.1 FR-005. The wireframes hold the list.

### Changes to the Baseline

- v3 FR-010: Plato still does not keep, show or schedule reviews. It may read their next dates, to say that one is due, and it keeps the time of a review.
- v3 FR-001: there are still no lessons for the learner to see. Plato uses the word only to decide when to write a note (FR-007).
- v3 Assumptions: a reminder on the day a review is due was out of scope. **Reviews** on Subjects now does a part of it. Nothing is sent to the learner.

### Key Entities

- **Review due** — A row of the teacher's review file whose next date has come or cannot be read. A file that cannot be read counts as one too.
- **Review** — From **Start** until the teacher has ended it or its time is over (FR-004). Its questions come from all subjects.
- **Lesson note** — What Plato leaves the teacher when a lesson or a review is over (FR-007).

## Success Criteria

### Measurable Outcomes

With the scripted teacher and a clock that the test sets, in Chromium and WebKit, on the computer and at 390 and 320 px, unless a line says otherwise.

- **SC-001** — **Reviews** is above the subjects, with none, one and 20 of them, and the subjects are in the same order as before.
  - The files have the form of FR-001. The heading alone never makes a review due, also with a line of dashes under it.
  - Each of these alone makes a review due: a next date of yesterday, one of today, a row that has a word as its date, a row without a date, a row in place of the heading, and a file that cannot be opened.
  - None of these does: a next date of tomorrow, `-`, a file with only its heading and empty lines, no file, and a row due today in the folder of a subject that was deleted.
  - At 03:59 a review dated today is not due. At 04:00 it is, when the page is opened next.
  - With Plato running, a date in a file is changed from tomorrow to today and back: what **Reviews** says changes each time the page is opened next.
  - A review begins, with another one still due: **Reviews** says that the learner has reviewed today, also after a reload, on a second device and after Plato restarts. At 04:00 it says again that there is something to review.
  - The review files are the same bytes afterwards. No answer of Plato to the page holds a unique word planted in a row; the same search finds the word in the file.
- **SC-002** — **Reviews** is opened 10 times with a review due, and 10 times with none due: no message is sent and the teacher is not called. **Start** shows each of the first 10 times and never in the others. There is no way to write, to rename or to delete the chat. A rename and a deletion that are sent to Plato directly are refused.
  - **Start** is pressed once: one message and one call. The message is “Start”, and “开始” with Plato in Chinese. Two quick presses give the same. So do presses on two devices, at the same time and one 5 minutes after the other: the second device shows no error, and shows the review.
  - Two pages show **Start**. A review is begun and ended on one, and nothing is due any more. **Start** is pressed on the other: no message, no call, and the page says that nothing is due.
  - Plato becomes unreachable at the press, and the message is not sent: no review runs, and the button works when Plato is back.
  - The teacher is made to fail after **Start**: **Try again** gives an answer, and the message is in the chat once.
- **SC-003** — The time, with the learner's messages at 1, 14 and 16 minutes after the beginning:
  - What the teacher is given says 14 minutes left, 1 minute left and that the time is up. Each time it holds the id and name of each subject, and not those of a deleted one. Of three subjects, two have a review due: it names those two as due, and holds no word of their rows. In the chat of a subject, none of this is given.
  - After the answer to the message at 16 minutes the learner cannot write. The page shows neither **Start** nor the words for nothing due until it is opened again. Then it shows **Start** when a review is still due, and the words for nothing due when none is.
  - A message is sent from a page that was opened before the review was over, and one directly to Plato: neither is in the chat, and the teacher is not called. The text of the first is in the box of the next review.
  - A message at 14:59 is not the last one, and one at 15:00 is.
  - The teacher tries to end the review from the chat of a subject: the review goes on.
  - In another run the learner sends nothing after 14 minutes. At 29 minutes they can write, and at 31 they cannot. Text that was in the box is there in the next review.
  - The teacher ends the review with its second answer, at 5 minutes: the learner cannot write once that answer is complete. In another run the teacher says goodbye without ending it: the learner can write until the times above. In a third run the answer that ends the review is stopped: the learner can still write.
  - The answer to the message at 16 minutes is stopped: the learner cannot write. In another run it fails, and **Try again** gives an answer at 20 minutes. In one more run it fails and is left alone: at 31 minutes **Try again** is gone. The teacher ends the review in its answer to the message at 16 minutes, and the learner stops that answer: the review is over. A review ends with open options: they cannot be pressed. A review ends while Plato listens: it stops, and no text comes.
  - An answer begins at 29 minutes and takes 2 minutes. It is complete in the chat. The page is opened again at 30 minutes, while the teacher writes: **Start** does not show. The note comes after the answer, and says that the last message has a complete answer.
  - The page is closed at 3 minutes and opened at 10, and in another run Plato is restarted: the review goes on, without **Start**, and the minutes left are right.
  - A review begins at 03:55: at 04:05 it still runs.
  - Two reviews on one day: the teacher's second session is new. A unique word planted in the first review and another in the chat of a subject are not in what it is given, also when the teacher looks for them, and a word in the teacher's memory can be read. The same holds when the word is in a last message that got no answer. As a control, the teacher finds a word of the review that runs.
- **SC-004** — A chat with 3 messages of the learner is left alone. At 59 minutes there is no note, and at 61 there is one. It holds exactly the parts of FR-007, and a unique word planted in the chat is not in it. Plato is restarted: there is still one. The learner writes 3 more messages: an hour later there is a second note, which starts at the first of them.
  - A chat with 2 messages gets none. The learner writes 1 more on the same learning day: an hour later there is a note, which starts at the first of the 3. In another run the third message comes on the next learning day: there is no note. With 2 more messages on that day there is one, which starts at the first message of that day. In a third run there are 2 messages at 03:50 and 1 at 04:05: there is one note, which starts at 03:50.
  - The teacher deletes a note, and Plato is restarted: the note does not come back. Two subjects each get 3 messages, and one of them is deleted 30 minutes later: only the other one gets a note. A subject with a note is deleted: the note is still there, with the same bytes.
  - The teacher is still writing an answer 60 minutes after the learner's last message: the note comes 60 minutes after the answer ends. The same holds for an answer that was stopped and one that failed, and each of these notes says that there is no complete answer. **Try again** is pressed after 50 minutes: the note comes 60 minutes after the new answer ends.
  - The teacher's folder cannot be written when the note is due, and can be 10 minutes later: the note is there within 2 minutes of that, once, also when Plato is restarted meanwhile. The learner writes 3 more messages before it can be written: they are not in that note, and get one of their own an hour later.
  - A review gets one note, within 1 minute of its end: when the teacher ends it, after the answer to the message at 16 minutes, and at 30 minutes. One answer of the learner is enough, and so is one option. With only **Start** there is no note. The note says that it was a review and names no subject, and no lesson note comes an hour later. Plato is restarted at 20 minutes and is back at 40: the note is there once.
  - The computer's clock jumps ahead 3 hours, as after sleep: the note comes within 2 minutes, once.
  - The teacher is not called in any of this.
- **SC-005** — The button is reached and pressed with the keyboard, and a screen reader reads what **Reviews** says with its name. On the phone the button can be pressed over a height of at least 44 pt.
- **SC-006** — A copy of v3.2 data is upgraded: every message is as before, and **Reviews** is there and empty. A chat whose last message is older than the upgrade gets no note. One with 2 messages before the upgrade and 1 after it gets none either. A backup with a lesson that had no note yet is restored: that lesson gets none, and a lesson after it gets one.
- **SC-007** — The new words pass the check of v2.1 SC-006.

## Assumptions

- How the teacher reviews is a rule of the teacher, kept in its own memory. It chooses the questions, asks one at a time and names the subject of each. A point is reviewed 3 times, after 1, 7 and 30 days, and more often when it was forgotten. The same day as this release, the teacher stops asking reviews in the chats of the subjects. Plato does not check any of this.
- A review takes about 6 to 8 questions. This is an estimate of the teacher and was not tried.
- Plato only writes the note. The teacher's own session waits for it and sums up then, outside Plato. When that session is closed, the note waits until it is open again. A note holds nothing that was said, so the summary comes from what the teacher wrote down during the lesson or the review.
- In a review the teacher cannot look at the subjects' chats. So a row in the review file has to say enough for a question.
- The learner has to open Plato to see that a review is due. A message to the phone was left out: it needs a new phone app or an outside service.
- Out of scope: a page for the outline and progress, a time for reminders, reminders outside Plato, a choice of the subject or the length of a review, and counting how many reviews are due.
