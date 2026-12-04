# Implementation Plan: Plato v1.2

**Branch**: `main` | **Date**: 2026-12-03 | **Spec**: [Plato v1.2](spec.md)

**Input**: Feature specification from `docs/v1.2/spec.md`

## Summary

One command deploys Plato to a home server, changes its settings, and shows status, on the server or over SSH. The operator side checks CI and prompts. A server-side script builds, swaps the container, checks health, and rolls back from a pre-deploy backup.

## Technical Context

**Language/Version**: TypeScript on Node.js 24 (operator side), Bash (server side)

**Primary Dependencies**: Docker, git and `flock` on the server. A Plato checkout, `ssh` and `gh` wherever the command runs, including the server.

**Storage**: The `plato-data` volume, `~/plato.env`, the server's checkout, and deploy state in `~/.plato/`

**Testing**: Vitest for the operator side. A deploy drill in CI, run locally and over SSH to `localhost`.

**Target Platform**: A Linux home server with Docker. The operator uses macOS or Linux.

**Project Type**: Operator CLI in the existing web application

**Performance Goals**: Under 2 minutes of downtime per successful upgrade (SC-002)

**Constraints**: One container on the volume. Secrets never in arguments, logs or records.

**Scale/Scope**: One server, one app, one operator at a time

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

No constitution exists. v1.1 guardrails apply: one container on the volume, no secrets in logs, backups exclude credentials and unfinished builds.

## Project Structure

### Documentation (this feature)

```text
docs/v1.2/
├── spec.md
├── plan.md
└── tasks.md
```

### Source Code (repository root)

```text
scripts/server.ts           # npm run server -- deploy | set | status
scripts/lib/server/         # Operator side: transport, CI check, prompts
scripts/server/plato.sh     # Server side: lock, records, build, swap, health, rollback
scripts/deploy-drill.sh     # Deploy and rollback drill
lib/db/migrate.ts           # Refuse unknown migrations (FR-013)
Dockerfile                  # Commit label
```

**Structure Decision**: Add the command beside the existing operator scripts. Reuse `scripts/lib/connect.ts` for SSH and the `lib/env.ts` setting rules.

## Implementation Details

### Command and transport

`npm run server -- <deploy [commit] | set <setting> | status> [--host <[user@]server>]`. Without `--host` it runs on the server.

The operator side passes `scripts/server/plato.sh` as the command to `bash -c`, locally or through `ssh`. Nothing is copied to the server (FR-002). Stdin carries secrets, answers and the go-ahead.

Names match the README: container `plato`, volume `plato-data`, settings `~/plato.env`, and the checkout from server preparation (FR-004). The port comes from the previous container, 3000 by default.

### Green commits

The operator side checks CI with `gh api` (FR-005): the commit is on `main` and its push run passed. If that run skipped the Docker drill, the commit may differ only in `docs/` or `.claude/` from the nearest commit whose drill passed. The first deployable commit is a constant in the command. No CI access means *Refused*.

### Server state

The server fetches into its checkout and builds with `git archive`, leaving the working tree alone. `~/.plato/` holds:

- **Lock** — `flock`, held by the working process, so a dead process blocks nothing (FR-003).
- **Records** — one JSON line per deploy or setting change, with the spec entity's fields, plus the previous image and backup for deploys. A started record with no result and no lock holder is *Interrupted*. `status` reports it; the next run completes it (FR-019).
- **Logs** — no secrets, like the records.

The running commit comes from the image's `org.opencontainers.image.revision` label, so manual upgrades report it too.

### Deploy

1. **Prepare** — take the lock. If the commit already runs healthy, end *Already running*. Otherwise build `plato:<sha>` from `git archive` while the app runs (FR-006). A failed build ends *Not deployed*.
2. **Detach** — wait for the operator side's go-ahead on stdin; on EOF, end without changes, because SSH without a terminal does not stop remote processes. Then hand off to a `setsid` worker that inherits the lock. The operator side follows its log (FR-010).
3. **Swap** — stop `plato` and rename it `plato-previous`. Back up to the volume with the old image's `db:backup` (FR-008); if that fails, restart the old container and end *Not deployed*. Start `plato:<sha>` as `plato` with `--restart unless-stopped` (FR-007).
4. **Health** — for up to 1 minute, request `/` with the passcode from inside the container.
5. **Roll back** — remove the new container, stage the backup with the old image's `db:restore`, and restart `plato-previous` as `plato` (FR-009). If the old image refuses the database, when staging or by the FR-013 exit code, and the previous deploy record is *Interrupted* with a backup, restore that one instead. If the old version still fails, end *App down*.

On success, remove `plato-previous` but keep its image until the next successful deploy (FR-011). Prune older `plato:*` images and keep 5 pre-deploy backups (FR-012).

The previous version is the `plato` container's image, even if stopped or built by hand. After power loss with no `plato`, it is `plato-previous` or the image in the last deploy record.

### First deploy

A first deploy has no *Deployed* record and no `plato` or `plato-previous` container. Without `~/plato.env`, the server asks for the time zone, which the operator side checks. The server writes generated secrets to `~/plato.env` (mode 600), so retries reuse them (FR-014). On success, the attached script prints the passcode from that file, not through the log, and the operator side stores nothing (FR-015). On failure, it removes the container and ends *Failed*.

### Unknown migrations

`lib/db/migrate.ts` refuses, with its own exit code, a database migrated past the image's newest migration (FR-013), reusing the check `db:restore` applies in `lib/db/files.ts`. Drizzle alone ignores it.

### Setting change

The operator side generates the secret or prompts for the time zone, and checks it with the `lib/env.ts` rules before anything changes (FR-017, FR-018). The server keeps the old file, writes the new one, and recreates the container on the same image, since Docker reads the env file only at create. If unhealthy, it restores the old file, recreates the container, and ends *Reverted*, or *App down* if that fails too. A new passcode is printed once.

### Verification

`scripts/deploy-drill.sh` deploys fixture commits that layer on `plato:ci`: unchanged, exiting at start-up, or adding a migration. So it exercises the real backup, restore and FR-013. `PLATO_TEST_HOOKS=1` replaces the CI check. Real-server runs are release evidence.
