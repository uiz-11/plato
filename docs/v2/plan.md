# Implementation Plan: Plato v2

**Branch** — `docs/v2-plan` | **Date** — 2026-12-17 | **Spec** — [Plato v2](spec.md)

**Input** — [Feature specification](spec.md), wireframes ([storyboard](wireframes/index.html), [details](wireframes/details.html))

**Baseline** — Plato v1.6, `main` at `085f320`.

## Summary

A lesson is a list of pieces in SQLite. When the learner sends something, the server makes one streamed model call, and saves and shows each piece as soon as it is complete. The page, the note and what the tutor is told are all built from that list. One background worker does what follows a lesson: it ends lessons left behind, writes the note, then prepares the next lesson. How the tutor teaches is in Markdown files. The ChatGPT connection, the review schedule, the safe web fetch, the quote check and the always-running service are reused. v2 is built beside the courses, and `main` stays a working v1.6 until T011 switches it over.

## Technical Context

As in v1.6. Changes:

- **Dependencies** — No new npm package.
- **Storage** — Seven new tables ([Data](#data)). The course tables and folders go ([Upgrade](#upgrade-fr-013)).
- **Testing** — Vitest and Playwright. `lib/chatgpt/fake.ts` gains a scripted tutor: it streams a script piece by piece, can hold or fail any call, and records each request it was sent. A second one does what the instructions file says, to show that bad instructions cannot get past Plato (SC-008). Tests count calls from that record, not from Plato's tables. The cases are listed in [Cases to run](#cases-to-run).
- **Model** — As the builder: the account's first listed model. Every call is streamed, with `store: false` and the whole history sent each time, which is what plan usage accepts.

## Constitution Check

- Learner data stays on the learner's computer, apart from what each call sends to ChatGPT.
- Usage is spent only when the learner sends something or presses Try again, and for the work after a lesson: one note and one prepared lesson at most.
- Fetched web text is untrusted. It is given to the model as data, and only through `fetchPublic`, which refuses addresses that are not public.

## Project Structure

### Documentation (this feature)

```text
docs/v2/
├── spec.md          # Learner requirements
├── plan.md          # Design decisions and the cases to run
├── tasks.md         # Implementation and release checks
├── decisions.md     # Decisions made during tasks
└── wireframes/      # Storyboard and details
```

### Source Code (repository root)

```text
tutor/                        meeting.md, lesson.md, after.md, prepare.md: the instructions (FR-011)
lib/tutor/                    turn, pieces, context, limits, worker, prepare, diagram
lib/dal/                      subjects, lessons, what the tutor knows
app/(player)/lesson/[id]/     The lesson page; `new` starts a subject
app/(shell)/subject/[id]/     Outline and notes; a note; the whole page of an ended lesson
app/api/lessons/[id]/         events (GET), and say, stop, retry, here, leave (POST)
components/plato/tutor/       The page, the box, Today's blocks
```

`next.config.ts` lists `tutor/` in `outputFileTracingIncludes`, or the installed Plato would not have the files.

## Implementation Details

### Data

| Table | Holds |
| --- | --- |
| `subject` | Name, agreed lesson length, what is left out, when last worked on |
| `point` | Subject, position, text, the day it was taught, the last grade if any, and its review schedule (the columns of `concept_schedule`, without the version cursor) |
| `lesson` | Subject, number, title, when its outline was agreed, material, the three times below, the time the learner was there, why its last call failed, when its note was saved, the note |
| `entry` | One thing on the page, in order: the tutor's piece or the learner's words. Rows are only added, except that a lesson with nothing said starts over empty |
| `turn` | One model call of a lesson: its output items, the points it completed, tokens, time from Send to the first piece, how it ended |
| `source` | Subject, address, title, fetched text, and the passages used |
| `tutor_memory` | Two rows: what is known about the learner, and the tutor's own notes; each with which of its lines the tutor wrote |

- A lesson is **ready**, **open** or **ended**, read from its three times: started, closed by the tutor, ended. A unique index allows one lesson per subject that has not ended. This is what keeps a second lesson from being prepared or started (FR-008).
- A lesson whose outline is not agreed is in its **meeting**: lesson 1 of a new subject, and the lesson started when every point is taught. The meeting is on the lesson's page and needs no table of its own. A prepared lesson is agreed from the start.
- The tutor can only add pieces. There is no operation that changes or removes one, so the learner's words are safe whatever the instructions say (FR-003).

### A turn (FR-003, FR-004)

1. The page posts the text with an id it made. The server saves the entry and answers at once, without waiting for the tutor: the phone app takes 3 s without an answer as a sign that Plato may be gone (v1.6). The same id sent again changes nothing, so nothing is on the page twice.
2. The server starts the call. It belongs to the server, not to the request: a closed page does not stop it. A lesson has one call at a time.
3. The tutor answers through one tool, `page`, with a list of pieces. Each piece is checked, saved and sent to the page when its closing bracket arrives.
4. The turn ends at the question. Pieces after it are dropped. With no question and no close, Plato asks the tutor to go on, at most twice, then waits for the learner.

`page` takes:

| Field | Meaning |
| --- | --- |
| `pieces` | Text, diagram, question or outline. A piece names the point it is about, if any |
| `taught` | The points whose explanation this turn completes |
| `agreed` | The learner's exact words that agreed to the outline |
| `name` | The subject's name |
| `close` | The lesson is over |

- **Taught** — A point can take several explanations and more than one lesson. It counts as taught only once the tutor says its explanation is complete, and Plato accepts that only for a point some piece of the subject is about. A point cut off by the end of a lesson is therefore taught further in the next one.
- **Two pages open** — Both listen to the same stream, so both show everything. A message sent while the tutor is writing is refused and stays in the box. Stop and Try again name the call they are about, and Start and leaving can be repeated without effect, so pressing on both counts once.
- **Events** — The page listens on one event stream per lesson. On connecting it gets everything after the last entry it has, then each new one as it is saved. The writer wakes the stream directly; the build stream's 1 s polling would be too slow here.
- **Connection lost** — A browser's event stream closes for good on an answer such as 502, which is what comes while Plato is down, and the phone app does not reload a finished page. So the page opens a new stream itself, every 3 s while it has none and at once when it comes back into view. The server sends a sign of life every 10 s; a stream silent for 25 s counts as lost. The line "Can't reach Plato" (wireframes A2) shows from the moment a stream is lost or the first try fails until one is open again.
- **Stop** names the call it stops, so a late press cannot stop the next one. The finished pieces stay, and the next call tells the tutor which those were.
- **A server that dies while the tutor writes** leaves a call marked running. At start-up it is marked failed, and the learner sees Try again. Nothing is repeated by itself.

### The meeting and the outline (FR-001, FR-002)

- The meeting uses `meeting.md`, which asks for the four things of FR-001 one at a time, and calls the points of the outline points, not lessons: in the trial the tutor spoke of four points as "four lessons". An outline piece carries the points, what is left out, and the lesson's length.
- **The subject's name** — `meeting.md` asks for `name` in the first turn after the learner says what they want to learn, so a meeting left before its outline has one on Today. Until it comes the header and Today say "New subject". A later turn can change it.
- **Agreement** — Plato accepts `agreed` only if an outline was shown before the learner's last message, and the quoted words are in that message. Otherwise the tutor is told why and asks again. Whether the words mean yes is the tutor's judgement; it was right for 10 of 10 answers in [the trial](#the-trial-of-preparing).
- **Then** Plato saves the points, queues the material, and makes a second call with `lesson.md`. The lesson cannot begin inside the call that claims agreement, so a refused agreement never leaves lesson pieces on the page.
- **In a later lesson** an outline piece changes the outline at once, because the learner asked for it. A point already taught cannot be removed.
- **A lesson's title** is the text of the first point not yet taught when the lesson is made: at the agreement for one that begins with a meeting, when its preparing begins for any other. It is kept with the lesson, so a note keeps its title when the outline changes. A lesson that goes on with a point cut off in the one before has that point's title again. Before the agreement the wireframes' C table says what shows.
- **When every point is taught**, the next lesson starts with a meeting about what to learn next. Both meetings go on from the same place however long the learner was away.

### What the tutor is given (FR-005, FR-006, FR-010)

In this order, so that what never changes comes first. All of it goes in developer messages.

| Part | Limit |
| --- | --- |
| The instructions file | About 2,300 tokens |
| What is known about the learner, and the tutor's notes, as copied when the lesson started | 2,000 characters each |
| The outline: each point with taught or not, the last grade, and due for review or not | 40 points |
| The last lesson's note | |
| The material: facts with ids, and what to be careful about | 3,000 tokens |
| This lesson so far: the learner's messages, and the tutor's calls with their results | Bounded by the lesson's limit |
| Minutes used and left | |

- Nothing else is sent (FR-014). Each call's input is built by one function from one subject's rows and the two memory texts, so another subject's notes, pages and answers cannot get in.
- `meeting.md` asks the tutor to say, on health, law, money or safety, that it teaches and does not advise on the learner's own case. `lesson.md` asks it to say where experts disagree (FR-009).
- Every due point is marked. The tutor chooses how many to ask about. A due point it does not ask about is not graded and stays due.
- The trial measured 36,500 tokens in and 2,600 out for a lesson of 9 exchanges with its note. Hardly anything was cached, so budgets assume no cache.

### Time and the limit (FR-006)

- **There** — The page says so every 20 s while it is in view and the learner typed, sent, scrolled or pressed something on it in the last 5 minutes. Scrolling done by Plato does not count. The server adds the time since the last signal, from whichever page it came, when that is 40 s or less, and nothing when it is longer; two open pages therefore do not count twice. The same signal says when the learner was last there (FR-007). Sending a message is a signal too, added before the limit is checked; otherwise a message at 15:00 could be measured as 14:40.
- **The limit** is 1.5 times the agreed length, or 30 messages from the learner. Both are counted from the agreement in a lesson that begins on a meeting's page, the first one or the one about what to learn next, and from Start in a prepared lesson. Questions after the close count.
- The first message at or past the limit gets the last turn: the tutor is told to close, the turn is written to its end, and Plato ends the lesson whether or not the tutor closed it. A last turn that fails does not end the lesson; Try again repeats it.
- The check is made only when the learner sends something. Between messages nothing is being spent, so nothing needs to be cut off.

### How a lesson ends (FR-007)

The first row that fits holds.

| What happened | The lesson |
| --- | --- |
| It is still in its meeting | Waits, without a time limit |
| The limit was reached | Ends after the last turn |
| The tutor closed it, and the learner went to another page of Plato | Ends at once |
| Usage ran out on its last call | Waits until a later turn has succeeded |
| Anything else: left before the close, Plato closed, phone locked, connection lost | Ends 30 minutes after the learner was last there |

- **Leaving for another page** is a move inside the app, with ✕, a link or Back. The page then posts `leave`. A reload, a closed tab and a locked phone post nothing, so they fall under the last row. A lost `leave` does too.
- **One decider** — The server applies this table before it takes any `here`, `say`, `retry` or `leave`, as well as once a minute. Otherwise a phone unlocked after 31 minutes could bring an ended lesson back before the worker looked. The page is told, keeps the text in the box and turns Send off.
- **Nothing said** — A lesson or meeting without a word from the learner is not ended. Once they go to another page, or 30 minutes after they were last there, its pieces are removed and it can be started again, with the same material if it had any. No call is made. A new subject is saved only with the learner's first words, so a first meeting without a word leaves nothing behind.

### After the lesson (FR-007, FR-008)

One worker does one job at a time. It finds its work in the tables at start-up, when a lesson ends, and once a minute, so there is no queue to lose.

1. **Note** — One call with `after.md` returns the parts of the note (wireframes D), grades, and changes to the two memory texts. The parts are separate fields: the diagram, **Your explanation**, **Where you got stuck** and the question to think about; all but the question may be missing. The diagram and the learner's words behind **What you said** are named by their entries in the lesson and shown from there, so the words stay exactly as sent. A diagram that is not in the lesson, or words that are not the learner's, are left out. Plato checks them and saves all of it in one transaction, together with the mark on each point taught in this lesson. Killed before that, nothing was saved; after it, the step is never done again.
2. **Prepare** — Only when the outline is agreed, a point is left to teach, and no lesson is waiting.

- **Taught and remembered are separate.** The mark comes from `taught`, with or without an answer from the learner, and shows in the outline only once the note is saved. The grade comes from what the learner said.
- **Grades** — A grade is kept only if the point is taught, in this lesson or an earlier one, and the quoted words are in something the learner said after a piece about it. Plain matching is used, not `quoteFound`, which refuses anything under 12 characters ("懂了"). The rest are dropped.
- **Schedule** — A point taught for the first time gets `initialSchedule`, an earlier one `applyReview`. Both exist and are unchanged. A point taught but never answered comes back the next day, with no grade.
- **Memory** — The tutor returns lines to add and lines to replace, not a whole new text. The changes are applied to the text as it is when they are saved, not as it was when the call began. A line to replace that is no longer there is skipped, so a change the learner saved meanwhile stays.
- **Whose line** — The tutor can replace only lines it wrote. A line the learner wrote or changed in Settings is the learner's from then on, and no update drops or shortens it.
- **A full text** — Each text holds 2,000 characters. `after.md` is told how much room is left. When an update does not fit, the tutor's own oldest lines go until it does; when the learner's lines leave no room, the addition is dropped and the rest of the update is saved.
- **Failure** — The job stops and its reason is kept for Today. It runs again when the learner presses Try again or opens the subject. 
- **Cut off by a restart or by sleep** — It runs again by itself. A restart leaves the job marked running. Sleep shows as a 10 s timer that comes more than a minute late while the job runs; a call that fails then is run again. After 3 such runs the job counts as failed, so a crash cannot repeat a paid call for ever.

### Preparing (FR-008, FR-009)

1. Give the model the next points and the passages the subject already has. It answers with facts, each naming a passage, and says which points lack material. If none do, stop here: nothing is looked up.
2. Otherwise one call with web search proposes pages. Plato fetches at most 4 with `fetchPublic`, and keeps their text with the subject at once, so a retry does not fetch them again.
3. One call reads at most 24,000 characters of each page and writes the facts, each with an exact quote, and lists what the sources leave out or state too strongly. Plato drops a fact whose quote is not in the source.

- **Lesson 1** — Its material is prepared from the agreement, while the lesson goes on. The first turn after it arrives includes it, and asks the tutor to correct anything it contradicts. If preparing fails, the lesson goes on without source numbers.
- **No sources** — When the account cannot search, or no page gives a fact that passes the check, the lesson is ready without material. That is not a failure. The tutor is told, and is asked to say at the start that this lesson has no sources. Nothing is remembered about it, so the next preparation searches again. Usage running out and a lost connection are failures, as in After the lesson.
- **Cost** — Steps 1, 2 and 3 were tried ([the trial](#the-trial-of-preparing)). One preparation used 21,000 tokens in the real run of T007 ([the trial](#the-trial-of-preparing)); the cap on what one preparation may use is 50,000 (D123).
- **Source numbers** — The tutor writes a fact's id in its sentence. Plato replaces it with the source's number in this lesson, starting at 1. An id that is not in the material is removed.

### Text, code and formulas (FR-003)

A piece of text is Markdown, drawn by one component in the lesson, the note and the whole page. It may hold paragraphs, bold, code in a sentence or on its own, and formulas. Anything else shows its words only: no raw HTML, no pictures, no links, since a picture would be fetched from an address the tutor made up.

- **Formulas** are written between `$$` only, in a sentence or on their own lines. A single `$` is always a dollar sign (`remark-math` with `singleDollarTextMath: false`), so an amount of money can never turn into a formula, and v1.1's escaping of amounts is not needed. If the tutor does write `$x$`, it shows as typed.
- **A formula KaTeX cannot read** shows its source, without the `$$`, and the rest of the piece is drawn as usual. Both were tried with the installed packages.
- **Too wide** — A code block and a formula on its own scroll by themselves, as in v1. A long one in a sentence does too.
- **No colours** in code, as in v1.

### Diagrams

The tutor says what is in a diagram, and Plato does the layout. A diagram piece has:

| Field | Meaning |
| --- | --- |
| `boxes` | 1 to 6, each with an id and words at most 16 wide. A box can have one **small box** attached to its side, with its own words, at most 8 wide (F10). `look` on a box or a small box is `focus` (blue), `quiet` (grey) or, when left out, plain (white). What each is for and its colours are in the wireframes. `lesson.md` asks the tutor to use them that way, and to name the blue box in its text; a wrong choice does not stop the diagram from being drawn |
| `arrows` | From one box to another, with words at most 16 wide, if any. At a box with a small one, the arrow starts or ends at the small one, as in F10 |
| `description` | The same in words, for a screen reader and for when the diagram cannot be drawn. For a screen reader Plato adds which boxes are `focus`, from the field, so it does not depend on the tutor |

Width is counted before anything is drawn: a Chinese character is 2, a Latin letter, digit, space or punctuation mark 1. So 16 is 8 Chinese characters or 16 letters. Words are not broken into lines. Words over a limit make the description show.

In the prototype, every chain and every star of 2 to 6 boxes fits with words 16 wide and no small boxes, or with words 8 wide and small boxes 5 wide, without words on the arrows. `lesson.md` gives the tutor these widths as the ones sure to fit; others may end as the description.

A pure function tries left to right, then top to bottom, in 340 px, and takes the first layout that passes every check:

- No box overlaps another, and no word leaves its box.
- No arrow crosses a box it does not belong to, or lies on another arrow. There and back between two boxes is two arrows side by side.
- The words on an arrow touch no other word, box or arrow.
- An arrow's line is at least 20 px long, its head not counted, before a narrower page shrinks the diagram. Boxes stand far enough apart that a straight arrow between two neighbours, across a row or down to the next, keeps this. Where two columns side by side are too wide to leave that room, a box alone in its column is tried half a place lower, so that no arrow from it runs straight across; with that, the widths above still fit.

Two rules make a diagram read as the wireframes draw F15:

- **One box over two** — When a box has arrows to exactly two boxes, and one of those two has an arrow to the other, those two stand in one row and it stands above them. Only arrows out of the box count; with a third arrow out of it, or with the two joined only through another box, it does not apply. That layout is tried before the others; if it does not pass the checks, the others are tried as above.
- **A small box faces its arrows** — A small box stands on the left or the right of its box, on the side where the other ends of its box's arrows are, so an arrow between two small boxes runs straight from one to the other. Where they are on both sides, or on neither, which side it takes is settled in `decisions.md` before the code.

Boxes without any arrow, as in F16, stand in one column in the order given.

If no layout passes, the description is shown as text. In the trial a line ran behind a box and gave a wrong meaning, which is why this is checked and not left to the eye. A prototype drew the storyboard's and the trial's diagrams at this size without crowding; it did not yet keep the words on arrows apart.

### Failures (FR-004, Edge Cases)

| `ProviderError` or pause | Line under the box, in place of the plan line |
| --- | --- |
| `usage_limit` | Usage limit reached |
| `not_eligible`, `plan_usage_off`, `needs_reconnecting`, not connected | Can't use ChatGPT |
| Everything else, and a call that has sent nothing for 90 s | Your tutor couldn't finish |

- Once ChatGPT reports a limit, the connection refuses every call until `clearUsageLimit`, and its only caller today is a paused build's Continue, which goes. So everything the learner does that starts a call clears it first: sending, Start, Continue, Try again, and opening a subject whose work is unfinished. What Plato starts by itself, as after a restart, does not, and is refused without spending anything.
- **Continue** on Today opens the page and, if the tutor's last turn is missing, also asks for it, as Try again does. A reload of the page does not.
- Text not sent is in the browser's `localStorage`, by lesson. It is cleared when the server has saved it, or when the learner goes from the page of an ended lesson to another page of Plato. An ended lesson's page shows the box only while there is such text.
- **First visit** — Without a ChatGPT connection and with no subject, Plato opens on Today with the offer to connect, and nothing can be started (FR-001). Two things change in today's flow: the offer shows once and never again (`markOfferSeen`), while it must now show at each opening and from Start and +; and ChatGPT returns to `/settings`, while a connection begun from the offer must now return to Today, show the plan notice once, and then open the first meeting.

### Today, the subject and Settings (FR-010, FR-012)

- One function gives a subject's state, following the wireframes' table from the top. Today and the subject's page both use it, so they cannot disagree.
- **The last point taught, its note not saved yet** — `taught` is saved with its turn, so this function counts a point as taught if it is marked, or if a turn of an ended lesson without a saved note completed it. With none left, Today says Finished and that only the note is being written, also when that work has stopped. The tick in the outline reads the saved mark alone. Nothing more is stored.
- Settings gets two tabs, each with its own address. Connections keeps today's `ConnectionSettings` with its five states and its menu; only the plan line on the card goes, and the words in the wireframes' G change. Preferences is the first tab, so the return from ChatGPT and the `router.replace("/settings")` after it must go to the Connections address, or its message is lost. In Preferences, saving replaces the text: what the learner wrote wins. A box takes more than 2,000 characters while typing, since cutting text off breaks a Chinese keyboard and a paste. What **Save** then does is in the wireframes' F. The page, the server and the worker count with one function: it counts Unicode code points, after making each line break one character. So 懂 and 𠮷 are one each, and an emoji made of several code points counts as several. `after.md`'s room left is the same count.

### Upgrade (FR-013)

v2 makes its own copy of the data the first time it starts on a v1.6 database, checks it, and only then removes the courses. Neither of today's copies will do: the daily backup leaves out unfinished builds, and `before-upgrade/` is complete but is replaced by the next upgrade. A copy made by the server also covers Docker, where no launcher runs.

At every start, after the lock and a staged restore, and before Plato answers. One rule decides everything: **nothing of the courses is removed unless a complete copy holds it**. A copy holds the courses when every row of every course table is in it with the same values, and every file of `built/`, `course-sources/` and `builds/` with the same content. Only a `before-v2-` folder counts as a copy, never a daily backup. No marker is kept, so a start after a kill works out again what is left to do.

| In a v1.6 database | Tables |
| --- | --- |
| The course tables, which go | `course_request`, `build`, `build_stage`, `build_step`, `build_activity`, `build_notice`, `lesson_progress`, `guess_answer`, `attempt`, `concept_schedule`, `answer_note`, `draft`, `session`, `shown_up_day` |
| Kept | `settings`, `chatgpt_registration`, `chatgpt_connection`, `__drizzle_migrations`, and SQLite's own |

The code has both lists, and a table in neither is never dropped.

**Compared at the same migration** — Migrations may change course rows; the older ones do, when an old backup is restored. If the copy has fewer migrations than the database, a temporary duplicate of the copy is migrated to the same point and compared, and then deleted. The copy itself is never migrated, so v1.6 can still read it.

1. **Copy** — If there is a course row or a course file that no complete copy holds, write `backups/before-v2-<time>.tmp`: the database with `backupDb`, which keeps every build, and the three folders. No credentials. It is compared with the originals by the rule above, and only then loses its `.tmp`.
2. **If that fails**, Plato logs why and exits, as it does for a failed migration. Nothing has been migrated or removed. On the Mac `current` already names v2 by then, so launchd keeps starting it and Plato does not open until someone frees the cause, such as a full disk, or goes back by hand. Each try first clears a left-over `.tmp`.
3. **Migrate**, as at every start.
4. **Drop the course tables** in one transaction, those that refer to `build` first, if a complete copy holds all their rows or they have none.
5. **Remove the folders** once the tables are gone, if a complete copy holds all their files or they have none.

- **A new database**, or a v1.6 one with no row in the course tables and no course file, has nothing to copy: the older migrations create the course tables, and step 4 drops them empty.
- **A v1.6 backup restored into v2** has course rows that no copy holds, or holds with other values, such as later progress in the same course. So it is copied too, also when an earlier copy is still there.
- **Migrations** — When T012 takes the course tables out of `schema.ts`, the migration drizzle generates would drop them whether or not there is a copy. It is emptied by hand. No v2 migration drops a course table or changes its rows.
- **The release to go back to** — The copy made by the upgrade itself names the v1.6 release it came from, which is the one in `previous`. A copy made from a restored backup names none, since `previous` can be v2 by then: going back to it needs v1.6 built again from its tag. FR-013's 30 days for the program are about the upgrade's copy.
- `checkDbFile` refuses a database without `course_request`, so once that table is gone every daily backup would fail, with only a line in the log. The check must accept both a v1.6 database and a v2 one: v2's own backups must pass, and a v1.6 backup must still restore into v2. Both are tested, with the daily backup and with `db:restore`. The backup and the restore name course tables too.
- `settings.session_minutes` and `hide_timer` stay as unused columns. SQLite cannot drop the first without rebuilding the table, and nothing is gained by it.
- The player's unsent answers and reading places are in the browser's `localStorage`. The first v2 page opened on a device removes them.
- **30 days** — The daily clean-up also removes `before-v2-` copies older than 30 learning days. `mac:upgrade` keeps a release that a copy names, so v1.6 can run for as long as its data is kept.
- **Going back** is done by hand; nothing goes back by itself. Right after the upgrade the README's steps with `before-upgrade/` hold. From a `before-v2-` copy the steps differ, since the copy is inside `data/`: stop the service, rename `data/` to `after-upgrade-<time>/`, move the copy out of its `backups/` to become `data/`, move `credentials/` and then `backups/` across, link `current` to the release the copy names, and start. The README gets these steps once they have been run in a temporary folder.
- **Who checks** — An upgrade can fail in two ways. If the launcher's copy fails, v1.6 goes on running, and only the log says so, or nothing does if the launcher was killed. If v2's own copy or migration fails, Plato does not open. Whoever runs an upgrade therefore checks afterwards which release `current` names and that Plato answers, and tells the learner if it did not work. This goes into the README's upgrade steps.
- **Staged upgrades** (FR-015) are applied today by the build runner, which goes. The worker takes this over: it applies one when no call, no job and no backup is running, and no page has said in the last 40 s that the learner is there. It looks once a minute, so a staged upgrade starts within the 2 minutes of SC-009.

### What stays of the courses' code

| Part | Decision |
| --- | --- |
| Review schedule | Keep `applyReview`, `dueConcepts` and `initialSchedule`, without the version cursor and the daily cap |
| Fetching pages | Keep `web.ts` whole, with its tests, which are in `tools.test.ts` today. The search is written anew, since `research()` is tied to the builder's steps and folder |
| Checking quotes | Keep `htmlToText`, `normalizeQuote`, `quoteFound` and `passageFound`, in a file of their own |
| Asking the model | Keep `jsonFormat` and `parse` of `model.ts` |
| Keeping sources | Remove the folder store. The `source` table is in every backup without extra code |
| Drawing text | [Text, code and formulas](#text-code-and-formulas-fr-003) is drawn by the tutor's own `prose.tsx`, with `display-math.tsx`, which stays. `render.ts`, `content.tsx` and `svg.ts` go, since nothing else uses them and Plato draws the diagrams |
| Checking the display in Chromium | Remove, and Chromium with it from the image and the Mac service. Diagrams are checked by their layout function |

The upgrade check, the daily backup's start and the type `PauseReason` move out of the builder's folders before those go. `lib/env.ts` stops asking for `content/published.json`, or Plato would not start.

### Building it without breaking `main`

v2 is built beside v1 at addresses nothing links to, and its worker does nothing unless a v2 lesson exists. T011 switches over: Today, the navigation, the words of the wireframes' G, the upgrade steps above, and every page, action and start-up call of the courses goes. T012 then removes the code nothing calls any more. Until T011 `main` can still be installed as v1.6, and the learner's courses are not touched.

The words v2 shows are kept in one file, `components/plato/tutor/words.ts`, as plain strings. Nothing more is built for another language now.

The phone app does not change. A source is a panel in the page and no longer opens the app's sheet, which stays unused.

## The trial of preparing

Run once on 2026-12-17, on the account's first listed model, with the subject of the earlier trial lesson (Istio) and an outline of 4 points. One subject and one run: a small sample.

| Tried | Result |
| --- | --- |
| Step 3: facts for 2 points from 4 pages, 85,000 characters | 17,335 tokens in, 1,372 out, 29 s. 16 facts, all 16 quotes on their page. 6 things easy to get wrong, one marked as its own knowledge |
| Step 1: the next points, from the passages kept | 722 in, 335 out, 9 s. 5 facts, all quotes found. It named the point that had no material |
| A turn of a meeting while step 3 ran | Both finished; the turn's first piece came after 1.5 s |
| 10 answers to the outline, such as "嗯", "可以，不过第三点先别讲" and "你觉得呢？" | All 10 handled as they should be: 4 taken as a yes, 3 answered with a changed outline, 3 asked again |
| All of it | 21,543 in, 2,539 out |

**Step 2 and fetching, tried on 2026-12-19** with the same subject, 3 points and the real search, in T007. Two real preparations, each one run:

| Run | Result |
| --- | --- |
| First | Search 9,115 in (4,096 cached), 168 out, 8.6 s, 36 sources, 4 pages chosen. Reading 32,807 in, 594 out, 14 s. 6 facts for 2 points and 5 cautions, passages for page 1 only: the pages were read as raw HTML, so pages 2 to 4 held menus and scripts, and the tutor said so in a caution. Fixed (a page is turned to text before it is kept) and tested |
| Second, after the fix | Search 9,001 in (4,096 cached), 170 out, 7.7 s, 4 pages chosen. Reading 10,488 in, 1,341 out, 28 s. 18 facts, 6 for each point, and 5 cautions, passages from all 4 pages. All quotes found on their page |
| All of the second | 19,489 in (4,096 cached), 1,511 out: 21,000 tokens, about 36 s, no failure |

Two runs of one subject are a small sample. The cap is 50,000 (D123). The spec's estimate that preparing costs more than the lesson is not confirmed: preparing used 21,000 tokens.

## Cases to run

The cases behind each line of the spec's Success Criteria. With the scripted tutor unless a line says otherwise, on the computer and on the phone's layout. Each check that something does not happen is run beside one where it does, with the clock moved by the same time. SC-010 is run with the real tutor, as the spec says.

### SC-001 — The first meeting

- ChatGPT not connected: a new Plato opens on Today with the offer to connect, and neither **Start** nor **+** starts a subject. Once connected, the tutor's first question comes.
- From the first sentence to the first lesson there is no form and no build.
- No lesson starts and no material is looked for before the tutor takes the outline as agreed. An answer that is neither yes nor a change is asked again.
- A change asked for in the meeting, and one asked for in the second lesson, both show in the outline, with what is left out.
- The tutor is given the request to ask the four questions of FR-001, to ask again when not sure, and to say what FR-009 asks on health, law, money and safety.
- Left halfway, the meeting goes on from the same question.
- A first meeting left without a word adds no subject, and no call is made after it; with one message, the subject is there.
- With the material held for 3 minutes, the first lesson starts at once with no source number, and has them in pieces written after it arrives. When it disagrees with something already on the page, the tutor is given the request to correct it.

### SC-002 — The page

- With the script holding each piece for 1 s, each shows before the next is ready.
- A script that tries to change and to remove the learner's words leaves them as they were, also after a reload.
- An answer, a question, "I don't get it" and "go on" each reach the tutor as written.
- **Stop** ends the writing within 1 s with the finished pieces kept, and what the learner writes next is answered.
- Code and a formula, each in a sentence and on its own, show as such in the lesson, in the note and on the whole page. At 320 px a long one of each scrolls by itself and the page does not.
- A formula with a mistake shows as FR-003 says, with the rest of the page in place. "5% of $100 is $5" shows as written.
- In every turn the tutor is given the request to stop after each thing it explains (FR-005).
- Enter that picks a word in a Chinese keyboard does not send. On a phone no press in the box zooms the page.

### SC-003 — The limit

- With a script that never closes the lesson, and with one that closes it and keeps answering, Plato ends it after the whole turn that answers the first message at or past the limit. For a 10-minute lesson a message at 14:59 goes on and one at 15:00 is the last, with the last signal of the page up to 20 s before it. The script does something on the page at least every 5 minutes, or the time would not count. The 29th message goes on and the 30th is the last.
- A first meeting of 20 minutes and 10 messages before it changes none of this. The same holds for the meeting about what to learn next, once every point is taught. A prepared lesson is counted from Start, however long it waited.
- What the learner was typing is still in the box until they leave the page.
- Time away does not count, nor does time after the first 5 minutes with nothing done on the page.
- The tutor is given the time left in every turn.

### SC-004 — The end of a lesson and the work after it

- Ended in each of the two ways of FR-007, with Plato closed right after: there is a note, from which the whole page opens, and one prepared lesson, and no second one after a day.
- Stopped partway through that work and started again, every point is recorded once, and nobody presses anything.
- With preparing made to fail, the note and the records are there, and only the preparing is done again.
- A point not taught and a question left unanswered are not recorded. A point the tutor calls taught, but that no piece is about, is not marked.
- A grade whose quoted words the learner did not say is dropped. One that quotes an answer of two characters, "懂了", is kept.
- Killed while the note is written, and in another run while the next lesson is prepared, the work goes on by itself at the next start, and after a sleep. After 3 such runs it counts as failed, Today says so, and no fourth call is made until the learner asks.
- Left for 29 minutes, a lesson goes on; for 31 minutes, it has ended. The same holds when the tutor has closed the lesson and the phone is locked or Plato is closed. Leaving for another page of Plato then ends it at once.
- Text not sent is still in the box after the phone was locked for 31 minutes, also when the page was loaded again, and cannot be sent.
- A page in view with nothing done on it: the lesson is still open 34 minutes after the learner last did something on it, and has ended at 37. Exactly 35 is not tested, since the page's signal comes every 20 s and the worker looks once a minute. One scrolled every 4 minutes goes on.
- Open on two pages, each shows what is sent from the other, and leaving one after the tutor closed the lesson ends it on both.
- Start, **Stop** and leaving, each pressed on two pages at once, count once: one lesson and one first call, one call stopped and the next one not, one note.
- A point taught, also one the learner was not asked about, is marked in the outline once the note is saved, and not before. One the lesson ended partway through is not marked, and the next lesson is prepared to go on with it.
- With nothing said by the learner, no call is made after the lesson; with one message, there is.
- A lesson with nothing said can be started again at once after going to another page of Plato, and after 30 minutes when Plato was closed or the phone locked. Its page is then empty, and the tutor is given the same material.
- An ended lesson has no way to start it, and its address shows the page without the box, unless text typed there was never sent.

### SC-005 — When ChatGPT or the tutor fails

- Usage runs out in a lesson and, in another run, after it: everything on the page is kept and Plato says why it stopped. Once usage is back, the lesson, also more than 30 minutes later, or the work after it, is completed once.
- ChatGPT disconnected, and the tutor failing for another reason: the page is kept, Plato says which it is, no call is made in 5 minutes without the learner, and trying again goes on from the last thing on the page.
- A call that sends nothing counts as failed after 90 s, with the line and **Try again**. One that sends its first piece at 80 s goes on.
- With the lesson open on two pages, **Try again** pressed on both makes one call.
- Text not sent is there after a reload, and gone once the learner has left a lesson the tutor closed. With saving made to fail, it stays in the box, and sent again it shows on the page once.

### SC-006 — What the tutor knows

- A marker in what is known about the learner and one in the tutor's notes are both given to the tutor in the next lesson, also in another subject.
- Corrected during a lesson, the new text is given from the next lesson and the old text is not. Saved while the tutor's update after a lesson is under way, it is still there afterwards.
- A marker in the notes, pages and answers of another subject is in nothing that is sent.
- The lesson's page shows **Using ChatGPT plan** with **Manage usage**.
- A point due for review is given to the tutor at the start of the lesson, and one not due is not.

### SC-007 — Sources

- In every lesson the tutor is given the request to say what the material does not cover and where experts disagree.
- A source number that is not among the subject's sources is not shown; one that is opens its source.
- When the passages kept are enough for the next lesson, preparing looks nothing up; when they are not, it does.
- With web search refused, and with a search that finds nothing: the next lesson is ready with no source number, the tutor is given the request to say so, and the work after the lesson is not left unfinished. The preparation after that one looks again.

### SC-008 — The instructions

- A changed teaching instruction is used in the next lesson with no other file changed.
- The second scripted tutor, which does what the instructions say, is told to never stop, never close the lesson and rewrite what the learner said. The learner's words, **Stop** and the limit hold as in SC-002 and SC-003.
- With the instruction files as they ship, not a test's own, a recorded request holds the whole sentence that asks for each of these. A keyword is not enough, and taking out the line that asks must turn its test red.

| Asked of the tutor | Requests |
| --- | --- |
| The four questions, one at a time (FR-001); ask again when not sure (FR-002); on health, law, money or safety, say it does not advise (FR-009) | The meeting |
| The learner's language, technical names kept (FR-003) | Every turn, the meeting too |
| Stop after each thing explained and name it (FR-005); the time left (FR-006) | Every turn of a lesson |
| Say when the material does not cover it, and where experts disagree (FR-009) | Every turn of a lesson |
| Correct what the material disagrees with (FR-008) | The first turn after the material arrives |
| Say at the start that there are no sources (Edge Cases) | The first turn of a lesson without any |
| Close now (FR-006) | The last turn, and no turn before it |

### SC-009 — The upgrade, two subjects, and every point taught

- A copy of v1.6 data with a finished course, a half-built one, a paused build and reviews due is upgraded. A backup from before the upgrade exists and, restored to v1.6, has all of them. No page shows any of them, the paused build does not go on, and the passcode, light or dark and the ChatGPT connection are as before.
- With the backup made to fail, nothing is removed. The same when the only copy lacks one row or one file, or has one row or one file with other content, and when there is only a daily backup, which lacks the unfinished builds.
- A new database, and one of v1.6 without any course, start with no copy made and no course table left.
- Killed once at each of these points of the [Upgrade](#upgrade-fr-013) and started again, Plato finishes it and the backup is whole: while the copy is written, after the copy and before the migration, between the migration and the drop, inside the drop, after it, and with half of the folders gone. After each there is one complete copy, not two. Today, Settings and the address of a removed course are asked for from the moment of each restart until it is done: the answer is none yet, or a page without any removed course. After each restart all three must have answered with a page at least once, or the check proves nothing.
- After another upgrade the backup and the v1.6 program are there at 30 learning days and gone at 31. By the README's steps they bring back v1.6 with everything above, and the paused build can go on.
- An upgrade staged while the tutor writes, while the work after a lesson runs, or while the learner is there waits, and is applied within 2 minutes after.
- With two subjects, Today shows both, the one last worked on first, each with its own start. A lesson not prepared yet shows its title and what the tutor is doing, with no length and no Start; once it is prepared, the length and Start show. With one left partway, that one is continued and the other starts its own lesson. A lesson in one leaves the outline and notes of the other as they were.
- With every point taught and the last note saved, no call is made in a day. Started, the first thing asked is what to learn next, the points agreed join the outline, and the lesson begins on the same page. Left before anything is agreed, it goes on from the same question a day later.

## Release check results (T013)

Recorded from QA's and the iOS tester's records and the tech lead's run on the maintainer's computer. Lesson text is not quoted. Times are the computer's (Pacific).

### CI and the cases

CI passes on `main`. QA's map of which test covers which case of SC-001 to SC-009 is in [case-map.md](case-map.md). Of its 128 clauses, 114 are covered and 14 in part; none has no test. Each partial one says what its tests leave out (for example, no long formula at 320 px, and no **Stop** pressed on two pages at once). They are not run by hand again here. The map is checked against the test names on `main` at `5b2a55f`, not by a new run.

### By hand, on a test copy

QA walked the three user stories and the Edge Cases on release `4830d10`, on a test copy of its own (own database and passcode, test hooks on, the clock hook moving time, a scripted tutor on a local port, no ChatGPT usage). Layouts: user stories 1 and 2 at desktop 1280 × 900, phone 390 × 844 and phone 320 × 640; user story 3 at 390 × 844; the Edge Cases at desktop and 390 × 844. No step failed. The cases not walked by hand are covered by tests only: not connected (the offer, **Not now**, and **Start** or **+** opening it again), a lesson with no sources found, the source panel, a locked phone at 29 and 31 minutes, and a killed Plato starting again. On the same build: Vitest 1416 passed and 2 failed (`lib/env.test.ts`, the warnings about mounted volumes on macOS, known), Playwright 276 passed and 1 skipped.

### The phone app on the Simulator

A Debug build on the iPhone 17e Simulator (iOS 27.2), pointed with `PLATO_TEST_ADDRESS` at a test copy with a scripted tutor. No ChatGPT usage.

| Check | Result |
| --- | --- |
| Locked and unlocked while the tutor writes | Passed on `cfa2e79`. Locked after the first piece, with **Stop** showing, for 6 s. After unlocking, the rest of the answer came, **Send** came back, the learner's message is on the page once, and "Can't reach Plato" never showed. The page did not reload. |
| The pinyin keyboard: Return picks a word and sends nothing | Passed on `cfa2e79`. Return put the typed letters in the box; no call was made. |
| No zoom when the box is pressed | Passed on `cfa2e79`. The question's frame was 339 × 21 pt before and after a 0.6 s press. |
| A source's link opens Safari | Passed on `cfa2e79`. |
| A lesson with the keyboard open | Failed on `cfa2e79`: the box was pushed up with an empty half screen above the keyboard. Fixed by D169 (#290) and passed on `c28550d`: with the keyboard up (letters, then pinyin) the page is 400 pt tall and ends at the keyboard's bar, the box sits on it, the title stays at the top and the last question is just above the box; switching keyboards keeps this, and closing the keyboard brings back 763 pt. |

### SC-010

On a second test copy (port 3190, build `139303f`, no test hooks), beside her own Plato, on one subject she learned herself. Counted by QA from the copy's database.

| Lesson | Started | Ended | Turns |
| --- | --- | --- | --- |
| 1 | 2026-12-19 20:48 | 21:13 | 37 |
| 2 | 2026-12-19 21:14 | 21:41 | 31 |
| 3 | 2026-12-19 21:44 | 22:03 | 39 |
| 4 | 2026-12-20 14:32 | not ended | 2 |

| Line of SC-010 | Result |
| --- | --- |
| The first piece within 5 s of **Send** in at least 90 % of turns | **Not met.** Of the 105 turns of lessons 1 to 3 started by a **Send**, 87 (82.9 %) had their first piece within 5 s of it, and 91 (86.7 %) counted from the start of the tutor's call. The median was 3.9 s. Of the 18 that missed, 4 wrote no piece (two only agreed; in two the tutor's pieces were refused three times for naming a point not in the subject), 3 waited behind an earlier turn started by the same entry (their calls began 2.7, 2.9 and 14.5 s after **Send**; the last is the longest, 18.4 s), and 11 had a call that took 5 to 7 s. The maintainer judged the speed acceptable: this line is recorded as not met, v2 was not held for it, and it was not run again (her decision). |
| A stop that names what was just explained in each lesson; no turn with two questions waiting; the learner's language throughout | Met. QA read every lesson's stops on the pages of lessons 1 to 3; no turn of the four lessons has more than one question; the text is Chinese, except Plato's own first question (English until v2.1), English sample answers she practised, and code. |
| The second lesson starts with something from the first, without being told | Met on the opening, which is all there is to read: lesson 4's first sentence recalls the end of lesson 3, and its first question offers what lesson 3 left open. "At least a day apart" is met by the calendar day and not by 24 hours: lesson 4 was opened 16 h 29 min after lesson 3 ended, and 17 h 44 min after lesson 1 began. The maintainer counts it as a day apart (her decision). |
| She learned something and would open it again tomorrow; at least one answer dictated on the phone | She reports that she learned the subject. Asked about tomorrow, she reported instead that she has already started a new subject on her own Plato; this rests on her word and was not read in her data. One answer dictated on the phone rests on her word: the database cannot tell dictation from typing, and QA found the sentence she named among lesson 1's entries. |

### The upgrade of her own Plato (2026-12-20)

She was not in a lesson and agreed to the time. Free space before: 684 GB; her Plato's folder was 425 MB and the test copy's 374 MB.

1. 16:56: the test copy was upgraded to release `4830d1071ce3` (migrations 17 to 19), answering on it at 16:57:29.
2. 16:57:42: her Plato was upgraded to the same release and answered on it at 16:57:53 (migrations 12 to 19). The `before-v2-` copy was made (it names release `e3b991402cd2`; `integrity_check` ok; 12 migrations). Her `env` holds no test hook; her login and her ChatGPT connection were there.
3. 16:58: both were stopped. At 16:58:53 the script brought the subject across in 0.14 s, after its backup: 2 subjects (the one she learned, and one she began on the test copy and left at its first meeting), 10 points, 5 lessons, 120 turns, 411 entries, 7 sources and the 2 memory texts. Its checks passed (rows equal to the source in every table, `foreign_key_check` and `integrity_check` clean).
4. QA compared the database before Plato started: what was there before is unchanged, and the brought rows match the test copy's.
5. 16:59:29: her Plato was started and answered. She opened the lessons on her computer and her phone and reported them as she expected. Lesson 4 is as it was on the test copy, waiting for her answer about what comes next; nothing new was written there. That she has since started a new subject on her own Plato is her report; it was not read in her data.
6. The test copy was then deleted with its credentials. Nobody chose **Disconnect** on it.

With that, the maintainer closed v2 (her decision): T013 is done with the first line of SC-010 not met as recorded above.

Two leftovers were found and fixed. The upgrade's cleanup did not keep the v1.6 release that her `before-v2-` copy names, so a second upgrade would have removed it (#281, fixed by #282 before any second upgrade). A diagram whose words were too wide was shown in a larger size (#277). Her Plato was upgraded again at 17:48 to `cfa2e79`, which has both: release `e3b991402cd2` is still there.

## Open points

1. **What the search uses** — Measured in T007, with the maintainer's agreement asked for then.
2. **Size of the copy** — The sizes of the learner's data and release are not measured. The upgrade needs free space for two copies of the data, `before-upgrade/` and `before-v2-`. T013 checks the space before the upgrade.
