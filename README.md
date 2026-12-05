# Plato

A personal learning app for one learner. Courses are written offline and committed to `content/`. Progress is kept in one SQLite file. The v1 documentation covers the [product specification](docs/v1/spec.md), [implementation plan and publishing workflow](docs/v1/plan.md), and [task checklist](docs/v1/tasks.md).

## Development

Node 24 (see `.nvmrc`).

```bash
npm ci
npm run dev                # http://localhost:3000, database at ./plato.db
npm run dev:fixtures       # the same, with the e2e fixture courses
```

With no `PLATO_PASSCODE` set, development has no passcode gate. In-app builds check each course in headless Chromium: outside the image, install it once with `npx playwright install chromium`.

| Command | What it does |
|---|---|
| `npm run lint`, `npm run typecheck`, `npm test` | ESLint, TypeScript, Vitest |
| `npm run build` | The standalone server in `.next/standalone/` |
| `npm run e2e` | Playwright against the built standalone server (build first) |
| `npm run content:check` | The content checks CI runs (§5.6, §11.4) |
| `npm run db:backup`, `npm run db:restore` | See [Backups](#backups) |
| `npm run chatgpt:connect -- <server>` | See [Connect ChatGPT](#connect-chatgpt) |

## Environment

| Variable | Required | Purpose |
|---|---|---|
| `PLATO_DB_PATH` | production (absolute) | The SQLite file. The image sets `/data/plato.db`. Development defaults to `plato.db`. |
| `PLATO_PASSCODE` (≥ 20 characters), `PLATO_COOKIE_SECRET` | production | The passcode gate, and the pipeline's bearer token |
| `PLATO_TIME_ZONE` | no (default `UTC`) | The learner's IANA time zone. A day starts at 04:00 local time. |
| `PLATO_URL` | operator machine only | The app's URL, for `npm run requests:export` and `npm run course:build` |
| `PLATO_CONTENT_DIR` | no (default `<app root>/content`) | The content root |
| `PLATO_BUILT_DIR` | no (default `built/` beside `PLATO_DB_PATH`; absolute in production) | Where the app publishes the courses it builds. Keep it on the database's volume. |
| `PLATO_CREDENTIALS_DIR` | no (default `credentials/` beside `PLATO_DB_PATH`; absolute in production) | ChatGPT credential files, one per saved account, readable only by the server's user. Backups never include them. |
| `PLATO_CHROMIUM_PATH` | no (the image sets it) | The browser the display check of in-app builds runs. Defaults to Playwright's Chromium. |
| `PLATO_TEST_HOOKS` | tests only | Never set it on a deployed instance. For `npm run server` without `--host`, it replaces the CI check with the commit you name (`scripts/deploy-drill.sh`). |
| `PLATO_BUILDER_FIXTURE` | tests only | Builds every request from this e2e fixture course in place of ChatGPT. Refused at start-up without `PLATO_TEST_HOOKS=1`. |
| `PLATO_CHATGPT_FAKE_URL` | tests only | Points ChatGPT sign-in and Responses at the fake provider. Must be an `http://127.0.0.1` or `http://localhost` address; ignored, and refused at start-up, otherwise or without `PLATO_TEST_HOOKS=1`. |

The server checks the environment at start-up. If something is wrong, it lists every problem and exits with status 1 instead of serving requests. In production it also warns if the database's directory is not a mounted volume, because the data would be lost when the container is replaced.

After migrations, the server starts the build runner. It recovers interrupted builds and publications, then builds queued requests one at a time in the background. Each build works in `builds/<build id>/` beside `PLATO_DB_PATH`, which is removed when the build ends. Backups never need that folder.

## Operator builds

The operator builds a request with the same builder as the app, on their own ChatGPT account. Claiming it keeps the app from building it until the course deploys, it is marked *Not built*, or it is released.

```bash
npm run course:build -- connect                    # once: sign in with the operator's ChatGPT account
PLATO_URL=… PLATO_PASSCODE=… npm run course:build -- <request-id>
PLATO_URL=… PLATO_PASSCODE=… npm run course:build -- release <request-id>
```

The build prints its stages and activity. Ctrl-C stops it; running it again resumes from the last saved step and continues a paused build. When every gate passes, it runs `course:publish` into `content/`: commit the course and `published.json` and open a pull request. A *Not built* outcome is recorded with `course:not-built`. Its database, credentials and workspaces live in `.pipeline/`. The display check needs `npm run build` and Playwright's Chromium.

## Deployment

Plato runs on a server the learner runs: **one** container from the `Dockerfile`, always on, with everything it keeps on a persistent volume at `/data`. SQLite has one writer, so never run two containers on the volume. The server applies database migrations at start-up, and refuses to start on a database a newer version of Plato migrated.

### First start

On the server, from a checkout of `main`, write the secrets once into `~/plato.env`, outside the checkout (set your own time zone):

```bash
printf 'PLATO_PASSCODE=%s\nPLATO_COOKIE_SECRET=%s\nPLATO_TIME_ZONE=UTC\n' "$(openssl rand -hex 16)" "$(openssl rand -hex 32)" > ~/plato.env && chmod 600 ~/plato.env
```

```bash
git archive HEAD | docker build --build-arg PLATO_COMMIT=$(git rev-parse HEAD) -t plato -
```

This builds the committed code only and labels the image with its commit.

```bash
docker run -d --name plato --restart unless-stopped -p 3000:3000 -v plato-data:/data --env-file ~/plato.env plato
```

Keep the passcode from `~/plato.env` in your password manager. You need it to unlock the app and, as `PLATO_PASSCODE`, for the operator commands.

### Upgrades

For new code or operator-built courses, which ship in the image: pull `main` when CI is green, rebuild, and replace the container. The volume keeps the data.

```bash
git pull && git archive HEAD | docker build --build-arg PLATO_COMMIT=$(git rev-parse HEAD) -t plato -
```

```bash
docker stop plato && docker rm plato
```

Then run the same `docker run` command. It reads the same `~/plato.env`.

After the first upgrade from v1, run `requests:export` once from the operator machine. It reserves the requests the operator already has in progress, so the app doesn't build them too.

```bash
PLATO_URL=… PLATO_PASSCODE=… npm run requests:export
```

### Connect ChatGPT

ChatGPT returns a sign-in only to the browser's own machine, so a server connects from the learner's computer. You need:

- a Plato checkout on your computer, with `npm ci` run;
- SSH access to the server as a user that can run `docker`, such as a member of the `docker` group.

From the checkout on your computer, run:

```bash
npm run chatgpt:connect -- you@plato.example.com
```

Open the address it prints and sign in with ChatGPT. The command signs in with the server's own host ID, sends the session over SSH into the `plato` container, and keeps no copy. From then on only the server uses and refreshes it. Run it again to reconnect. Add `--switch` to add another account or workspace, or `--container <name>` for another container name.

ChatGPT can't show usage or revoke access for the server separately. To remove access, disconnect in Settings, then remove Plato in ChatGPT settings.

### Server size

Before it publishes a course it built, the app checks the course's display in headless Chromium, one check at a time, which runs beside the server for a few seconds. Give the container at least 1 GB of memory. In tests, the app used about 90 MB idle and peaked near 410 MB during a check of a four-lesson course. Longer courses need more.

One CPU core is enough. While a build checks its course, the shell can pause for up to about two seconds. The browser runs at low CPU priority.

### Reverse proxy

For HTTPS in front of the app, the proxy must:

- forward the `Host` header with its port, such as nginx's `proxy_set_header Host $http_host;`, or the app refuses form submissions;
- pass `/api/builds/events` through unbuffered. The app sends `X-Accel-Buffering: no`, which nginx honors. Configure other proxies to stop buffering `text/event-stream`;
- allow idle reads longer than 15 seconds, the stream's keep-alive interval.

## Backups

Use either or both:

1. **Host snapshots** of the disk or volume behind `plato-data`, if your host or file system takes them.
2. **Backups** from `npm run db:backup`. Each is a folder with a consistent copy of the database, `plato.db`, and the courses the app built, `built/`. It leaves out ChatGPT credentials and unfinished builds, so a restored server shows *Not connected*, and those requests as they were before the unfinished build, as after a cancel. It is safe while the server runs. Schedule it on the host, for example daily with cron:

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

`db:restore` checks the backup and stages it: the database as `<PLATO_DB_PATH>.restore` and the built courses as `<PLATO_BUILT_DIR>.restore`. It refuses a backup made by a newer version of Plato than the one that is running. The server swaps both in at its next start, before it builds anything. It folds the current database's WAL into the main file and moves it aside as `plato.db.pre-restore-<timestamp>`, and the current courses as `built.pre-restore-<timestamp>`, so you can undo the restore. Then it applies any newer migrations to the restored database. The live files are never replaced while the server has them open. A v1 backup, a lone `.db` file, restores the database and keeps the current built courses.

Restart within an hour of staging. An older staged restore is not applied: the server renames it to `….restore-expired-<timestamp>` and logs a warning, so a forgotten restore can't roll the data back at some later restart. To cancel a staged restore, delete `plato.db.restore` and `built.restore`. A restore also works over a corrupt database: if the current file cannot be checkpointed, it is moved aside as it is, with its `-wal` and `-shm` files. If the staged restore turns out not to be one this version can read, the server renames it to `….restore-rejected-<timestamp>`, logs why, and starts with the current data.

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

`docker logs plato` shows `Restored the database from /data/plato.db.restore` at start-up, with the number of built courses. Then [connect ChatGPT](#connect-chatgpt) again. To undo, stage the `pre-restore` database the same way, then move the courses back to be staged with it, and restart:

```bash
docker exec plato npm run db:restore -- /data/plato.db.pre-restore-<timestamp>
```

```bash
docker exec plato mv /data/built.pre-restore-<timestamp> /data/built.restore
```

When you are sure, delete the `pre-restore` files and folders.

Locally, run `npm run db:restore -- <backup>` with the server stopped or running, then restart it.

### From a host snapshot

Stop the container with `docker stop plato`, restore the snapshot with your host's tools, then `docker start plato`. Unlock the app and check that the data is there.

### Restore drill

`scripts/docker-drill.sh` runs the steps above in CI against the image: data survives a restart and a new container on the same volume, a scheduled-style backup, copied off and back, restores with `db:restore` and a restart, the server's end of `chatgpt:connect` connects the app, and a backup restored onto a fresh volume keeps the built courses without credentials or unfinished builds. Run it locally after `docker build -t plato:ci .`. Do a real drill on your server at least once, and again after any change to this procedure.
