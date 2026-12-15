# Tasks: Plato v1.6

**Input** — [v1.6 design documents](plan.md#documentation-this-feature)

**Prerequisites** — [Specification](spec.md), [implementation plan](plan.md), [wireframes](wireframes/index.html)

**Tests** — Each new test fails when the behaviour it covers is removed, including its call site. A test that something did not happen first shows that its cause did. Changed screens are checked with keyboard and axe on desktop and phone. Until T004, no test or script touches the maintainer's data, port 3000 or Tailscale settings: the service is tested under another label, folder and port.

**Organization** — The service comes first (T001–T003), then its set-up on the maintainer's computer (T004). The phone app is built against a fake Plato beside it (T006) and meets the real one in T007. The ChatGPT card (T005), the resume line (T008) and the failure sentences (T009) are independent. Release checks close the work.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. Story labels map to the specification. Choices a task leaves open are settled in `decisions.md` before its code.

## Phase 1 — User Story 2 · Plato always running (Priority: P1)

- [ ] T001 [US2] One Plato per database (plan: [One Plato per database](plan.md#one-plato-per-database)). Verify, with the built server:
  - With one server running, a second on the same database exits with status 1 within 10 s and says why; with a restore staged and a migration pending, the restore is still staged and the database file's SHA-256 is the same before and after. The first still answers.
  - After `kill -9` of the first, a new server starts and answers within 10 s.
  - Two servers on different databases both run. `db:backup` and `db:restore` work while a server runs.
- [ ] T002 [US2] The service, its install script and upgrades (plan: [On the computer](plan.md#on-the-computer), [Upgrades](plan.md#upgrades)). Settle in `decisions.md` before starting what the scripts are called with, and how the server exits with an event stream open. Verify, on a Mac with a test label, folder and port:
  - After install, Plato answers within 60 s of loading; after `kill -9`, within 30 s, with its data.
  - It listens on `127.0.0.1` only (`lsof`), and the Mac's Wi-Fi address refuses the port. The plist and the log hold no passcode or cookie secret, and `env` has mode 600.
  - With the fixture builder held inside a step, a staged upgrade leaves the process ID unchanged for 60 s. Once the build ends, the new release answers within 60 s, and the fixture model's own record shows no step twice. The same when the learner pauses the build instead, and when a second build is queued: the upgrade lands between the two.
  - Killed during a build with an upgrade staged, Plato restarts on the old release, finishes the build, then upgrades.
  - When the backup before an upgrade fails, the old release runs and the log says why. An upgrade from a checkout with uncommitted changes is refused.
  - The README's steps for going back, followed as written, bring back the previous release and its data.
  - `PLATO_SERVICE` has its start-up check, its test and its README row, and the service logs no warning about mounted volumes.
- [ ] T003 [US3] The daily backup (plan: [Daily backup](plan.md#daily-backup)). Verify:
  - SC-003, with the fixture builder running and the clock moved over 3 learning days: 3 backups, not 2 or 4, and the build finishes. A page requested while a backup runs answers within twice its time without one: the median of 20 requests each, on a database of at least 15 MB, with the numbers in the PR.
  - A backup 30 days old stays, one 31 days old goes, and a folder with another name stays whatever its age.
  - A backup made to fail leaves the earlier ones, is not tried again that learning day while the server runs, and is made the next day.
  - A restart on a day that has a backup makes none. Without `PLATO_SERVICE`, none is made over the same 3 days.
  - One of these backups, restored on a test copy by the README's steps for the service, brings back that day's courses and progress, and ChatGPT shows _Not connected_.
- [ ] T004 [US2] Set Plato up on the maintainer's computer, with her there (plan: [On the computer](plan.md#on-the-computer), [The Plato app on the computer](plan.md#the-plato-app-on-the-computer)). Includes `Plato.app` and the "On your own computer" part of `docs/deployment.md`. Write the steps, with how to undo each, and have them reviewed before the day. Verify:
  - Before the move, with a test copy of Plato behind the private-network address: a fixture build's progress shows on the phone within 2 s of the computer, so the proxy does not hold the event stream back; and after the computer sleeps for at least 10 minutes during a fixture build, the build finishes as SC-001 says.
  - The database's courses, progress and passcode compare equal before and after the move, and ChatGPT shows _Connected_ without reconnecting.
  - From her phone with the private network on, Safari opens Plato over HTTPS with no warning, and plain HTTP gets no answer. With the private network off, on the same Wi-Fi, neither the name nor the computer's Wi-Fi address answers.
  - `Plato.app` is in Applications and the Dock and opens `http://127.0.0.1:3000/`.

## Phase 2 — User Story 1 · Use Plato from a phone app (Priority: P1)

- [ ] T005 [P] [US1] The ChatGPT card at the private-network address, and the two ⋯ menus (plan: [The ChatGPT card](plan.md#the-chatgpt-card); wireframes B). Verify:
  - With `PLATO_SERVICE=1` and a private-network host over HTTPS, each state of the wireframes' B table shows its line, the Mac line and its button or none, and no address, on desktop and phone. In ⋯ the four sign-in items are greyed in every state, **Check again** still works, and the connect action called directly starts no ChatGPT sign-in. **Continue with ChatGPT** in the first-visit offer opens Settings.
  - At `http://127.0.0.1` the card is as today, and connecting works against the fake provider. Without `PLATO_SERVICE`, a server's address shows the command as today.
  - On a phone, the items of both ⋯ menus are 44 px tall with 0 px between them.
- [ ] T006 [P] [US1] The phone app, against a fake Plato (plan: [The phone app](plan.md#the-phone-app); wireframes A). Settle in `decisions.md` before starting the app's bundle id, the oldest iOS it runs on, and the file the check requests. Verify, with XCUITests on the Simulator and a fake Plato that can answer late, refuse, or answer any status:
  - Each case of the wireframes' A table: opening from scratch, switching back, and lost while in use by a page change and by an action. For each: no answer, connection refused, 502, 503 and 504 show the page within 10 s; a 404, a 500 and the passcode page show as they are.
  - Switching back: an answer at 0.5 s shows nothing; one at 3 s shows the pill from 1 s, and a tap on the page before the answer does nothing, while the same tap after it works.
  - An action that gets no answer, not only a refused one, leads to the page. Leaving a page while its requests are under way never shows it, over 20 page changes.
  - **Try again** returns to the page from before the loss, and to Today after opening from scratch; a failed one shows "Still can't reach Plato." and VoiceOver reads it.
  - The session survives quitting the app. A link to another site opens Safari. Screenshots of A1–A5, light and dark, are in the PR and approved by the UX designer.
  - A build without the address file fails and says so. CI runs these tests when `ios/` changes, and the repository holds no private-network name or team ID.
- [ ] T007 [US1] TestFlight, and the real Plato on the maintainer's phone (plan: [The phone app](plan.md#the-phone-app)). Verify, on the TestFlight build:
  - The first launch asks for the passcode and shows Today with no browser bar; a second launch asks for nothing.
  - With the phone's private network off, the page shows within 10 s, opening from scratch and switching back. Turned on again, **Try again** opens Today in the first case and the lesson step in the second.
  - A lesson step and a review answered on the phone show on the computer within 2 s, on reload.

## Phase 3 — User Story 4 · "Last time" when a lesson resumes (Priority: P3)

- [ ] T008 [P] [US4] The resume line (plan: [Last time](plan.md#last-time); wireframes C). Settle in `decisions.md` before starting how leaving after a scroll is told from the app's own scroll on resume. Verify, in the session page with the learner's time zone set to one that is not UTC:
  - SC-004, each case with its exact words: 03:59 then 04:01, 3 days later, and 04:01 then 23:59. Also 2 and 40 days. **Read from the start** works from both lines, and the fixture model's record shows no call.
  - Stopped on day 1, resumed on day 2 and scrolled without reaching another section: on day 3 the line says yesterday. Resumed on day 2 and left without scrolling: on day 3 it says 2 days ago.
  - The newer of the phone's and the server's copy decides, each way round. No saved section shows no line. At 320 px the 40-day line fits one line.

## Phase 4 — User Story 5 · Failure reasons in plain words (Priority: P3)

- [ ] T009 [P] [US5] The failure sentences and the failed step's row (plan: [Failure sentences](plan.md#failure-sentences); wireframes D). Verify, with the fixture builder failing each step's checks:
  - For each of the seven rows of the wireframes' table, Today, Library where the request shows, Syllabus, the build page and the toast show that row's exact sentence, with no `/`, slug or "more problem"; the build's activity holds the full technical reason.
  - The second part is missing in each state the wireframes' second table names: replaced by a later build, request published, and ChatGPT blocking builds.
  - A declined request keeps the model's own reason in every place, and a build that failed before v1.6 (a v1.5 database) shows the sentence.
  - The failed step's row matches D2 on desktop and phone: the sentence on its own line from the step name's left edge, 10 ± 1 px above the next row's line.

## Phase 5 — Release

- [ ] T010 Pass CI and the plan's [release checks](plan.md#release-checks): SC-001 on the maintainer's computer and SC-002 on her phone, on the release build. Builds in SC-001 use the fixture builder on a test copy, never her data or her plan. Record the results in `plan.md`.

**Time reserved** — 3 days for QA after T001–T009 merge, not cut. SC-002's five launches run over 2 of them, beside the sleep, shutdown and upgrade checks of SC-001. The maintainer is needed for logging out and in, for turning the computer off, and for her phone.

## Dependencies & Execution Order

| Task | Prerequisites                                                          |
| ---- | ---------------------------------------------------------------------- |
| T001 | —                                                                      |
| T002 | T001                                                                   |
| T003 | T002                                                                   |
| T004 | T003, T005, and HTTPS certificates turned on by the maintainer         |
| T005 | T002                                                                   |
| T006 | —                                                                      |
| T007 | T004, T006, and the app created in App Store Connect by the maintainer |
| T008 | —                                                                      |
| T009 | —                                                                      |
| T010 | T001–T009                                                              |

Two engineers: one takes T001 → T002 → T003 → T004, the other T006 → T005 → T007; T008 and T009 go to whoever is free. The critical path is T001 → T002 → T003 → T004 → T007 → T010.

## Notes

- T005 and T009 both change `build-view.tsx`; whichever merges later merges `main`, reruns the full suite and asks for review on the new head.
- Until T004, the maintainer's Plato is started as today, from `main` at v1.5 or later, and the old data folder stays where it is.
- Test data uses made-up course and source names.
