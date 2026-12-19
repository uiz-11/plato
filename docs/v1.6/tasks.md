# Tasks: Plato v1.6

**Input** — [v1.6 design documents](plan.md#documentation-this-feature)

**Prerequisites** — [Specification](spec.md), [implementation plan](plan.md), [wireframes](wireframes/index.html)

**Tests** — Each new test fails when the behaviour it covers is removed, including its call site. A test that something did not happen first shows that its cause did. Changed screens are checked with keyboard and axe on desktop and phone. Until T004, no test or script touches the maintainer's data, port 3000 or Tailscale settings: the service is tested under another label, folder and port.

**Organization** — The service comes first (T001–T003), then its set-up on the maintainer's computer (T004). The phone app is built against a fake Plato beside it (T006) and meets the real one in T007. The ChatGPT card (T005) needs only the service's setting from T002. The resume line (T008), the failure sentences (T009) and the icon (T010) are independent. Release checks close the work.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. Story labels map to the specification. Choices a task leaves open are settled in `decisions.md` before its code.

## Phase 1 — User Story 2 · Plato always running (Priority: P1)

- [x] T001 [US2] One Plato per database (plan: [One Plato per database](plan.md#one-plato-per-database)). Verify, with the built server:
  - With one server running, a second on the same database exits with status 1 within 10 s and says why. The second is a copy of the build with one more migration, and a restore is staged: afterwards the restore is still staged, and the schema and every row, read through SQLite, are as before. (A hash of `plato.db` would miss writes still in its WAL.) The first still answers. Started alone, the same second copy does migrate and restore.
  - After `kill -9` of the first, a new server starts and answers within 10 s.
  - Two servers on different databases both run. `db:backup` and `db:restore` work while a server runs.
- [x] T002 [US2] The service, its install script and upgrades (plan: [On the computer](plan.md#on-the-computer), [Upgrades](plan.md#upgrades)). Settle in `decisions.md` before starting what the scripts are called with, and how the server exits with an event stream open. Verify, on a Mac with a test label, folder and port:
  - After install, Plato answers within 60 s of loading; after `kill -9`, within 30 s, with its data.
  - It listens on `127.0.0.1` only (`lsof`), and the Mac's Wi-Fi address refuses the port. The plist and the log hold no passcode or cookie secret, and `env` has mode 600.
  - With the fixture builder held inside a step, a staged upgrade leaves the process ID unchanged for 60 s. Once the build ends, the new release answers within 60 s, and the fixture model's calls show no step twice. The same when the learner pauses the build instead, and when a second build is queued: the upgrade lands between the two.
  - With no build running or queued, a staged upgrade answers from the new release within 60 s. In every upgrade case, which release answers is read from the folder the listening process runs in, and the fixture model's calls from a log it writes to a file, since a restart clears its memory.
  - Killed during a build with an upgrade staged, Plato restarts on the old release, finishes the build, then upgrades.
  - When the copy before an upgrade fails, the old release runs and keeps running for 60 s, and the log says why. Killed during a build after that, it starts again on the old release. An upgrade from a checkout with uncommitted changes is refused.
  - The README's steps for going back, followed as written after an upgrade with one build queued and one paused, bring back the previous release and both builds; the paused one continues and repeats no completed step. The schema and every row, read through SQLite before the first start, are as they were before the upgrade, also when the new release was killed with writes still in its WAL.
  - Killed midway, the copy before an upgrade leaves the last complete `before-upgrade/` as it was.
  - `PLATO_SERVICE` has its start-up check, its test and its README row, and the service logs no warning about mounted volumes.
- [x] T003 [US3] The daily backup (plan: [Daily backup](plan.md#daily-backup)). Settle in `decisions.md` before starting how a test shortens the 10 minutes. Verify:
  - SC-003, with the fixture builder running and the clock moved over 3 learning days: 3 backups, not 2 or 4, and the build finishes. A page requested while a backup runs answers within twice its time without one: the median of 20 requests each, on a database of at least 15 MB, with the numbers in the PR. Each request counted starts and ends while a backup is running.
  - The day turns at 04:00 in the learner's time zone: a server running from 03:50 with that day's backup made makes none at 03:59 and one by 04:11.
  - A backup 30 days old stays, one 31 days old goes, and a folder with another name stays whatever its age.
  - A backup made to fail leaves the earlier ones, one of them 31 days old, is not tried again that learning day while the server runs, and is made the next day.
  - Killed midway, a backup leaves no folder that counts as one or that `db:restore` is pointed to by the README, and the next start makes that day's. An upgrade staged while a backup runs is applied after the backup is complete.
  - A restart on a day that has a backup makes none. Without `PLATO_SERVICE`, none is made over the same 3 days.
  - One of these backups, restored on a test copy by the README's steps for the service, brings back that day's courses and progress, and ChatGPT shows _Not connected_.
- [x] T004 [US2] Set Plato up on the maintainer's computer, with her there (plan: [On the computer](plan.md#on-the-computer), [The Plato app on the computer](plan.md#the-plato-app-on-the-computer)). Includes `Plato.app`, the "On your own computer" part of `docs/deployment.md`, and the passcode question in `service.sh install`, which replaces making one up (D18); settle it in `decisions.md` before starting. Write the steps, with how to undo each, and have them reviewed before the day. Verify:
  - Before the set-up, with a test copy of Plato behind the private-network address: a fixture build's progress shows on the phone within 2 s of the computer, so the proxy does not hold the event stream back. The sleep check is T011's.
  - Before the first start, `data/` is empty. `Plato.app` opens the passcode page, which takes the passcode the maintainer chose; Today shows no courses; and ChatGPT shows _Connected_ after she connects once there. After a restart of the service, her browser is still signed in and ChatGPT still shows _Connected_. No build runs.
  - The passcode question, on the test label with a known passcode: the terminal shows nothing while it is typed; two that differ, or one under 20 characters, are refused with nothing built or written; and the passcode is found in `env` but not in the plist, the log or the shell's history. On the day, nobody sees the maintainer's passcode: the plist and the log have no `PLATO_PASSCODE`, and `env` has mode 600.
  - The set-up leaves other Plato data alone. Before the day, a search of her home folder for `plato.db`, which she has agreed to, lists the folders that hold it: all but the team's checkouts, so the team's own data folder is on the list. On the day, the files in them, with sizes and modification times, are the same just before `install` and just after ChatGPT is connected. `lsof` shows no process using them at both times, and the team submits no build in between.
  - From her phone with the private network on, Safari opens Plato over HTTPS with no warning, and plain HTTP gets no answer. With the private network off, on the same Wi-Fi, neither the name nor the computer's Wi-Fi address answers.
  - `Plato.app` is in Applications and the Dock and opens `http://127.0.0.1:3000/`, with Plato's icon.

## Phase 2 — User Story 1 · Use Plato from a phone app (Priority: P1)

- [x] T005 [P] [US1] The ChatGPT card at the private-network address, and the two ⋯ menus (plan: [The ChatGPT card](plan.md#the-chatgpt-card); wireframes B). Verify:
  - With `PLATO_SERVICE=1` and a private-network host over HTTPS, each state of the wireframes' B table shows its line, the Mac line and its button or none, and no address, on desktop and phone. In ⋯ the four sign-in items are greyed in every state, **Check again** on the card and **Check eligibility** in ⋯ still work in _Not eligible_, and the connect action called directly starts no ChatGPT sign-in. **Continue with ChatGPT** in the first-visit offer opens Settings.
  - At `http://127.0.0.1` the card is as today, and connecting works against the fake provider. Without `PLATO_SERVICE`, a server's address shows the command as today.
  - On a phone, the items of both ⋯ menus are 44 px tall with 0 px between them.
- [x] T006 [P] [US1] The phone app, against a fake Plato (plan: [The phone app](plan.md#the-phone-app); wireframes A). Settle in `decisions.md` before starting the app's bundle id, the oldest iOS it runs on, and the file the check requests. Verify, with XCUITests on the Simulator and a fake Plato that can answer late, refuse, or answer any status:
  - Each case of the wireframes' A table: opening from scratch, switching back, and lost while in use by a page change and by an action. For each: no answer, connection refused, 502, 503 and 504 show _Can't reach Plato_ within 10 s; a 404, a 500 and the passcode page show as they are.
  - Switching back: an answer at 0.5 s shows nothing; one at 3 s shows the pill from 1 s, and a tap on the page before the answer does nothing, while the same tap after it works. Once the app is in the background, and before it is active again, the web view takes no interaction and the keyboard is closed, read from a state the app exposes to the test.
  - An answer at 4.5 s, opening from scratch and switching back, shows Plato and never _Can't reach Plato_. So does a Plato that refuses, or answers 502, for the first 2 s and then answers.
  - An action that gets no answer, not only a refused one, shows _Can't reach Plato_ within 10 s of the tap. One that takes 8 s while Plato answers the check shows nothing, takes taps meanwhile, and completes; if Plato goes away 5 s into it, _Can't reach Plato_ shows within 10 s of that. Over 20 page changes that each leave while a request is under way, _Can't reach Plato_ never shows, and the fake's record has a request cut off in each.
  - **Try again** returns to the page from before the loss, and to Today after opening from scratch; a failed one shows "Still can't reach Plato." and VoiceOver reads it. Switching back while _Can't reach Plato_ shows does the same as **Try again**, with Plato back and still away.
  - The session survives quitting the app. A link to another site opens Safari, and _Can't reach Plato_ does not show on returning. With every file of Plato's already loaded once and Plato then off, the check still fails. Screenshots of A1–A5 and the sheet, light and dark, are in the PR and approved by the UX designer.
  - A source number in a lesson opens the sheet at that source. The sheet shows no link or button of Plato's except the sources' own links. One of those opens Safari, and on returning the sheet is still open at the same place. **Done** and swiping down each return to the same scroll position of the same step. With Plato off when a source number is tapped, _Can't reach Plato_ shows, and **Try again** returns to the lesson.
  - A build without the address file fails and says so. CI runs these tests when `ios/` changes, and the repository holds no private-network name or team ID.
- [ ] T007 [US1] TestFlight, and the real Plato on the maintainer's phone (plan: [The phone app](plan.md#the-phone-app)). Verify, on the TestFlight build:
  - First, on a test copy with fixture courses, a lesson at Read and a due review, since the maintainer's Plato has none. The app has one address, so `tailscale serve` on 443 points at the test copy for these checks:
    - With the phone's private network off, _Can't reach Plato_ shows within 10 s when switching back to a lesson step. Turned on again, switching back to the app or **Try again** opens that step.
    - A lesson step and a review answered on the phone show on the computer within 2 s, on reload.
  - Then 443 points at `127.0.0.1:3000` again, read back in `tailscale serve status`, the test copy is stopped, and the app is deleted from the phone and installed again, so that nothing is left of the test copy. The rest is on the maintainer's Plato:
    - The first launch asks for the passcode and shows Today with no browser bar; a second launch asks for nothing. The home screen shows Plato's icon.
    - With the phone's private network off, _Can't reach Plato_ shows within 10 s when opening from scratch. Turned on again, switching back to the app or **Try again** opens Today.
    - With the phone set to dark, the Sources sheet is dark from the moment it opens, also while it is still empty (D53).
    - On the second TestFlight build, which is the first with Plato's own look on the sheet (D52): with a look picked in Plato that the phone does not have, the Sources sheet, its bar and the pill have Plato's, light and dark. With none picked, the phone is switched between light and dark while the sheet is open, and the bar, the sheet and its page change together. The tests change the app's window instead of the phone (D53).

## Phase 3 — User Story 4 · "Last time" when a lesson resumes (Priority: P3)

- [x] T008 [P] [US4] The resume line (plan: [Last time](plan.md#last-time); wireframes C). Settle in `decisions.md` before starting how leaving after a scroll is told from the app's own scroll on resume. Verify, in the session page with the learner's time zone set to one that is not UTC:
  - SC-004, each case with its exact words: 03:59 then 04:01, 3 days later, and 04:01 then 23:59. Also 2 and 40 days. **Read from the start** works from both lines, and the fixture model gets no call.
  - Stopped on day 1, resumed on day 2 and scrolled without reaching another section: on day 3 the line says yesterday. Resumed on day 2 and left without scrolling: on day 3 it says 2 days ago.
  - With the page left open: scrolled and switched away on day 1, switched back on day 2 and away again without scrolling, then opened afresh on day 3, the line says 2 days ago. The same with a scroll on day 2 says yesterday.
  - The scrolled case holds for each way of leaving: to another page in Plato, closing the tab, and switching away with the page then closed while in the background.
  - The newer of the phone's and the server's copy decides, each way round. No saved section shows no line. At 320 px the 40-day line fits one line.

## Phase 4 — User Story 5 · Failure reasons in plain words (Priority: P3)

- [x] T009 [P] [US5] The failure sentences and the failed step's row (plan: [Failure sentences](plan.md#failure-sentences); wireframes D). Verify, with the fixture builder failing each step's checks:
  - For each of the seven rows of the wireframes' table, every place the wireframes show that kind of build (D1–D6), and what the build page tells a screen reader, gives that row's exact sentence, with no `/`, slug or "more problem"; the build's activity holds the full technical reason.
  - The second part is missing in each state the wireframes' second table names: for a course build, replaced by a later build and request published; for a lesson or checkpoint build, replaced by a later build and ChatGPT blocking builds. A course build keeps it while ChatGPT blocks builds.
  - A declined request keeps the model's own reason in every place, a course missing on this server keeps its line, and a build that failed before v1.6 (a v1.5 database) shows the sentence.
  - A course build's failed step row matches D2 on desktop and phone: the sentence on its own line from the step name's left edge, 10 ± 1 px above the next row's line.

## Phase 5 — The icon

- [x] T010 [P] [US1] [US2] Draw Plato's icon (plan: [The icon](plan.md#the-icon)). Verify: the maintainer picks one of at least 3 drafts, each shown at 16 px and at home-screen size, on light and dark; the 1024 px PNG has no transparent pixel; the `.icns` and `favicon.ico` come from the same design, and the browser tab shows it.

## Phase 6 — Release

- [ ] T011 Pass CI and the plan's [release checks](plan.md#release-checks): SC-001 on the maintainer's computer and SC-002 on her phone, on the release build. Builds in SC-001 use the fixture builder on a test copy, never her data or her plan. Two of SC-001's checks are done this way:
  - _After the set-up_ and _connecting ChatGPT succeeds_: T004's results count, since both happen once, on her real Plato. If `git diff <T004's commit> <release> -- lib/chatgpt lib/dal/chatgpt.ts components/plato/chatgpt app/auth/callback app/actions/settings.ts lib/auth proxy.ts` is not empty, she connects again on an empty test copy of the release at its own `127.0.0.1` address, and the team then deletes that copy with its credentials. Nobody chooses **Disconnect** there: it revokes the session at ChatGPT, and whether that would also end the always-running Plato's is not known. No build runs.
  - _A public address gets no answer_: from her phone on cellular with the private network off, the computer's private-network name, and the home's public address on ports 443 and 3000, give no answer; Funnel is off in `tailscale funnel status`.

  SC-002 runs in two parts, as T007 does:
  - _On a test copy of the release_, installed as a service under the test label so that it starts again after the computer was off: every check that needs a lesson or a review, and every check with the computer asleep or off. The computer sleeps twice, once for each case; one of the two is also SC-001's sleep, at least 10 minutes by the system's sleep log, with a fixture build on the test copy partway through a step. It is turned off once, with a lesson step on screen: _Can't reach Plato_ shows on switching back, then again after quitting the app and opening it; with the computer back on, **Try again** opens Today.
    - The sleep is set up as follows. The team is told first, since the sleep stops every program on the computer. The test copy is installed again, with the extra `env` lines the gate needs (`PLATO_TEST_HOOKS`, `PLATO_BUILDER_FIXTURE`, the fake ChatGPT address and `PLATO_BUILDER_CALL_LOG`, as `t004-steps.md` lists them), and a build is held inside a step. The gate's `held` (`/api/test/builder-gate`) is at least 1 before `pmset sleepnow`, which shows that a call is waiting at the gate (the call log does not: the call is written to it only after the gate lets it through), and the time is written down: without that, "every step once, the cut-off one at most twice" can pass on a build that was never cut off. At the end the test copy is removed as in N4.
    - The sleep is judged as follows. Its length is read from `pmset -g log`, not from a clock: from the first `Entering Sleep` line to the `Wake from` line caused by a key. A `DarkWake` in between, which this computer writes every 5 to 8 minutes for 10 to 30 seconds, is written down and is not a wake; if the first `Wake from` comes less than 10 minutes after the first `Entering Sleep`, it is done again. Waking on a timer needs an administrator password, so a key is pressed. After waking, the gate is released: a build held inside a step goes no further without it. The build is then _Building_ and carries on, or _Paused_ with **Continue** after 2 minutes, pressed once if shown, and ends _Done_. The fixture model's call log shows every step once, and the one that was cut off at most twice.
    - The test copy runs beside her own Plato, which is already running, so: sign in to it in a private window, because the session cookie is the same on every port of this address and her usual browser would lose her real sign-in; give every command the test's label, folder and port, because without the label `uninstall` would stop her real service; and before the computer sleeps, check that her Plato has no course being built and that no CI job is running on this computer. If the copy is forwarded on the private network's port 8443, take down only 8443 afterwards and leave her 443.
  - _On her own Plato_, after that, with the address pointed back and the app installed again: the passcode, the five launches, the ChatGPT page, and opening from scratch with the phone's private network off.

  Record the results in `plan.md`.

**Time reserved** — an afternoon and evening of day 1 for QA after T001–T010 merge, and three launches on day 2; not cut. Day 1 is for the test copy's part of SC-002 and SC-001, then the maintainer's own Plato, and ends with the first and second launch of the app on it. The remaining three launches run on day 2, spread over the day, the first at least 24 hours after the first launch; a new phone build starts those again. The maintainer is needed on day 1, at the computer with her phone: to wake the computer from each of the two sleeps, to log out and in, and to turn the computer off, then on again and log in. On day 2 she opens the app three times. Sleep stops every session on the computer while it lasts, and logging out and turning it off end them, so the team saves its work first.

## Dependencies & Execution Order

| Task | Prerequisites                                                                |
| ---- | ---------------------------------------------------------------------------- |
| T001 | —                                                                            |
| T002 | T001                                                                         |
| T003 | T002                                                                         |
| T004 | T003, T005, T010, and HTTPS certificates turned on by the maintainer         |
| T005 | T002                                                                         |
| T006 | —                                                                            |
| T007 | T004, T006, T010, and the app created in App Store Connect by the maintainer |
| T008 | —                                                                            |
| T009 | —                                                                            |
| T010 | —                                                                            |
| T011 | T001–T010                                                                    |

Two engineers: one takes T001 → T002 → T003 → T004, the other T006 → T005 → T007; T008 and T009 go to whoever is free. The artist draws T010; T006 starts with a placeholder. The critical path is T001 → T002 → T003 → T004 → T007 → T011.

## Notes

- T005 and T009 both change `build-view.tsx`; whichever merges later merges `main`, reruns the full suite and asks for review on the new head.
- Plato data already on the maintainer's computer stays where it is, before and after T004.
- Test data uses made-up course and source names.
