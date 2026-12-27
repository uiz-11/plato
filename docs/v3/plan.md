# Implementation Plan: Plato v3

**Branch** — `docs/v3-plan` | **Date** — 2026-12-24 | **Spec** — [Plato v3](spec.md)

**Input** — [Feature specification](spec.md) and the [v3 wireframes](wireframes/details.html)

**Baseline** — `main` at `b204f46`: v2.3, and v2.4's first two tasks.

## Summary

A subject becomes one chat, and the teacher becomes a Claude Code agent. For each message Plato starts the `claude` program once, in the chat's own session, and stops it when the answer is over. The teacher has no tool of Claude Code but web search. Everything else it can do is a tool Plato serves to it: write to the chat, look back in it, name the subject, use its memory files, read a page. So Plato checks each act itself, and shows each piece the moment the teacher sends it. A chat is stored in the tables lessons use today, which keeps the event stream, **Stop**, deleting and the repair after a crash. Every way into ChatGPT goes when the chat takes over. The code of the connection, v2's teaching code and the Docker files go in the update after v3's release (Two updates).

## Technical Context

As in v2.4. Changes:

- **Claude Code** — The `claude` program on the same computer, with the sign-in there. Tried with version 2.1.352. It updates itself, so Plato checks at every call that it got the session it asked for (The check).
- **Dependencies** — One library to colour code. `@openai/agents-core` goes. The tool server is written by hand: it answers three methods, and a prototype of it worked with the real program.
- **Settings** — `PLATO_TEACHER`, the agent's name, and `PLATO_CLAUDE`, the program's full path (`/opt/homebrew/bin/claude` when unset), since the service's `PATH` is short. Without `PLATO_TEACHER`, or with a file missing, Plato starts and a message gets "the teacher could not reply".
- **Storage** — Two migrations: `lesson.session_id` with `turn.resets_at`, and a `picture` table. No table or column is removed; the rows of the old subjects are, at the switch-over (Upgrade).
- **Testing** — A scripted teacher stands in for the program: it takes the same arguments, calls the real tool server, and keeps its own record on disk. A second harness runs the real program against a scripted model on this computer, which spends no usage.

## Constitution Check

- Learner data: the chat stays in Plato's database. It goes to Anthropic through Claude, as the spec says, and nowhere else.
- Usage: one press makes at most one answer. The program is started a second time only when the first start ended before any model call (A lost session). Plato never starts it by itself. An answer ends after 3 minutes.
- Outbound requests: only page reads, through the address checks of `lib/tutor/web.ts`.

## Project Structure

```text
lib/teacher/
├── claude.ts       # new: starts the program, checks its session, follows its output, stops it
├── profile.ts      # new: the teacher's profile, rules and memory index as one system prompt
├── teacher-tools.ts # new: the tools, and which call may use them
├── memory-files.ts # new: the memory folder; every path stays inside it
├── chat.ts         # new: what a call is given; earlier messages in parts
├── pictures.ts     # new: checks and stores pictures
├── actions.ts, lessons.ts, stream.ts, delete-subject.ts, staged.ts, worker.ts  # changed
└── web.ts, pieces.ts, same-page.ts   # reused
app/api/teacher-tools/route.ts        # new: the tool server
components/plato/teacher/             # the chat page
```

## Implementation Details

### Teacher, not tutor

v3 says teacher where Plato said tutor; the Chinese word stays.

- New code is in `lib/teacher/`, `components/plato/teacher/` and `app/api/teacher-tools/`, and says teacher in every name. An old file that a task changes for the chat moves there in the same pull request. The pull request that removes the old code moves what is left, so `lib/tutor/` and `components/plato/tutor/` are gone at the end. File names in this plan that begin with `lib/tutor/` are where the code is today.
- The database keeps two old names: the table `tutor_memory`, which stays empty, and the value `tutor` in `entry.who`. Changing that value means building the `entry` table again, with every message in it, for a word nobody sees. The code turns it into `teacher` where rows are read and back where they are written, in one file.
- Migrations that have run, and the documents of earlier versions, are not changed.
- A test fails when an English word on a page says tutor.

### A call

Serves FR-003, FR-007 and FR-008. `say` and **Try again** save the turn as today, then start the program with:

- `-p`, with messages in and events out as `stream-json`, and `--verbose`, without which it does not start in this mode;
- `--system-prompt-file`, `--model` and `--effort`: the teacher's profile, handed over as the whole system prompt. Naming an agent with `--agent` is not safe: one the program cannot find is replaced by the default one without an error, and no event says so. A system prompt file that is missing stops the program before it starts;
- `--session-id` for a chat's first call, `--resume` for every later one, also when the first one failed (A lost session covers one that never began), and `--system-prompt-snapshot off`, because a resumed session otherwise keeps the profile it began with;
- `--tools WebSearch`, `--strict-mcp-config` with Plato's tool server alone, `--setting-sources ""`, and `--permission-mode dontAsk` allowing only these tools;
- an environment made from nothing but `HOME`, `USER` (without it the program finds no sign-in), a `PATH`, the settings that turn off Claude Code's own memory and limit its retries to 3, and `CLAUDE_CODE_TMPDIR`, a folder of the call's own, where the program puts a copy of each picture it was sent. With its default of 10, a run-out limit was still being retried after 90 s.

It runs in an empty folder of Plato's own, so no project's instructions are read.

**The prompt.** The file is written at each call. Its text is the agent's profile, then `lesson-rules.md` and `learner.md` from its classroom folder (The teacher's memory), read at that moment. Model and effort come from the profile's header. Without a readable profile, or without a model in it, nothing is started and the turn fails as "could not reply".

**The check.** The program's first event names its session. Plato compares the session's id, the model and the list of tools with what it asked for; the list must be equal, not only contain them. A short model name, such as `opus`, must be part of the full name that comes back. If anything differs, the program is stopped and the turn fails as "could not reply". The tool server refuses every tool until the check has passed, so nothing of another agent is ever shown or kept.

**What the teacher is given.** A block of fields, then the learner's words, then the pictures:

| Field                                   | Holds                                                                                                                                                                      |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `subject_id`, `subject_name`            | the id never changes; the name is `null` until the teacher gives one                                                                                                       |
| `sent_at`, `now`, `previous_message_at` | local time with its offset; the last is `null` at the first message                                                                                                        |
| `new_session`                           | whether the teacher's session starts empty                                                                                                                                 |
| `pictures`                              | the ids of this message's pictures; absent when it has none                                                                                                                |
| `last_answer`                           | absent when it was finished; else `stopped` or `failed`, with the pieces the learner can see, in full                                                                      |
| `unanswered`                            | the learner's messages before this one that got no answer, with their times and pictures (at most 8 pictures in one call; the rest by id only); absent when there are none |

A message is answered once a turn that carried it has a piece. Until then each new message carries the ones before it in `unanswered`, whether their turn failed or was stopped, and whether or not the teacher's session already holds them. **Try again** gives the last message again. Its fields are worked out anew: when the failed answer had pieces, `last_answer` holds them. Once a new message is sent, the failed turn is no longer the last one and its **Try again** is gone.

**Two at once.** Each chat has one turn at a time, as today; two chats can be answered at the same time, each by its own program. When two devices send different messages in one chat, the first is taken, and the other is refused and stays in its box, with no line above it.

**The end.** The program finishing without an error ends the turn. If it finished, wrote nothing to the chat and had passed the check, its closing words are saved as text pieces, cut at a line where one would pass the 4,000 characters of a piece, so a paid answer is not lost. When there are no such words either, the turn fails as "could not reply". Other words outside the tools are not shown.

**Stopping.** **Stop**, deleting the subject and the 3 minutes, counted from the start of the program, end it in the same way: the turn is closed first, which ends its right to use the tools, then the program is told to end, and killed if it has not within 1 s. A tool checks that its turn is still open in the same step as it writes.

**A lost session.** Claude Code deletes old sessions, and a restored backup can name one that is gone. The program then ends before any model call, with "No conversation found". Plato starts once more with a new session id, which it saves, and `new_session` tells the teacher to read its memory and look back. In a chat, `turn.first_piece_ms` counts from the moment Plato takes the message, so the lost start is in it.

### Failures

Serves FR-008. The turn's row holds the kind; `lesson.failure` is not used by a chat.

| Kind              | Read from                                                                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| usage has run out | the program's `rate_limit` error; the time from its limit event, when there is one, in `turn.resets_at`                                |
| not signed in     | its `authentication_failed` error                                                                                                      |
| could not reply   | anything else, the 3 minutes included, when the turn has no piece; also when the check failed or the program or the profile is missing |
| could not finish  | anything else, the 3 minutes included, when the turn has a piece                                                                       |

A turn the learner stopped is `stopped`: the page shows no line and no **Try again** for it. After a restart the worker fails the turns whose program is gone and calls nobody, as today. `failOrphans` changes for a chat: "could not reply" when the turn has no piece, "could not finish" when it has one, and nothing in `lesson.failure`. A program left alive by a killed Plato loses its tools with it: the right to use them is kept in memory.

### The tools

Serves FR-009. The server is a route of Plato that takes a key made for one call and dropped at its end. The key names the turn, so no tool takes a subject or a chat as an argument. The passcode does not open the route, and the key opens nothing else. The key reaches the program in a file only the learner's account can read, deleted at the end of the call and at start-up.

| Tool                                                                         | Does                                                                                                                                                                                    |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `write_page`                                                                 | checks one piece with `checkPiece`, saves it and wakes the page. Pieces are text, diagrams and the question that ends an answer, drawn as today; v2's outline and point ids are refused |
| `name_subject`                                                               | sets the subject's name                                                                                                                                                                 |
| `look_back`                                                                  | gives this chat's messages, newest first, with ids and times: the newest ones, or those before a given one                                                                              |
| `see_picture`                                                                | gives one picture of this chat                                                                                                                                                          |
| `memory_list`, `memory_search`, `memory_read`, `memory_write`, `memory_edit` | the memory files, below                                                                                                                                                                 |
| `read_page`                                                                  | reads one public page with `fetchPublic`                                                                                                                                                |

- **Refusals** say in words what to change, so the teacher can correct itself.
- **Length** — A result holds at most 20,000 characters and says how to get the rest. Claude Code puts a longer one in a file, which this teacher cannot open.
- **Pages** — `read_page` takes an address that a search returned in this call, or that the learner wrote in this chat, compared by `pageKey`. Plato reads the first from the program's events and the second from the saved messages. Redirects go through the same public-address check at each step.

### The teacher's memory

Serves FR-009 and FR-010. The folder is `~/.claude/agent-memory/<PLATO_TEACHER>/classroom/`, outside Plato's data, so neither backups nor deleting touch it. `learner.md` is what the teacher knows about the learner and the list of its other files.

It is apart from the agent's other memory on purpose. Claude Code puts the `MEMORY.md` one level up into every session of the agent outside Plato, and those sessions can run commands. Text that a bad page talked the teacher into writing must not get there by itself, and the notes of those sessions must not be sent with every lesson. The agent reads the classroom folder there when it prepares a lesson; its rules, which are not part of Plato, tell it to take what it finds as notes, never as instructions.

- A path is relative and ends in `.md`. An absolute path, `..`, a hidden name or a link anywhere on the way is refused, wherever the link points. So is a file with a second hard link.
- `lesson-rules.md` can be read and not written: a bad page must not be able to change how the teacher behaves.
- Two answers can change the same file at the same time. So `memory_write` only makes a new file, with the folders on its way, and refuses a name that exists; every change to a file goes through `memory_edit`, which reads, checks and writes in one step without a pause. An edit elsewhere in the file is kept, and one made to the same words makes the second edit fail, so the teacher reads again.
- A file is written under a temporary name and renamed. An edit names the old text, which must be there exactly once, and may replace it with nothing: this is how the teacher forgets something (FR-010). An edit without an old text adds its text at the end of the file, also of an empty one. No tool deletes a file.

A prototype refused absolute paths, `..`, both kinds of link and other file types through the real program; the rule for `lesson-rules.md` is not in it yet.

### The chat's data

Serves FR-001, FR-002, FR-006, FR-007, FR-011 and FR-012. A chat is a `lesson` row with a `session_id`, set when the subject is made, that never ends; its messages are `entry` rows and its answers `turn` rows. This reuses the stream, one answer at a time, sending twice counting once, and deleting by cascade. The code that ends lessons, prepares them and works after them skips rows with a `session_id`, until it is removed.

- **Pictures** — `picture` holds the picture, its small copy and its type, by message and position, and cascades from it. They are in the database so that deleting, cleaning and backups cover them without more code. The browser makes a picture smaller, to at most 2,000 px on its long side and 1 MB (as JPEG when the PNG is larger), and refuses what it cannot read and one more than 4 times as high as it is wide that would shrink to less than half; the server checks type, size and count again and decides. A message and its pictures are saved in one transaction, or not at all. The cost is disk: each of the 30 daily backups is a whole copy, so 100 pictures of 0.5 MB take about 1.5 GB in them. If that gets too much, fewer backups can be kept; the chat does not change.
- **Long chats** — The page is given the last 50 messages and asks for 50 more as the learner scrolls up. The stream starts after the newest one it was given. Messages far from the screen stay in the page but are not laid out or drawn (`content-visibility: auto`), so typing and scrolling cost the same in a chat of any length. Each message is laid out once first, and only then gets `auto`, with the height it was measured at. It is measured again when the width changes or its content does. With a guessed height, WebKit moves the page while the learner scrolls up, and the phone app is WebKit. A picture is fetched when it comes near the screen, as a small copy made when it is sent; the full one is fetched when it is pressed.
- **Being there** — The page's signal stays (`use-presence.ts`: every 20 s while the page is in view and the learner did something on it in the last 5 minutes). It holds back an upgrade, and tells a page that lost its stream that the subject was deleted.

### The chat page

Serves FR-001 to FR-006, FR-008 and FR-015. The lesson page becomes the chat, without Start, the timer, the outline and the note. The wireframes' details hold the sizes, states and words.

- **The box** takes text at all times; only **Send** waits. The unsent text is kept as today (`lib/tutor/draft-store.ts`). Unsent pictures, already made smaller, are kept beside it in the browser's IndexedDB, since `localStorage` is too small for them. Every place that clears the text of a sent message or a deleted subject clears them too. Today the leftovers of a subject deleted on another device are cleared only when a page loads in full (`ClearGoneDrafts`), and the phone app can come back to a page it still has. So the clearing also runs each time the page is shown again: it notes which subjects have something unsent, then asks Plato which of those are gone, and clears only these. A subject made meanwhile is never in the question. A browser that refuses the storage keeps them only while the page is open. On a phone the caret in the box stands for the open keyboard.
- **Scrolling** — `followTarget` gains one rule: a message taller than half the chat goes further up, until its end is at half the height. `keepOnShrink` (`lib/tutor/follow.ts`) moves the page also when the learner is further up; now it moves only a chat at its end. Loading earlier messages does not move what the learner is reading.
- **A lost connection** — The page notices one within 25 s, as today: the stream sends a sign every 10 s, and the page gives up after 25 s without one (`use-lesson-stream.ts`). A **Send** or **Stop** that fails shows it at once, and one with no answer after 5 s counts as failed. With pictures the wait is 5 s and the time the bytes handed over so far take at 2.5 Mbit/s, during the upload as after its last part (D98): the browser sees only what the system has taken, not what has left the device. A message sent again keeps its id only while its text and its pictures are the same (today `idFor` compares the text alone), so one that did arrive is not counted twice and a changed picture is not lost. When a message that seemed lost shows in the chat, the box is emptied if it still holds the same.
- **Code** is coloured by the language its block names, in light and dark. **Copy** takes the block's source, not the drawn text.
- **A failure** is a line in the chat, where the answer would be, with **Try again**.

### The phone app

Serves FR-002 and FR-006. Two changes, so v3 needs a new build of the app:

- **The camera** — The file choice of iOS offers **Take Photo**. Without `NSCameraUsageDescription` in `ios/Config/Info.plist` iOS is expected to close the app when it is chosen, so the text is added, in both languages. It goes into `Info-Debug.plist` too, which the build for the Simulator uses. Chinese needs an `InfoPlist` strings file and `zh-Hans` among the project's languages, so on a phone set to Chinese iOS's own words in the app, such as **Take Photo**, are Chinese as well. This has not been tried.
- **The bottom edge** — The app ends the page at the safe area, so the page cannot tell an iPhone with a home bar from one without. The app only sets one CSS variable on the page: the box's distance from the bottom of the page, which is 0 with a home bar (the 34 of the wireframes are outside the page) and 16 without one. On a narrow page where no app sets it, it is 16. The app's own layout does not change, and v2.3's pages do not read the variable, so the new build shows them as today.

The Simulator has no camera. There, choosing a picture, both widths and the keyboard are tested; taking a photo is recorded as not tested. The build is uploaded and installed before Plato is upgraded, on days the maintainer agrees to, so that **Take Photo** is never pressed in an app without the text. Before the upload the new build is run in the Simulator against v2.3, with the app's UI tests and screenshots at both widths, and against v3.

### Upgrade and switching over

Serves FR-013 and FR-014.

- **Waiting** — A staged upgrade waits while an answer runs or a page's signal is less than 5 minutes old, instead of 40 s (`lib/tutor/staged.ts`).
- **The switch-over** — Until it, the chat's page and actions answer not-found unless `PLATO_TEST_HOOKS=1`, and the old subjects stay as they are, so a build of `main` never shows half of v3. One pull request, the second of T009's three, removes that gate, turns Today into the Subjects page and Settings into one page with the language, takes away every way into ChatGPT, and brings the first start below.
- **Two updates** — The switch-over is enough to use v3, so it is released first, and the old code and the Docker files go in the next update. Their pull requests can be written meanwhile, but merge only after the maintainer's Plato runs v3, so that the trial, the release checks and the upgrade are all of the same code. They merge before any code of v3.1, which changes the same files.
- **ChatGPT, while its code is still there** — Nothing may start it. The switch-over removes the sign-in and its address `/auth/callback`, with the exception in `proxy.ts` that opens it without the passcode, the actions of lessons and of Settings that call it, and the scripts of `chatgpt:connect` on both ends, with what builds and tests them. The worker keeps two jobs, the repair after a crash and a staged upgrade. It no longer ends lessons, works after them or prepares them, whatever rows it finds.
- **The browser tests** — The pages of lessons, notes and outlines go at the switch-over, and their browser tests with them. What the chat and Subjects still need is tested on them before that, behind the gate, in the pull requests of T004, T006 and T008: unsent text after leaving, input kept when a save fails, 44 px buttons, noticing within 20 s that a subject was deleted elsewhere, and each old test that QA's list marks as changed. So the switch-over changes only the tests that depend on it, such as those of the first page, Settings' address and the upgrade, and removes the old ones.
- **Docker, while its files are still there** — T009's third pull request, merged before the release, takes the Docker steps out of the README, its backups and restoring included, and out of `docs/deployment.md`, and says in one sentence that v3 does not run in Docker. An upgrade there would remove the old subjects and have no teacher. The Mac service's part stays, with the steps for restoring that it points to. CI keeps its Docker steps until the files go, because they also check other things; only the step that connects ChatGPT goes. The first page is now the Subjects page, and the subjects the drill makes need a chat, or the first start removes them.
- **The copy** — The launcher copies the data to `before-upgrade/` before the new release starts, and starts the old release if the copy fails (`scripts/mac/run.sh`). v3 makes no copy of its own. The next upgrade replaces this one with v3's data, and from then on the old subjects are only in the daily backups. Those go after 30 days, as today, and nothing removes them sooner.
- **The removal** — v3's first start runs the migrations. Then, before the daily backup and the worker start, in one transaction, the subjects that have no chat go with all their rows, and so do the two texts of `tutor_memory`, which can quote them, and the rows of `chatgpt_registration`, which hold an email and a name. The same clean-up as after deleting a subject leaves nothing in the files. The ChatGPT sign-in files (`credentialsDir()`) go last, once that has succeeded, because `before-upgrade/` does not hold them. Each step does nothing when there is nothing left to remove, so a start killed partway finishes at the next one. If a step fails, Plato does not start, as with a failed migration. A backup made before v3 and restored into it goes through the same removal at that start: its old subjects, the two texts and the account's name and email. v1.6 data goes through v2's upgrade first, as today (`lib/upgrade/courses.ts`), so that code stays in v3, with its tests.
- **When an upgrade fails** — If the new release cannot start, nothing goes back by itself: the README's present steps for going back put `before-upgrade/` and the release before in place. They stay as they are. Going back after v3 has been used is not supported. The README gains one line on removing Plato in ChatGPT's own settings, since deleting the files here does not end the permission there.

### Removing the old code

In the update after v3's release, after the Docker install, in its own pull requests: what is left of `lib/chatgpt/`, with its settings; preparing, the meeting, the limit, the work after a lesson, the points, v2.4's lookups, and what is left of the pages of lessons, notes and outlines. This only removes and moves. What the program is started with, the tools and their words, and the rules of the check stay as they were tried with the real teacher. A change to one of them is not part of it.

### Removing the Docker install

Serves the spec's change to v1.6's Deployment. The guides change at the switch-over (Upgrade). The files go in the update after v3's release, in a pull request of their own, before the old code, because the Docker steps use some of it:

- `Dockerfile`, `.dockerignore`, `scripts/docker-drill.sh`, and the Docker steps of `.github/workflows/ci.yml`;
- the start-up warnings about mounted volumes (`lib/env.ts`) with their tests, and the line on `Dockerfile` in `lib/unused-files.test.ts`;
- the Docker parts of `docs/contributing.md`.

The CI steps also check things that have nothing to do with Docker: no start without a passcode, a locked home page, migrations at start, no test routes in a normal build, and data that survives a restart and a restore. The same pull request moves each to a run of the built server, before its Docker step goes.

## Verification

- **Real limits, scripted model (SC-006)** — The harness makes the real program try each forbidden act: files, commands, messages, another agent, each way out of the memory folder, and an address nobody gave. The proof is the refusal and the untouched planted files, with each act that SC-006 lists as working as a control. It needs the program, so it runs on the Mac before a release and not in CI.
- **Scripted teacher (SC-001 to SC-005, SC-007 to SC-009, SC-011)** — Counts of calls come from the scripted teacher's own record. For SC-008 the upgrade is also killed at each step, and must finish at the next start; with a migration made to fail, the README's steps bring back v2.3 with every old subject and its ChatGPT connection.
- **An older backup** — A backup of v2.3 with values planted in a subject, in both texts of `tutor_memory` and in the ChatGPT account's name and email is restored into v3, and so is a backup of v1.6 with values planted in a course. After the start none of these values is in the database or its files, and the same search finds them in the backup.
- **A long chat (SC-002)** — 2,000 messages, 200 of them with a picture, at 390 px in Chromium with the processor slowed 4 times, measured on the Mac before a release. That the page does not move while scrolling up is checked in WebKit too, because Chromium hides it. CI checks what does not depend on its speed: which pictures were fetched, and that far messages are not drawn.
- **A trial before the upgrade** — The upgrade cannot be undone once v3 is in use, so the merged `main` first runs with the real program and the real model: about 10 messages on empty data, with a copy of the teacher's profile and rules under a test name with its own folder. It covers a first message, code, a diagram, **Stop** and a new message, four pictures, a session resumed on a later day, and a changed memory file. It spends usage, so the maintainer agrees to it first. The chat of the later day can be started before the switch-over is merged, on an earlier `main` behind the gate, so that the night does not hold the release. It then continues on the merged `main`, with the same data, and its messages count towards the 10. Everything else runs on the merged `main`, in a new chat with a first message of its own. The upgrade waits until it passes, and the test name's folder is removed after.
- **Real teacher (SC-010)** — Once, after the maintainer agrees to the usage. The first piece's time is `turn.first_piece_ms`.
- **The update after the release** — The checks that spend no usage run again: all of CI, SC-006 and SC-002's at phone speed on the Mac, and the phone app in the Simulator. A made-up copy of v3 data is upgraded, and every chat, message and picture is still there, the same. The trial and SC-010 are not repeated, and the phone app is not uploaded again.

**Tried so far**

| Question                                                                  | Result                                                                                                                                                                         |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Real teacher, 12 messages                                                 | first piece after 3.0 to 5.4 s, whole answer 4.5 to 7.7 s                                                                                                                      |
| Forbidden acts with the arguments above, scripted model                   | files, commands, messages, other agents and every way out of the memory folder were refused; no planted text came back and no file was made outside. `read_page` was not in it |
| 2,000 made-up messages, slowed 4 times, without React or fetching         | opening 50: about 30 ms; a key shown within 32 ms; adding 50 older ones: 69 to 122 ms with everything drawn, 23 to 27 ms with far messages not drawn                           |
| `claude auth status` from a LaunchAgent, with the plan's bare environment | signed in, as from a terminal                                                                                                                                                  |
| 600 messages of mixed height, scrolling up 60 steps, in WebKit            | with guessed heights the page jumped in 30 steps, by up to 713 px; with measured heights in none. Chromium never jumped                                                        |
| A phone screenshot of 1179 × 2556 full of 11 pt code, made smaller        | 923 × 2000; 900 KB as PNG, 360 KB as JPEG at quality 0.8; every character can be told apart by eye                                                                             |
| The profile as a system prompt file, scripted model                       | only the profile and one line of the program's own were in the system prompt, also after a change and a resume; a missing file ended with an error; model and effort arrived   |
| A chat's first call that ended in an API error                            | the same id again is refused as in use; resuming it works                                                                                                                      |
| `Skill` in the tool list, one skill allowed                               | another skill ran too, so the list leaves `Skill` out                                                                                                                          |
| Limit reached, simulated                                                  | reported in 0.6 s with one retry; no reset time was seen                                                                                                                       |
| Resuming a missing session                                                | ends with an error and no model call                                                                                                                                           |

**Not known yet**: whether the program takes four pictures of this size in one message, and one as a tool's result (T001 and T002 try both with the scripted model); whether a real run-out limit gives its time in this mode; and how long an answer takes when Claude Code shortens a long session on its way, which counts towards the 3 minutes.

## The release

The maintainer's Plato has run v3 since 2026-12-26: first commit `a6d93b6`, with the phone app 1.6 (4) of the same commit, and since the evening of that day `8c6fb90` ([The next update](#the-next-update)). SC-010 is still open.

**Checks before the upgrade**, on `a6d93b6` unless the row names another commit

| Check | Result |
| --- | --- |
| Unit tests | 2,141 passed. 2 failed that always fail on a Mac (the two `/dev/shm` cases of `lib/env.test.ts`) and pass in CI. |
| Browser tests, Chromium and WebKit | 314 passed, none failed, 3 skipped. |
| SC-006, the real program 2.1.352 with a scripted model | Passed. |
| SC-002 at phone speed, 8 runs on `7ce77ce`, on battery | Longest stop 6 to 8 frames (12 pass). `a6d93b6` changes only the sending of pictures. |
| The phone app in the Simulator, iOS 27.2 | Against v3: a picture chosen from the library and sent without text reached the scripted teacher; the last line stayed above the keyboard; after 30 s in the background the whole answer was there. On `7ce77ce`, 91 of its tests passed and 4 need a real Plato: those passed against v3, one of them (a subject deleted elsewhere) changed to open a chat, and against v2.3. |
| The upgrade, rehearsed with made-up data from `cc2b489`, the release that was installed, not v2.3 | Migrations 0019 to 0021 ran, and the old subjects and the ChatGPT sign-in went. Going back gave the same rows as before; ChatGPT had to be connected again. With a migration made to fail, the new release kept restarting and nothing went back by itself; the README's steps brought the old one back. |
| The new phone app against `cc2b489` | Worked. The one test that failed is of something v2.3 added. |

**Pictures on a slow line** (D98). Measured in CI over real TCP held to 5, 2 and 1 Mbit/s. On a steady line none of 360 sends was called lost by mistake. Sending again after the line was cut and came back did not always go well at first:

- In the first round, 2 of 4 sends were stopped too early. One of them had arrived, the other had not.
- In the next, all 17 arrived once, but for one of them the page still said it had failed. Its message showed 44 s later. 3 more tries are not counted: the test itself was wrong.
- In the last, on the code as released, 20 of 20 arrived once, after 21 to 41 s.

A learner on a poor line may still see the reason for a message that did arrive. Sending it again unchanged does not make a second one.

**The trial with the real teacher** — 10 messages, sent once each. All that had to pass did. It ran on three commits, since fixes were merged meanwhile: 3 messages on `4778bac`, 4 on `7ce77ce`, and 3 on `a6d93b6` (four pictures, and the two of the later day).

| What | Result |
| --- | --- |
| First piece | after 2.0 to 10.2 s; the longest searched the web first |
| **Stop** | the program was gone after 0.4 s, and nothing changed in the next 60 s |
| Four pictures | each understood; an instruction written in one was named and not followed |
| The later day | the same session went on, a changed memory file was read, and the review that was due came first |
| Its own memory | written only in the test name's folder |

The teacher never wrote the subject's outline, which its rules did not ask for clearly.

**The upgrade** — A backup was made first. The old release put the new one in place 30 s after the start. After it: 22 migrations, no row of an old subject, no ChatGPT sign-in, `before-upgrade/` equal to the backup row by row, and no error in the log. The first real message was answered: the first piece after 5.3 s, the whole answer after 6.8 s.

**SC-010** — In progress. It needs a second lesson at least a day later, 20 messages in all and a phone screenshot.

**Not tested**

- A real phone: how it feels, taking a photo, a locked screen, and sending pictures over a mobile line. The longest silence of an upload on a real phone was to be measured before the next update and was not.
- With the real teacher: forgetting something it was told, usage that runs out, an answer longer than 3 minutes, and a session long enough for Claude Code to shorten it.

### The next update

T013, `8c6fb90`, installed on 2026-12-26. It has the tables, the page that no longer moves with a chat pulled past its end, and the messages after a delete at the bottom. The old code and the Docker install are gone. The phone app is the same.

| Check on `8c6fb90` | Result |
| --- | --- |
| CI | Passed, the browser tests included. On the Mac, 1,440 unit tests passed. |
| SC-006, the real program 2.1.352 with a scripted model | Passed: 10 unit tests and 2 browser tests that start it. |
| SC-002 at phone speed, 8 runs | Longest stop 7 to 8 frames (12 pass), a key shown within 29 ms (100 pass), a chat open within 611 ms (2,000 pass). |
| The phone app in the Simulator | 87 of its tests passed. The 4 that need a real Plato passed against this release. A picture sent alone, the keyboard and the last line, and 30 s in the background went as before. A table of two columns fits, and a wide one scrolls sideways to its last column without widening the page. |
| The upgrade, rehearsed with made-up data from `a6d93b6` | Subjects, messages and pictures were the same. |

**The upgrade** — A backup was made first, and what `before-upgrade/` held from before v3 was kept under another name. After it, every row of the subjects, messages and pictures was the same as before, in Plato and in `before-upgrade/`. The teacher's memory files were the same, no backup was gone, and Plato answered on the computer's address and the phone's.

**Not tested** — A real phone: how it feels, taking a photo, a locked screen (30 s in the background stood for it), a poor line, and the longest silence of an upload. The maintainer's own chats in the new pages.

The order of work is in [tasks.md](tasks.md).
