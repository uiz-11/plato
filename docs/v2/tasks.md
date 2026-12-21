# Tasks: Plato v2

**Input** — [v2 design documents](plan.md#documentation-this-feature)

**Prerequisites** — [Specification](spec.md), [implementation plan](plan.md), wireframes ([storyboard](wireframes/index.html), [details](wireframes/details.html))

**Tests** — The cases are in the plan's [Cases to run](plan.md#cases-to-run); a task names the ones it makes pass. Each new test fails when the behaviour it covers is removed, including its call site. Changed screens are checked with keyboard and axe on desktop and phone. Only T007 and T013 spend the learner's ChatGPT usage, and whoever runs them asks the maintainer first; until T013 no test touches her data or her Plato.

**Organization** — A turn and the page come first, then the meeting, the end of a lesson and the work after it. Everything up to T010 is at addresses nothing links to. T011 switches Plato over, T012 clears up, T013 releases.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. Story labels map to the specification. Choices a task leaves open are settled in `decisions.md` before its code.

## Phase 1 — User Story 2 · Take a lesson (Priority: P1)

- [x] T001 [US2] A turn, with the scripted tutor (plan: [Data](plan.md#data), [A turn](plan.md#a-turn-fr-003-fr-004), [Failures](plan.md#failures-fr-004-edge-cases)). Includes the new tables, the lesson's addresses, and for the tests a seed of v2 rows and a hook that runs the worker's once-a-minute look now. The clock hook takes parts of a day already; it now gives whole milliseconds and can stand still, so that 14:59 and 15:00 are exact. Settle in `decisions.md` before starting the event stream's format and the rule that checks a piece. Verify, through the addresses, with a lesson made by the test:
  - SC-002: a piece held for 1 s shows before the next is ready; a script that changes or removes the learner's words; the four kinds of answer; **Stop**, and the answer after it.
  - SC-005: the call that sends nothing for 90 s; the limit reached, ChatGPT disconnected and another failure, each in a lesson, with no call in 5 minutes and one after **Try again**; a message sent twice with the same id is on the page once.
  - Once the fake has reported a limit and then works again, sending a message makes a call.
  - The server killed while the tutor writes starts again with the finished pieces, makes no call by itself, and the lesson goes on after **Try again**.
  - An upgrade from a v1.6 database keeps every row of every older table, and v1.6's suite passes.
  - Test hooks are off unless `PLATO_TEST_HOOKS` is `1`. Unset, and set to `0`, each hook's address answers with the not-found page and the database is the same before and after. Set to `1`, each does its work. Leaving the check out of one address turns the test red.
- [x] T002 [US2] The lesson's page (plan: [A turn](plan.md#a-turn-fr-003-fr-004), [Text, code and formulas](plan.md#text-code-and-formulas-fr-003); wireframes A and B). Verify, on desktop and phone:
  - Each row of the wireframes' A table shows its box, button and line, and the box does not move between any two of them (0 px), also at 320 px.
  - SC-002: code and formulas in the lesson, a formula with a mistake, the amounts of money, 320 px, Enter in a Chinese keyboard, no zoom on a phone.
  - SC-004 and SC-005, the cases with two pages open that do not end a lesson, and text not sent after a reload and after a failed save.
  - The stream's address answers 502 for 10 s while the tutor writes, and, apart from that, a stream goes silent: "Can't reach Plato" shows and goes, the text stays in the box, and the pieces written meanwhile are on the page once each, without a reload.
  - A diagram from the scripted tutor is drawn in the lesson; whichever of T002 and T003 merges second checks this.
  - Raw HTML, a picture and a link written by the tutor show as words, and the page makes no request to another host.
- [x] T003 [P] [US2] Diagrams (plan: [Diagrams](plan.md#diagrams)). Settle in `decisions.md` before starting how a word's width is measured, and the lowest share of the made-up diagrams that must be drawn. Verify, measured on the drawn page at 390 px and 320 px:
  - The diagrams of the storyboard's F5, F10, F14, F15 and F16 are drawn, with F15's words on an arrow and the blue and grey boxes, and so are the four of the trial lesson with their words, given with small boxes. Each passes every check of the plan.
  - Every chain, and every star around one box, of 2 to 6 boxes is drawn, in Chinese and in English: with words 16 wide and no small boxes, and with words 8 wide and small boxes 5 wide. There and back between two boxes is drawn as two arrows.
  - Of 1,000 made-up diagrams of 2 to 6 boxes, with and without words on the arrows, each one is drawn and passes the checks, or shows its description. The share drawn is printed and is at least the one set.
  - For each check, a layout that breaks only that one is refused.
  - Blue, grey and white boxes, large and small, each have the wireframes' colour and border for them, read from the drawn page, light and dark.
  - F15 has both marks: istiod blue, the two proxies grey, Orders and Maps white.
  - A screen reader gets the description and the words of each blue box. The artist approves the drawn diagrams, light and dark.

- [x] T014 [P] [US2] Diagrams as the wireframes draw F15 (plan: [Diagrams](plan.md#diagrams): an arrow's line without its head, One box over two, A small box faces its arrows). Settle in `decisions.md` before starting how a layout with one box over two is tried, and which side a small box takes when its box's arrows are on both sides, or on neither. Verify, measured on the drawn page at 390 px and 320 px as T003 does, lengths in the layout's px (D32 scales them to the page):
  - The PR's first commit, before any change to the layout, saves where every box of every storyboard and trial diagram stands on `main`, in a file the tests read; moving one saved box by 1 px makes the comparison below fail.
  - F15 is drawn as the wireframes draw it: istiod above, Orders and Maps in one row below it, Orders' proxy on its right and Maps' on its left, the two proxies' centres within 0.5 px of the same height, and the arrow between them with a line of at least 20 px without its head.
  - Each of the two rules, on a made-up diagram that is not F15 (other words, another number of boxes) and on its mirror (the two boxes given in the other order; the arrows between small boxes the other way, so they swap sides): drawn as the rule says, and the test fails with the rule removed.
  - One box over two: a diagram that this layout and another both draw is drawn with the box over the two, and the test fails when the layout is tried last; one it cannot draw is drawn by another layout, not as text. It does not apply to a box with two arrows into it instead, to one with a third arrow out, or to two boxes joined only through another, each with a diagram.
  - An arrow's line of 20.0 px without its head is accepted and 19.9 px refused, whatever the head's length.
  - A storyboard or trial diagram with no box over two and no small box keeps `main`'s rows, columns and order against the saved file, to 0 px once the added space is taken off: boxes move only by the space added between neighbours, the same amount wherever it is added, with words on the arrows or without.
  - Every Verify line of T003 still passes. The made-up diagrams keep D31's floors; the numbers made and drawn of each kind, before and after, are in the PR. If a floor fails, stop and ask the lead.
  - Before the PR is opened, the UX designer draws before-and-after pictures of every storyboard and trial diagram that changed, light, at 390 px and 320 px; she and the artist approve them, and then the maintainer agrees to them. The pictures are in the PR.

## Phase 2 — User Story 1 · Meet the tutor (Priority: P1)

- [x] T004 [US1] The meeting, and what the tutor is given (plan: [The meeting and the outline](plan.md#the-meeting-and-the-outline-fr-001-fr-002), [What the tutor is given](plan.md#what-the-tutor-is-given-fr-005-fr-006-fr-010)). Includes `meeting.md` and `lesson.md`, which start from the trial's instructions. Verify:
  - SC-001, except what needs Today (T011) or real preparing (T007): the material comes from the test.
  - The meeting about what to learn next: SC-009's case of every point taught, up to the lesson beginning, also left before anything is agreed and gone on with a day later. Beside it, the same subject with one point left starts a lesson and no meeting.
  - A meeting left after its first turn, before any outline, has the subject's name. A lesson keeps its title when the outline changes after it.
  - SC-008: the changed instruction, the second scripted tutor with the learner's words and **Stop**, and the table's rows for the meeting and for every turn of a lesson but the time left, no sources and closing.
  - SC-006: the two memory texts are given, and nothing of another subject is in any request.
- [x] T005 [US2] Time, the limit and the end of a lesson (plan: [Time and the limit](plan.md#time-and-the-limit-fr-006), [How a lesson ends](plan.md#how-a-lesson-ends-fr-007)). Includes the worker, with only the part that ends lessons. Verify:
  - All of SC-003, and SC-008's rows for the time left and for closing, with the second scripted tutor held to the limit.
  - SC-004: 29 and 31 minutes, 34 and 37 minutes, leaving, two pages, text not sent in an ended lesson, a lesson with nothing said.
  - SC-005: a lesson out of usage goes on after more than 30 minutes; one that failed for another reason has ended.

## Phase 3 — User Story 3 · Come back to a tutor who remembers (Priority: P1)

- [x] T006 [US3] The note, the records and the memory (plan: [After the lesson](plan.md#after-the-lesson-fr-007-fr-008)). Includes `after.md` and the worker's jobs. Settle in `decisions.md` before starting how the tutor's lines are told from the learner's. Verify, with preparing made by the test:
  - SC-004: the note, the records, the marks and the grades; killed while the note is written, after a sleep, and the third failure.
  - The parts of a note (wireframes D), each stored apart: what the learner said is shown as sent, a part with nothing in it is missing, and an entry that is not the learner's is left out.
  - SC-005: usage running out after the lesson, and the work completed once.
  - SC-006: a correction during a lesson and one during the tutor's update; a point due and one not due.
  - With a memory text at 2,000 characters, counted as in Settings, an update that adds a line takes the place of the tutor's oldest lines, and every line the learner wrote is as it was. With all of it the learner's, nothing in it changes, and the note and the records are saved.
  - With no v2 lesson in the database, the worker makes no call in a day.
- [x] T007 [US3] Preparing a lesson (plan: [Preparing](plan.md#preparing-fr-008-fr-009); wireframes E). Includes `prepare.md`. Verify:
  - All of SC-007, SC-008's row for a lesson without sources and for correcting, and SC-001's material held for 3 minutes.
  - SC-009: with every point taught, no call in a day. Beside it, the same subject with one point left has its next lesson prepared.
  - SC-004: one prepared lesson and no second after a day; killed while it is prepared; only the preparing done again.
  - A fact whose quote is not on its page is dropped. A page at a private address is not fetched.
  - A source number opens its panel, and closing it returns to the same place with focus on the number, on desktop and phone. Whichever of T007 and T008 merges second checks the same in the note and on the whole page.
  - One real search and preparation for a subject with no passages, run once, after the maintainer agrees to it in answer to the one who runs it. The plan gets its tokens in and out for the search and for the rest, and the cap on one preparation, set from it; a fake that goes past the cap is stopped. If it fails, stop and ask her; it is not run again.

## Phase 4 — Getting around

- [x] T008 [P] [US3] Today, the subject's page and its notes (plan: [Today, the subject and Settings](plan.md#today-the-subject-and-settings-fr-010-fr-012); wireframes C and D). Today's new blocks are at an unlinked address until T011. Verify, on desktop and phone:
  - Each row of the wireframes' two C tables shows its title, words and button, on Today and on the subject's page.
  - SC-009: two subjects, and a lesson not prepared yet. A meeting left before its outline shows the subject's name.
  - SC-004: Start pressed on two pages at once.
  - SC-002: code and formulas in the note and on the whole page. SC-004: the whole page opens from the note, and an ended lesson has no way to start it. The note draws the diagram it names.
  - The work after a lesson made to fail (plan: [After the lesson](plan.md#after-the-lesson-fr-007-fr-008), Failure): Try again on Today runs it again, and so does opening the subject's page, once; each has a test that fails when the page's call to T006's `retryAfter` is removed. Opening the subject when nothing failed starts nothing.
- [x] T009 [P] [US3] Settings (plan: [Today, the subject and Settings](plan.md#today-the-subject-and-settings-fr-010-fr-012); wireframes F and S1–S8). Preferences is not linked until T011. Verify:
  - Each row of the wireframes' F table. A text too long: 2,000 characters are saved and 2,001 are not, typed, pasted and entered with a Chinese keyboard, also with 𠮷 and an emoji as the last characters, where the box's count and the server's agree; the line, its number while the learner shortens the text, and both boxes keeping their text are as F says. A text changed and not saved is still there after changing tabs.
  - SC-006: the texts saved here are given in the next lesson, and an update by the tutor, made by the test, does not change a box being edited.
  - Connections shows the five states and the menu as today, without the plan line, and the return from ChatGPT lands there with its message.

## Phase 5 — The switch

- [x] T010 [P] The copy and the removal (plan: [Upgrade](plan.md#upgrade-fr-013)), run by a test and not yet at start-up. Settle in `decisions.md` before starting how a test stops it at each point, and how the copy tells that `previous` is a v1.6 release. Verify, on a set of v1.6 data made once by the v1.6 release and kept with the tests, so that it outlives T012:
  - SC-009: the upgrade of the four kinds of course, the backup made to fail, each point where it is killed, and the 30 and 31 days after another upgrade.
  - The README's new steps, followed as written in a temporary folder, bring v1.6 back with all four. The paused build going on is checked once, with a checkout of v1.6 and its fixture builder, and recorded in the PR.
  - Every table of the v1.6 data is in one of the plan's two lists; one more table, in neither, turns the test red and is not dropped.
  - Killed between the migration and the drop, with a migration made by the test that adds a column to a course table and changes its values: no second copy, and v1.6 still reads the first. The same with a restored backup from before v1.5, whose rows the older migrations change.
  - A new database and a v1.6 one without courses: no copy, and no course table left.
  - A daily backup of a v2 database succeeds and restores into v2. A v1.6 backup restores into v2 and is copied before its courses go; that copy names no release.
- [x] T011 [US1] [US3] Switch Plato over (plan: [Building it without breaking `main`](plan.md#building-it-without-breaking-main), [Upgrade](plan.md#upgrade-fr-013); wireframes C3, C5 and G). Verify:
  - SC-001: the first visit, not connected and connected. SC-006: the plan line on the lesson's page, and none on Today.
  - SC-009 through the installed service on a test label: the upgrade from v1.6, the pages asked for from each restart on, and a staged upgrade held by a turn, by the work after a lesson and by the learner.
  - The unsent answers and reading places that the player kept in the browser are gone after the first v2 page.
  - Every string of the wireframes' G shows where its table says. Nothing Plato shows says course, build or Library. A script reads every string the app can show, from the source of each route, component, action and error message and of `ios/Plato`, and a browser test reads each page, menu and dialog in each of its states; the list of exceptions is in the test. Putting "course" back into one error message and into one dialog turns it red. No address of a course answers with anything but Plato's not-found page.
  - The README and `docs/deployment.md` say how to upgrade to v2, how to check that it worked, and how to go back.
- [x] T012 Remove the courses' code (plan: [What stays of the courses' code](plan.md#what-stays-of-the-courses-code)). Verify:
  - No file is left that nothing imports, apart from entry points and tests. The packages, scripts, CI steps and Chromium that only courses used are gone, and the Docker image and the Mac release start without them.
  - A test reads every migration newer than v1.6's and finds none that drops a course table or changes its rows.
  - T010's and T011's tests pass unchanged, and no test of a kept part was dropped: the PR lists each removed test file with what it tested.

## Phase 6 — Release

- [x] T013 Release checks.
  - CI passes, with a test for every case of SC-001 to SC-009; QA lists which test covers which case. On a test copy of the release, with the clock hook turned on in its own `env` as in v1.6's T011, QA goes by hand through the three user stories and the Edge Cases, on desktop and phone. No case waits 30 minutes for real.
  - SC-010, on a second test copy, without test hooks, beside the maintainer's own Plato. It starts on the build with T011 and T014 merged, since T012 only removes code. She opens it in Safari on her phone, on another port of the private network: the phone app has one address, her own Plato's. Two lessons, at least a day apart. The one who runs it asks her first, with T007's numbers as the cost; a line that fails is brought to her and not run again.
  - In the phone app on the Simulator, a Debug build pointed at QA's test copy with `PLATO_TEST_ADDRESS`: a lesson with the keyboard open, locked and unlocked while the tutor writes; the pinyin keyboard, where Return picks a word and sends nothing; no zoom when the box is pressed; and a source's link, which opens Safari.
  - A bug found here is fixed in its own PR, and QA runs again only the cases the fix touches. SC-010 is run again only if the fix changes the lesson or the work after it, and she agrees.
  - After SC-010 passes and she agrees to the day, and before she starts a subject on her own Plato: free space for two copies of her data is checked, her own Plato is upgraded, and whoever runs it checks which release answers, that the `before-v2-` copy is complete, and that ChatGPT is still connected. The subject she learned on the test copy is brought across, with its lessons, notes and reviews and what the tutor knows about her: the test copy is first upgraded to the same release, and her v2 tables are still empty, so a script for this one time copies their rows while both are stopped, after a backup, in one transaction. It refuses a target with a row in any v2 table, the two memory texts included if they are not empty. Before it commits, every table has the same rows as its source, and `foreign_key_check` and `integrity_check` are clean. It is tried first between two made-up copies: a full run; a target that already has a subject with the same id, refused and unchanged; made to fail on one table and killed halfway, with the target as it was; and the backup restored. On her data the tech lead runs it, after she agrees to the day, with QA reading the same checks before Plato starts. If any check fails, the backup is restored, Plato starts as it was, and she is told; it is not tried again before the cause is found on made-up copies. Her passcode, settings, ChatGPT connection and the `before-v2-` copy are as before. The `env` of her own Plato has no test hook. She opens both lessons there, and the next lesson is ready. Only then is the test copy deleted with its credentials. Nobody chooses **Disconnect** there: whether that would also end her own Plato's login is not known (v1.6 T011).
  - Record the results in `plan.md`.

  **Order** — The only wait that cannot be shortened is the day between SC-010's two lessons. The first begins once T011 and T014 are merged. QA's checks by hand begin once T012 is merged, beside the wait for the second. When both have passed, the day of the upgrade is agreed with her.

## Dependencies & Execution Order

| Task | Prerequisites |
| --- | --- |
| T001 | — |
| T002 | T001 |
| T003 | — |
| T004 | T001, T002 |
| T005 | T002, T004 |
| T006 | T005 |
| T007 | T006 |
| T008 | T006 |
| T009 | T004 |
| T010 | T001 |
| T011 | T003, T007–T010, and v1.6 released |
| T012 | T011 |
| T013 | T012, T014 |
| T014 | T003 |

Two engineers: one takes T001, then T010 while T002 is under way, then T004 to T007; the other starts T003, turns to T002 as soon as T001 merges, then takes T008 and T009. T011 waits for v1.6's release, since `main` is v1.6 until then. The critical path is T001 → T002 → T004 → T005 → T006 → T007 → T011 → T012 → T013.

## Notes

- Nobody removes anything of the maintainer's courses before her own Plato is upgraded in T013.
- Test data uses made-up subjects and source names.
