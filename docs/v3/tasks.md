# Tasks: Plato v3

**Input** — [Implementation plan](plan.md)

**Prerequisites** — [Specification](spec.md), [wireframes](wireframes/details.html) and plan merged.

**Tests** — Each new test fails when the behaviour it covers is removed, including its call site. A test that something did not happen first shows that its cause did. Only T012 spends usage.

**Organization** — The program, the tools, code colours and the phone app start side by side. The chat is built on the first two, behind a gate, while the old subjects stay as they are. One pull request switches over, and v3 is released. The old code and the Docker files go in the update after it.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. One task is one pull request, but T004 and T006 are two each and T009 is three. Choices a task leaves open are settled in `decisions.md` before its code. Decision numbers: T001 D1–D19, T002 D20–D39, T003 D40–D59, T004 D60–D79, T005 D80–D84, T006 D85–D99, T007 D100–D104, T008 D105–D114, T009 D115–D129, T010 D130–D134, T011 D135–D139, T012 D140–D149, T013 from D150.

## Phase 1 — The teacher

- [x] T001 [P] [US1] [US2] The program (plan: [A call](plan.md#a-call), [Failures](plan.md#failures)). Settle in `decisions.md` before starting: what the scripted teacher's script can say, how T002 learns that the check has passed and that a turn is closed, how a program left by a killed Plato is found and ended, and the functions T003 calls, so that T003 can start on them. Verify, with the scripted teacher:
  - It is started with exactly the arguments and the environment of the plan, checked one by one; a first call names a new session and a later one resumes it.
  - A wrong session id, model or tool list, one tool more and one fewer each stop the program, a missing profile and one without a model start nothing, and a value planted in its answer, or in its closing words, is nowhere in what the call returns.
  - A program that finishes without a piece: its closing words come back as pieces, whole, also at 9,000 characters. With no words either, the turn fails as "could not reply".
  - Each kind of failure of the plan, with a return time and without one, and 3 minutes with a piece and without one. A missing session is started anew once and not twice, and the time of the first piece counts from before the lost start. A first call that failed before its session began does not block the next message.
  - **Stop** ends the right to use the tools at once and the process within 1 s, also when the process ignores the request to end.
  - The real program takes four pictures of 1 MB in one message, against the scripted model.
- [x] T002 [P] [US1] The tools and the memory (plan: [The tools](plan.md#the-tools), [The teacher's memory](plan.md#the-teachers-memory)). Settle in `decisions.md` before starting: each tool's arguments and description, with the drawing format of `write_page`, and the words of each refusal; the teacher reviews both. Verify:
  - Each tool's definition holds every field its check knows, and the other way round.
  - SC-006, with the real program and a scripted model, on the Mac; its fakes stand in for the chat until T003.
  - No key, a used key, a key of a closed turn and the passcode each open nothing. The key's file is gone after the call. (After a start that follows a kill: T001, which empties the folder of every call.)
  - Two edits of one file at once: both stay when they change different lines, and the second is refused when they change the same words. A kill at any point leaves the old file or the new one, whole.
  - An emptied file can be written again, a text can be added at the end of a file, and a new file in a new folder is made.
  - Before the check has passed, `write_page`, `name_subject` and each memory tool are refused; nothing is saved and no file changes. After it, the same calls work.
  - `look_back` without a message id gives the newest messages.
  - A result of more than 20,000 characters is cut and says how to get the rest, and the rest can be got.
  - The real program takes a picture as a tool's result.

## Phase 2 — The chat, behind the gate

- [x] T003 [US1] [US2] The chat's data and actions (plan: [The chat's data](plan.md#the-chats-data), [Upgrade and switching over](plan.md#upgrade-and-switching-over) for the gate). Needs T001 and T002. The migration, the gate and the reading back in parts need neither and can start once T001's decisions are settled. Settle in `decisions.md` before starting: the migration, and how the code of lessons skips a chat. Verify, with the scripted teacher:
  - The gate: without `PLATO_TEST_HOOKS=1` every address of the chat answers not-found and changes nothing, and every test of v2 to v2.4 passes unchanged.
  - What a call is given, field by field, by SC-001 and by SC-004's lines on a new message; also after two failures in a row.
  - The time of the first piece counts from before a lost session's first start (plan: A lost session).
  - SC-004's lines on calls, and SC-011 but its line on the page. The value planted in another agent's answer is in no row of the database.
  - SC-006 again, with the real program and the scripted model, against Plato's own tool route and database: a value planted in a second chat is not read, the learner's rows are the same before and after, and each act SC-006 lists as working works.
  - SC-001's line on the 200th message.
  - SC-007's search, but its lines on unsent text and on pictures.
  - A restart while the teacher writes: "could not reply" without a piece, "could not finish" with one.
  - 2,000 messages read back in parts of 50, none missing and none twice, while new ones arrive.
- [ ] T004 [US1] [US2] The chat page (plan: [The chat page](plan.md#the-chat-page); wireframes A, B, E and F). Needs T003. Two pull requests, both behind the gate. Settle in `decisions.md` before starting: how the word-list test reads v3's list, which T008 uses too. Verify, on the computer and at 390 and 320 px:
  - The first, a chat that can be used:
    - SC-003 but its lines on code and pictures; SC-002's line on the keyboard.
    - Each failure of SC-004 shows its reason, with **Try again**.
    - In an open chat, the title changes to the subject's name when the teacher gives it.
    - The box's distance from the bottom, with the phone app's number and without it.
  - The second, the rest:
    - The rest of SC-002 but its lines on pictures and on phone speed; the rest of what SC-004 and SC-011 say of the page.
    - Every rule of the wireframes' A and B that names a size, a place or a state, but those on Subjects and pictures.
    - SC-007's line on unsent text, also on a page that was only hidden and shown again.
    - A connection cut without a sign shows within 25 s, and a **Send** that gets no answer shows it after 5 s; a message that did arrive shows once, and the box is empty.
    - In WebKit too: scrolling up through messages of mixed height, loading earlier ones, and doing so after the width changed, does not move the message being read.
    - Keyboard and axe on each state.
    - Unsent text after leaving, input kept when a save fails, 44 px buttons, and each test that QA's list marks as changed for the chat.
- [x] T005 [P] [US1] Code colours and **Copy** (plan: [The chat page](plan.md#the-chat-page); wireframes C). Settle in `decisions.md` before starting: the library, and what it adds to the page's size. It is used by the chat only, so lessons look as today. Verify: SC-003's lines on code; each language and short name of the wireframes; a block with no language and one with an unknown name; a line wider than 320 px, which scrolls and fades inside its block while the page does not; the contrast of each colour, light and dark; **Copy** by keyboard, "Copied" for 2 s and then **Copy** again, and when the browser refuses it the button never says "Copied".
- [ ] T006 [US3] Pictures (plan: [The chat's data](plan.md#the-chats-data), Pictures and Long chats; wireframes D). Two pull requests, both behind the gate. Verify:
  - The server's half, which needs T003. Settle in `decisions.md` before starting: the migration, how a message brings its pictures and their small copies, and the small copy's size.
    - The server refuses, by itself, a file that is not a picture, one over 1 MB, one over 2,000 px and a 5th. Nothing of a refused message is saved.
    - The scripted teacher is given the pictures of a message, four in one and one sent without text; those of an earlier message in `unanswered`; and the same ones again after **Try again**.
    - `see_picture` gives a picture of this chat and of no other.
    - SC-007's search and its line on restoring, with a picture.
    - Without the gate's setting, a picture's address answers not-found.
  - The page's half, which starts on the server's half and T004's first pull request, and merges after T004's second and T008. Settle in `decisions.md` before starting: how a picture is made smaller in the browser.
    - SC-005 but its lines on the phone app; SC-007's and SC-003's lines on an unsent picture.
    - A phone screenshot of 1179 × 2556 full of code in 11 pt arrives at most 1 MB, and goes through the real program to a scripted model, and QA reads every line of the picture as that model was given it (the program makes a picture of about 500 KB or more smaller itself: T001 D19), `l1I|O0` and full-width Chinese marks included; the picture is in the pull request. JPEG quality is never under 0.8: a picture still too large loses size, not quality.
    - Every rule of the wireframes' D, and of A on pictures, on the computer and at 390 and 320 px.
    - On Subjects, a last message that is only a picture shows its word (wireframes B).
    - A picture of 5000 × 1000 is sent.
    - 4 pictures of 1 MB at 5 Mbit/s arrive with no line about the connection. An answer to **Send** is lost, a picture is changed and the message sent again: both messages are there, each with its own picture.
    - SC-002's checks at phone speed, on the Mac, with the numbers in the pull request; in CI, that no picture far from the screen is fetched.
- [x] T007 [P] [US3] The phone app's two changes (plan: [The phone app](plan.md#the-phone-app)). The words of the camera's reason are in the wireframes' list (F) before it starts. Settle in `decisions.md` before starting: the name of the CSS variable. Verify, in the Simulator: the Debug and the Release build both hold the reason for the camera in both languages; the variable is 0 on a phone with a home bar and 16 on one without, on the first page after a cold start, with the keyboard open and closed, and after a page change; against v2.3 every UI test passes and the screenshots at both widths equal the present app's.
- [ ] T008 [US1] Subjects, Settings and deleting (plan: [Upgrade and switching over](plan.md#upgrade-and-switching-over); wireframes B for Subjects, and G). It starts on T003 and T004's decision on the word list, and merges after T004's first pull request, whose page holds the menu and the box. Behind the gate, beside Today and today's Settings. Verify: SC-001's lines on the Subjects page; every rule of the wireframes' G, and of B on Subjects, on the computer and at 390 and 320 px: a long name is cut and the time is not, the order, the last message and the time of each kind of row but a picture's, the menu and the question before deleting. Settings holds the language only, and one that cannot be saved shows its line. "Page not found" leads back to Subjects. Noticing within 20 s that a subject was deleted elsewhere, and each test that QA's list marks as changed for Subjects or Settings.

## Phase 3 — Switching over

- [ ] T009 [US1] The switch-over (plan: [Upgrade and switching over](plan.md#upgrade-and-switching-over)). Needs T004, T005, T006 and T008. QA's list says of each browser test whether it stays, changes or goes; it is used from T004 on. Three pull requests:
  - The first start's removal, with its tests, called by nothing yet. It needs T003 only. Settle in `decisions.md` before starting: the points at which a test kills it.
  - The switch-over, which calls it at the start.
  - The guides, merged before the release.

  Verify:
  - SC-008, and the plan's older backup. A kill at each point finishes at the next start. The sign-in files are still there after a kill at any point before the old subjects are gone.
  - Subjects with a chat, and their pictures, are untouched by every later start. So are a new subject with no message and one whose first message never started the program.
  - SC-009. No English word on a page says tutor. No page or address leads to a lesson, a note or an outline.
  - FR-014: a signal 4:50 old holds the upgrade and one 5:10 old does not.
  - The README's steps for going back, and its line on ChatGPT's own settings.
  - No request goes to ChatGPT. A copy of v2.3 data, signed in, has a lesson that waits for its note and one that waits to be prepared. The test records every outgoing connection of the server's process, to any host but Plato itself. On v2.3 the record holds a request for each of the two. On v3 it holds nothing, from the start until the worker has looked three times, which is asserted, and Subjects and Settings were opened. It also holds nothing when the same rows and the sign-in are put back after the start.
  - `/auth/callback` is like any address that does not exist: without the passcode it leads to `/unlock`, and with it the answer is not-found. `chatgpt:connect` is gone from both ends.
  - Each behaviour the plan names (The browser tests) has a test of the chat or of Subjects on `main` before the switch-over removes the old one.
  - A removal that fails stops the start, before the daily backup has begun and the worker has looked once.
  - The README and `docs/deployment.md` have no step for Docker, and say that v3 does not run in it. The steps for backups and restoring work on the Mac service as written.

## Phase 4 — The release

- [ ] T012 The release (plan: [Verification](plan.md#verification)). Needs T001–T009, and days the maintainer agrees to. In this order:
  - SC-006 and SC-002's checks at phone speed again, on the merged `main`; the phone app against v2.3 and v3 in the Simulator, with SC-005's lines on it.
  - The trial with the real teacher (plan: A trial before the upgrade), after the maintainer agrees to the usage. The chat of the later day can be started earlier. If something fails, it is fixed and the upgrade waits; another trial needs a new yes.
  - The new phone app is uploaded and installed. Then Plato is upgraded, after the maintainer has agreed once more that the old subjects go.
  - SC-010, once, after the maintainer agrees to the usage. A miss is the maintainer's call; nothing is run again without her.

## Phase 5 — What goes, in the next update

T010 and T011 can be written once T009 is merged. They merge after T012's upgrade, and before any code of v3.1.

- [ ] T011 The Docker files (plan: [Removing the Docker install](plan.md#removing-the-docker-install)). Needs T009, and T012's upgrade to merge. Verify: each check the plan names runs in CI against the built server, and fails when what it checks is broken.
- [ ] T010 The old code (plan: [Removing the old code](plan.md#removing-the-old-code)). Needs T011, whose Docker steps use some of it, and T012's upgrade to merge. Verify:
  - Nothing imports what is gone; no folder is called `tutor`.
  - The upgrade of T009 still passes from a copy of v2.3 data.
  - Made-up v3 data, with chats, pictures, a failed answer and a renamed subject, is upgraded from T012's release: every row of them is the same.
  - The tests of T001 and T002 on the program's arguments, the tools' definitions and the check pass with no change but the paths of imports.
- [ ] T013 The next update (plan: [Verification](plan.md#verification), The update after the release). Needs T010, T011 and T012, and a day the maintainer agrees to. It spends no usage and needs no new phone app. In this order:
  - On the merged `main`: SC-006, SC-002's checks at phone speed, and the phone app in the Simulator.
  - Plato is upgraded. The numbers of subjects, messages and pictures are the same before and after. No daily backup of the last 30 days is gone; `before-upgrade/` holds v3's data.

## Dependencies

| Task               | Needs                                         |
| ------------------ | --------------------------------------------- |
| T001               | none                                          |
| T002               | none                                          |
| T003               | T001, T002                                    |
| T004, first        | T003                                          |
| T004, second       | T004, first                                   |
| T005               | none                                          |
| T006, the server's | T003                                          |
| T006, the page's   | T006, the server's; T004, T008, to merge      |
| T007               | none                                          |
| T008               | T003, T004's word list; T004, first, to merge |
| T009, the removal  | T003                                          |
| T009, the rest     | T004, T005, T006, T008; T009, the removal     |
| T012               | T001–T009, days the maintainer agrees to      |
| T011               | T009; T012's upgrade to merge                 |
| T010               | T011; T012's upgrade to merge                 |
| T013               | T010, T011, T012, a day the maintainer agrees |
