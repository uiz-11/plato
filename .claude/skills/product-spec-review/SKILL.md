---
name: product-spec-review
description: Review a product specification for problems that would leave the product wrong or undefined for a user. Those are missing states and failure paths, undisclosed cost or loss, untestable requirements, wrong facts and contradictions, plus mixed layers and verbosity. Give the effort level first: low, medium, high, xhigh or max (default medium). Pass --fix to apply the findings. Use when the user asks to review, proofread, fix or trim a product spec, or whether one is ready to commit. Not for technical designs, wireframes or code.
---

# Product specification review

A product spec states who the product is for, and the flow, rules and requirements that hold whatever the design. Wording and layout belong to the UX design. How the product is built belongs to the technical design.

Review the spec the way the designer and engineer who must work from it would. A finding is something that would leave a user's experience wrong or undefined. Every finding names that cost. A change no reader would notice either way is not a finding.

| Level | Process | Max findings |
|---|---|---|
| `low` | 1 pass, done yourself, over the scope only, problems not cleanups, no verify | 4 |
| `medium` (default) | angles A–E, 6 candidates each, then a 1-vote verify | 8 |
| `high` | the same, with a recall-biased verify | 10 |
| `xhigh`, `max` | angles A–F, 8 candidates each, then a 1-vote verify, then a sweep | 15 |

At `medium`, review for **precision**: every finding should be one the author would act on. At `high` and above, review for **recall**: catch every real problem, because a missed problem gets built. There, catching real problems matters more than avoiding false positives.

## Phase 0: Gather the diff

Run `git diff origin/HEAD...HEAD -- <spec>` by itself. If it fails, or prints nothing and so does `git diff HEAD -- <spec>`, run `git diff main...HEAD -- <spec>`. If you can't tell the base, run `git diff HEAD~1 -- <spec>`. Also include `git diff HEAD -- <spec>`: the review often runs before the commit.

A spec that is untracked, or new on this branch, is in scope in full. If the user names a spec, by path or otherwise, review the whole of it. The result is the review scope.

Inputs:
- **The docs and URLs the spec cites.**
- **The technical design**, if there is one.
- **The user's decisions.** Those in this conversation, and those the spec or the technical design records. They are not findings, unless one rests on a factual error or breaks a requirement.
- **The previous version.** It is not precedent for wording or level of detail.

## Phase 1: Find candidates

Run the angles below with independent finder subagents, using the Agent tool, all in one turn. Spawn about one finder per 150 lines of scope, with a minimum of 2 and a maximum of 8. Split the angles between the finders. Each angle surfaces up to **6 candidates** (**8** at `xhigh` and `max`).

Each candidate gives:
- `line`;
- a one-line `summary`;
- a concrete `failure_scenario`: what a user would hit, or what the designer or engineer would have to guess.

Give each finder:
- the scope and the paths;
- the user's decisions;
- its angles.

Finders read the scope and the sections it touches or references, not the whole spec. Problems in unchanged text are in scope when the change relies on that text. Pass every candidate with a nameable failure scenario through. A finder that silently drops a half-believed candidate bypasses verification, and that is the main cause of misses. If the Agent tool isn't available, work through each angle yourself, in sequence.

### Angle A: states and failure paths
Walk the flow. Flag:
- a state a user can reach, including having nothing yet, that doesn't say how they enter and leave it;
- an action that spends usage, changes data or depends on an external party, but doesn't say what happens when it fails, is cancelled or interrupted, or collides with another;
- no rule for existing users' data when this version replaces the last;
- scope that is ambiguous about what is in and what is out;
- an applicable product rule that isn't stated. Product rules cover statuses, who can take each action, limits, how long the user may wait, ordering, and the data collected, shared, kept and deleted.

### Angle B: cost, loss and testability
Flag:
- an action that spends the user's money or quota, shares data, or can't be undone, where the spec doesn't say whether the user is told first or what can be undone;
- a requirement that can't be checked pass or fail, either from the user's side or by what the product stores or sends;
- a vague measure with no number, and no named person who sets one;
- no accessibility standard in this version or the last, or an outcome the standard doesn't cover, such as status changes being announced.

### Angle C: facts
Check every claim against its cited source. Flag:
- a claim that is wrong or overstated;
- a requirement the source imposes that the spec doesn't cover.

This finder needs web access.

### Angle D: consistency and conventions
Search every use of each term, status, number and cross-reference. Flag:
- two statements that conflict;
- an overview, principle or scope that disagrees with the features;
- a broken reference or link;
- a change from the previous version's product rules that the changes section doesn't record;
- one thing with two names. This is a `nit` unless a reader could take the names for different things.

Also flag a clear break of a rule from the spec's own stated conventions or a CLAUDE.md that applies. Quote the exact rule and the exact line.

### Angle E: altitude and cleanup
Flag anything a UX designer could change, and reduce it to the requirement underneath. Examples are where something lives, what a page groups, notification mechanics, which details are shown, UI wording and button names.

Flag implementation detail too, such as protocols, formats, endpoints and libraries, which belongs to the technical design. The exception is wording an external party requires, where the spec cites the source.

Also flag:
- a rule stated twice;
- two flows for one job;
- a justification that doesn't change how a rule is applied;
- a cut a reader would notice, such as a section, paragraph or table.

### Angle F: purpose and open items (`xhigh` and `max` only)
- **Purpose:** the overview says who the product is for, the problem this version solves, and how you'll know it worked.
- **Open items:** each one names who resolves it, either the technical design or a named person.
- **Assumptions and dependencies:** each one says what the user loses if it fails.
- **Risks:** each one is stated as its consequence for the user.

Do **not** flag:
- wording a reader would understand either way;
- word-level trims or formatting;
- wording an external party requires, where the spec cites the source;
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
- **CONFIRMED.** It can quote the passage and name what a user would hit.
- **PLAUSIBLE.** The gap is real but its effect is uncertain. It states what would confirm it.
- **REFUTED.** The candidate is factually wrong, another passage covers it, or it reopens a user decision. It quotes the proof.

Keep **CONFIRMED** and **PLAUSIBLE**. Drop **REFUTED**. Where altitude and completeness disagree, keep the requirement and drop the mechanism.

At `high` and above, keep a candidate as **PLAUSIBLE** by default. Mark it **REFUTED** only when you can show one of these:
- the spec or the source says otherwise (quote it);
- it is a user decision;
- nobody would design or build anything differently either way.

## Phase 3: Sweep for gaps (`xhigh` and `max` only)

Run **one more finder**, a fresh reviewer who has the verified list. It re-reads the scope looking ONLY for problems not on the list. Focus it on what the first pass misses:
- the empty state;
- a second device or tab;
- an external party being down;
- a rule changed in one place but not another;
- an upgrade from the previous version.

It surfaces **up to 8 more candidates**, verified as above. If it finds nothing new, it returns an empty sweep. It must not pad.

## Output

Every finding gets a `severity`:
- `important`: something that should be fixed before the spec is used, because the product built from it would be wrong or undefined for a user. A rare trigger doesn't lower it.
- `nit`: worth fixing, but not blocking. For example altitude, a cleanup, a broken convention, or a term used two ways.
- `pre_existing`: a problem in unchanged text that the change doesn't rely on.

A severity only labels and orders a finding. Never drop one for its severity. When the limit forces a cut, cut the lowest-ranked first. The order is `important`, then `pre_existing`, then `nit`. Within a severity, problems outrank cleanups.

Write each `summary` in two or three short sentences:
1. Start with the problem as a user, designer or engineer would see it.
2. Say where it happens and what sets it off.
3. End with "Fix:" and the rewritten text, or "cut".

If the same mistake appears in several places, report it once and name the other places.

If the ReportFindings tool is available, call it once with `{level, findings}`, ranked most severe first. Each finding has:
- `file`, `line` and `summary`;
- `short_summary`, the claim in 60 characters or fewer;
- `failure_scenario` and `severity`;
- `category`: `states`, `cost-loss`, `testability`, `fact`, `consistency`, `conventions`, `altitude`, `cleanup` or `open-items`;
- `verdict`.

If nothing survives, call it with an empty array. Don't also print the findings as text. Without the tool, write one line per finding: `path:line — severity — problem and cost. Fix: …`. If there are no findings, write `(none)`.

## Applying fixes (`--fix`)

After the findings are reported, apply each one to the spec. Record each change to a product rule in the changes section. Skip a finding, and note why, in any of these cases:
- the fix would change intended behaviour: it would undo a user decision, or change the technical design;
- the fix needs changes well outside the scope;
- you judge the finding a false positive.

Before reporting, re-read the diff. Check each fix against every passage stating the same rule and against its source, and fix anything it broke.

Then call ReportFindings again with each finding's `outcome`: `fixed`, `skipped` or `no_change_needed`. After that, give one line per finding. Don't commit.
