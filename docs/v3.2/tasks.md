# Tasks: Plato v3.2

**Input** — [Implementation plan](plan.md)

**Prerequisites** — [Specification](spec.md), [wireframes](wireframes/details.html) and plan merged.

**Tests** — With the scripted teacher; no task spends usage. Each new test fails when the behaviour it covers is removed, including its call site. A test that something did not happen first shows that its cause did.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. One task is one pull request. Choices a task leaves open are settled in `decisions.md` before its code. Decision numbers: T001 D1–D19, T002 D20–D39, T003 D40–D59, T004 D60–D79, T005 from D80.

## Phase 1 — Options

- [x] T001 [P] [US1] Checking and saving options (plan: [Giving options](plan.md#giving-options), [Keeping them until the answer is complete](plan.md#keeping-them-until-the-answer-is-complete)). The tool can take the field, but does not name it to the teacher yet. Verify:
  - Everything SC-001 names is taken or refused as it says. A refused piece saves nothing, and the same question with good options is then taken.
  - Options on a piece that is not a question are refused, and so is any piece after a question with options.
  - An answer that ends well has one `options` entry, after its question (in the database a `question` row, decisions D6). One that is stopped, that fails, or whose Plato is killed before its end has none. After **Try again** only the new answer has one.
  - The list of subjects shows the question as its last line.
  - A backup made with options is restored with all of them. A copy of v3 data opens with every message as before.
- [x] T002 [US1] A press, and what the teacher gets (plan: [A press](plan.md#a-press), [What the teacher gets](plan.md#what-the-teacher-gets)). Needs T001. Settle in `decisions.md` before the code, so that T003 can start on them: the fields of a press and of each answer. Verify:
  - The lines of SC-002 on the teacher's record and on looking back, for each option, **Not sure** and a typed answer.
  - SC-004 on the server: each pair at the same moment, each one first in turn, 20 times, gives one message and one call of the teacher. The same press sent again with its id gives no second message.
  - An option of another chat, an `index` that is not there, and a press after a learner's message are each refused, and nothing is saved.
  - A press that the teacher failed to answer is in `unanswered` with its question and options.
  - An address in an option that was pressed is not opened by `read_page`. The same address typed by the learner is.
  - A backup made with presses is restored with all of them.
- [ ] T003 [US1] Options on the page, and the field for the teacher (plan: [What the page shows](plan.md#what-the-page-shows), [The question stays where it is](plan.md#the-question-stays-where-it-is)). Needs T002. It starts with the try the plan names. Settle in `decisions.md` before the code: how the space is made, and the final words of the field. Verify, in Chromium and WebKit, on the computer and at 390 and 320 px:
  - SC-001's options are shown as wireframes A and E say. The folded line, the pressed option, the touch area and the focus after a press are as B says. SC-002's lines on the page, SC-003, SC-004 on two devices, SC-005, SC-006, and SC-009 for the new words but those of T004.
  - SC-003's lines on the keyboard, in the Simulator.
  - A press and a typed answer in a chat of 200 messages, at its end, with 4 options of 40 wide at 320 px, where folding takes away the most: the question moves by at most 1 px. Its place is read once for each frame, from before the press until 1 s after the answer's end, in a task that a `requestAnimationFrame` queues: it then runs after the page's `ResizeObserver`, on what is painted. The test first shows that frames were read all along, and that the content without the space got shorter by more than 100 px. Without the space the test fails.
  - SC-004's two quick presses on one option, and the press whose answer is lost and which is then repeated.
  - While Plato listens and while it makes the text, the options are grey, and a press on one sends nothing. When the teacher finishes in that time, they show at once, in grey. Once the text is in the box, once nothing was heard, and once voice input failed, they look as before, and a press sends.
  - After talking, nothing has been sent and the text is in the box (A8). A press on an option then sends the option alone, once, and the spoken text stays in the box.
  - A press takes away the lines above the box that **Send** takes away: one of voice input, and in another run one about pictures. Each is shown first.
  - A line above the box comes and goes in a chat at its end: the last option is whole above the box and the line each time (E4). A chat that is not at its end does not move. With the window at its full height, and at the height an open keyboard leaves. The test first shows that the line made the room for the chat smaller. Once also in the Simulator, with the keyboard open: there the learner can scroll up to the question.
  - The teacher's tool names the field, with the limits of FR-001 in it. A test compares the numbers in its words with those the check uses.

## Phase 2 — Changing pages

- [ ] T004 [P] [US2] The cover (plan: [Changing pages](plan.md#changing-pages)). Settle in `decisions.md` before the code: which parts the pages and the frames share, how a change that is under way is dropped, and what counts as "the frame shows" when it is timed. Verify, in Chromium and WebKit, on the computer and at 390 and 320 px:
  - Every line of SC-007 but the one on the phone app. Its times are taken 20 times on a computer that runs nothing else, and are written in the pull request. CI has wide limits instead, with the answer held for 3 s: the frame shows within 1 s of the press, and the loading state after the frame and before the content. That no loading state shows without a hold is checked only on that computer, since a slow CI could rightly show it.
  - The browser's back needs an answer from Plato only when this tab does not have the page yet. So SC-007's 10 runs with it start from a chat that was reloaded. In 10 more runs without a reload, the subjects themselves show within 0.1 s, also with the answer held.
  - The browser's forward to a chat, with the answer held for 3 s: the frame with the subject's name, then the loading state, then the content. Once also after a reload.
  - The loading state, and the page after 5 s without an answer, are as wireframes C says: the places, the grey **+** and "Type a message", unsent text in its own colour, and a box that does not move.
  - During the hold on the way to Subjects, on the phone and on the computer, one by one: Settings opens when the held answer comes, and Subjects does not come over it later. When the answer for Subjects has not come 5 s after Settings was pressed (lost, or only slow), the cover opens Settings as a whole page: Chromium shows Settings; WebKit ends on Subjects, as a whole page that works, and Settings opens from it at the next press once Plato answers for Subjects again (D65); **+** makes one subject and opens its chat; the light and dark button works. The chat that was left never shows in between.
  - The microphone in the frame: with the answer held, a press on it does not ask for the microphone, and it looks as in v3.1. After 5 s it has the disabled grey of v3.1's wireframes, A. When the messages are there, the same press starts listening.
  - A new subject: the page stays as it is until Plato has made it, then the frame shows.
  - The frame and the page it stands for have the same pixels in the header, the box and the shell, at each width, in light and dark. One exception: with unsent text, **Send** is grey in the frame.
  - While the frame shows, Tab reaches nothing of the page under it.
  - The time from press to content without a hold is no more than 10 ms above that of `main`, the median of 20.
  - In the Simulator, with the present phone app: SC-007's line on it. With v3.1's app, if it is there: the swipe leaves a chat whose messages have not come.

## Phase 3 — The release

- [ ] T005 The release (plan: [Verification](plan.md#verification)). Needs T001 to T004, and a day the maintainer agrees to. In this order:
  - SC-001 to SC-009 on the merged `main`. SC-008 with a copy of v3 data.
  - On the maintainer's computer, while it is not busy: the time to the new page and to its content, with the version it runs and with this one.
  - A backup, and then the upgrade.
  - Recorded as not tested: a real iPhone, and how well a real teacher uses options.
  - After the first real lessons, the teacher counts in the chats it taught, if the maintainer agrees to it: how many questions had options, and in how many the right one was the longest. Nobody else reads them, and only the counts are written down.

## Dependencies

| Task | Needs                                        |
| ---- | -------------------------------------------- |
| T001 | None                                         |
| T002 | T001                                         |
| T003 | T002                                         |
| T004 | None                                         |
| T005 | T001 to T004, a day the maintainer agrees to |
