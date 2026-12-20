# Plato

A personal learning app for one learner. Courses come from two places: the deployed content root, `content/`, which ships with the server, and the app, which builds the ones the learner requests with the learner's ChatGPT plan. Progress is kept in one SQLite file. The v1 documentation covers the [product specification](docs/v1/spec.md), [implementation plan and publishing workflow](docs/v1/plan.md), and [task checklist](docs/v1/tasks.md). The v1.1 documentation, for in-app builds, covers the [specification](docs/v1.1/spec.md), [plan](docs/v1.1/plan.md), [provider research](docs/v1.1/research.md) and [tasks](docs/v1.1/tasks.md). To run it, see [Deployment](docs/deployment.md).

## Development

Node 24 (see `.nvmrc`).

```bash
npm ci
npm run dev                # http://localhost:3000, database at ./plato.db
npm run dev:fixtures       # the same, with the e2e fixture courses
```

With neither `PLATO_PASSCODE` nor `PLATO_COOKIE_SECRET` set, development has no passcode gate; setting one requires the other. In-app builds check each course in headless Chromium: outside the image, install it once with `npx playwright install chromium`.

| Command | What it does |
|---|---|
| `npm run lint`, `npm run typecheck`, `npm test` | ESLint, TypeScript, Vitest |
| `npm run build` | The standalone server in `.next/standalone/` |
| `npm run e2e` | Playwright against the built standalone server (build first) |
| `npm run content:check` | The content checks CI runs (§5.6, §11.4) |
| `npm run db:backup`, `npm run db:restore` | See [Backups](#backups) |
| `npm run build:report -- <build-id> [--db <path>]` | A build's model, timings, retries and token usage, as Markdown. Reads `PLATO_DB_PATH` |
| `npm run chatgpt:connect -- <server>` | See [Connect ChatGPT](docs/deployment.md#8-connect-chatgpt) |

### The phone app

`ios/` holds the iPhone app: Plato's pages in a web view, with its own "Can't reach Plato" page. It needs a Mac with Xcode 27.2 and its iOS 27.2 Simulator.

| Command | What it does |
|---|---|
| `ios/test.sh` | The UI tests on the Simulator, against a fake Plato. Takes `xcodebuild` arguments, such as `-only-testing:PlatoUITests/SourcesTests` |
| `ios/copy-host-test.sh` | A build without a usable address fails and says why |
| `ios/check-release.sh` | Nothing made for the tests is in a Release build |
| `ios/upload.sh <build number>` | Builds the app, signs it and uploads it to TestFlight. `--no-upload` stops before that. Someone new in the test group first accepts the invitation sent by email; TestFlight shows the app only after that |
| `ios/upload-test.sh` | The upload stops when something is missing or wrong. Sends nothing |

The address the app opens is one line in `ios/plato-host.txt`, which git ignores: the computer's private-network name. `ios/test.sh` and `ios/check-release.sh` write a placeholder when the file is missing; a build from Xcode fails without it.

To take a task to a pull request, see [Contributing](docs/contributing.md).

## Environment

| Variable | Required | Purpose |
|---|---|---|
| `PLATO_DB_PATH` | production (absolute) | The SQLite file. The image sets `/data/plato.db`. Development defaults to `plato.db`. |
| `PLATO_PASSCODE` (≥ 20 characters), `PLATO_COOKIE_SECRET` | production | The passcode gate; the passcode is also accepted as a bearer token |
| `PLATO_TIME_ZONE` | no (default `UTC`) | The learner's IANA time zone. A day starts at 04:00 local time. |
| `PLATO_CONTENT_DIR` | no (default `<app root>/content`) | The content root |
| `PLATO_BUILT_DIR` | no (default `built/` beside `PLATO_DB_PATH`; absolute in production) | Where the app publishes the courses it builds. Keep it on the database's volume. |
| `PLATO_CREDENTIALS_DIR` | no (default `credentials/` beside `PLATO_DB_PATH`; absolute in production) | ChatGPT credential files, one per saved account, readable only by the server's user. Backups never include them. |
| `PLATO_BACKUP_CHECK_MS` | tests only | With the service and `PLATO_TEST_HOOKS=1`, how often it looks for a day without a backup, in ms (default 600000). Refused without test hooks. |
| `PLATO_SERVICE` | no (`1` or unset) | Set only by the always-on service on the maintainer's own computer. Needs `HOSTNAME=127.0.0.1`, and turns off the warnings about mounted volumes. |
| `PLATO_CHROMIUM_PATH` | no (the image sets it) | The browser the display check of in-app builds runs. Defaults to Playwright's Chromium. |
| `PLATO_TEST_HOOKS` | tests only | Never set it on a deployed instance |
| `PLATO_BUILDER_FIXTURE` | tests only | Builds every request from this e2e fixture course in place of ChatGPT. Refused at start-up without `PLATO_TEST_HOOKS=1`. |
| `PLATO_BUILDER_CALL_LOG` | tests only | With the fixture builder, appends `<release> <build id> <task>` to this file at each model call, the release being the folder the server runs in. |
| `PLATO_TUTOR_SILENCE_MS` | tests only | With `PLATO_TEST_HOOKS=1`, how long a tutor call may send nothing before it counts as failed, in ms (default 90000). Refused at start-up without test hooks or if it is not a whole number. |
| `PLATO_CHATGPT_FAKE_URL` | tests only | Points ChatGPT sign-in and Responses at the fake provider. Must be an `http://127.0.0.1` or `http://localhost` address; ignored, and refused at start-up, otherwise or without `PLATO_TEST_HOOKS=1`. |

The server checks the environment at start-up. If something is wrong, it lists every problem and exits with status 1 instead of serving requests. In production it also warns if the database's directory is not a mounted volume, because the data would be lost when the container is replaced.

Only one server can use a database. It holds a lock, `plato.lock` beside `plato.db`, until it exits; a second server on the same database says so and exits with status 1, having changed nothing. Leave the file in place: the lock ends with the process, even when it is killed. `db:backup` and `db:restore` do not need it.

After a staged restore, the server upgrades what v1.6 left (see _Upgrading from v1.6 to v2_ below), applies the migrations and starts the tutor's worker. The worker looks once a minute: it marks calls left running by a dead process as failed, ends lessons that were left, writes the notes and prepares the next lessons.

## Always-on service on a Mac

Plato can run from a LaunchAgent on the learner's own Mac. Everything is in `~/Library/Application Support/Plato/` (`PLATO_MAC_HOME` for the scripts), apart from the plist: `data/` (the database, built courses, sources, credentials, backups), `env`, `releases/<commit>/`, `current`, `before-upgrade/`, `run.sh` and `plato.log`. The service listens on `127.0.0.1` only. The scripts also read `PLATO_MAC_LABEL` (default `local.plato.service`) and `PLATO_MAC_PORT` (default 3000); a test sets all three.

- **Install**, from a clean checkout, after `npm ci` (a checkout that was only pulled has an old `node_modules`): `bash scripts/mac/service.sh install`. It builds Plato, copies it to `releases/<commit>/`, downloads the matching Chromium, writes the plist and starts the service. It writes `env` (mode 600) only if there is none. With none, it asks for the passcode before it builds or writes anything: in a terminal it asks twice and shows nothing as it is typed; without a terminal it takes a `PLATO_PASSCODE=` line (and optionally `PLATO_COOKIE_SECRET=`) from its standard input. It refuses a passcode under 20 characters, or none, and never makes one up. The cookie secret is made up, and the time zone comes from `PLATO_TIME_ZONE` or the Mac's own. Nothing secret is in the plist or the log.
- **Stop, start, status**: `service.sh stop` returns when the old process has really exited; `service.sh start`; `service.sh status`. `service.sh uninstall` stops it and removes the plist, and keeps the folder.
- **Upgrade**: in a clean checkout of the commit to release, after `npm ci`, `npm run mac:upgrade`. The new release starts at the worker's next look, once no call, no work after a lesson and no backup is running and no page has said in the last 40 seconds that the learner is there; that is within 2 minutes of the end of whatever held it. A checkout with uncommitted changes is refused. If copying fails, run it again.
- **Upgrading from v1.6 to v2.** Run the upgrade above from a checkout of the v2 release. The first start of v2 on v1.6 data does four things before Plato answers, and removes nothing unless a complete copy holds it: it copies the database and the folders `built/`, `course-sources/` and `builds/` into `data/backups/before-v2-<time>/` and checks the copy; it applies the migrations; it drops the tables of the courses in one transaction; and it removes the three folders. A start that is killed finishes what is left at the next start. If the copy fails (a full disk, say), Plato logs why and exits, having changed nothing: free the space and start it again, or go back as below. The learner's passcode, light or dark choice and ChatGPT connection are as before, and no page shows a course any more. The copy is kept 30 learning days.

  Whoever runs the upgrade checks afterwards that it worked, from the Plato folder, and tells the learner if it did not. The release that `current` names is the new one, Plato answers, the copy is whole, and ChatGPT is still connected (Settings shows **Connected**):

  <!-- upgrade-check:begin -->
  ```sh
  readlink current
  C="$(ls -d data/backups/before-v2-????????-?????? | sort | tail -1)" &&
    for f in plato.db built course-sources builds release.txt; do
      [ -e "$C/$f" ] || echo "the copy has no $f"
    done
  curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/unlock
  ```
  <!-- upgrade-check:end -->

  The first line prints the release, the loop prints nothing, and the last prints `200`. With any other result, go back with one of the two ways below, and do not start the new release again before the cause is known. A server install (Docker) has no launcher: see [docs/deployment.md](docs/deployment.md#upgrades).

- **Going back** after an upgrade, which stops the service, to the data and the release as they were before it. What was learned since stays in the renamed folder and is not merged. From the Plato folder:

  ```sh
  [ -d before-upgrade ] && [ -f previous ] &&
    bash <checkout>/scripts/mac/service.sh stop &&
    A="after-upgrade-$(date +%Y%m%d-%H%M%S)" &&
    mv data "$A" &&
    mv before-upgrade data &&
    (for d in credentials backups; do
      if [ -e "$A/$d" ]; then mv "$A/$d" data/ || exit 1; fi
    done) &&
    ln -sfn "releases/$(cat previous)" current &&
    bash <checkout>/scripts/mac/service.sh start
  ```

  Each step runs only if the one before it worked. With no `before-upgrade/` or no `previous` (say the steps were pasted twice), nothing is touched. If a step fails, stop there and look at the folder before anything else.

  Whole folders change places, so a `plato.db-wal` of the newer database never lands beside the older one. `before-upgrade/` has no credentials and no backups: the current ones stay valid.

- **Going back to v1.6 from the copy v2's first start made.** v2 makes `data/backups/before-v2-<time>/` (the database, `built/`, `course-sources/` and `builds/` as v1.6 left them, and `release.txt` with the v1.6 release's name) before it removes the courses, and keeps it 30 learning days. Use it when `before-upgrade/` is gone, or has already been replaced. The newer data stays in the renamed folder and is not merged. From the Plato folder, with `<checkout>` as above:

  <!-- going-back-v2:begin -->
  ```sh
  C="$(ls -d data/backups/before-v2-????????-?????? 2>/dev/null | sort | tail -1)" &&
    [ -n "$C" ] && [ -f "$C/plato.db" ] && [ -f "$C/release.txt" ] &&
    R="$(cat "$C/release.txt")" && [ -d "releases/$R" ] &&
    A="after-upgrade-$(date +%Y%m%d-%H%M%S)" && [ ! -e "$A" ] &&
    bash <checkout>/scripts/mac/service.sh stop &&
    S="$PWD/$A/backups/$(basename "$C")" &&
    mv data "$A" &&
    mkdir data &&
    (for f in plato.db built course-sources builds; do
      if [ -e "$S/$f" ]; then cp -R "$S/$f" data/ || exit 1; fi
    done) &&
    (for d in credentials backups; do
      if [ -e "$A/$d" ]; then mv "$A/$d" data/ || exit 1; fi
    done) &&
    ln -sfn "releases/$R" current &&
    bash <checkout>/scripts/mac/service.sh start
  ```
  <!-- going-back-v2:end -->

  Each step runs only if the one before it worked. With no `before-v2-` copy, a copy with no `release.txt` (made from a restored backup, which names no release) or a release folder that is gone, nothing is touched: go back by hand, or restore a backup. If a step fails, stop there and look at the folder before anything else. The copy was made from the database before v2's migrations, so only a release that reads the same data (v1.6) can open it.

- **Backups.** The service backs itself up once a learning day (04:00 to 04:00 in `PLATO_TIME_ZONE`), at start-up and then every 10 minutes it looks for a day without one, into `data/backups/plato-<timestamp>/`, the same as `npm run db:backup`, and keeps 30 learning days; other names in `backups/` stay. The server keeps answering while a backup is made. A backup that fails is logged in `plato.log` and tried again the next day, or when the service restarts. A backup is complete only when its folder has no `.tmp` ending. To restore one on the Mac (ChatGPT then shows _Not connected_, as after any restore), from the Plato folder:

  ```sh
  bash <checkout>/scripts/mac/service.sh stop &&
    PLATO_DB_PATH="$PWD/data/plato.db" node current/scripts/db-restore.ts data/backups/plato-<timestamp> &&
    bash <checkout>/scripts/mac/service.sh start
  ```

  Starting applies it, as [Restore](#restore) says. The upgrade copy `before-upgrade/` is not a backup: it belongs to the previous release, is replaced at each upgrade, and is for going back.

## Deployment

Plato runs as **one** Docker container with its data on a persistent volume. Follow [docs/deployment.md](docs/deployment.md) to deploy it on your own computer or on a server: requirements, the secrets, building and starting the container, checking that it started, HTTPS, connecting ChatGPT, and upgrades.

## Backups

Use either or both:

1. **Host snapshots** of the disk or volume behind `plato-data`, if your host or file system takes them.
2. **Backups** from `npm run db:backup`. Each is a folder with a consistent copy of the database, `plato.db`, the courses the app built, `built/`, and the kept sources of unfinished courses, `course-sources/`. It leaves out ChatGPT credentials and unfinished builds, so a restored server shows *Not connected*, and those requests as they were before the unfinished build, as after a cancel. It is safe while the server runs. Schedule it on the host, for example daily with cron:

   ```bash
   0 3 * * * docker exec plato npm run db:backup
   ```

   Each run writes `/data/backups/plato-<timestamp>/` on the volume. Delete old ones, for example after 30 days:

   ```bash
   30 3 * * * docker exec plato find /data/backups -mindepth 1 -maxdepth 1 -name 'plato-*' -mtime +30 -exec rm -rf {} +
   ```

   Copy backups off the server too:

   ```bash
   docker cp plato:/data/backups/. ./plato-backups/
   ```

Never copy `plato.db` by itself: recent writes may still be in `plato.db-wal`, and a copy of the main file alone leaves them out.

Locally, `npm run db:backup` writes `backups/plato-<timestamp>/` beside the database, or to the folder you pass after `--`.

## Restore

### From a backup

`db:restore` checks the backup and stages it: the database as `<PLATO_DB_PATH>.restore`, the built courses as `<PLATO_BUILT_DIR>.restore` and the kept sources as `course-sources.restore` beside the database. It refuses a backup made by a newer version of Plato than the one that is running. The server swaps them in at its next start, before it builds anything. It folds the current database's WAL into the main file and moves it aside as `plato.db.pre-restore-<timestamp>`, the current courses as `built.pre-restore-<timestamp>` and the current kept sources as `course-sources.pre-restore-<timestamp>`, so you can undo the restore. Then it applies any newer migrations to the restored database. The live files are never replaced while the server has them open. A v1 backup, a lone `.db` file, restores the database and keeps the current built courses and sources.

Restart within an hour of staging. An older staged restore is not applied: the server renames it to `….restore-expired-<timestamp>` and logs a warning, so a forgotten restore can't roll the data back at some later restart. To cancel a staged restore, delete `plato.db.restore`, `built.restore` and `course-sources.restore`. A restore also works over a corrupt database: if the current file cannot be checkpointed, it is moved aside as it is, with its `-wal` and `-shm` files. If the staged restore turns out not to be one this version can read, the server renames it to `….restore-rejected-<timestamp>`, logs why, and starts with the current data.

On the server, copy the backup onto the volume, stage it, and restart. This works on a fresh volume too, once the new container has started:

```bash
docker cp ./plato-backups/plato-2026-11-25T10-00-00-000Z plato:/data/
```

```bash
docker exec plato npm run db:restore -- /data/plato-2026-11-25T10-00-00-000Z
```

```bash
docker restart plato
```

`docker logs plato` shows `Restored the database from /data/plato.db.restore` at start-up, with the number of built courses. Then [connect ChatGPT](docs/deployment.md#8-connect-chatgpt) again. To undo, stage the `pre-restore` database the same way. If the restore also moved courses aside as `built.pre-restore-<timestamp>`, or sources as `course-sources.pre-restore-<timestamp>`, move them back to be staged with it. Then restart:

```bash
docker exec plato npm run db:restore -- /data/plato.db.pre-restore-<timestamp>
```

```bash
docker exec plato mv /data/built.pre-restore-<timestamp> /data/built.restore
```

```bash
docker exec plato mv /data/course-sources.pre-restore-<timestamp> /data/course-sources.restore
```

```bash
docker restart plato
```

When you are sure, delete the `pre-restore` files and folders.

Locally, run `npm run db:restore -- <backup>` with the server stopped or running, then restart it.

### From a host snapshot

Stop the container with `docker stop plato`, restore the snapshot with your host's tools, then `docker start plato`. Unlock the app and check that the data is there.

### Restore drill

`scripts/docker-drill.sh` runs the steps above in CI against the image: data survives a restart and a new container on the same volume, a scheduled-style backup, copied off and back, restores with `db:restore` and a restart, the server's end of `chatgpt:connect` connects the app, and a backup restored onto a fresh volume keeps the built courses without credentials or unfinished builds. Run it locally after `docker build -t plato:ci .`. Do a real drill on your server at least once, and again after any change to this procedure.
