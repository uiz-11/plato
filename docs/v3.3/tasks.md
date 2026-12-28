# Tasks: Plato v3.3

**Input** — [Implementation plan](plan.md)

**Prerequisites** — [Specification](spec.md), [wireframes](wireframes/details.html) and plan merged. v3.2 released, or at least its T003 and T004 merged.

**Tests** — With the scripted teacher; no task spends usage. Each new test fails when the behaviour it covers is removed, including its call site. A test that something did not happen first shows that its cause did.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. One task is one pull request. Choices a task leaves open are settled in `decisions.md` before its code. Decision numbers: T001 D1–D19, T002 D20–D39, T003 D40–D59, T004 D60–D79, T005 from D80.

## Phase 1 — Reviews

- [ ] T001 [P] [US1] The chat Reviews and what is due (plan: [The chat](plan.md#the-chat), [What is due](plan.md#what-is-due), [Upgrade](plan.md#upgrade-backups-and-going-back)). The migration, the server side only; nothing shows on a page yet. Verify:
  - Every kind of row and file in SC-001's lists, one at a time, through the function that Subjects will ask. Each file is on disk in a classroom folder. The same with a byte order mark, the line ends of Windows, spaces around cells, a `|` at both ends, and a line of dashes under the heading: with a next date of tomorrow none of them is due, and with one of today each is.
  - A row of 5 cells, a date that is not on the calendar (2027-02-30), a link in place of the file, and a folder of its name are due.
  - 03:59 and 04:00 of SC-001. A review that began at 03:55 counts for the day before.
  - The files have the same bytes and the same time of change afterwards.
  - Reviews is not in the list of subjects. Deleting it is refused and every row of it is still there; deleting another subject in the same test works.
  - A copy of v3.2 data: every message is as before, Reviews is there and empty, and it is there once after a second start. A backup from before v3 restored: Reviews is there.
- [ ] T002 [US1] A review on the server (plan: [A review](plan.md#a-review), [What the teacher gets](plan.md#what-the-teacher-gets)). Needs T001. It starts with the first try the plan names. Settle in `decisions.md` before the code, so that T003 can start on them: the fields of `start`, `opened` and of the state. Verify:
  - The lines of SC-002 and SC-003 on messages, calls, refusals and what the teacher is given. Two presses at the same moment, 20 times, give one review, one message and one call.
  - Each row of the plan's table of states, each action in each state: taken or refused as it says. For each refusal the chat and the teacher's record are the same afterwards, and the same request a moment earlier, while it was allowed, is taken.
  - Minute 14:59 and 15:00, 29:59 and 30:00. An answer that runs over the 30 minutes and then is complete, is stopped, and fails: the review is over each time, and **Try again** is refused after the last.
  - SC-003's line on a page that is closed and a Plato that is restarted, also with the minutes that the teacher is given.
  - Plato is killed while it writes the answer to a message sent before the 15 minutes, and to one sent after them. Back before the 30 minutes, **Try again** and a message are taken or refused as the table says. Back after them, the review is over: both are refused, and only **Start** is taken.
  - A message at 14 minutes fails, and **Try again** is pressed at 16: the teacher is told that the time is up. The answer does not end the review, and the learner can send one more message.
  - `end_review` in an answer that is complete, stopped, failed, and whose Plato is killed: only the first ends the review. It is not in the list of tools of a subject's chat, and a call of it there is refused.
  - The unique words of SC-003, looked for in all that the second review's teacher is given and gets from `look_back`; a picture of the first review by its id; and an address the learner wrote in the first review, which `read_page` refuses. Each is found by the teacher of the review it belongs to.
  - A test compares the fields and the tool's words with what the code checks.
- [ ] T003 [US1] The pages (plan: [The pages](plan.md#the-pages)). Needs T002, and v3.2's T003 and T004. It takes the gate away. Settle in `decisions.md` before the code: what counts as opening the page, and how the cover's frame is shared. Verify, in Chromium and WebKit, on the computer and at 390 and 320 px:
  - Wireframes A, B and C: sizes, words and each row of C's table, in both languages, light and dark.
  - SC-001 on the page, SC-002, SC-005, SC-007, and SC-003's lines on the page. The end of a review reaches an open page within 5 s when the teacher ends it, and within 1 minute at 30 minutes.
  - The box goes while it holds text and a picture, while Plato listens, and while Plato makes the text. The messages do not move by more than 1 px, also with a line above the box, with a box of five rows, and on a touch screen with the focus in an empty box. Opened again, the page has no empty place. The text and the picture are in the box of the next review, once.
  - Subjects and Reviews are left for another tab and shown again after a file changed: both say what holds now. A page that stays in view does not change.
  - On a server without `PLATO_TEST_HOOKS`: one review from **Start** to its end.
  - Subjects is opened with the answer held for 3 s, with v3.2's test: the box is there with its name, and nothing moves when the rest comes.
  - In the Simulator, with the phone app that the maintainer has and with the one of `main`, which moves the chat with the keyboard (v3.1 D120): Reviews opens and the swipe leaves it. The review ends with the keyboard open and an empty box: the keyboard closes, the messages go down by its height and no further, and the page has its full height again.

## Phase 2 — Notes

- [ ] T004 [US2] Notes for the teacher (plan: [The end of a lesson](plan.md#the-end-of-a-lesson)). Needs T002. Verify, with a teacher's folder made for the test:
  - Every line of SC-004, SC-006's lines on notes, and SC-003's note after an answer that runs over the 30 minutes. The files are read from the disk and compared whole.
  - A message, and **Try again**, that come 61 minutes after the last one and before the worker looked: the note has the times of the old lesson, and the message is in the next.
  - A backup is made during a review and restored 10 minutes after the review began: only **Start** is taken, and no note comes.
  - A start that applies a restore is killed before the marking, after it, and right after the swap, and started again: each time only the lessons after the restore get notes.
  - Plato is killed at each step between the end of the lesson and the row that says the file was written, and started again: one note each time, whole. No file with the other ending is taken for a note.
  - A file that already has the note's name keeps its bytes.
  - A review ends right after a look of the worker: its note is a file within 5 s. This holds when the teacher ends it, when the answer to the last message is complete without `end_review`, and when that answer is stopped.
  - 200 chats of 500 messages with nothing to do: a look of the worker takes less than 100 ms on the Mac.
  - The tools of a chat cannot list, read or change a note: an absolute path, `..` and a link are refused.
  - The owner's real teacher folder is not touched by any test: a run without a folder made for it writes nothing.

## Phase 3 — The release

- [ ] T005 The release (plan: [Verification](plan.md#verification)). Needs T001 to T004, and a day the maintainer agrees to. In this order:
  - SC-001 to SC-007 on the merged `main`, and SC-006 of v3 on the Mac.
  - The teacher's new rules are ready: no reviews in the chats of the subjects, and reviews in Reviews. They are put in place in the same hour as the upgrade, not before it. The old ones are kept beside them.
  - A backup, and then the upgrade. After it: every subject and message is as before, Reviews is there, and no note was written for an old chat.
  - Recorded as not tested: a real iPhone, and how a real teacher keeps the time.

## Dependencies

| Task | Needs                                                        |
| ---- | ------------------------------------------------------------ |
| T001 | None                                                         |
| T002 | T001                                                         |
| T003 | T002; v3.2 T003 and T004                                     |
| T004 | T002                                                         |
| T005 | T001 to T004, v3.2 released, a day the maintainer agrees to  |
