# Tasks: Plato v3.1

**Input** — [Implementation plan](plan.md)

**Prerequisites** — [Specification](spec.md) with both N filled in, [wireframes](wireframes/details.html) and plan merged. T001 to T003 are merged only after v3 is released.

**Tests** — Each new test fails when the behaviour it covers is removed, including its call site. A test that something did not happen first shows that its cause did. No task spends usage.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. One task is one pull request. Choices a task leaves open are settled in `decisions.md` before its code. Decision numbers: T001 D1–D19, T002 D20–D39, T003 D40–D59, T004 D60–D69, T005 from D70.

## Phase 1 — Hearing

- [ ] T001 [P] [US1] The speech program and its fetch (plan: [The speech program](plan.md#the-speech-program), [Fetching it](plan.md#fetching-it)). Settle in `decisions.md` before starting: where Python comes from, and the form of the program's input and output, so that T002 can start on it. Verify, on the Mac:
  - A recording gives its text when the program is started by a LaunchAgent, which is removed after.
  - In the sandbox a write and a connection are refused, and without it both work.
  - A fetch killed at each step leaves the model missing, and the next fetch completes it. A file with a wrong checksum is refused. A complete one is not fetched again.
  - `mac:upgrade` with the fetch made to fail stages the release, says so and names the command. On a Mac without Apple silicon nothing is fetched.
  - A backup and `before-upgrade/` hold nothing of `speech/`.
- [ ] T002 [US1] [US2] Recordings and words on the server (plan: [A recording](plan.md#a-recording), [The words](plan.md#the-words)). Needs T001's decisions. Settle in `decisions.md` before starting: the fields of a part and of each answer, so that T003 can start on them. Verify, with the scripted speech program:
  - The program gets every byte of the sound once and in order.
  - It has ended within 1 s after each cause the plan names, one by one: the text is made, the page gives up, the subject is deleted, 10 s without a part, a part out of order, and too long a sound. It also ends when Plato is killed.
  - A subject deleted while the text is made: no text is answered.
  - SC-004's lines on the words. A chat with no words gives none. Two recordings in two chats each get their own words.
  - A model that is missing, does not start, or fails in the middle: each is in the next answer.
  - A sentence planted in the words, the text and the program's error is in no log.
  - Without the passcode every address refuses and no program starts.

## Phase 2 — Talking

- [ ] T003 [US1] [US2] The microphone in the chat (plan: [The page](plan.md#the-page); wireframes A to F). Needs T002. Settle in `decisions.md` before starting: how a test plays a recording in Chromium, in WebKit and in the Simulator, with the hook off in the real app; and how the page knows that it is in the phone app. Verify, on the computer and at 390 and 320 px:
  - SC-001, SC-005, SC-007 and SC-009, and SC-006 but its lines on the screen, with the scripted speech program; the lines on the phone app are T004's.
  - Every rule of the wireframes' details that names a size, a place, a state or a colour. Keyboard and axe on each state.
  - In the middle of a word in an input method, the text waits and then goes to the end. When the word is not finished within 30 s, the reason shows and no text comes later.
  - **Allow** pressed after the learner left the chat: nothing is listened to.
  - A part that gets no answer shows "Can't reach Plato…" after 5 s, and the last part's wait of 6 s does not.
- [ ] T004 [P] [US1] [US2] The phone app (plan: [The phone app](plan.md#the-phone-app)). The app's part needs nothing; its lines on the chat need T003. Settle in `decisions.md` before starting: the message between the page and the app. Verify, in the Simulator:
  - The Debug and the Release build hold the microphone's reason in both languages.
  - Plato's page gets the microphone without a second question, and a page of another address does not get it.
  - SC-006's lines on the screen, also after a reload, after the page's content is lost and after "Can't reach Plato".
  - SC-001 and SC-005 in the app. Each way of leaving shows "Voice input was interrupted." once, also after iOS closed the page's content.
  - Against v3 every UI test passes and the screenshots at both widths equal the present app's.

## Phase 3 — The release

- [ ] T005 The release (plan: [Verification](plan.md#verification)). Needs T001–T004, and days the maintainer agrees to. In this order:
  - SC-004 and SC-005 with the real model on the merged `main`, and SC-008.
  - The new phone app is uploaded and installed. Then Plato is upgraded.
  - SC-003 on the maintainer's computer with the recording made for testing, and once more right after the computer next starts.
  - Not tested, and recorded as such: a real call and a real phone's microphone.

## Dependencies

| Task | Needs                                                   |
| ---- | ------------------------------------------------------- |
| T001 | v3 released (to merge)                                  |
| T002 | T001's decisions; T001 (to merge)                       |
| T003 | T002                                                    |
| T004 | none for the app; T003 for its lines on the chat        |
| T005 | T001–T004, days the maintainer agrees to                |
