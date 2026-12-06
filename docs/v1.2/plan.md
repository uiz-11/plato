# Implementation Plan: Plato v1.2

**Branch**: `main` | **Date**: 2026-12-03 | **Spec**: [Plato v1.2](spec.md)

**Input**: Feature specification from `docs/v1.2/spec.md`

## Summary

One command deploys Plato to the learner's home server, changes its settings, and shows status, on the server or over SSH. The operator side checks CI and prompts. A server-side script builds, swaps the container, checks health, and rolls back from a pre-deploy backup.

## Technical Context

**Language/Version**: TypeScript on Node.js 24 (operator side), Bash (server side)

**Primary Dependencies**: Docker, git and `flock` on the server. A Plato checkout, `ssh` and `gh` wherever the command runs.

**Storage**: The `plato-data` volume, `~/plato.env`, the server's checkout, and deploy state in `~/.plato/`

**Testing**: Vitest for the operator side. A local deploy drill in CI.

**Target Platform**: One Linux home server with Docker, serving one learner

**Project Type**: Operator CLI in the existing web application

**Performance Goals**: Under 2 minutes of downtime per successful upgrade (SC-002)

**Constraints**: One container on the volume. Secrets never in arguments, logs or the deploy state.

**Scale/Scope**: One learner, one server, one deploy at a time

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
scripts/server/plato.sh     # Server side: lock, state, build, swap, health, rollback
scripts/deploy-drill.sh     # Deploy and rollback drill
lib/db/migrate.ts           # Refuse unknown migrations (FR-013)
Dockerfile                  # Commit label
```

**Structure Decision**: Add the command beside the existing operator scripts. Reuse `scripts/lib/connect.ts` for SSH and the `lib/env.ts` setting rules.

## Implementation Details

### Command and transport

`npm run server -- <deploy [commit] | set <setting> | status> [--host <[user@]server>]`. Without `--host` it runs on the server.

The operator side passes `scripts/server/plato.sh` as the command to `bash -c`, locally or through `ssh`, and sends secrets and answers on stdin. Nothing is copied to the server (FR-002). For a deploy or setting change, the script takes the lock and hands the work to a `setsid` worker at once, so a dropped connection never stops it (FR-010). The operator side follows the worker's log.

Names match the README: container `plato`, volume `plato-data`, port 3000, settings `~/plato.env`, and the checkout from server preparation (FR-004).

### Green commits

The operator side checks with `gh api` that the commit is on `main`, its push run passed, and the Docker drill step ran (FR-005). The first deployable commit is a constant in the command. No CI access means *Refused*.

### Server state

`~/.plato/` holds the lock, the worker's log, and `last.json`, the current or last deploy or setting change with the spec entity's fields. Neither holds secrets. Refusals are only reported by the command and never write `last.json`.

- **Lock** — `flock`, held by the worker, so a dead worker blocks nothing (FR-003).
- **Interrupted** — `last.json` without a result while no one holds the lock. `status` and the next run report it.
- **Running commit** — the image's `org.opencontainers.image.revision` label, so manual upgrades report it too.

### Deploy

1. **Build** — if the commit already runs healthy, end *Already running*. Otherwise fetch into the checkout and build `plato:<sha>` from `git archive` while the app runs (FR-006). A failed build ends *Not deployed*.
2. **Swap** — stop `plato` and rename it `plato-previous`. Back up to the volume with the old image's `db:backup` (FR-008); if that fails, restart the old container and end *Not deployed*. Start `plato:<sha>` as `plato` with `--restart unless-stopped` (FR-007).
3. **Health** — for up to 1 minute, request `/` with the passcode from inside the container.
4. **Roll back** — remove the new container, stage the backup with the old image's `db:restore`, and restart `plato-previous` as `plato` (FR-009). If it fails too, end *App down*.

On success, remove `plato-previous` but keep its image until the next successful deploy (FR-011). Prune older `plato:*` images and keep 5 pre-deploy backups (FR-012).

The previous version is the `plato` container's image, even if stopped or built by hand. If `plato-previous` exists, a run was interrupted: it is the previous version, and any `plato` is removed.

Before the build, the previous version's image is tagged `plato:previous`, so a build that moves its tag keeps it. While `plato-previous` exists, `~/.plato/pre-deploy-backup` names the first pre-deploy backup since it stopped. A rollback after an interrupted run restores that one if the previous version refuses this run's backup or the data left (FR-013), and then ends *Rolled back*. If the interrupted run's version served since, its data is kept and the run ends *App down*.

### First deploy

A first deploy finds no `plato` or `plato-previous` container. Without `~/plato.env`, the script asks for the time zone, which the operator side checks, then writes it and generated secrets to `~/plato.env` (mode 600), so retries reuse them (FR-014). On success, the attached script prints the passcode from that file, never the log, and the operator side stores nothing (FR-015). On failure, it removes the container and ends *Failed*.

### Unknown migrations

`lib/db/migrate.ts` refuses a database migrated past the image's newest migration (FR-013), reusing the check `db:restore` applies in `lib/db/files.ts`. Drizzle alone ignores it.

### Setting change

The operator side generates the secret or prompts for the time zone, and checks it with the `lib/env.ts` rules (FR-017, FR-018). The script stages the new file, and the worker swaps it in, keeping the old one. Docker reads the env file only at create, so the worker swaps containers as a deploy does, keeping `plato-previous` until the new one is healthy. If it isn't, the worker restores the old file and container and ends *Reverted*, or *App down*. A new passcode is printed once. The next run undoes an interrupted change.

### Verification

`scripts/deploy-drill.sh` deploys fixture commits that layer on `plato:ci`: unchanged, exiting at start-up, or adding a migration. So it exercises the real backup, restore and FR-013. `PLATO_TEST_HOOKS=1` replaces the CI check. SSH and real-server runs are release evidence.
