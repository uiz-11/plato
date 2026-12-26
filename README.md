# Plato

A personal teacher for one learner. The learner says what they want to learn, and each subject is one chat with the teacher. The teacher is a Claude Code agent on the same Mac, and it uses the learner's Claude sign-in. The chats are kept in one SQLite file. What the teacher remembers is outside Plato, in the agent's own folder. The v3 documentation covers the [specification](docs/v3/spec.md), [wireframes](docs/v3/wireframes/index.html), [plan](docs/v3/plan.md), [decisions](docs/v3/decisions.md) and [tasks](docs/v3/tasks.md); earlier versions are under `docs/`. To run it, see [Deployment](docs/deployment.md).

## Development

Node 24 (see `.nvmrc`).

```bash
npm ci
npm run dev                # http://localhost:3000, database at ./plato.db
```

With neither `PLATO_PASSCODE` nor `PLATO_COOKIE_SECRET` set, development has no passcode gate; setting one requires the other.

| Command                                         | What it does                                                 |
| ----------------------------------------------- | ------------------------------------------------------------ |
| `npm run lint`, `npm run typecheck`, `npm test` | ESLint, TypeScript, Vitest                                   |
| `npm run build`                                 | The standalone server in `.next/standalone/`                 |
| `npm run e2e`                                   | Playwright against the built standalone server (build first) |
| `npm run db:backup`, `npm run db:restore`       | See [Backups](#backups)                                      |

### The phone app

`ios/` holds the iPhone app: Plato's pages in a web view, with its own "Can't reach Plato" page. It needs a Mac with Xcode 27.2 and its iOS 27.2 Simulator.

| Command                        | What it does                                                                                                                                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ios/test.sh`                  | The UI tests on the Simulator, against a fake Plato. Takes `xcodebuild` arguments, such as `-only-testing:PlatoUITests/SourcesTests`                                                                       |
| `ios/copy-host-test.sh`        | A build without a usable address fails and says why                                                                                                                                                        |
| `ios/check-release.sh`         | Nothing made for the tests is in a Release build                                                                                                                                                           |
| `ios/upload.sh <build number>` | Builds the app, signs it and uploads it to TestFlight. `--no-upload` stops before that. Someone new in the test group first accepts the invitation sent by email; TestFlight shows the app only after that |
| `ios/upload-test.sh`           | The upload stops when something is missing or wrong. Sends nothing                                                                                                                                         |

The address the app opens is one line in `ios/plato-host.txt`, which git ignores: the computer's private-network name. `ios/test.sh` and `ios/check-release.sh` write a placeholder when the file is missing; a build from Xcode fails without it.

To take a task to a pull request, see [Contributing](docs/contributing.md).

## Environment

| Variable                                                  | Required                                                                   | Purpose                                                                                                                                                                                                                                      |
| --------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLATO_DB_PATH`                                           | production (absolute)                                                      | The SQLite file. The Mac service sets `data/plato.db` in its folder. Development defaults to `plato.db`.                                                                                                                                     |
| `PLATO_PASSCODE` (≥ 20 characters), `PLATO_COOKIE_SECRET` | production                                                                 | The passcode gate; the passcode is also accepted as a bearer token                                                                                                                                                                           |
| `PLATO_TIME_ZONE`                                         | no (default `UTC`)                                                         | The learner's IANA time zone. A day starts at 04:00 local time.                                                                                                                                                                              |
| `PLATO_BUILT_DIR`                                         | no (default `built/` beside `PLATO_DB_PATH`; absolute in production)       | Where v1.6 kept the courses it built. v2 builds none; backups and the upgrade from v1.6 read it. Keep it on the same disk as the database.                                                                                                   |
| `PLATO_CREDENTIALS_DIR`                                   | no (default `credentials/` beside `PLATO_DB_PATH`; absolute in production) | Where v2 kept the ChatGPT sign-in. v3 only deletes the sign-in files in it, and the folder if nothing else is there. Backups never include it.                                                                                               |
| `PLATO_BACKUP_CHECK_MS`                                   | tests only                                                                 | With the service and `PLATO_TEST_HOOKS=1`, how often it looks for a day without a backup, in ms (default 600000). Refused without test hooks.                                                                                                |
| `PLATO_SERVICE`                                           | no (`1` or unset)                                                          | Set only by the always-on service on the maintainer's own computer. Needs `HOSTNAME=127.0.0.1`.                                                                                                                                              |
| `PLATO_TEST_HOOKS`                                        | tests only                                                                 | Never set it on a deployed instance                                                                                                                                                                                                          |
| `PLATO_TEACHER`                                           | no                                                                         | The name of the Claude Code agent that teaches (`~/.claude/agents/<name>.md`). Small letters, digits, `_` and `-`. Without it a message gets no answer. See **The teacher** under [Always-on service on a Mac](#always-on-service-on-a-mac). |
| `PLATO_CLAUDE`                                            | no (default `/opt/homebrew/bin/claude`)                                    | The full path of the `claude` program.                                                                                                                                                                                                       |

The server checks the environment at start-up. If something is wrong, it lists every problem and exits with status 1 instead of serving requests.

Only one server can use a database. It holds a lock, `plato.lock` beside `plato.db`, until it exits; a second server on the same database says so and exits with status 1, having changed nothing. Leave the file in place: the lock ends with the process, even when it is killed. `db:backup` and `db:restore` do not need it.

At start-up, after a staged restore, the server upgrades what v1.6 left (see _Upgrading from v1.6 to v2_ below), applies the migrations and removes what v3 does not keep (see _Upgrading from v2 to v3_ below). If one of these fails, it does not start. Then the daily backup and the worker start. The worker looks once a minute and does two things: it marks answers left running by a dead process as failed, and it hands over a staged upgrade.

## Always-on service on a Mac

Plato can run from a LaunchAgent on the learner's own Mac. Everything is in `~/Library/Application Support/Plato/` (`PLATO_MAC_HOME` for the scripts), apart from the plist: `data/` (the database and the backups), `env`, `releases/<commit>/`, `current`, `before-upgrade/`, `run.sh` and `plato.log`. The service listens on `127.0.0.1` only. The scripts also read `PLATO_MAC_LABEL` (default `local.plato.service`) and `PLATO_MAC_PORT` (default 3000); a test sets all three. If Node is not at `/opt/homebrew/bin/node`, set `PLATO_NODE=<full path>` when you run `service.sh install`.

- **Install**, from a clean checkout, after `npm ci` (a checkout that was only pulled has an old `node_modules`): `bash scripts/mac/service.sh install`. It builds Plato, copies it to `releases/<commit>/`, writes the plist and starts the service. It writes `env` (mode 600) only if there is none. With none, it asks for the passcode before it builds or writes anything: in a terminal it asks twice and shows nothing as it is typed; without a terminal it takes a `PLATO_PASSCODE=` line (and optionally `PLATO_COOKIE_SECRET=`) from its standard input. It refuses a passcode under 20 characters, or none, and never makes one up. The cookie secret is made up, and the time zone comes from `PLATO_TIME_ZONE` or the Mac's own. Nothing secret is in the plist or the log.
- **The teacher.** v3 needs one Claude Code agent as the teacher. Claude Code must be installed on the Mac and signed in. Three things must be there, or a message gets "Your teacher couldn't reply":

  1. The agent's profile, `~/.claude/agents/<name>.md`, with a `model:` line in its header.
  2. The rules it teaches by, `~/.claude/agent-memory/<name>/classroom/lesson-rules.md`.
  3. The line `PLATO_TEACHER=<name>` in `env`, in the Plato folder. Then run `service.sh stop` and `service.sh start`, because `env` is read only at start-up.

  The two files are read again for each message, so a change to them needs no restart. If the `claude` program is not at `/opt/homebrew/bin/claude`, add `PLATO_CLAUDE=<full path>` to `env` too.

- **Stop, start, status**: `service.sh stop` returns when the old process has really exited; `service.sh start`; `service.sh status`. `service.sh uninstall` stops it and removes the plist, and keeps the folder.
- **Upgrade**: in a clean checkout of the commit to release, after `npm ci`, `npm run mac:upgrade`. The new release starts at the worker's next look, once no answer and no backup is running and no page has said in the last 5 minutes that the learner is there; that is within 2 minutes of the end of whatever held it. A checkout with uncommitted changes is refused. If copying fails, run it again.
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

  The first line prints the release, the loop prints nothing, and the last prints `200`. With any other result, go back with one of the two ways below, and do not start the new release again before the cause is known.

- **Upgrading from v2 to v3.** Set up the teacher first (above): `env` can have the line before the upgrade. Then run the upgrade above. v2 is still running at that moment, so v2's rule says when v3 starts: once no answer, no work after a lesson and no backup is running, and no lesson page has said in the last 40 seconds that the learner is there. The 5 minutes above are for later upgrades. The old subjects do not come along. Before the new release starts, the launcher copies the data to `before-upgrade/`. The first start of v3 then removes the subjects made before v3, with their lessons and notes, the two texts in Settings, and the ChatGPT sign-in with the account's name and email. A start that is killed finishes at the next start. The next upgrade replaces `before-upgrade/`, and the daily backups made before v3 go after 30 learning days. After that, only a copy that you keep somewhere else still has the old subjects. If v3 does not start, go back as below. `before-upgrade/` does not hold the ChatGPT sign-in. If v3 had already deleted it, every subject is back in v2, but ChatGPT must be connected again. Going back after v3 has been used is not supported.

- **Removing Plato in ChatGPT.** v3 does not use ChatGPT, but deleting the sign-in from the Mac does not end the permission at ChatGPT. To end it, open [ChatGPT's settings](https://chatgpt.com/settings) and remove Plato there. Do this only when v3 works: v2 needs the permission if you go back.

- **Going back** after an upgrade, which stops the service, to the data and the release as they were before it. What was learned since stays in the renamed folder and is not merged. First see that the new release was put in place: `readlink current` prints it, and `cat previous` prints the one before. If `current` is still the release from before the upgrade, its data was never touched, and `before-upgrade/` and `previous` are from an earlier upgrade: do not run the steps, since they would bring back that older data. To call off an upgrade that is still waiting, remove the links `next` and `ready`. From the Plato folder:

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

- **Backups.** The service backs itself up once a learning day (04:00 to 04:00 in `PLATO_TIME_ZONE`), at start-up and then every 10 minutes it looks for a day without one, into `data/backups/plato-<timestamp>/`, the same as `npm run db:backup`, and keeps 30 learning days; other names in `backups/` stay. The server keeps answering while a backup is made. A backup that fails is logged in `plato.log` and tried again the next day, or when the service restarts. A backup is complete only when its folder has no `.tmp` ending. To restore one, from the Plato folder:

  ```sh
  bash <checkout>/scripts/mac/service.sh stop &&
    PLATO_DB_PATH="$PWD/data/plato.db" node current/scripts/db-restore.ts data/backups/plato-<timestamp> &&
    bash <checkout>/scripts/mac/service.sh start
  ```

  Starting applies it, as [Restore](#restore) says. The upgrade copy `before-upgrade/` is not a backup: it belongs to the previous release, is replaced at each upgrade, and is for going back.

## Deployment

Plato runs on a Mac, as the always-on service above; v3 does not run in Docker. [docs/deployment.md](docs/deployment.md) has what else to know before installing it.

## Backups

The Mac service makes a backup every day (**Backups** under [Always-on service on a Mac](#always-on-service-on-a-mac)). To make one more, for example before an upgrade, from the Plato folder:

```sh
PLATO_DB_PATH="$PWD/data/plato.db" node current/scripts/db-backup.ts
```

It writes `data/backups/plato-<timestamp>/` and is safe while the service runs. The service deletes it after 30 learning days, like its own.

These backups are on the same disk as Plato. Copy them to another disk too:

```sh
cp -R data/backups/plato-<timestamp> "<folder on another disk>"
```

A backup is a folder with a consistent copy of the database, `plato.db`, and two folders from v1.6, `built/` and `course-sources/`. It has no sign-in files. Never copy `plato.db` by itself: recent writes may still be in `plato.db-wal`, and a copy of the main file alone leaves them out.

In a development checkout, `npm run db:backup` writes `backups/plato-<timestamp>/` beside the database, or to the folder you pass after `--`.

## Restore

The commands are under **Backups** in [Always-on service on a Mac](#always-on-service-on-a-mac). A backup on another disk works too: give its path in place of `data/backups/plato-<timestamp>`.

A backup made before v3 has no chats. The start that restores it removes its old subjects, as the upgrade to v3 did. The backup itself does not change.

`db-restore.ts` checks the backup and stages it: the database as `<PLATO_DB_PATH>.restore`, the built courses as `<PLATO_BUILT_DIR>.restore` and the kept sources as `course-sources.restore` beside the database. It refuses a backup made by a newer version of Plato than the one that is running. The server swaps them in at its next start. It folds the current database's WAL into the main file and moves it aside as `plato.db.pre-restore-<timestamp>`, the current courses as `built.pre-restore-<timestamp>` and the current kept sources as `course-sources.pre-restore-<timestamp>`, so you can undo the restore. Then it applies any newer migrations to the restored database. The live files are never replaced while the server has them open. A v1 backup, a lone `.db` file, restores the database and keeps the current built courses and sources.

Restart within an hour of staging. An older staged restore is not applied: the server renames it to `….restore-expired-<timestamp>` and logs a warning, so a forgotten restore can't roll the data back at some later restart. To cancel a staged restore, delete `plato.db.restore`, `built.restore` and `course-sources.restore`. A restore also works over a corrupt database: if the current file cannot be checkpointed, it is moved aside as it is, with its `-wal` and `-shm` files. If the staged restore turns out not to be one this version can read, the server renames it to `….restore-rejected-<timestamp>`, logs why, and starts with the current data.

After the start, `plato.log` has the line `Restored the database from …/data/plato.db.restore`.

To undo a restore, stage the database it moved aside, and start again. From the Plato folder:

```sh
bash <checkout>/scripts/mac/service.sh stop &&
  PLATO_DB_PATH="$PWD/data/plato.db" node current/scripts/db-restore.ts data/plato.db.pre-restore-<timestamp> &&
  (for d in built course-sources; do
    if [ -e "data/$d.pre-restore-<timestamp>" ]; then mv "data/$d.pre-restore-<timestamp>" "data/$d.restore" || exit 1; fi
  done) &&
  bash <checkout>/scripts/mac/service.sh start
```

When you are sure, delete the `pre-restore` files and folders.

In a development checkout, run `npm run db:restore -- <backup>` with the server stopped or running, then restart it.
