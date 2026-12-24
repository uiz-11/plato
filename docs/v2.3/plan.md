# Implementation Plan: Plato v2.3

**Branch** — `docs/v2.3-plan` | **Date** — 2026-12-22 | **Spec** — [Plato v2.3](spec.md)

**Input** — [Feature specification](spec.md) and the v2.3 wireframes (storyboard in review; the word list and the details follow the maintainer's look at the menu)

**Baseline** — Plato v2.1 on `main` at `b8b2a0b`, with v2.2 planned beside it. Line references are to that commit.

## Summary

Deleting a subject is one database transaction that deletes its `subject` row; every table that holds something of the subject already cascades from it. Before the transaction, Plato aborts the subject's running calls (the tutor writing, preparing, the note), so nothing comes back into it and no usage is spent on it afterwards. The deleted rows are overwritten in the database file and its log, so a search of the data folder finds nothing. Plato keeps no file per subject in v2, so the only "file" step is that overwrite, which the next start finishes if Plato was stopped. The page that deleted goes to Today with a one-time message. Other pages learn of it when their lesson answers "not found" to a send, when a tab that had the lesson open reloads it, or at once from the lesson's event stream while the tutor writes. Every page of Plato drops the unsent text of lessons that no longer exist when it loads.

## Technical Context

As in v2.1. Changes:

- **Dependencies** — None new. The menu, the question and the message use `dropdown-menu`, `alert-dialog` and `sonner`, already in `components/ui/`.
- **Storage** — No new table or column. The subject is removed by `ON DELETE CASCADE`, which `lib/db/client.ts:21` turns on (`foreign_keys = ON`).
- **Testing** — Vitest for the deletion and the work it stops; Playwright for the pages, the tabs and the phone layout; the phone app on the Simulator for the cold start.

## Constitution Check

- Learner data stays on the learner's computer, and deleting removes it from the live database and its log; backups and the copies kept before an upgrade are left as the spec says.
- No ChatGPT usage is spent: every case uses the scripted tutor, and deleting stops the subject's own spending.
- The test hook that makes the database step fail answers not-found unless `PLATO_TEST_HOOKS=1`, as v2's hooks do.

## Project Structure

### Documentation (this feature)

```text
docs/v2.3/
├── spec.md
├── plan.md          # This design
├── tasks.md
├── decisions.md     # Settled during the tasks
└── wireframes/      # Storyboard and details (the designer's PR)
```

### Source Code (repository root)

New names are proposals; each task settles its own in `decisions.md`.

```text
lib/tutor/delete-subject.ts          New: stop the subject's work, the transaction, the overwrite
lib/tutor/call.ts                    The running calls know their lesson, so a subject's can be aborted
lib/tutor/after.ts                   Preparing and the note get an abort signal; a deleted lesson ends the job quietly
lib/db/client.ts                     The log is checkpointed at start
app/api/subjects/[id]/[action]/route.ts   A `delete` action
app/(shell)/subject/[id]/page.tsx    The menu with Delete, the question
components/plato/tutor/lesson-page.tsx    "Deleted elsewhere" on a not-found answer and on the stream's event
lib/tutor/events.ts                  A `deleted` event for a lesson's stream
components/plato/clear-old-player.tsx     Also drops the unsent text of lessons that are gone
lib/words/                           The new words (FR-003)
```

## Implementation Details

### What goes (FR-002)

Every row of a subject hangs from `subject.id` with `ON DELETE CASCADE` (`lib/db/schema.ts`): `point` (the outline and its review schedule), `lesson` (the first meeting is lesson 1 before it is agreed; the page's note, `material`, `memory_copy`, the preparing's pages and failures), `turn` and `entry` through `lesson` (the learner's answers and the tutor's pieces), and `source`. Deleting the `subject` row therefore deletes all of them in one statement, inside one transaction.

What stays: `tutor_memory` (both rows), `settings`, `chatgpt_registration`, `chatgpt_connection`, and every row of other subjects. None of these references `subject`. The two memory texts may name the subject; they are not touched (spec SC-001).

Plato keeps no file per subject: in v2 the sources' text is in `source.text`, and the only files Plato writes are the database and its backups (`lib/db/files.ts`), the ChatGPT credentials (`lib/chatgpt/credentials.ts`), a staged upgrade (`lib/tutor/staged.ts`) and v1 course stores that v2's upgrade already moved (`lib/upgrade/courses.ts`). The service's log, `plato.log` in the Plato folder (`scripts/mac/service.sh:26`), is written by `console`: T001 checks that no line Plato logs holds a subject's title, the learner's words or a page's text, and SC-001's search covers that log.

So FR-002's second step, "the subject's files go next; if Plato is stopped before they are gone, the next start removes them", is in v2 the overwrite of the next section: the deleted content left in the database file and its log. If Plato is stopped before it is done, the next start finishes it.

### Leaving nothing in the file (FR-002, SC-001)

SQLite keeps deleted content in freed pages of the database file and in the write-ahead log until those are reused or checkpointed, so a search of the data folder would still find the title. Older copies are there too: a subject renamed, a note rewritten or a turn's output updated before this release left earlier text in pages freed while nothing overwrote them.

- The delete runs with `PRAGMA secure_delete = ON`, so the content it frees is overwritten with zeros, also in the log's new frames.
- After the commit, `VACUUM` rewrites the database file from its live rows only, which drops every older copy, then `PRAGMA wal_checkpoint(TRUNCATE)` writes the log into the database and empties the log file. The checkpoint runs whether or not `VACUUM` succeeded: when `VACUUM` cannot run, `secure_delete` and the checkpoint leave far fewer copies of the deleted rows, though not none (pages a row sat in before a page split are freed without being zeroed), and the next start's `VACUUM` removes the rest. A reader holding the log (an event stream mid-read) can make the checkpoint return busy; it is tried again until it succeeds or 5 s pass, and whatever is left is done at the next start.
- At every start, before anything else uses the database, the same `VACUUM` and checkpoint run, so a Plato stopped between the commit and either of them leaves nothing after it starts again. This is FR-002's "the next start removes them" (What goes).
- T001 measures `VACUUM` on a copy of the largest database at hand, after a delete and at a start, and settles in `decisions.md` whether the start runs it every time or only when `PRAGMA freelist_count` is above 0, with the numbers.

### Stopping the subject's work (FR-002, spec Edge Cases, SC-002)

Today only the tutor's lesson calls can be aborted: `call.ts` keeps them in a map by call id with an `AbortController` (`lib/tutor/call.ts:59-88`). Preparing and the note run through `kickAfter` (`lib/tutor/after.ts:139-163`), one job at a time, with no abort: a call already sent runs to its end.

- **Lesson calls** — Each running call also records its lesson id. Deleting aborts every running call of the subject's lessons, with a reason of its own (`deleted`), so nothing is saved as stopped or failed and no follow-up is asked (v2 D10's Stop path is not reused, since Stop keeps the finished pieces).
- **Preparing and the note** — The job map (`lib/tutor/after.ts:31`) keeps an `AbortController` per job, and `noteBody` (`lib/tutor/after.ts:240`) and preparing's `ask` (`lib/tutor/prepare.ts:64`) pass its signal to `connection.respond`, whose options already take one (`StreamOptions.signal`, `lib/chatgpt/responses.ts:258`), and to page fetches (`fetchPublic`'s `signal`, `lib/tutor/web.ts:122`). Deleting aborts the job of any of the subject's lessons. The job then ends without writing anything, and `kickAfter` starts the next job, which can be another subject's.
- **What comes back late** — The abort is sent before the transaction; the transaction runs after it, without waiting for the calls to settle. Anything that still arrives finds no row: an `update` of a lesson or turn changes nothing, and an `insert` of an entry or source fails on its foreign key. Those paths treat a missing lesson as "deleted" and return without logging a failure. `cutOff` reads its lesson with `get()!` (`lib/tutor/after.ts:168`) and is changed to return when the lesson is gone.
- **Not tried again** — Nothing of the subject remains to be found by `nextJob`, `makeNextLessons` or `decideAll`, so no run is retried.

### Deleting (FR-001, FR-002)

`deleteSubject(deps, subjectId)` in `lib/tutor/delete-subject.ts`, reached through `POST /api/subjects/<id>/delete` (`app/api/subjects/[id]/[action]/route.ts`, which already checks the passcode).

1. Read the ids of the subject's lessons (they are gone after step 2), and abort the subject's calls and jobs (above).
2. One transaction: `DELETE FROM subject WHERE id = ?`. An unknown id answers 404; the database failing answers 500 and leaves the subject whole.
3. Wake every lesson read in step 1 (`wakeLesson`, `lib/tutor/events.ts:34`) so open streams send `deleted` and Today's stream (`lib/tutor/subjects-stream.ts`) drops the block.
4. `VACUUM` and the checkpoint (above). Their failure does not fail the delete: the rows are gone and the next start finishes them.

A second press while deleting does nothing on the page (FR-001); a second request for the same id answers 404, which the page treats as done.

**The test hook** — With `PLATO_TEST_HOOKS=1`, a test can make step 2 throw once (through the test API, as v2's hooks are set). Off, the hook answers not-found and nothing reads it.

### The subject's page (FR-001, FR-003)

The storyboard's design: a "more" button after the subject's title opens a menu with one item, **Delete subject…**, in the destructive style, as Settings' ChatGPT card does. It is the same on the computer and in the phone app, which shows the web page.

- **The question** — `AlertDialog`, naming the subject and saying that its outline, lessons, notes and sources are deleted and cannot be brought back. **Cancel** has the focus first. **Delete subject** is destructive.
- **While deleting** — "Deleting…" on the button, both buttons disabled; a second press starts nothing.
- **Failure** — The question stays open with one line, "Couldn't delete. Try again."; pressing **Delete subject** again is the retry. No separate button.
- **Done** — The page goes to Today and shows the message "Deleted ‘<name>’", through the message on Today below. The name is the page's own.

**The message on Today** — One carrier for both messages of this release, built in T003 and used by T002: a client-side navigation to Today that holds the message in memory, shown once with `sonner` in its usual place. Nothing is stored, so a reload, another page, or Back to Today after leaving it shows none. Today shows at most one message: the last navigation's. After two deletions in a row, it names the second subject.

- **A subject with no name yet** (the tutor has not named it) is named as Today names it ("New subject").

The words are the wireframes' list, in both languages, following v2.1 FR-005 (FR-003).

### Other pages and devices (spec Edge Cases, SC-004)

Lesson rows are never deleted in v2 except by this release: a lesson with nothing said is reset in place (`leaveLesson`, `lib/tutor/ending.ts:25-47`), not removed. So a "No such lesson" answer to a page that has its lesson id means its subject was deleted. The server alone cannot tell a deleted lesson from an id that never existed (v2.1's not-found pages and their tests use such ids, `e2e/v21-notfound-title.spec.ts:75`, `e2e/v21-notfound-nojs.spec.ts:24`), and it keeps nothing of a deleted subject to tell them apart. The page decides from what it holds.

The deleted-elsewhere message is one sentence with no name, at send and at reload alike: "This subject was deleted on another device or tab" / 这门课程已在其他设备或标签页删除 (the wireframes' list).

- **At send** — `say` and the other lesson actions answer 404 for a missing lesson (`lib/tutor/actions.ts:65`). The lesson page treats a 404 from its own actions as deleted: it goes to Today with the message.
- **At reload** — The lesson page's server render still calls `notFound()` for a missing lesson (`app/(player)/lesson/[id]/page.tsx:24`), so the status and the server's page are v2.1's. Each lesson page keeps a mark in the tab's `sessionStorage` that this tab had that lesson open (an id only, no text); `sessionStorage` lives through a reload of the tab. The player's not-found page, once its script runs, looks for that mark: with it, the tab goes to Today with the message and the mark is removed; without it (an id that never existed, or a deleted lesson opened in a new tab), it stays the not-found page. The check runs before the page is first painted (a small inline script at the top of the not-found page that reads the mark and, when it is there, hides the page and goes to Today), so a tab with the mark never shows the not-found page; without the mark, or with scripts off, nothing is hidden and it stays the not-found page, as v2.1 D35 allows.
- **While the tutor writes** — The lesson's stream (`app/api/lessons/[id]/events/route.ts`, `lessonEventStream`) sends a `deleted` event when it is woken and the lesson is gone, then closes. The page then does what a 404 does, at once, without the failure line or **Try again**. The call was aborted with the `deleted` reason, so nothing writes a failure.
- **The first meeting** is a lesson page too (lesson 1 before it is agreed), so it behaves the same. `lesson/new` has no lesson yet and is not affected.
- **Unsent text** — The draft is `localStorage` `plato.v2.draft.<lessonId>` (`lib/tutor/draft.ts:5`), and the last send's id and text are `sessionStorage` `plato.v2.draft.<lessonId>.send` (`components/plato/tutor/lesson-page.tsx:45`). The page that learns of the deletion removes both for its lesson before it leaves.
- **On every load** — `ClearOldPlayer` (`components/plato/clear-old-player.tsx`), already in the shell's layout (`app/(shell)/layout.tsx:57`), and a twin in the player's layout, get the ids of the lessons that exist from the server render and remove every `plato.v2.draft.<id>` key (and its `.send`), in both storages, whose id has a lesson id's shape (a UUID) and is not among them. Other keys are left: the new subject's page keeps its text under `plato.v2.draft.new` (`app/(player)/lesson/new/page.tsx:29`), and the clean-up must not take it. The list is a set of ids only, rendered for an unlocked learner; the unlock page has no such list. This is how a phone that was closed before the delete drops the text (spec Edge Cases). The tab's mark (At reload) is not under `plato.v2.draft.`, so this clean-up never removes it before the not-found page reads it.
- **The phone app's web content ended** — If iOS ends the web view's content process while the app stays open, the app reloads the page. Whether the tab's `sessionStorage` survives that is WebKit's to decide; T003 checks it on the Simulator. If it does not, that reload shows the not-found page instead of the message, and the PR records it as a known limit: the spec's line is then met for a tab, a live page and a send.
- **The phone app after a cold start** — The app keeps its last page in memory only (`lastPage`, `ios/Plato/PlatoPage.swift:57-62`), so a phone that closed it opens Plato's home, which is Today. No app change is needed; T003 checks it on the Simulator.
- **Today and the subject's own pages in other tabs** — Today's stream drops the block when woken. A subject page or a lesson's page under it (`app/(shell)/subject/[id]/…`) that reloads finds no subject and shows not-found, as for any unknown id; the spec asks the message only of lessons and first meetings.

## Cases to run

### SC-001 — What is left

- Seed the spec's three subjects with planted values: a title, an answer, a source address and six digits found nowhere else, in every table the subject reaches (point text, lesson title, material, note, entry body, turn output, source text and passages, preparing pages), and the same kinds of values in the untouched subject. The seed goes through Plato's own paths, so older copies exist as on a real database: the subject is named twice, the note written twice, and a turn's piece saved and then updated, all with the scripted tutor.
- Delete the first. Search every row of every table (`sqlite_master`'s list, not a fixed list) and every file under the Plato folder, including `plato.db`, `plato.db-wal` and the log, for the planted values of the first: none found outside `tutor_memory`, `backups/` and the copies kept before an upgrade. The untouched subject's values are found (positive control). A backup made just before still holds them.
- `tutor_memory`'s two rows and the other two subjects' rows equal their copies from before, byte for byte; Today lists the two in the same order.
- Mutation: with `VACUUM` removed, the search of `plato.db` or `plato.db-wal` must find a planted value (the first name or note at least); with the checkpoint removed, `plato.db-wal` must. `secure_delete` matters only when `VACUUM` has not run (once both `VACUUM` and the checkpoint run, the file holds no copy with it on or off), so its mutation is run with `VACUUM` made to fail and the checkpoint still run: with `secure_delete` off, a value planted only in rows the delete removes must be found, and with it on, not found. The planted rows are written once and never moved by a page split, so the second half can hold.
- Schema: every table with a foreign key path to `subject`, read from `PRAGMA foreign_key_list` for each table in `sqlite_master`, reaches it only through `ON DELETE CASCADE`. The tables that may hold subject text with no such path are listed in the test (`tutor_memory`, `settings`), so a table added later either cascades or is added to that list on purpose. Mutation: a table added in the test with a plain foreign key to `subject` must fail it.
- The log: the run captures what Plato writes to `stdout` and `stderr` (every `console` method), and none of it holds a planted value. Positive control: the same run logs one planted value on purpose through a test path, and the check is red on it.

### SC-002 — Work that stops

- The fake records each call with its lesson. Seed the first subject with its next lesson due for preparing and a second subject with work due too. Hold the preparing call open, delete, then release it with an answer: no entry, source or lesson is written for the subject, the held call saw its abort, and within 5 minutes no call for the subject is made while the other subject's call is. The 5 minutes are on the clock the test advances, which the worker's and the jobs' timers run on (`PLATO_WORKER_TICK_MS` and the jobs' `afterTickMs`); a real timer that never fires in the test would let the case pass, so the test first sees the other subject's call made on that clock.
- The same with the note held, and with the tutor writing a lesson turn.
- Mutation: without the job's abort signal the held call must complete and its write must fail the test.

### SC-003 — Cancel, failure, stop partway

- Cancel: the database and the page equal their state before.
- The hook makes the transaction throw: the subject is whole, the question shows its failure line, and pressing **Delete subject** again deletes it. Hook off: a request to the hook's route answers not-found and the delete runs.
- Killed after the transaction and before `VACUUM`, and again after `VACUUM` and before the checkpoint (a hook that exits the process at each point): the next start leaves nothing, and SC-001's search passes. There is no file per subject to kill between (Implementation Details, What goes); the PR says so.

### SC-004 — Other pages

- Tabs 2 and 3 on a lesson and a first meeting of the subject, each with unsent text; the phone layout in a third context. After the delete, a send on one and a reload on another: each shows the deleted-elsewhere message on Today, and neither storage holds a `plato.v2.draft.<id>` key for the subject. The text sent before the delete is in no row and no file (SC-001's search with it planted).
- A deleted lesson's address opened in a fresh tab, and an id that never existed, show v2.1's not-found page and no message; the same address reloaded in the tab that had it open shows the message (positive control), and no frame of that tab shows the not-found page's text before Today (the test records each paint's visible text). Mutation: with the mark not written, the reload must show not-found and the test must fail.
- Tab 4 with the fake holding the tutor's answer: within 5 s of the delete it is on Today with the message, and the page never showed the failure line or **Try again** (an observer records every state the page shows).
- Cold start: a browser context with a draft for the subject's lesson and one for another subject's, closed before the delete and opened on Today after it: within 5 s the first key is gone and the second is there, and so is a draft under `plato.v2.draft.new` typed on the new subject's page (mutation: a clean-up that drops every key not in the list must fail it). On the Simulator, the app with unsent text in a lesson, ended by the test before the delete and launched after it: it opens Today.

### SC-005 — The page and the words

- On the computer and the phone layouts: the menu and **Delete subject…** on each subject's page; the question names the subject; while deleting, a second press sends no second request (the test counts them); Today names the subject, and after a reload does not; after two deletions, it names the second.
- Delete, Today shows the message, open another page, press Back to Today: no message. A deleted-elsewhere message and a deletion's message arriving together: Today shows one, the last.
- The new words pass v2.1 SC-006's check in both languages.

## Open points

None. The menu button follows the storyboard; T002 starts once the wireframes' details and word list are merged.

## Release record (T004)

**Tested; not installed on the maintainer's computer.** T004 stays unticked: the backup, the update and the subject count before and after have not been done.

Release commit 66ab8bb. CI passed on it ([main run 51533623351](https://github.com/uiz-11/plato/actions/runs/51533623351)). The walks below ran on 2026-12-23 on test copies with the fake ChatGPT; nothing used the plan.

### Which test covers which case

DS is `lib/tutor/delete-subject.test.ts`, E is `e2e/v23-deleted-elsewhere.spec.ts`, D is `e2e/v23-delete-subject.spec.ts`. Mutation runs were not repeated for this record; they rest on the task PRs.

| Case                                                                   | Covered by                                                                                          |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| SC-001, what is left (search, kept rows, schema, log with its control) | DS                                                                                                  |
| SC-002, work that stops                                                | DS, the held preparing, note and lesson-turn cases, a lesson due and not started, a page fetch held |
| SC-003, cancel                                                         | D, the question names the subject, and Cancel and Esc change nothing                                |
| SC-003, failure and retry                                              | D, the failure-line cases; DS, the failing transaction                                              |
| SC-003, stop partway                                                   | DS, the killed and `PLATO_DELETE_STOP` cases; `app/api/test/hooks.test.ts` for the hook off         |
| SC-004, other pages                                                    | E                                                                                                   |
| SC-004, the app after a cold start                                     | `DeletedElsewhereTests` on the Simulator (not in CI), 2 of 2 passed                                 |
| SC-005, the page and the words                                         | D; E for one message at a time; `lib/words/list.test.ts` for both languages                         |

### Walks

- Computer, 1280 and 390 px: Cancel changes nothing; after a delete Today names the subject and keeps the others' order; Back stays on Today; `tutor_memory` is unchanged; a backup taken before still has the subject; a delete while the tutor writes leaves for Today with no **Try again**; deleting the only subject gives Today's first state; after a stop at each of the two points and a restart, deleting again succeeds.
- The app on the Simulator (iOS 27.2): menu, question, Cancel, delete, message, and the subject gone after reopening; a subject deleted elsewhere, then **Send** in the app, leads to Today with the message. That the draft is dropped after this send was checked on the web only, not read in the app.
- A whole lesson, for the step loop and migration 0019 in this commit: data made by cc2b489, then 66ab8bb on the same database. The old lesson opens; Stop, the failure cases with **Try again**, the close and the note work. Preparing was off, so preparing the next lesson was not run.
- Going back: cc2b489 on the upgraded database works without restoring it (`integrity_check` ok, no foreign key errors).

### Not tested

On a real phone: VoiceOver reading the question and the message, and the feel of the **⋯** button.
