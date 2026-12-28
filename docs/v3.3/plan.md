# Implementation Plan: Plato v3.3

**Branch** — `docs/v3.3-plan` | **Date** — 2026-12-27 | **Spec** — [Plato v3.3](spec.md)

**Input** — [Feature specification](spec.md) and the [v3.3 wireframes](wireframes/details.html)

**Baseline** — `main` at the time of the first task: v3.2 with all its tasks.

## Summary

**Reviews** is a chat like any other, made once by a migration under an id of its own, so messages, answers, options, voice and pictures work in it as they are. A new table holds each review: where it begins in the chat, when, and whether it is over. The server alone decides what a review still takes; the page only shows it. Each review gets a new session of the teacher, and nothing from before the review's first message is given to the teacher.

What is due is read from the teacher's files each time it is asked for, and kept nowhere. The notes are worked out from the times in the chat, saved in the database first, and then written as files.

## Technical Context

As in v3.2. No new dependency and no setting. One migration. No new phone app: the address of Reviews has the form of a chat's.

## Constitution Check

- Learner data: a note file holds a subject's id and name and two times. It is outside Plato's data, in the teacher's folder, so deleting a subject and restoring a backup do not touch it, as the spec says.
- Usage: **Start** makes at most one answer, as **Send** does. Opening Reviews, reading what is due and writing notes call nobody.
- Outbound requests: none new.

## Project Structure

```text
lib/db/migrations/                  # new: the chat, `review`, `lesson_note`, a column of `lesson`
lib/teacher/reviews-due.ts          # new: reads a review file; what is due
lib/teacher/reviews.ts              # new: the state of a review, its beginning and its end
lib/teacher/lesson-notes.ts         # new: when a lesson is over; the note files
lib/teacher/memory-files.ts         # changed: a read that tells a missing file from one that cannot be read
lib/teacher/actions.ts, chat.ts     # changed: the gate of a review; what the teacher is given
lib/teacher/teacher-tools.ts        # changed: the tools of a review
lib/teacher/worker.ts               # changed: ends reviews, makes and writes notes
lib/teacher/subjects.ts, delete-subject.ts  # changed: pass over Reviews
lib/db/files.ts                     # changed: a restored backup
app/api/chat/[id]/[action]/route.ts # changed: `start`, `opened`
components/plato/teacher/           # changed: the box on Subjects, the page Reviews
test/scripted-teacher.mjs           # changed: ends a review, waits to be let go
```

## Implementation Details

### The chat

Serves FR-002. The migration adds one `subject` row and one `lesson` row with a `session_id`, both with the id `reviews`. A page makes ids of 8 characters or more, so none can take it. Its address is `/chat/reviews`.

- The list of subjects, what is due and the fields of FR-005 pass over it. Deleting it is refused, and `name_subject` is not among the tools of a review. The learner has no way to rename a subject by hand today, so there is no address to refuse; a test sends the forms that such a request would have and gets not-found.
- v3's start removes subjects without a chat. Reviews has one, so it stays, also when a backup of v1.6 or v2 is restored.

### What is due

Serves FR-001. One function takes the learning day and gives, for each subject, whether a review is due. It reads `subjects/<id>/reviews.md` in the classroom folder, through `lib/teacher/memory-files.ts`, so a link is not followed.

- **No file** is nothing due. Today's read fails in one way for both, apart from its words, so it gets an answer of its own for a missing file. Without `PLATO_TEACHER`, or without the classroom folder, nothing is due either. A link, a folder of that name and a file without permission cannot be read.
- **A row** — A line is cut at `|` after a `|` at its beginning and its end is taken away. Spaces around a cell, a byte order mark and the line ends of Windows do not count. A line right under the heading that holds only `|`, `-`, `:` and spaces is passed over; anywhere else it is a row.
- **The fifth cell** — A real date on the calendar, as `2027-01-08`, is due when it is not after the learning day. `-` is not due. Anything else is, and so is a row with fewer cells. More than six cells: the fifth still counts.
- **What the page gets** is one word: something to review, reviewed today, or nothing. Reviewed today comes first. It holds when a review began on this learning day, whatever is due. Whether **Start** shows is told apart from this word, since another review can be due on the same day.

Read when Subjects or Reviews is opened, at **Start**, and for each message of a review. Never kept, and never sent to the page.

### A review

Serves FR-003, FR-004 and FR-006. A row of `review` holds the entry it begins with, when it began, the entry that was its last message, and when it ended. One function gives the state from the row, the chat's last turn and the time. Every action asks it, and so does the page's stream. So the page has no rule of its own about time.

| State     | When                                                                                               | Takes                                                |
| --------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| open      | not ended, less than 30 minutes, no last message                                                      | a message, an option, **Stop**, **Try again**        |
| last      | the last message is in the chat, and its answer is being written, or failed before the 30 minutes  | **Stop**, **Try again**                              |
| finishing | 30 minutes are over, and an answer is being written                                                | **Stop**                                             |
| over      | anything else                                                                                      | **Start**                                            |

- **Start** is an action of its own. In one transaction, in this order: an id that was taken answers as a duplicate; a review that runs answers with its state, without a message; nothing due answers so; otherwise the message, the review, a new session id and the turn are saved. So two presses, on one device or two, begin one review.
- **The time** is counted from the message's time. A message taken at 15:00 or later is the last. The minutes left are rounded up. A clock that was set back counts as 0 minutes gone.
- **The teacher ends it** with a tool, `end_review`, which only a review has. As with options, the wish waits in memory with the turn. The transaction that saves the end of a complete answer ends the review; a stopped or failed answer ends nothing by it.
- **Ending the row** — A review can be over by the table before its row says so. One function ends every row like that, with its note, in one transaction, and wakes the page. It is called at the end of each turn, however it ended, by the timer at 30 minutes, by the worker, when Plato starts, and by **Start** before it begins the next review.
- **At 30 minutes** a timer calls that function. The timer is set when a review begins and when Plato starts. The worker looks as well, so a timer that was lost costs at most a minute on the screen. A message is refused at 30 minutes in any case, since the state comes from the time.
- **A new session** — A turn begins its session when no earlier turn belongs to the review, instead of when it is the chat's first. The fields, `look_back`, `see_picture` and the words that `read_page` takes addresses from all begin at the review's first entry. The page still shows everything.

### What the teacher gets

Serves FR-005. In a review the fields have no `subject_id` and `subject_name`. They have instead:

| Field      | Holds                                                                                           |
| ---------- | ----------------------------------------------------------------------------------------------- |
| `review`   | `began_at`, and `minutes_left` or, from 15 minutes on, `time_is_up`                             |
| `subjects` | for each subject its `id`, its `name`, and `review_due`: whether a review is due in it          |

They are worked out for each message, and again for **Try again**. The words of `end_review` say when to use it. What the teacher asks and how is a rule of its own, not part of Plato.

### The pages

Serves FR-001 to FR-004 and FR-008.

- **Subjects** gets the box above its title. The frame of v3.2's cover has the box too, with its name alone.
- **Reviews** is the page of a chat, with three differences: no ⋯, no box unless a review runs, and in its place **Start** or the sentence for nothing due. Which of these two is decided by the server when the page is opened. Coming back to the page asks again, with the action `opened`. The page drops it when a review begins, and it does not come back at the end of the review. So neither shows on a page that stays open.
- **When a review is over**, the stream says so. The page takes the box away and keeps its place, empty and as high as it was, with any line above the box, until the page is opened again. So the messages do not move; with the phone's keyboard open they go down with it and no further. The element around the box stays, since the page's part of the keyboard looks for it (v3.1 D120). Its height is measured first, and then the page takes the focus from the box: an empty box has two rows while it has the focus and one without. It closes options and **Try again**, and stops the microphone as when a chat is left. The unsent text and pictures stay where the box keeps them today, under the chat's id, so the next review has them.
- **A page that did not hear of the end** sends a message and gets 409 with the state. It then looks as above, and the text stays.
- **The cover** of v3.2 has a frame for Reviews: the header without ⋯, and no box.

### The end of a lesson

Serves FR-007. `lesson` gets a column that says up to which entry a chat is dealt with. A lesson is what comes after it. One function closes a lesson. It runs for every chat but Reviews at each look of the worker, once a minute, and for one chat before a message or **Try again** is taken there. So a message that comes after the hour, but before the worker looked, is not taken into the old lesson.

- **Quiet** is the time since the learner's last message or the end of the last turn, whichever is later. While a turn runs there is none.
- **After 60 minutes with 3 messages or more** from the learner, one transaction saves the note and moves the column to the last entry.
- **With fewer**, nothing is saved. When the learner writes again after the 60 minutes and on another learning day than their last message, the column moves first, and the old messages are left out.
- **A review** saves its note in the transaction that ends it, if the learner sent something after **Start**. The worker is woken then, so the file does not wait for its next look.

**The note** is a row of `lesson_note` with everything the file will hold, so a late file is the same as one in time: whether it was a lesson or a review, the subject's id and name, the time of the learner's first message, the time of the last message of either side, and whether the learner's last message has no complete answer. It goes with its subject, so nothing is written for a subject that was deleted first.

**The file** is `~/.claude/agent-memory/<PLATO_TEACHER>/lesson-notes/<time>-<id>.md`. The folder is beside the classroom and not in it: a chat's tools reach only the classroom, so no page the teacher reads can lead to a change of a note. Plato makes the folder when it is not there. It writes the file under another ending first and then links it to its name, which fails when the name exists. A file that is there already counts as written. Then the row says that it was written. A file that cannot be written is tried again at each look of the worker. So is every note while `PLATO_TEACHER` is not set.

One gap stays: when Plato is killed after the file has its name and before the row says so, and the teacher deletes the note before Plato starts again, the note comes a second time.

### Upgrade, backups and going back

- **The upgrade** — The migration sets the column of every chat to its last entry, so nothing from before counts.
- **A restored backup** — The start that applies a staged restore (`applyPendingRestore`) does the same: every chat is dealt with up to its last entry, notes that were not written are dropped, and a review that ran is over without a note. It does so in the staged file, before that file takes the place of the database, so a start that is cut off never leaves a restored database without it. The backup's own file does not change, since the staged one is a copy. A backup from before v3.3 goes through the migration instead.
- **Going back** is as for any release, to `before-upgrade/`.

## To try first

- Whether the new session works through the real program: a chat with a first session, then `--session-id` with a new one in the same chat. T002 starts with it, against the scripted model.
- The keyboard of the phone when the box goes while it is open (T003, in the Simulator).

## Verification

With the scripted teacher and a clock that the test sets: SC-001 to SC-007. The scripted teacher learns to end a review and to wait until the test lets it go, so that an answer over the 30 minutes does not depend on real time.

SC-006 of v3 (the limits of the real program) runs once more on the Mac before the release, since the tools of a review are new. It spends no usage.

How a real teacher reviews is not tested: whether it ends in time, and how many questions fit.

## Order of work

[Tasks](tasks.md). Notes (T004) need only the table of T001 and T002's end of a review. Until T003, nothing on a page leads to Reviews, and its actions answer not-found without `PLATO_TEST_HOOKS=1`. T003 takes that away.
