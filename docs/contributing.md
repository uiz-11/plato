# Contributing

How Plato takes a task to a pull request.

## Tasks

- Tasks live in `docs/<version>/tasks.md` (`v1`, `v1.1`, …). A task's **Verify/Check** sentences are its acceptance criteria, and the **Dependencies** table in the same file lists its prerequisites.
- A task cites FR numbers in `spec.md`, sections of `plan.md`, `research.md`, `wireframes/` for UI, and `decisions.md` where the folder has one.
- Earlier tasks leave hooks for later ones, so grep for the ID (`grep -rn "T009"`).
- Before writing any Next.js code, read the relevant guide in `node_modules/next/dist/docs/` (see `AGENTS.md`).

## Doc edits

- **`spec.md`**: propose the smallest edit and get the maintainer's confirmation before writing it.
- **`plan.md`, `tasks.md`**: edit only to fix a mistake, or to follow a confirmed spec change.
- **Anything else**: add it to `docs/<version>/decisions.md` (create it if missing), one line each: `- **D<n>** (T<id>) <decision>. Why: <reason>.`
- Edits to `spec.md`, `plan.md` and `tasks.md` are reviewed and merged as [Commits and pull requests](#commits-and-pull-requests) says, before the task they change is implemented.
- The decisions a task needs are reviewed by the engineer who implements it and QA, until both approve, before its code is written; they can land in the task's PR.

## Code

- Put framework-free logic in `lib/` and operator commands in `scripts/`.
- Keep comments short and cite the spec, plan or task ID. Put tests beside the code (`*.test.ts`) and browser checks in `e2e/`.
- Test-only behaviour sits behind `PLATO_TEST_HOOKS=1`. A new env var gets a `lib/env.ts` start-up check, a test in `lib/env.test.ts`, and a row in the README's [Environment](../README.md#environment) table.
- Run `npx prettier --write` on changed files.

## Checks

| What changed | Run |
|---|---|
| Always | `npm run typecheck`, `npm run lint`, `npm test` |
| UI, routes, server | `npm run build`, then `npm run e2e` (or the affected specs first) |
| `lib/builder/` | `npm run builder:eval` |
| Content or its tooling | `npm run content:check` |
| `Dockerfile`, deployment | `docker build -t plato:ci .` and `scripts/docker-drill.sh plato:ci` |

On macOS, two `lib/env.test.ts` `/dev/shm` tests always fail; CI runs on Linux. A real build spends the learner's plan usage: use `npm run build:report` to record it, and run it once.

## Commits and pull requests

- Commit message: one imperative sentence ending in the task ID, as in `Check in-app builds' display in headless Chromium (T009)`, then a short body.
- Open the PR against `main`. A code PR needs approvals from two teammates besides the author (the maintainer does not review code) and green CI; then the author merges it. A PR that changes code and docs is a code PR. A push after an approval dismisses it, so push everything before asking for reviews. A review either approves with no comment, or comments without approving; comments name `important` problems only, not nits. After a fix, the reviewer's approval confirms it.
- A docs PR needs green CI and these approvals:
  - **Spec or wireframes**: every teammate approves, then the maintainer merges it.
  - **Plan or tasks**: every teammate approves, then the tech lead merges it. If the PR also changes the spec or the wireframes, the maintainer merges it.
  - **Any other docs**, such as decisions, a trial record or a release check: the two teammates it concerns most approve, then the author merges it.
  - An edit of one or two lines that changes no rule needs only the two teammates it concerns most. Who merges it stays the same.
- The PR description follows the format below.

## Pull request description

Use these sections, in this order. Write *None* in a section with nothing to say.

1. **Summary**: one or two sentences on what the PR changes, and the task or issue (`T015`, `Fixes #28`). Put any condition on merging here.
2. **Changes**: one line per change, as the learner or operator sees it, not how the code does it.
3. **Acceptance**: each Verify/Check sentence of the task, or each requested behaviour of the issue, marked ✅ or ❌ with its evidence: the test or check, and measured numbers. For ❌, say why and what comes next.
4. **Checks**: one line per command run (`typecheck`, `lint`, `test`, `build`, `e2e`, `builder:eval`, `content:check`, as relevant), with pass and fail counts. Name the failures that are expected, such as the macOS `/dev/shm` tests.
5. **Review**: the budget set before the first round (rounds, effort), one line per round with its `important` and nit counts and what was fixed. Leave out teammates' and the maintainer's reviews: GitHub shows them.
6. **Known gaps and risks**: what is left unfixed or slips through, the effect on deployed hosts and data (migrations, upgrade steps), and how to roll back.

Numbers come from runs, not expectations. Summary and Changes must read clearly to someone who does not read the code. Repository paths are fine; never write paths outside the repository or people's names.
