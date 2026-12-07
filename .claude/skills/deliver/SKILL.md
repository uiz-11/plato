---
name: deliver
description: Take a Plato task from its ID to a merge-ready PR. Use in the plato repo when the user asks to work on a task, such as "work on v1.1 T009" or "do T010". Covers finding the task, settling the design, implementing, verifying, code-review-and-fix rounds, opening the PR, watching CI until green, and handing the merge to the user.
---

# Plato task: ID to merge-ready PR

The user's request to use this skill is their standing approval to commit, push, open the PR, and turn on Auto-fix. Never merge the PR: the user does. Anything else outward-facing still needs asking.

Keep a task list (`update_plan`) through every step below.

## 1. Sync

- `git fetch origin main` then `git merge --ff-only origin/main` on the session's branch. Never work on `main`.
- If `node_modules` is older than `package-lock.json` or misses packages, run `npm ci`.

## 2. Find the task

- Tasks live in `docs/<version>/tasks.md` (`v1`, `v1.1`, …). The user names the version; if not, use the newest folder with the ID unchecked.
- Read the task line in full. Its **Verify/Check** sentences are the acceptance criteria.
- In the same file, read the **Dependencies** table. Every prerequisite must be `[x]`; if not, stop and ask.
- Read what it cites: FR numbers in `spec.md`, the matching sections of `plan.md`, `research.md`, `wireframes/` for UI, and `decisions.md` if the folder has one.
- Grep the repo for the task ID (`grep -rn "T009"`): earlier tasks leave hooks such as "T009 binds the browser".
- Before writing any Next.js code, read the relevant guide in `node_modules/next/dist/docs/` (AGENTS.md).

## 3. Settle the design

Settle every conflict and gap before writing code; open questions found later cost review rounds.

- Read the code the task names and its neighbours, plus how earlier tasks solved similar things (`git log --oneline`, their tests).
- Decide in line with `plan.md`. Reuse existing modules; put framework-free logic in `lib/`, operator commands in `scripts/`.
- List the conflicts (spec, plan, tasks and code disagree) and gaps (the task needs a behaviour no doc decides). For failure handling, list each point where the work can stop or fail, what it leaves behind, and the intended outcome; mark what is left to the operator by hand.
- Settle each one where it belongs:
  - **`spec.md`**: propose the smallest edit and get the user's confirmation (`AskUserQuestion`) before writing it.
  - **`plan.md`, `tasks.md`**: edit only to fix a mistake, or to follow a confirmed spec change.
  - **Anything else**: add it to `docs/<version>/decisions.md` (create it if missing), one line each: `- **D<n>** (T<id>) <decision>. Why: <reason>.`
- Keep each edit minimal and in the style and length of the doc it changes.
- Have the engineer (`doudou`) and the QA engineer (`qiqi`) review the doc edits before implementing (`SendMessage`, given the edits and the docs they touch): are they consistent with spec, plan and tasks, minimal, in the doc's style, buildable and testable? Revise and send the revision back until both approve. Do the same for every later edit to `plan.md` or `tasks.md`.

## 4. Implement

- Match the house style: short comments that cite the spec, plan or task ID; tests beside the code (`*.test.ts`); browser checks in `e2e/`.
- Test-only behaviour sits behind `PLATO_TEST_HOOKS=1`. A new env var gets a `lib/env.ts` start-up check, a test in `lib/env.test.ts`, and a row in README's Environment table.
- Run `npx prettier --write` on changed files.

## 5. Verify every acceptance criterion

Each Verify/Check sentence needs evidence: a test, or a measured run you report.

| What changed | Run |
|---|---|
| Always | `npm run typecheck`, `npm run lint`, `npm test` |
| UI, routes, server | `npm run build`, then `npm run e2e` (or the affected specs first) |
| `lib/builder/` | `npm run builder:eval` |
| Content or its tooling | `npm run content:check` |
| `Dockerfile`, deployment | `docker build -t plato:ci .` and `scripts/docker-drill.sh plato:ci` |

On macOS, two `lib/env.test.ts` `/dev/shm` tests always fail; CI runs on Linux. Clean up any containers, networks and volumes you create.

Then mark the task `[x]` in `tasks.md` and update README only where operators need it. Keep docs terse.

## 6. Review-and-fix rounds

A round is exactly one `code-review` invocation without `--fix`, with its own `ReportFindings` call. Re-reading the diff yourself is never a round, even if it finds something.

- Give each invocation the settled decisions (`decisions.md`, and what step 3 put in spec and plan) as scope, so they are checked, not reopened.
- A finding that a settled decision doesn't cover is a new gap: settle it as in step 3 before fixing it, rather than patching around it.
- Before the next round, self-review the fixes: re-read their diff, check each fixes the cause rather than the one scenario, fits the decisions, and has a test. A second fix to the same logic means rethinking that logic.

- Add each round to the task list as its own item: "Review round 1", "Review round 2", ….
- After the fixes, rerun the checks from step 5 that the fixes touch.
- A round with `important` findings: fix every one (and its nits if you choose), then run another round.
- A round with 0 `important` ends the reviews: don't fix its nits or run another round. List them in the PR body as skipped.
- Note each round's counts, and skipped findings with why, for the PR body.

## 7. Commit and open the PR

- Commit message: one imperative sentence ending in the task ID, as in `Check in-app builds' display in headless Chromium (T009)`, then a short body and the attribution lines.
- `git push -u origin <branch>`, then `gh pr create --base main` with a body that has **Changes**, **Verification** (with measured numbers), **Review** (one line per round, such as `R1: 2 important, 2 nit — all fixed`, `R2: 0 important, 3 nit — 2 fixed, 1 skipped (why)`) and any known gaps.
- Call `mcp__ccd_pr__get_status`; if it doesn't show the PR, call `mcp__ccd_pr__bind_pr`.
- Turn on Auto-fix: `mcp__ccd_pr__set_monitor` with `auto_fix: true`, `address_comments: true` and the PR URL.

## 8. Watch CI until green

Wait on events, never on a polling loop:

1. Run in the background: `gh event listen --resource <PR URL> --event com.github.pull_request.check_suite.status.changed.v1,com.github.pull_request.state.changed.v1 --timeout 60m`.
2. Once it reports attaching, and again each time it exits, run `gh pr checks <number>` once.
   - All checks pass and the PR is mergeable: go to step 9.
   - A check failed (or a `<ci-monitor-event>` arrives): read the failing logs (`gh run view --log-failed`), fix, run the matching local check, commit, push, then return to 1.
   - Still pending: return to 1.
3. If `gh event listen` fails (such as 403 "Event subscriptions are not enabled for this account"), rely on Auto-fix `<ci-monitor-event>` messages. If Auto-fix (`set_monitor`) was denied too, run `gh run watch <run id> --exit-status` in the background on the head commit's run (`gh run list --commit <sha>`), once per push, and act on its exit as in 2.

Review comments that arrive go through the same fix-commit-push path. Ask the user before acting on a comment that changes scope.

## 9. Hand off for merge

- Don't merge. `PushNotification`: one line, such as `T009 ready to merge: PR #51, CI green`.
- Close with `wrap_up`: the PR link, that it awaits the user's merge, and anything left open, such as skipped review findings or follow-ups.
- Once the PR is merged, clean up: remove the worktrees, temporary files and test containers, volumes and networks the task created, and delete its local and remote branches.
