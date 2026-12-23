# Tasks: Plato v2.1

**Input** — [v2.1 design documents](plan.md#documentation-this-feature)

**Prerequisites** — [Specification](spec.md), [implementation plan](plan.md), wireframes ([storyboard](wireframes/index.html), [details](wireframes/details.html)), and v2's T012 merged ([Building it after v2](plan.md#building-it-after-v2))

**Tests** — The cases are in the plan's [Cases to run](plan.md#cases-to-run); a task names the ones it makes pass. Each new test fails when the behaviour it covers is removed, including its call site. Changed screens are checked with keyboard and axe on desktop and phone. No task spends ChatGPT usage.

**Organization** — The language and the word list come first, then every page on it, then dates, fonts and line breaks. The phone app and the tutor's stops run beside them. T005 releases.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. Story labels map to the specification. Choices a task leaves open are settled in `decisions.md` before its code. Decision numbers: T001 D1–D19, T002 D20–D39, T003 D40–D49, T004 D50–D59, T005 D60–D69, T006 D70–D79.

## Phase 1 — User Story 1 · Use Plato in Chinese (Priority: P1)

- [x] T001 [US1] The language and the word list (plan: [Language](plan.md#language-fr-001), [Words](plan.md#words-fr-002-fr-005)). Includes the column and its migration, the list with every line of the wireframes' B, `lang` and `data-language` on the root layout, the Language select in Preferences, shown only with test hooks ([Building it after v2](plan.md#building-it-after-v2)), and the two test hooks. Only Settings uses the list yet. Settle in `decisions.md` before starting the shape of the list in code, and how the test that compares it with B matches the lines that hold two words or a placeholder. Verify:
  - SC-001 on Settings: each line of the plan's SC-001 cases, the second browser, the boxes, the fail hook, the two quick picks, the defaults and the way back to English.
  - SC-006: both lines of the plan's cases.
  - [Hooks](plan.md#hooks) for the two new hooks and the clock hook.
  - `next build` with no database configured succeeds, and on that build not-found, the unlock page and Settings come in the saved language.
  - Without test hooks, Preferences has no Language select, and the setting cannot be changed by calling the action.
- [ ] T002 [US1] Every page and message in Chinese (plan: [Words](plan.md#words-fr-002-fr-005), [Pages and messages](plan.md#pages-and-messages-fr-002), [The tutor](plan.md#the-tutor-fr-004)). Includes v2's `words.ts`, the unlock page, Connections, not-found, the dialogs, the names a screen reader gets, tab titles, the server's messages and the tutor's first question. It starts with the one docs PR of words B does not have ([Open points](plan.md#open-points)). Verify:
  - SC-001: every route, the unlock page with no cookie and not-found, in the saved language before any script runs.
  - SC-002: each line of the plan's cases.
  - SC-004: both lines of the plan's cases.
  - The string script of v2's T011 fails on an English word put back in one page and in one server message outside the list.
- [ ] T003 [US1] Dates, fonts and line breaks (plan: [Fonts](plan.md#fonts-fr-006), [Fitting](plan.md#fitting-fr-007), [Dates and lengths](plan.md#dates-and-lengths-fr-008)). Settle in `decisions.md` before starting the faces of the font for Chinese marks at each weight Plato uses, checked first in WebKit on the Simulator, and the lengths v2 can show. Opens the Language select to everyone. Verify:
  - SC-005: each line of the plan's cases, the sweeps in Chromium and Playwright's WebKit in CI.
  - The sweep of titles and the 这次先不讲 line, once in the phone app on the Simulator, recorded in the PR.
  - The width of `（…）“”，。` in the face for Chinese marks equals the system's PingFang at weights 400, 500 and 600, in Chrome on the Mac and on the Simulator, recorded in the PR.
  - Without test hooks, the Language select shows.
- [x] T004 [P] [US1] The phone app (plan: [The phone app](plan.md#the-phone-app-fr-003)). Includes removing `SourcesSheet`. Verify:
  - SC-003: each row of the plan's cases on the Simulator, from a cold start and from the background, two of them once against a real Plato, recorded in the PR.
  - The test of the app's words against the list's B10 fails when one Chinese word in the Swift file is changed.

## Phase 2 — The tutor's stops

- [ ] T006 [P] One stop per point (plan: [One stop per point](plan.md#one-stop-per-point-fr-009)). Changes `tutor/lesson.md` only, and the tests that read it. Settle in `decisions.md` before starting the new sentences of Stops, Points and Each time it is your turn, which of them the test looks for, whether "and more than one lesson" stays in Points, and what happens to "one to four short pieces". Verify:
  - SC-007: each line of the plan's cases but the last.
  - v2's SC-008 test of the lesson's sentences reads the new list, and still fails with one sentence taken out of the file.

## Phase 3 — Release

- [ ] T005 Release checks.
  - CI passes, with a test for every case of the plan's Cases to run except those on the Simulator and by hand; QA lists which test covers which case. The Simulator cases (SC-003, and the sweep in the phone app) are recorded in T003's and T004's PRs; the cases by hand are the lines below.
  - On a test copy of the release, QA goes through User Story 1 and the Edge Cases by hand, on desktop and on the phone with a build of the new app.
  - On the phone: the Chinese, "…" and the quotes are seen drawn in PingFang, and VoiceOver reads the "can't reach Plato" page in Chinese with the phone set to English. Who looked is recorded.
  - SC-007's last line: QA reads the page of the maintainer's first real lesson after the release. No lesson is run for this alone, and the record says which lesson was read.
    - Counted turns: turns that explain a point of the outline (their pieces carry its id in `point`). Turns that were stopped, failed or cut by the limit are left out, and so are the closing turn, answers to the learner's own questions and turns that only ask about points taught before.
    - A pass needs at least 3 counted turns, and each one ends with a `question` piece that names what was explained and asks nothing else, has no question inside it, and holds the whole point: a point marked `taught` was explained in one counted turn, not spread over several. A question inside a turn is a sentence in a `text` piece that asks the learner to answer; the record lists every "?" or "？" in the counted turns' `text` pieces and says which ones were counted. A question the explanation answers itself is not counted.
    - Fewer than 3 counted turns: the line is recorded as "not read", not passed, with what was missing, and QA reads the next real lesson the same way.
    - A fail: QA records the turns that failed and tells the Tech Lead and the PM; the fix to `tutor/lesson.md` is its own PR, as below, and the next real lesson is read again.
  - The maintainer looks at the 12 px text on her phone (spec, Assumptions). If she finds it hard to read, the size is brought to her before anything changes.
  - A bug found here is fixed in its own PR, and QA runs again only the cases the fix touches.
  - When she agrees to the day: her Plato is backed up and updated, and the new phone app is uploaded once. Whoever does it checks which release answers and that her Plato opens in English. Her `env` has no test hook.
  - Record the results in `plan.md`.

## Dependencies & Execution Order

| Task | Prerequisites                     |
| ---- | --------------------------------- |
| T001 | v2's T012                         |
| T002 | T001                              |
| T003 | T002                              |
| T004 | T001                              |
| T005 | T003, T004, T006, and v2 released |
| T006 | v2's T012                         |

One engineer takes T001, T002 and T003; the phone app engineer takes T004 once T001 is merged; QA takes T006. The critical path is T001 → T002 → T003 → T005.

## Notes

- Each PR runs the scan of SC-002 that exists at that point, so a page moved later cannot break an earlier one.
