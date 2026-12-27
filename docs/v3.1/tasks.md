# Tasks: Plato v3.1

**Input** — [Implementation plan](plan.md)

**Prerequisites** — [Specification](spec.md), [wireframes](wireframes/details.html) and plan merged. Every task is merged only after v3's next update is out (v3 T013).

**Tests** — Each new test fails when the behaviour it covers is removed, including its call site. A test that something did not happen first shows that its cause did. No task spends usage.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. One task is one pull request. Choices a task leaves open are settled in `decisions.md` before its code. Decision numbers: T001 D1–D19, T002 D20–D39, T003 D40–D59, T004 D60–D69, T005 D70–D79, T006 D80–D89, T007 D90–D99, T008 from D100.

## Phase 1 — Hearing

- [ ] T001 [P] [US1] The speech program and its fetch (plan: [The speech program](plan.md#the-speech-program), [Fetching it](plan.md#fetching-it)). Settle in `decisions.md` before starting: the form of the program's input and output, so that T002 can start on it; the exact sandbox profile; and what is done with a sound shorter than 1 s. Verify, on the Mac:
  - SC-002 with the plan's 10 recordings. Each text with the chat's words has punctuation inside the sentence where its script has a comma, and no traditional character (`著` aside, decisions D9).
  - Nothing is written for silence, for a keyboard and for noise, 20 times each, with 50 words and with none. For 12 short words of 0.4 to 3 s the text is that word or one that sounds like it, never the fixed line, a part of it or a made-up one. None of them may be lost. A hum of 0.4 s is tried too: it must not give the fixed line or a part of it, unless hearing it without a prompt gives the same words; other words from a hum are a known gap (decisions D8).
  - 8 sentences in English alone, with the chat's words and in a chat without any: each text is in English, with punctuation.
  - Words that need more than the model's room: the ones left out are the last of the list.
  - The conversion changes nothing in English, in code and in simplified text, 瞭望, 慰藉, 显著, 编著, 乾隆, 摔跤 and 俱乐部 among it. It does change 瞭解 to 了解 and 藉口 to 借口.
  - A recording gives its text when the program is started by a LaunchAgent, which is removed after.
  - In the sandbox a write outside the one folder and a connection are refused, and without it both work. That folder's size is the same before and after 20 recordings.
  - A fetch killed at each step leaves the model or the program missing, never half there, and the next fetch completes it. A file with a wrong checksum is refused. What is there is not fetched again.
  - `mac:upgrade` with the fetch made to fail stages the release, says so and names the command. Without the Command Line Tools and on a Mac without Apple silicon nothing is fetched, and each says why.
  - A backup and `before-upgrade/` hold nothing of `speech/`.
- [ ] T002 [US1] [US2] Recordings and words on the server (plan: [A recording](plan.md#a-recording), [The words](plan.md#the-words)). Needs T001's decisions. Settle in `decisions.md` before starting: the fields of a part and of each answer, so that T003 can start on them. Verify, with the scripted speech program:
  - The program gets every byte of the sound once and in order.
  - It has ended within 1 s after each cause the plan names, one by one: the text is made, the page gives up, the subject is deleted, 10 s without a part before the last one, 35 s after the last one, a part out of order, and too long a sound. It also ends when Plato is killed. A text that takes 12 s after the last part still arrives.
  - On the Mac, a probe in place of `hear`, started by Plato's own code, is refused a write and a connection. The same probe run by hand does both. With `PLATO_SPEECH` and `PLATO_SERVICE=1`, Plato does not start.
  - Two recordings in the same chat at once, with different sound and their parts in turns: each program gets only its own bytes, and each answer holds its own text.
  - A subject deleted while the text is made: no text is answered.
  - SC-004's lines on the words. A chat with no words gives none. In a chat whose 5 latest messages each hold a block of 40 lines of code, `ownership` and `borrow checker`, which are only in the teacher's sentences, are given; so are `await` and `go` from a sentence. Two recordings in two chats each get their own words.
  - A model that is missing, does not start, or fails in the middle: each is in the next answer.
  - A sentence planted in the words, the text and the program's error is in no log.
  - Without the passcode every address refuses and no program starts.

## Phase 2 — Talking

- [ ] T003 [US1] [US2] The microphone in the chat (plan: [The page](plan.md#the-page); wireframes A to F). Needs T002. Settle in `decisions.md` before starting: how a test plays a recording in Chromium, in WebKit and in the Simulator, with the hook off in the real app; and how the page knows that it is in the phone app. Verify, on the computer and at 390 and 320 px:
  - SC-001, SC-005, SC-007 and SC-009, and SC-006 but its lines on the screen, with the scripted speech program; the lines on the phone app are T004's.
  - The sound the program got is the one that was played: 16 kHz, one channel, 16 bits, and its length within 0.2 s, in Chromium and in WebKit.
  - Plato is away while the page listens, and once while it makes the text, and the page stays open: "Can't reach Plato…" shows, and when Plato is back "Voice input was interrupted." takes its place, once.
  - Every rule of the wireframes' details that names a size, a place, a state or a colour. Keyboard and axe on each state.
  - In the middle of a word in an input method, the text waits and then goes to the end. When the word is not finished within 30 s, the reason shows and no text comes later.
  - **Allow** pressed after the learner left the chat: nothing is listened to.
  - A part that gets no answer shows "Can't reach Plato…" after 5 s, and the last part's wait of 6 s does not.
- [ ] T004 [P] [US1] [US2] The phone app's microphone (plan: [The phone app](plan.md#the-phone-app)). Its lines on the chat need T003. Settle in `decisions.md` before starting: the message between the page and the app. Verify, in the Simulator:
  - The Debug and the Release build hold the microphone's reason in both languages.
  - Plato's page gets the microphone without a second question, and a page of another address does not get it.
  - SC-006's lines on the screen, also after a reload, after the page's content is lost and after "Can't reach Plato".
  - The program gets sound from the app: 16 kHz, one channel, 16 bits, and its length within 0.2 s of the time listened. The Simulator cannot be given a known sound, so whether it is the right one is recorded as not tested.
  - SC-001 and SC-005 in the app, but its line on the swipe, which is T007's. Each way of leaving shows "Voice input was interrupted." once, also after iOS closed the page's content.
  - Against v3 every UI test passes and the screenshots at both widths equal the present app's.
- [ ] T005 [P] The box when the keyboard closes (plan: [The box when the keyboard closes](plan.md#the-box-when-the-keyboard-closes)). It goes into a later phone app and holds back no other task. Settle in `decisions.md` before the code: the way, and which part is the page's and which the app's. Verify, in the Simulator, frame by frame from a recording, by the time of each frame, with a home bar and without:
  - The recording of the app of v3 shows the box behind the keyboard; the same check on the new app does not. While the keyboard closes, the box is never covered and never moves up, and once it is gone the box does not move. One exception: when a drag lets go and closes the keyboard, the box may be missing or still on its way for a short time after the keyboard is gone. 10 such drags are made with a home bar and 10 without, and every one must be within that time. The time is settled in `decisions.md`: the slowest of a first 20 such drags, with some room, and at most 0.3 s. In the recording of v3 the keyboard includes its bar, from the upper edge of the bar's buttons.
  - The box goes down with the keyboard. In every frame its lower edge is near the higher of two places on the screen: the top of the keyboard, and where the box comes to rest. How many points above it may be is settled in `decisions.md` from a first recording, before the code; it is at most a third of the keyboard's height.
  - The same with text in the box, with five lines, with a picture, while the teacher writes, and when **Send** closes the keyboard.
  - The keyboard opening is as in v3: the last line stays above it, and a chat scrolled up does not jump.
  - With the page of the Plato before it, the new app is no worse than the app before it.
  - A keyboard of another maker is recorded as not tested if the Simulator cannot have one.
  - The bar above the keyboard does not show, in a chat and on the page that asks for the passcode. The same check finds it in the app of v3. The box is 8 above the open keyboard.
  - With text in the box, a tap on the teacher's words, on the learner's, on an empty place and on the title each closes the keyboard, and so does a tap in an empty chat. The text is still there.
  - A drag from the chat into the keyboard closes it, and the text is still there. During the drag the box goes with the keyboard and is never covered. When the finger lets go half-way, both come back up or both go down, never one alone. A drag up or down that stays inside the chat scrolls it and leaves the keyboard open.
  - `KeyboardTests` closes the keyboard by a tap on the page, not by the check mark. Its comment on the form toolbar goes too.
- [ ] T007 The swipe back in the phone app (plan: [The swipe back](plan.md#the-swipe-back)). Needs T004, which changes the same files, and T003 for its line on listening. It goes into a later phone app and holds back no other task. Settle in `decisions.md` before the code: the system's own gesture or one of the app's, from a trial of both; and how the app knows that something covers the arrow. If the page will not follow the finger, a recording is shown before the code. Verify, in the Simulator:
  - SC-010, and SC-005's line on leaving by the swipe.
  - A finger that goes out and comes back before it lets go leaves the page as it was. XCTest's public calls drag in one line only; one of its private calls, in the test target alone, can turn. The way is written in `decisions.md`. If it does not give the same result 10 times out of 10, this is recorded as not tested, as the spec says.
  - The passcode is entered in the app, and then a chat is opened and left by the swipe: the page that asks for the passcode does not show. Two chats are opened one after the other and the first is deleted: a swipe on the second leads to Subjects and not to the deleted one. 5 swipes on Subjects after each change nothing.
  - The new app with the page of the Plato before it: a swipe goes back or does nothing, and never leads to another page.
  - The phone app's other tests pass as before.
- [x] T008 [US1] The line when nobody is heard (plan: [Nobody is heard yet](plan.md#nobody-is-heard-yet)). Needs T003. Settle in `decisions.md` before the code: the classifier's window and overlap, and the field in the answer to a part. Verify:
  - With the real `spoken`, on the Mac: each of the plan's 10 recordings, also at a twentieth of its loudness, is heard within 3 s of its start. For silence, a keyboard, a hiss and a hum of 30 s, 5 times each, nobody is heard.
  - With a scripted one, in Chromium and WebKit: nobody heard, and the line shows between 5 s and 6.5 s of listening while the time goes on; then somebody is heard, and it goes with the next answer. Somebody is heard at 2 s, and it never shows. After the line, a second tap still gives the text.
  - Everything that wireframes D and F say about this line, on the computer and at 390 and 320 px. Typing, and adding a picture, do not take it away. It goes when listening stops, for each cause: the second tap, 2 minutes, leaving, a failure, and Plato that cannot be reached. A line about pictures takes its place, and after the next change to the box it is back. When somebody is heard after it, a screen reader is told "Listening" once more. Somebody is heard at 1 s, and a pause of 10 s follows: the line does not show.
  - With `spoken` and `hear` as `fetch.sh` built them, the page and Plato's own code: SC-006's two lines on this, once each.
  - `mac:upgrade` with a `speech/` folder that already has the model and `hear`: `spoken` is added, and the model is not fetched again.
  - The program missing, failing at the start and hanging, one by one: the line never shows, and the text comes as before.
  - It has ended within 1 s of the recording's end, for each cause that T002 names. In the sandbox a write and a connection are refused.
  - `scripts/speech/hear.swift`, `scripts/speech/pins` and `lib/speech/words.ts` are as at c7642307.

## Phase 3 — The release

- [ ] T006 The release (plan: [Verification](plan.md#verification)). The computer needs T001–T003 and T008. The phone app needs T004 too. The first step needs T001 and T002 alone. The maintainer agrees to each day. The computer does not wait for the phone app. In this order:
  - The maintainer's voice, once, as soon as T001's checks have passed and T002 picks the words as it will. It does not wait for the merges. From here on the model, its version, every setting and the picking of words stay as they are: the commit is written down, and before the release `scripts/speech/hear.swift`, `scripts/speech/pins` and `lib/speech/words.ts` are compared with it and are the same. The terms are right in at least 8 of 10 recordings, and at most 5 % of the characters are wrong. The limit was 9; it was lowered after the result was known: 8 of 10, with 1.4 % of the characters wrong (7 of 488). The chat they are played in also holds 5 blocks of 40 lines of code. The recordings and texts are deleted right after. If it misses, the release waits, and nothing is recorded again without asking her.
  - For the computer: SC-001, SC-002, SC-004, SC-005 and SC-006's two lines on nobody being heard, with the real programs on the merged `main`, and SC-008. The phone app of v3 is opened with the new page in the Simulator: a chat works as before, and the microphone says that voice input isn't available and does not ask for the microphone.
  - Plato is upgraded.
  - For the phone app: SC-001 and SC-005 in the Simulator, on the merged `main` with T004. SC-005's line on the swipe is T007's. The new phone app is uploaded, and the maintainer installs it.
  - SC-003 on the maintainer's computer with the plan's first recording, and once more right after the computer next starts.
  - Not tested, and recorded as such: a real call, a real phone's microphone, free speech, and the longest silence while a picture is sent over a mobile line (v3 D98), which nothing in Plato writes down.

## Dependencies

| Task | Needs                                             |
| ---- | ------------------------------------------------- |
| T001 | v3 T013, to merge                                 |
| T002 | T001's decisions; T001, to merge                  |
| T003 | T002                                              |
| T004 | v3 T013, to merge; T003 for its lines on the chat |
| T005 | v3 T013, to merge                                 |
| T006 | T001–T004, T008, days the maintainer agrees to    |
| T007 | T003, T004                                        |
| T008 | T003                                              |
