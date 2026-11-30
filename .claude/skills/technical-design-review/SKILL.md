---
name: technical-design-review
description: Review a technical design (TDD) for problems that would make engineers build the wrong thing or get stuck. Those are spec gaps, wrong or unverified external claims, ambiguous contracts, undefined failure paths, security holes and contradictions, plus cleanups. Give the effort level first: low, medium, high, xhigh or max (default medium). Pass --fix to apply the findings. Use when the user asks to review, check or fix a technical design, or whether one is ready to build from. Not for product specs, wireframes or code.
---

# Technical design review

Review a technical design the way the engineer who must build from it tomorrow would. A finding is something that would make them build the wrong thing or get stuck. Every finding names that cost. A change no reader would notice either way is not a finding.

A design records the decisions that are costly to get wrong or to reverse: architecture, data ownership, state machines and their exits, external contracts, trust boundaries, risks and the task split. Details a task can settle while building and testing, such as exact strings, constants, timeouts, file layouts, step-by-step procedures and per-case tests, belong to that task.

| Level | Process | Max findings |
|---|---|---|
| `low` | 1 pass, done yourself, over the scope only, problems not cleanups, no verify | 4 |
| `medium` (default) | angles A–E, 6 candidates each, then a 1-vote verify | 8 |
| `high` | the same, with a recall-biased verify | 10 |
| `xhigh`, `max` | angles A–F, 8 candidates each, then a 1-vote verify, then a sweep | 15 |

At `medium`, review for **precision**: every finding should be one the author would act on. At `high` and above, review for **recall**: catch every real problem, because a missed problem gets built. There, catching real problems matters more than avoiding false positives.

## Phase 0: Gather the diff

Run `git diff origin/HEAD...HEAD -- <design>` by itself. If it fails, or prints nothing and so does `git diff HEAD -- <design>`, run `git diff main...HEAD -- <design>`. If you can't tell the base, run `git diff HEAD~1 -- <design>`. Also include `git diff HEAD -- <design>`: the review often runs before the commit.

A design that is untracked, or new on this branch, is in scope in full. If the user names a design, by path or otherwise, review the whole of it. The result is the review scope.

Inputs:
- **The spec and wireframes** the design implements.
- **The codebase.** Claims about existing code must match it.
- **External sources.** API docs, framework docs (for Next.js, `node_modules/next/dist/docs/`) and spike results. A spike result outranks the docs.
- **The user's decisions.** Those in this conversation, and those the design records (decisions, resolutions, rejections). They are not findings, unless one rests on a factual error or breaks a requirement.
- **The previous design.** It is not precedent for structure or level of detail.

## Phase 1: Find candidates

Run the angles below with independent finder subagents, using the Agent tool, all in one turn. Spawn about one finder per 150 lines of scope, with a minimum of 2 and a maximum of 8. Split the angles between the finders. Each angle surfaces up to **6 candidates** (**8** at `xhigh` and `max`).

Each candidate gives:
- `line`;
- a one-line `summary`;
- a concrete `failure_scenario`: what an engineer would build wrong, or where they would get stuck.

Give each finder:
- the scope and the paths;
- the user's decisions;
- its angles.

Finders read the scope and the sections it touches or references, not the whole design. Problems in unchanged text are in scope when the change relies on that text. Pass every candidate with a nameable failure scenario through. A finder that silently drops a half-believed candidate bypasses verification, and that is the main cause of misses. If the Agent tool isn't available, work through each angle yourself, in sequence.

### Angle A: spec coverage
Walk the spec's requirements, states and screens, including accessibility, privacy and performance. Find the part of the design that builds each one. Flag:
- a requirement with no home in the design;
- a deviation from the spec with no reason;
- an open item the spec leaves to the design that the design leaves unresolved.

### Angle B: external claims
Check every claim about an external API, a library or the framework against its source, the spike results, the framework docs or the code. Claims cover fields, error shapes, auth, limits and behaviour. Flag:
- a wrong claim;
- a claim with no source, no task that verifies it, and no fallback;
- a provider requirement the design doesn't meet;
- resource use or cost with no numeric estimate.

This finder needs web access.

### Angle C: contracts, state and data
Ask whether two engineers could build different things from an interface, schema, status, state machine or file. Flag:
- a missing type, field, transition, exit, ordering, limit or default;
- a table or file with no owner, key or writer;
- a state that can get stuck;
- growth with no bound;
- a deletion that leaves a copy;
- data with no migration;
- a format with no version;
- an unsafe rollback;
- work in flight across a deploy with no rule.

### Angle D: failure and security
For every external call, long-running step, action and route, check what happens on:
- a timeout, an error, a crash, a restart or a retry;
- a double submit, a second tab, or a race with a background job.

Then check the trust boundaries. Flag:
- a secret that can reach the browser, logs or URLs;
- untrusted input that can escalate (pages, model output, uploads);
- a server-side fetch that can reach internal addresses;
- a new route that doesn't check the caller;
- a state-changing GET;
- a test hook that can be switched on in production;
- data leaving the system that the spec doesn't allow.

### Angle E: consistency, altitude, cleanup and conventions
Search every use of each name, status, path, constant, ID and cross-reference. Flag:
- two statements that conflict;
- a table that disagrees with the prose;
- a broken reference or link.

Then flag the cleanups:
- a detail a task can settle, which belongs in that task's "done when" or nowhere;
- machinery no stated requirement or risk needs;
- two paths for one job;
- something stated twice;
- text that restates the spec, the framework docs or the code.

Name the simpler form, or the cut. Flag only cuts a reader would notice, such as a section, table or component.

Last, flag a clear break of a rule from the design's own stated conventions or a CLAUDE.md that applies. Quote the exact rule and the exact line.

### Angle F: plan and operations (`xhigh` and `max` only)
Flag where any of these is missing or wrong:
- **Tasks:** dependencies, a checkable "done when", and risky unknowns first.
- **Tests:** a test for each requirement and failure path, at a stated layer.
- **Evaluation:** model-driven behaviour has one, with a pass bar.
- **Operations:** how the design ships, is switched off, is watched and is restored from backup.
- **Reversibility:** a costly-to-reverse choice states its alternative.
- **Dependencies:** each new dependency gives its licence and how it is pinned.
- **Risks:** each risk and open question names the task that settles it.

Do **not** flag:
- a missing detail a task can settle while building, unless two engineers would build incompatible things;
- wording a reader would understand either way;
- word-level trims or formatting;
- the exact names or values of an external contract the design cites;
- anything outside the scope.

## Phase 2: Verify (1-vote, 3-state)

Merge near-duplicates: the same problem in the same place for the same reason becomes one. Keep the one with the most concrete failure scenario.

For each remaining candidate, run **one verifier** via the Agent tool. Give it:
- the scope;
- the user's decisions;
- the candidate;
- the section it cites;
- the source it rests on.

It returns exactly one of:
- **CONFIRMED.** It can quote the passage and name what would be built wrong.
- **PLAUSIBLE.** The gap is real but its effect is uncertain. It states what would confirm it.
- **REFUTED.** The candidate is factually wrong, another passage covers it, or it reopens a user decision. It quotes the proof.

Keep **CONFIRMED** and **PLAUSIBLE**. Drop **REFUTED**.

At `high` and above, keep a candidate as **PLAUSIBLE** by default. Mark it **REFUTED** only when you can show one of these:
- the design or the source says otherwise (quote it);
- it is a user decision;
- nobody would build anything differently either way.

## Phase 3: Sweep for gaps (`xhigh` and `max` only)

Run **one more finder**, a fresh reviewer who has the verified list. It re-reads the scope looking ONLY for problems not on the list. Focus it on what the first pass misses:
- a failure path for a step added late;
- a rename that missed a use;
- a limit with neither a value nor a task that sets it;
- a "done when" that can't be checked.

It surfaces **up to 8 more candidates**, verified as above. If it finds nothing new, it returns an empty sweep. It must not pad.

## Output

Every finding gets a `severity`:
- `important`: something that should be fixed before building, because an engineer would build the wrong thing, be blocked, or ship a bug or a security hole. A rare trigger doesn't lower it.
- `nit`: worth fixing, but not blocking. For example a cleanup, a broken convention, or a name spelled two ways.
- `pre_existing`: a problem in unchanged text that the change doesn't rely on.

A severity only labels and orders a finding. Never drop one for its severity. When the limit forces a cut, cut the lowest-ranked first. The order is `important`, then `pre_existing`, then `nit`. Within a severity, problems outrank cleanups.

Write each `summary` in two or three short sentences:
1. Start with the problem as the engineer building it would see it.
2. Say where it happens and what sets it off.
3. End with "Fix:" and the rewritten text, or "cut".

If the same mistake appears in several places, report it once and name the other places.

If the ReportFindings tool is available, call it once with `{level, findings}`, ranked most severe first. Each finding has:
- `file`, `line` and `summary`;
- `short_summary`, the claim in 60 characters or fewer;
- `failure_scenario` and `severity`;
- `category`: `spec-coverage`, `external-claim`, `contract`, `failure`, `security`, `consistency`, `cleanup`, `conventions` or `plan`;
- `verdict`.

If nothing survives, call it with an empty array. Don't also print the findings as text. Without the tool, write one line per finding: `path:line — severity — problem and cost. Fix: …`. If there are no findings, write `(none)`.

## Applying fixes (`--fix`)

After the findings are reported, apply each one to the design. Prefer cutting a detail, or moving it to its task, over adding text. Skip a finding, and note why, in any of these cases:
- the fix would change intended behaviour: it would undo a user decision, change the spec, or add a dependency;
- the fix needs changes well outside the scope;
- you judge the finding a false positive.

Before reporting, re-read the diff. Check each fix against every passage stating the same rule and against its source, and fix anything it broke.

Then call ReportFindings again with each finding's `outcome`: `fixed`, `skipped` or `no_change_needed`. After that, give one line per finding. Don't commit.
