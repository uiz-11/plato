# Contributing

How Plato takes a task to a pull request.

## Tasks

- Tasks live on the team's intranet and have IDs such as `AG-16`. The task's acceptance criteria are the ones to meet, and the pictures attached to it show how a screen looks.
- Technical decisions, progress and questions go in the task's comments.
- IDs in older code comments, such as `T009`, `D154` or `FR-012`, belong to the version folders that `docs/` had up to commit `cd55fdf0`; list them with `git show cd55fdf0:docs/`.
- Before writing any Next.js code, read the relevant guide in `node_modules/next/dist/docs/` (see `AGENTS.md`).

## Code

- Put framework-free logic in `lib/` and operator commands in `scripts/`.
- Keep comments short and cite the task ID. Put tests beside the code (`*.test.ts`) and browser checks in `e2e/`.
- Test-only behaviour sits behind `PLATO_TEST_HOOKS=1`. A new env var gets a `lib/env.ts` start-up check, a test in `lib/env.test.ts`, and a row in the README's [Environment](../README.md#environment) table.
- Run `npx prettier --write` on changed files.

## Checks

| What changed | Run |
|---|---|
| Always | `npm run typecheck`, `npm run lint`, `npm test` |
| UI, routes, server | `npm run build`, then `npm run e2e` (or the affected specs first) |

A real tutor call spends the learner's plan usage: run it once.

## Commits and pull requests

- Commit message: one imperative sentence ending in the task ID, as in `Refuse PLATO_TUTOR_SILENCE_MS outside test hooks (AG-16)`, then a short body.
- Open the PR against `main`. It needs two approvals from teammates and green CI; then the author merges it. The maintainer does not review code.
  - **Code**: any two teammates besides the author, whatever the size. A PR that changes code and docs is a code PR.
  - **Docs only**: the two teammates it concerns most.
- A push after an approval dismisses it, so push everything before asking for reviews.
- A review either approves with no comment, or comments without approving; comments name `important` problems only, not nits. After a fix, the reviewer's approval confirms it.
- The PR description follows the format below.

## Pull request description

Use these sections, in this order. Write *None* in a section with nothing to say.

1. **Summary**: one or two sentences on what the PR changes, and the intranet task (`AG-16`), with the GitHub issue if there is one (`Fixes #28`). Put any condition on merging here.
2. **Changes**: one line per change, as the learner or operator sees it, not how the code does it.
3. **Acceptance**: each acceptance criterion of the task, marked ✅ or ❌ with its evidence: the test or check, and measured numbers. For ❌, say why and what comes next.
4. **Checks**: one line per command run (`typecheck`, `lint`, `test`, `build`, `e2e`, as relevant), with pass and fail counts. Name the failures that are expected, such as the macOS `/dev/shm` tests.
5. **Review**: the budget set before the first round (rounds, effort), one line per round with its `important` and nit counts and what was fixed. Leave out teammates' and the maintainer's reviews: GitHub shows them.
6. **Known gaps and risks**: what is left unfixed or slips through, the effect on deployed hosts and data (migrations, upgrade steps), and how to roll back.

Numbers come from runs, not expectations. Summary and Changes must read clearly to someone who does not read the code. Repository paths are fine; never write paths outside the repository or people's names.
