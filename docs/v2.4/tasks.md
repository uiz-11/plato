# Tasks: Plato v2.4

**Input** — [v2.4 design documents](plan.md#documentation-this-feature)

**Prerequisites** — [Specification](spec.md) and [implementation plan](plan.md) merged, with the probe's numbers in the plan; for T003, the wireframes' details and word list merged.

**Tests** — The cases are in the plan's [Cases to run](plan.md#cases-to-run); a task names the ones it makes pass. Each new test fails when the behaviour it covers is removed, including its call site. A test that something did not happen first shows that its cause did. No task but T004 spends ChatGPT usage.

**Organization** — The loop of steps comes first, with the record and the room check; then the lookups; then what the page shows. The real run and the release close the work.

## Format

Use `[ID] [P?] [Story] Description`. `[P]` marks work that can run in parallel after its prerequisites. Choices a task leaves open are settled in `decisions.md` before its code. Decision numbers: T001 D1–D19, T002 D20–D39, T003 D40–D59, T004 from D60.

## Phase 1 — Steps

- [x] T001 [US1] A turn is a run of steps (plan: [A turn is a run of steps](plan.md#a-turn-is-a-run-of-steps-fr-002), [Room in the input](plan.md#room-in-the-input-fr-002), [The record](plan.md#the-record-fr-007), and the silence rule of [Lookups at once, Stop and silence](plan.md#lookups-at-once-stop-and-silence-fr-002-fr-005-spec-edge-cases)). Settle in `decisions.md` before starting: the SDK's version and how Plato's model hands it each step's events, the rule that ends a run, how the SDK's defaults are set (at most `PARALLEL_LOOKUPS` tools at once, a tool's error not turned into a result, a run that returns normally after an abort), what the scripted tutor learns (tool calls, several at once, reasoning items), the 10th step's request, the record's columns and indexes, `FALLBACK_CONTEXT`, the hook's checks, and how a lookup tool plugs in (T002 and T003 build on it). Verify:
  - SC-002's lines on steps, the restarts, the message count, the closing turn and the first meeting, with a stand-in lookup tool that only records its calls; SC-002's room lines with the hook.
  - Every v2, v2.1 and v2.3 lesson test passes unchanged: a turn that looks nothing up is one step, with one `write` row.
  - SC-002's lines on `tool_choice`, pieces by step, the end of a turn, and no trace.
  - The record is deleted with its subject; v2.3's schema test finds the table, and its SC-001 test searches a marker `query`; SC-002's line on a delete during a held read, with the stand-in tool.
  - Both hooks (`PLATO_TUTOR_INPUT_LIMIT`, `PLATO_TUTOR_USAGE_CAP`) answer as v2's silence hook does when `PLATO_TEST_HOOKS` is unset or `0`, and stop Plato's start as `silenceProblem` does; SC-002's room and hook lines and SC-004's cap test with the fake, but its search line (T002).

## Phase 2 — Lookups

- [ ] T002 [US1] The four tools, search and the same page (plan: [The tools](plan.md#the-tools-fr-001-fr-003-fr-004), [Search](plan.md#search-fr-003-fr-008), [The same page](plan.md#the-same-page-fr-003), [Facts found in a lesson](plan.md#facts-found-in-a-lesson-fr-004-spec-edge-cases)). Needs T001. Before its decisions, QA writes the case list for `look_in_kept`'s match rule (English and Chinese, full-width forms, words split across a line). Settle in `decisions.md` before starting: the match rule from that list, the lesson file's new section, a fact with no point in the material lines, the order of saving pieces and running lookups in one step, and what each refusal tells the tutor. The words of `INSTRUCTIONS` and `tutor/lesson.md` that name the tools change here. Verify:
  - SC-001 and SC-006, SC-002's lines on results per search and addresses no search returned, and the search line of SC-004's cap test.
  - SC-003's line on Stop after a kept fact, at the database.
  - v2's tests of preparing pass unchanged.
  - The restart line of SC-003's cases, at the database.
  - SC-002's line on a delete during a held read, again with `read_page` and `keep_fact` (no source or fact left); SC-002's line on the record holding no page text; SC-003's lines on the same address in one step and on nine reads with Stop.
  - Mutations: the cut to `SEARCH_RESULTS`; the same-page rule bypassed for one variant; `quoteFound` skipped in `keep_fact`; the turn's signal not passed to the page fetch; SC-006's three.

## Phase 3 — The page

- [ ] T003 [P] [US1] Looking it up… (plan: [Looking it up…](plan.md#looking-it-up-fr-005), and the waiting and abort rules of [Lookups at once, Stop and silence](plan.md#lookups-at-once-stop-and-silence-fr-002-fr-005-spec-edge-cases)). Needs T001 and the wireframes' details and word list; can run beside T002 with T001's stand-in tool held open. Settle in `decisions.md` before starting: the column for SC-010's time, and how the code keeps `looking` on between two lookups and puts the line where the plan and the wireframes' details say. Verify:
  - SC-003 and SC-005, on the computer and the phone's layout at 390 and 320 px wide, with keyboard and axe on the changed screen; at 320 px the line is one line in English and in Chinese.
  - SC-003's line on SC-010's time; v2's SC-010 test reads a lookup turn's time to `looking`.

## Phase 4 — Release

- [ ] T004 [US1] The real run and the release. Needs T002 and T003. Verify:
  - SC-004, once, after the maintainer agrees to the usage, with `PLATO_TUTOR_USAGE_CAP` at 1,000,000; QA reports the usage and the record. A fail is the maintainer's call; nothing is run again without her.
  - Every case of the plan passes on the merged `main`.
