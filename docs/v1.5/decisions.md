# Decisions: Plato v1.5

Decisions made while doing the tasks, one line each. Spec changes go to the maintainer first; plan and task edits only fix mistakes.

- **D1** (T001) `connectOperator` and its helper `authorizeOnce` move from `scripts/lib/operator.ts` into `scripts/lib/connect.ts`, as `signInHere` and a private `authorizeOnce`, with their tests from `operator.test.ts` moved into `connect.test.ts`; the comment says it signs the learner in on this computer. Why: `chatgpt:connect` is their only caller once `course:build` goes, and the new name keeps `git grep -i operator` clean (tasks T001).
- **D2** (T001) `formatPublished` and `formatNotBuilt` move from `scripts/lib/manifest.ts` into `scripts/lib/content-check.test.ts` as local helpers. Why: once `course:publish` and `course:not-built` go, that test is their only user; `content:check` itself only reads the two manifests, which stay for the deployed root's fixtures.
