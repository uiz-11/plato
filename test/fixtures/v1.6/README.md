# v1.6 data for the upgrade tests (v2 T010, D40)

A Plato data folder as v1.6 leaves it: `plato.db` (checkpointed, rollback journal, no WAL), `built/`, `course-sources/` and `builds/`. `MANIFEST.json` has each table's row count, the database's and each file's SHA-256, and the commit the data was made with. A test reads the manifest against the files, so a change turns it red. Tests copy this folder to a temporary one and never write here.

It holds the four kinds of course of SC-009, with made-up names (the repository is public: no real login, token or credential; the one `chatgpt_registration` row is the fake provider's `learner@example.com`, and no credentials file is kept):

- a finished course (`b-done`, `how-encryption-works`) with its lessons completed, an answer, a note, a draft, an attempt, a session and two reviews due;
- a part-built one (`b-half`, paused by the learner at Write, with a made-up source store in `course-sources/`);
- a paused build made by v1.6's own runner (the fixture builder), paused by the learner during Research, with its real workspace in `builds/<id>/` (gates and stages);
- the published catalog in `built/`.

Every course table of the plan has at least one row.

## Made with

`make.spec.ts.txt` is a throwaway Playwright spec. Copy it as `e2e/zz-make.spec.ts` into a checkout of the last v1.6 commit on `main` before the v2 tables, `5a81069` (v1.6 has no tag yet; its last migration is `0011_v1_5_retire_operator`), run `npm ci && npm run build`, then `E2E_PORT=3270 QA_OUT=/tmp/made PLATO_E2E_DB_PATH=/tmp/x/plato.db PLATO_E2E_EMPTY_DB_PATH=/tmp/x/empty.db npx playwright test e2e/zz-make.spec.ts --project=desktop` (the folder `/tmp/x` must exist, with a database in it made by any e2e run). It seeds the finished and part-built courses with `e2e/seed.ts`, asks the app for a course through the page with the fake provider and the fixture builder, pauses it, and exports the database (`VACUUM INTO`) and folders to `QA_OUT`. Copy `QA_OUT`'s `plato.db`, `built`, `course-sources` and `builds` here (not `credentials`), then run `node test/fixtures/v1.6/make-manifest.mjs <commit>`.

Make it again if v1.6's release changes what the database or the fixture builder produces.
