# Tasks: Plato v3

**Input** — [Implementation plan](plan.md)

**Prerequisites** — [Specification](spec.md), [wireframes](wireframes/details.html) and plan merged.

**Tests** — Each new test fails when the behaviour it covers is removed, including its call site. A test that something did not happen first shows that its cause did. Only T012 spends usage.

**Organization** — The program, the tools, code colours and the phone app start side by side. The chat is built on the first two, behind a gate, while the old subjects stay as they are. One pull request switches over. The old code goes after that.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. One task is one pull request. Choices a task leaves open are settled in `decisions.md` before its code. Decision numbers: T001 D1–D19, T002 D20–D39, T003 D40–D59, T004 D60–D79, T005 D80–D84, T006 D85–D99, T007 D100–D104, T008 D105–D114, T009 D115–D129, T010 D130–D134, T011 D135–D139, T012 from D140.

## Phase 1 — The teacher

- [ ] T001 [P] [US1] [US2] The program (plan: [A call](plan.md#a-call), [Failures](plan.md#failures)). Settle in `decisions.md` before starting: what the scripted teacher's script can say, how T002 learns that the check has passed and that a turn is closed, how a program left by a killed Plato is found and ended, and the functions T003 calls, so that T003 can start on them. Verify, with the scripted teacher:
  - It is started with exactly the arguments and the environment of the plan, checked one by one; a first call names a new session and a later one resumes it.
  - A wrong model, agent name or tool list, one tool more and one fewer, and a missing profile each stop the program, and a value planted in its answer is nowhere in what the call returns.
  - Each kind of failure of the plan, with a return time and without one, and 3 minutes with a piece and without one. A missing session is started anew once and not twice.
  - **Stop** ends the right to use the tools at once and the process within 1 s, also when the process ignores the request to end.
  - The real program takes four pictures of 1 MB in one message, against the scripted model.
- [ ] T002 [P] [US1] The tools and the memory (plan: [The tools](plan.md#the-tools), [The teacher's memory](plan.md#the-teachers-memory)). Settle in `decisions.md` before starting: each tool's arguments and description, with the drawing format of `write_page`, and the words of each refusal; the teacher reviews both. Verify:
  - Each tool's definition holds every field its check knows, and the other way round.
  - SC-006, with the real program and a scripted model, on the Mac; its fakes stand in for the chat until T003.
  - No key, a used key, a key of a closed turn and the passcode each open nothing. The key's file is gone after the call and after a start that follows a kill.
  - Two edits of one file at once: both stay when they change different lines, and the second is refused when they change the same words. A kill at any point leaves the old file or the new one, whole.
  - A result of more than 20,000 characters is cut and says how to get the rest, and the rest can be got.
  - The real program takes a picture as a tool's result.

## Phase 2 — The chat, behind the gate

- [ ] T003 [US1] [US2] The chat's data and actions (plan: [The chat's data](plan.md#the-chats-data), [Upgrade and switching over](plan.md#upgrade-and-switching-over) for the gate). Needs T001 and T002. The migration, the gate and the reading back in parts need neither and can start once T001's decisions are settled. Settle in `decisions.md` before starting: the migration, and how the code of lessons skips a chat. Verify, with the scripted teacher:
  - The gate: without `PLATO_TEST_HOOKS=1` every address of the chat answers not-found and changes nothing, and every test of v2 to v2.4 passes unchanged.
  - What a call is given, field by field, by SC-001 and by SC-004's lines on a new message; also after two failures in a row.
  - SC-004's lines on calls, and SC-011 but its line on the page.
  - SC-007's search, but its lines on unsent text and on pictures.
  - 2,000 messages read back in parts of 50, none missing and none twice, while new ones arrive.
- [ ] T004 [US1] [US2] The chat page (plan: [The chat page](plan.md#the-chat-page); wireframes A, B, E and F). Needs T003. Settle in `decisions.md` before starting: how the word-list test reads v3's list. Verify, on the computer and at 390 and 320 px:
  - SC-002 but its lines on pictures; SC-003 but its lines on code and pictures; what the page shows in SC-004 and SC-011.
  - Every rule of the wireframes' A and B that names a size, a place or a state, but those on Subjects and pictures.
  - SC-007's line on unsent text, also on a page that was only hidden and shown again.
  - A connection cut without a sign shows within 25 s, and a **Send** that gets no answer shows it after 5 s; a message that did arrive shows once.
  - Keyboard and axe on each state. The box's distance from the bottom, with the phone app's number and without it.
- [ ] T005 [P] [US1] Code colours and **Copy** (plan: [The chat page](plan.md#the-chat-page); wireframes C). Settle in `decisions.md` before starting: the library, and what it adds to the page's size. It is used by the chat only, so lessons look as today. Verify: SC-003's lines on code; each language and short name of the wireframes; a block with no language and one with an unknown name; a line wider than 320 px; the contrast of each colour, light and dark; **Copy** by keyboard, and when the browser refuses it.
- [ ] T006 [US3] Pictures (plan: [The chat's data](plan.md#the-chats-data), Pictures and Long chats; wireframes D). Needs T004. Settle in `decisions.md` before starting: how a picture is made smaller in the browser, and the small copy's size. Verify:
  - SC-005 but its lines on the phone app; SC-007's and SC-003's lines on pictures; `see_picture` gives a picture of this chat and of no other.
  - A phone screenshot of 1179 × 2556 full of code in 11 pt arrives at most 1 MB, and QA reads every line of what the scripted teacher was given, `l1I|O0` and full-width Chinese marks included; the picture is in the pull request. JPEG quality is never under 0.8: a picture still too large loses size, not quality.
  - The server refuses, by itself, a file that is not a picture, one over 1 MB, one over 2,000 px and a 5th. Nothing of a refused message is saved.
  - SC-002's checks at phone speed, on the Mac, with the numbers in the pull request; in CI, that no picture far from the screen is fetched.
- [ ] T007 [P] [US3] The phone app's two changes (plan: [The phone app](plan.md#the-phone-app)). Settle in `decisions.md` before starting: the name of the CSS variable. Verify, in the Simulator: the built app holds the reason for the camera in both languages; the variable is right on a phone with a home bar and on one without, with the keyboard open and closed, and after a page change; against v2.3 every UI test passes and the screenshots at both widths equal the present app's.
- [ ] T008 [US1] Subjects, Settings and deleting (plan: [Upgrade and switching over](plan.md#upgrade-and-switching-over); wireframes B for Subjects, and G). Needs T004. Behind the gate, beside Today and today's Settings. Verify: SC-001's lines on the Subjects page; the order, the last message and the time of each kind of row in the wireframes; the question before deleting; Settings holds the language only.

## Phase 3 — Switching over

- [ ] T009 [US1] The switch-over (plan: [Upgrade and switching over](plan.md#upgrade-and-switching-over)). Needs T005, T006 and T008. Settle in `decisions.md` before starting: the points at which a test kills the first start. Verify:
  - SC-008, and the plan's older backup. A kill at each point finishes at the next start. The sign-in files are still there after a kill at any point before the old subjects are gone.
  - Subjects with a chat, and their pictures, are untouched by every later start.
  - SC-009. No English word on a page says tutor. No page or address leads to a lesson, a note or an outline.
  - FR-014: a signal 4:50 old holds the upgrade and one 5:10 old does not.
  - The README's steps for going back, and its line on ChatGPT's own settings.

## Phase 4 — What goes, and the release

- [ ] T010 [P] The old code (plan: [Removing the old code](plan.md#removing-the-old-code)). Needs T009. Before it starts, QA's list says of each browser test whether it stays, changes or goes. Verify: the behaviours the plan names have a test of the chat; nothing imports what is gone; no folder is called `tutor`; the upgrade of T009 still passes from a copy of v2.3 data.
- [ ] T011 [P] The Docker install (plan: [Removing the Docker install](plan.md#removing-the-docker-install)). Needs T009. Verify: each check the plan names runs in CI against the built server, and fails when what it checks is broken.
- [ ] T012 The release (plan: [Verification](plan.md#verification)). Needs T001–T011, and days the maintainer agrees to. In this order:
  - SC-006 and SC-002's checks at phone speed again, on the merged `main`; the phone app against v2.3 and v3 in the Simulator, with SC-005's lines on it.
  - The new phone app is uploaded and installed. Then Plato is upgraded, after the maintainer has agreed once more that the old subjects go.
  - SC-010, once, after the maintainer agrees to the usage. A miss is the maintainer's call; nothing is run again without her.

## Dependencies

| Task | Needs                                    |
| ---- | ---------------------------------------- |
| T001 | none                                     |
| T002 | none                                     |
| T003 | T001, T002                               |
| T004 | T003                                     |
| T005 | none                                     |
| T006 | T004                                     |
| T007 | none                                     |
| T008 | T004                                     |
| T009 | T005, T006, T008                         |
| T010 | T009                                     |
| T011 | T009                                     |
| T012 | T001–T011, days the maintainer agrees to |
