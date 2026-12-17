# v1.6 data for the upgrade tests (v2 T010, D40)

A Plato data folder as v1.6 leaves it: `plato.db` (checkpointed, rollback journal, no WAL), `built/`, `course-sources/` and `builds/`. `MANIFEST.json` has each table's row count, the database's and each file's SHA-256, and the commit the data was made with. A test reads the manifest against the files, so a change turns it red. Tests copy this folder to a temporary one and never write here.

It holds the four kinds of course of SC-009, with made-up names (the repository is public: no login, token or credential, and `chatgpt_registration` is empty):

- a finished course (`b-done`, `how-encryption-works`) with its lessons completed, an answer, a note, a draft, an attempt, a session and two reviews due;
- a half-built one (`b-half`, queued, with a made-up source store in `course-sources/`);
- a paused build (`b-pause`, usage limit, with a step, activity lines and a file in `builds/`);
- the published catalog in `built/`.

Every course table of the plan has at least one row.

## Made with

`make.ts.txt` is the script. It runs inside a checkout of the last v1.6 commit on `main` before the v2 tables, `5a81069` (v1.6 has no tag yet; its last migration is `0011_v1_5_retire_operator`): the database is migrated by that commit's `migrate()`, the rows are written by its `e2e/seed.ts`, and the folders are copied from its `e2e/fixtures/content`. Run it with `FIX_DIR=/tmp/x npx tsx --conditions=react-server make.ts` from the checkout (copy it there as `make-v16.ts`), then copy `$FIX_DIR/data/*` here and run `node test/fixtures/v1.6/make-manifest.mjs <commit>`.

Make it again if v1.6's release changes what the database or the fixture builder produces.
