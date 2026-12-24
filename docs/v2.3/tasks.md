# Tasks: Plato v2.3

**Input** — [v2.3 design documents](plan.md#documentation-this-feature)

**Prerequisites** — [Specification](spec.md) and [implementation plan](plan.md) merged; for T002, the wireframes' details and word list merged.

**Tests** — The cases are in the plan's [Cases to run](plan.md#cases-to-run); a task names the ones it makes pass. Each new test fails when the behaviour it covers is removed, including its call site. A test that something did not happen first shows that its cause did. Changed screens are checked with keyboard and axe on desktop and phone. No task spends ChatGPT usage.

**Organization** — The deletion on the server comes first, then the other pages (with the message on Today), then the subject's page. The release checks close the work.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. Story labels map to the specification. Choices a task leaves open are settled in `decisions.md` before its code. Decision numbers: T001 D1–D19, T002 D20–D39, T003 D40–D59, T004 from D60.

## Phase 1 — Deleting

- [ ] T001 [US1] Deleting on the server (plan: [What goes](plan.md#what-goes-fr-002), [Leaving nothing in the file](plan.md#leaving-nothing-in-the-file-fr-002-sc-001), [Stopping the subject's work](plan.md#stopping-the-subjects-work-fr-002-spec-edge-cases-sc-002), [Deleting](plan.md#deleting-fr-001-fr-002)). Settle in `decisions.md` before starting: how a running call and a job know their subject, the abort reason and what each late write does, `VACUUM`'s measured cost and when the start runs it, the checkpoint's retries, the test hooks, and the route's answers. Verify:
  - SC-001, SC-002 and SC-003's lines but the page's (the failure line and **Cancel** are T002's).
  - SC-001's schema and log lines, the log check with its positive control, during SC-001 and SC-002's runs.
  - The hooks answer not-found unless `PLATO_TEST_HOOKS=1`.

## Phase 2 — The pages

- [ ] T003 [US1] Other pages and devices (plan: [Other pages and devices](plan.md#other-pages-and-devices-spec-edge-cases-sc-004)). Needs T001. Settle in `decisions.md` before starting: the stream's `deleted` event, the tab's mark (its key, and when it is written and removed), the list of lesson ids the layouts render and where, and the message on Today (plan: The message on Today), which T002 uses. Verify:
  - SC-004, including the Simulator's cold start and the web content process ended with the app open, recorded in the PR; streams open on a lesson that is not the subject's first and on its first meeting.
  - The message on Today: shown once, gone after a reload, another page and Back; one message when two arrive.
  - A lesson reset in place by `leaveLesson` still opens as before. An id that never existed, and a deleted lesson opened in a new tab, show v2.1's not-found page, not the message; v2.1's not-found tests pass unchanged.
  - The unlock page renders no lesson ids.

- [ ] T002 [US1] The subject's page (plan: [The subject's page](plan.md#the-subjects-page-fr-001-fr-003)). Needs T001, T003 (the message on Today) and the wireframes' details and word list. Settle in `decisions.md` before starting: the menu's place and sizes as the wireframes give them, and the subject with no name. Verify:
  - SC-005, and SC-003's cancel and failure lines through the page.
  - The question, the menu and the message in both languages on desktop and phone, with screenshots in the PR.

## Phase 3 — Release

- [ ] T004 Release checks.
  - CI passes, with a test for every case of the plan's Cases to run but the Simulator's; QA lists which test covers which case.
  - On a test copy of the release, QA goes through User Story 1 and the Edge Cases by hand, on desktop and in the phone app on the iOS Simulator. What only a real phone shows is recorded as not tested and does not hold the release.
  - When the maintainer agrees to the day: her Plato is backed up and updated. Whoever does it checks which release answers, and counts her subjects on Today before the update and after it: the same number, the same names. Her `env` has no test hook.
  - Record the results in `plan.md`.

## Dependencies & Execution Order

| Task | Prerequisites |
| ---- | ------------- |
| T001 | none |
| T002 | T001, T003, the wireframes' details |
| T003 | T001 |
| T004 | T002, T003 |

One engineer takes T001; T003 can start once it is merged, and T002 once T003's message on Today is merged and the wireframes' details are in. The critical path is T001 → T003 → T002 → T004.
