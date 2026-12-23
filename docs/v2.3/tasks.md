# Tasks: Plato v2.3

**Input** — [v2.3 design documents](plan.md#documentation-this-feature)

**Prerequisites** — [Specification](spec.md) and [implementation plan](plan.md) merged; for T002, the wireframes' details and word list merged.

**Tests** — The cases are in the plan's [Cases to run](plan.md#cases-to-run); a task names the ones it makes pass. Each new test fails when the behaviour it covers is removed, including its call site. A test that something did not happen first shows that its cause did. Changed screens are checked with keyboard and axe on desktop and phone. No task spends ChatGPT usage.

**Organization** — The deletion on the server comes first, then the subject's page and the other pages side by side. The release checks close the work.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. Story labels map to the specification. Choices a task leaves open are settled in `decisions.md` before its code. Decision numbers: T001 D1–D19, T002 D20–D39, T003 D40–D59, T004 from D60.

## Phase 1 — Deleting

- [ ] T001 [US1] Deleting on the server (plan: [What goes](plan.md#what-goes-fr-002), [Leaving nothing in the file](plan.md#leaving-nothing-in-the-file-fr-002-sc-001), [Stopping the subject's work](plan.md#stopping-the-subjects-work-fr-002-spec-edge-cases-sc-002), [Deleting](plan.md#deleting-fr-001-fr-002)). Settle in `decisions.md` before starting: how a running call and a job know their subject, the abort reason and what each late write does, when `secure_delete` is on and its measured cost, the checkpoint's retries, the test hooks, and the route's answers. Verify:
  - SC-001, SC-002 and SC-003's lines but the page's (the failure line and **Cancel** are T002's).
  - No line Plato logs holds a planted value during SC-001 and SC-002's runs (the test reads what `console` printed).
  - The hooks answer not-found unless `PLATO_TEST_HOOKS=1`.

## Phase 2 — The pages

- [ ] T002 [P] [US1] The subject's page (plan: [The subject's page](plan.md#the-subjects-page-fr-001-fr-003)). Needs T001 and the wireframes' details and word list. Settle in `decisions.md` before starting: the menu's place and sizes as the wireframes give them, how the name reaches Today without being stored, and the subject with no name. Verify:
  - SC-005, and SC-003's cancel and failure lines through the page.
  - The question, the menu and the message in both languages on desktop and phone, with screenshots in the PR.

- [ ] T003 [P] [US1] Other pages and devices (plan: [Other pages and devices](plan.md#other-pages-and-devices-spec-edge-cases-sc-004)). Needs T001. Settle in `decisions.md` before starting: the stream's `deleted` event, the tab's mark (its key, and when it is written and removed), the list of lesson ids the layouts render and where. Verify:
  - SC-004, including the Simulator's cold start, recorded in the PR.
  - A lesson reset in place by `leaveLesson` still opens as before. An id that never existed, and a deleted lesson opened in a new tab, show v2.1's not-found page, not the message; v2.1's not-found tests pass unchanged.
  - The unlock page renders no lesson ids.

## Phase 3 — Release

- [ ] T004 Release checks.
  - CI passes, with a test for every case of the plan's Cases to run but the Simulator's; QA lists which test covers which case.
  - On a test copy of the release, QA goes through User Story 1 and the Edge Cases by hand, on desktop and on the phone with the app.
  - When the maintainer agrees to the day: her Plato is backed up and updated. Whoever does it checks which release answers and that her subjects are all there. Her `env` has no test hook.
  - Record the results in `plan.md`.

## Dependencies & Execution Order

| Task | Prerequisites |
| ---- | ------------- |
| T001 | none |
| T002 | T001, the wireframes' details |
| T003 | T001 |
| T004 | T002, T003 |

One engineer takes T001; then T002 and T003 can go to two people. The critical path is T001 → T002 → T004.
