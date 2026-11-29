---
name: product-spec-review
description: Review a product specification for purpose, scope, completeness, altitude, consistency and brevity, using parallel reviewer agents, then report or apply verified fixes. Use when the user asks to review, proofread, trim or finalize a product spec, or whether one is ready to commit. Not for writing specs, or for technical designs, wireframes or code.
---

# Product specification review

A product specification states who the product is for, and the flow, rules and requirements that hold whatever the design. Wording and layout belong to the UX design. How it is built, and whether it is feasible, belong to the technical design. Most problems come from mixing those layers, leaving failure paths undefined, stating a rule twice, and spending words on minor points.

## Inputs

- **The spec under review.**
- **Its sources.** The docs and URLs it cites.
- **The previous version**, if there is one. It may predate these rules, so don't treat its wording or level of detail as precedent.
- **The technical design**, if there is one. Report spec changes that affect it.
- **The user's decisions**, in this conversation or recorded in the spec or the technical design. Reviewers must not reopen them, except for a factual error or a broken requirement.

## Mode

- **Edit**, when the user asks to fix, tighten, trim, revise or finalize: run every step. Before step 3, ask the user about anything step 2 raises with them, and apply only what they approve.
- **Findings**, when the user asks to review, check or proofread, or asks whether it is ready: stop after step 2. Report the verified findings, the proposed fixes and a verdict (not ready while any error or gap remains), then offer to apply them.
- **Narrow**, when the user asks about one aspect only (just links, just brevity): judge against the matching rules yourself, without agents, and verify as in step 2.
- If a request matches both edit and findings, edit wins.

## What a good spec looks like

Apply each rule's reason to cases the rule doesn't name. Rules 9–14 match rules 14–19 of the technical design review, adapted to each document; change both together.

1. **Purpose.** The overview says who it's for, the problem this version solves, and how you'll know it worked. A later version may inherit who it's for from the previous one.
2. **Fixed facts, not experience choices.** Keep product rules (statuses, who can take each action, limits, how long the user may wait, ordering, data collected, shared, kept and deleted) and external constraints. Reduce anything a UX designer could change to the requirement underneath: where something lives, what a page groups, notification mechanics, which details are shown. What the user must know, before or after an action, is a requirement; how they're told is not.
3. **No UI wording or button names.** Describe the action, not the control's label. The only exception is wording an external party requires, with the source cited.
4. **No implementation or feasibility.** Protocols, formats, endpoints and libraries belong to the technical design.
5. **Complete scope.**
   - It is unambiguous what's in and what's out.
   - Each kind of product rule in rule 2 that applies is stated.
   - Every state a user can reach, including having nothing yet, says how they enter and leave it.
   - Every action that spends usage, changes data or depends on an external party says what happens if it fails, is cancelled or interrupted, or collides with another.
   - It says what happens to existing users' data and states when this version replaces the last.
6. **Cost and loss.** Each action that spends the user's money or quota, shares data, or can't be undone says whether the user is told first, and what can be undone.
7. **Accessible.** The accessibility standard is stated once, plus any outcome it doesn't cover, such as status changes being announced. If no version states one, raise it with the user. Other accessibility detail belongs to the UX design.
8. **Testable.** Each requirement can be checked pass or fail: from the user's side where it can be, otherwise by what the product stores or sends. A vague measure gets a number, or names who sets it.
9. **Open items and risks.** Each open item names who resolves it: the technical design or a named person. Each assumption or external dependency says what the user loses if it fails. Each risk is stated as its consequence for the user.
10. **Correct and referenced.** Every claim matches its source and isn't overstated. Every requirement a cited external source imposes is covered. The document's opening lists every source, and claims about a source link to it.
11. **Each rule stated once**, in its most specific place, so copies can't drift apart. One flow per job, not two that do the same.
12. **Brief, but clear.** Every section and detail earns its place, and space follows importance. Cut justifications that don't change how a rule is applied, but keep the purpose (rule 1). Every sentence makes sense to a new reader. When brevity costs clarity, clarity wins.
13. **Consistent.**
    - Each term, status and thing is defined once and always gets the same words.
    - The conventions the document states up front are followed, numbering continues the previous version's, and each difference from its product rules is recorded in the changes section.
    - Cross-references are correct.
    - Table column names make sense on their own and match across tables.
    - No two statements conflict, and the overview, principles and scope agree with the features.
14. **Ready to commit.** Links and anchors resolve, tables render, and there is no typo, open question that doesn't say who resolves it, or draft mark. In findings mode a draft mark isn't a finding; edit mode removes it last.

## Workflow

0. **Read** the spec and its inputs yourself, so you can judge the reviewers' findings.
1. **Review in parallel.** Run separate general-purpose agents in one turn, so no reviewer's framing biases another. The fact checker needs web access.

   | Reviewer | Rules |
   |---|---|
   | Fact checker (report verified claims only as a count; list each claim it couldn't check) | 10 |
   | Altitude | 2, 3, 4 |
   | Completeness | 5, 6 |
   | Purpose and testability | 1, 7, 8, 9 |
   | Consistency | 11, 13 |
   | Brevity and readiness | 12, 14 |

   Brief each reviewer like this:

   ```
   You are the [name] reviewer for a product specification. Do not edit any file.
   Spec: [path]. Previous version: [path, or "none"]. Technical design: [path, or "none"].
   Sources: [cited docs and URLs].
   Judge only against rules [numbers] in .claude/skills/product-spec-review/SKILL.md,
   plus any contradiction or unclear text you hit.
   Already decided, do not reopen: [decisions, or "none"; include those recorded in the documents].
   Return up to ~25 items, most important first: section, short quote, problem
   (error / gap / altitude / duplicate / inconsistent / unclear / cut), fix (rewritten text, or "cut").
   ```

2. **Verify.** Reviewers are often confidently wrong.
   - Merge duplicate findings.
   - For each factual fix, read the cited passage yourself.
   - Drop findings that flag wording required by an external party, where the spec cites the source.
   - Check terms, statuses and links yourself, with search.
   - Settle disagreements between reviewers. Where altitude and completeness disagree, keep the requirement and drop the mechanism.
   - Raise with the user any finding that would undo one of their decisions or affect the technical design, and any two parallel ways of doing the same job. Recommend one shared path.
3. **Apply** (edit mode). Before editing, keep a copy of the original (it may be untracked) for step 4. Keep the section order and numbering, and add or drop sections only as the content needs.
4. **Final check** (edit mode). Run one agent against all the rules, with the original and the edited copy, looking especially for references broken by the rewrite, and for text made unclear, or requirements lost, by trimming. Rewrites grow, so check brevity again. Verify its findings, then apply them.
5. **Report.** Say what was wrong, what you changed or propose to change, what you left alone and why, and what needs the user's decision. In edit mode, give the line count before and after. Don't commit unless asked.
