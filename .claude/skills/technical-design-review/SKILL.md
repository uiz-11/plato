---
name: technical-design-review
description: Review a technical design for spec coverage, feasibility, failure handling, security, operability, consistency and brevity, using parallel reviewer agents, then report or apply verified fixes. Use when the user asks to review, check, trim or finalize a technical design document (TDD), or whether one is ready to build from. Not for writing designs, or for product specs, wireframes or code.
---

# Technical design review

A technical design says how the product specification gets built: decisions, contracts, data, state, failure behaviour, release and the order of work. It doesn't repeat the spec, restate framework docs, or write the code. Most problems come from requirements nobody designed, unchecked assumptions about external systems, undefined failure paths, and machinery the requirements don't need.

## Inputs

- **The design under review.**
- **The spec and wireframes** it implements. The design must cover every requirement, or record each deviation with its reason.
- **The previous design**, if there is one. It may predate these rules, so don't treat its structure or level of detail as precedent.
- **The codebase.** Claims about existing code must match the code.
- **External sources.** API docs, framework docs (for Next.js, `node_modules/next/dist/docs/`) and spike results. Spike results outrank docs.
- **The user's decisions**, in this conversation or recorded in the design (decisions, resolutions, rejections). Reviewers must not reopen them, except for a factual error or a broken requirement.

## Mode

- **Edit**, when the user asks to fix, tighten, trim, revise or finalize: run every step. Before step 3, ask the user about anything step 2 raises with them, and apply only what they approve.
- **Findings**, when the user asks to review, check or proofread, or asks whether it is ready: stop after step 2. Report the verified findings, the proposed fixes, the feasibility verdict per area and a verdict (not ready while any blocker or gap remains), then offer to apply them.
- **Narrow**, when the user asks about one aspect only (just links, just brevity): judge against the matching rules yourself, without agents, and verify as in step 2.
- If a request matches both edit and findings, edit wins.

## What a good design looks like

Apply each rule's reason to cases the rule doesn't name. Rules 14–19 match rules 9–14 of the product spec review, adapted to each document; change both together.

1. **Covers the spec.** Every requirement, state and screen maps to part of the design, including accessibility, privacy and performance. Each deviation from the spec, and each open item the spec leaves to the technical design, is resolved with its basis. What it won't build is listed. User-facing text the wireframes lack is marked as new.
2. **Decisions, with the alternative.** Each choice costly to reverse (runtime, storage, process model, protocol, library) states the main alternative and why not. Each new dependency states its licence, how it is pinned, and why existing code can't do the job.
3. **Feasible, and verified.** Every claim about an external system (API fields, error shapes, auth, framework behaviour) has a source or a spike, or is listed as unverified under rule 14. Departures from a provider's terms or guidance are listed with their risk. Resource use, cost per unit of work, and load added to existing paths have numeric estimates.
4. **One reading.** Every interface, schema, status and rule is precise enough that two engineers build the same thing: names, types, fields, transitions, ordering, limits and defaults. "Handle errors", "as needed" and "etc." are gaps.
5. **Clear state and data.**
   - Every table or file names its owner, its keys and who writes it.
   - Derived values are derived, not stored, unless it says why.
   - Every state machine lists its states, transitions and exits, and nothing can get stuck.
   - Everything that grows has a bound or a cleanup, and deletion removes every copy.
6. **Failure is designed.** Every external call and long-running step says what happens on timeout, error, crash, restart and retry, and how it avoids duplicating work. Every action and route says what a double submit, a second tab, or a race with a background job does. Concurrency and single-writer assumptions are stated. Fail-soft behaviour matches the spec.
7. **Secure and private.** Trust boundaries are drawn. Secrets never reach the browser, logs or URLs, except values the protocol puts there (such as an OAuth `code`), each listed with its lifetime. Untrusted input (pages, model output, uploads) can't escalate, and server-side fetches can't reach internal addresses. Every new route authenticates the caller and checks they may act on what it touches; each exception is listed. State-changing routes aren't GETs, or say why a cross-site request is harmless. Only data the spec allows leaves the system.
8. **Fits the codebase and framework.** It follows the project's conventions and the installed framework version's docs, not memory. Each departure from a code precedent says why.
9. **No over-engineering.** Every component, abstraction, option and setting serves a stated requirement or risk. One shared path, not two that do the same job.
10. **Testable.** Every requirement and failure path has a test at a stated layer. Fakes and test hooks are specified well enough to build, and can't be switched on in production. Model-driven behaviour has an evaluation with a pass bar, rerun when prompts or models change. Existing tests the change breaks are listed.
11. **Upgrade and rollback.** Existing data migrates. Work in flight across a deploy resumes, restarts or is refused by a stated rule. Every persisted or wire format says how it is versioned. Rolling back is safe, or its limit is stated.
12. **Operable.** How it ships: environment variables, deployment, the release gate, and how to switch the feature off. How it's watched: what each failure logs, and how one run is traced end to end. What the operator does on failure, including backup and restore.
13. **Buildable in order.** Tasks are small, each with its dependencies and a checkable "done when". The critical path is right, and risky unknowns come first.
14. **Open items and risks.** Each open question names the task that resolves it. Each unverified claim names the task that verifies it and a fallback. Each risk names its consequence, its likelihood, and a mitigation or the task that settles it.
15. **Correct and referenced.** Every claim matches its source, including the code, and isn't overstated. Every requirement a cited external source imposes is covered. The document's opening lists every source, and claims about a source link to it.
16. **Each thing stated once**, in its most specific place, so copies can't drift apart. Don't restate the spec, framework docs or code; citing a behaviour the design relies on, with its source, isn't restating it.
17. **Brief, but clear.** Every section and detail earns its place, and space follows importance. Cut justifications that don't change how something is built, except those rules 2 and 3 require, and choices no one would make differently. Every sentence makes sense to a new reader. When brevity costs clarity, clarity wins.
18. **Consistent.**
    - Each name, status, path and constant is defined once and always spelled the same.
    - The conventions the document states up front are followed. IDs (decisions, resolutions, tasks, test journeys) continue the previous version's; section numbers needn't. Each change from the previous design is stated where it applies.
    - Cross-references are correct.
    - Table column names make sense on their own and match across tables.
    - No two statements conflict, and tables agree with the prose.
19. **Ready to commit.** Links and anchors resolve, tables and diagrams render, and there is no typo, open question without a task, or draft mark. In findings mode a draft mark isn't a finding; edit mode removes it last.

## Workflow

0. **Read** the design, its inputs and the relevant code yourself, so you can judge the reviewers' findings.
1. **Review in parallel.** Run separate general-purpose agents in one turn, so no reviewer's framing biases another. Each roleplays an engineer who must build their area tomorrow, reading for what blocks them, not for style. The integration engineer needs web access.

   | Reviewer | Rules |
   |---|---|
   | Spec owner | 1, 14 |
   | Integration engineer (external APIs, framework; report verified claims only as a count; list each claim it couldn't check) | 3, 6, 8, 15 |
   | Backend engineer (data, state, jobs, model tasks and their evaluations) | 4, 5, 6, 8, 9, 10, 11, 15 |
   | Frontend engineer (screens, client state, accessibility) | 1, 4, 8, 10, 15 |
   | Security and operations engineer | 7, 10, 12 |
   | Tech lead (plan, doc) | 2, 13, 16, 17, 18, 19 |

   Brief each reviewer like this:

   ```
   You are the [role] for a technical design. Your area: [area and sections, or the whole design].
   Read the whole design; list items in your area first. Do not edit any file.
   Design: [path]. Spec and wireframes: [paths]. Previous design: [path, or "none"].
   Code: the repo. Sources: [docs, spike results]. Spike results outrank docs.
   The previous design is not precedent for structure or detail.
   Judge only against rules [numbers] in .claude/skills/technical-design-review/SKILL.md,
   plus any contradiction, ambiguity or over-engineering you hit.
   Already decided, do not reopen: [decisions, or "none"; include those recorded in the design].
   Return up to ~25 items, most important first: section, short quote, problem
   (blocker / gap / ambiguity / inconsistent / simplification / cut), fix (rewritten text, or "cut").
   End with a verdict for your area: feasible, doubtful or blocked, and why.
   ```

2. **Verify.** Reviewers are often confidently wrong.
   - Merge duplicate findings.
   - For each claim about the code, the framework or an external API, read the code, docs or spike result yourself.
   - Drop findings that change or cut an external contract's exact names or values, where the design cites the source.
   - Check names, statuses, paths and links yourself, with search.
   - Settle disagreements between reviewers.
   - Where a quick spike would settle a feasibility doubt, propose it rather than guess.
   - Raise with the user any finding that would undo one of their decisions, change the spec, or add a dependency, and any two parallel ways of doing the same job. Recommend one shared path.
3. **Apply** (edit mode). Before editing, keep a copy of the original (it may be untracked) for step 4. Keep the section order and numbering, and add or drop sections only as the content needs. Record each new deviation from the spec with its reason, and change the spec only with the user's yes.
4. **Final check** (edit mode). Run one agent against all the rules, with the original and the edited copy, looking especially for references broken by the rewrite, and for text made unclear, or requirements or failure paths lost, by trimming. Rewrites grow, so check brevity again. Verify its findings, then apply them.
5. **Report.** Say what was wrong, what you changed or propose to change, what you left alone and why, the feasibility verdict per area, and what needs the user's decision. In edit mode, give the line count before and after. Don't commit unless asked.
