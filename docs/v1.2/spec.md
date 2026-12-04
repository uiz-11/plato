# Feature Specification: Plato v1.2

**Feature Branch:** `main`

**Created:** 2026-12-01

**Status:** Draft

**Baseline:** [Plato v1.1 specification](../v1.1/spec.md)

**Input** — Plato is not deployed anywhere yet. v1.2 runs it on a home server. The operator deploys it and changes its settings with one command, run on the server or from another computer over SSH. A failed upgrade rolls back automatically.

## User Scenarios & Testing

### User Story 1 - First deploy to the home server (Priority: P1)

As the operator, I want one command to deploy Plato to a server that has never run it.

**Why this priority** — Nothing else works until the app runs where the learner can reach it.

**Independent test** — Deploy to one fresh server from the server itself and to another over SSH. Verify each app unlocks with its passcode and keeps serving after a reboot.

**Acceptance Scenarios**

1. **Given** a server that has never run Plato, **when** the operator deploys, **then** the newest green commit runs with new settings and the operator sees the passcode once.
2. **Given** a first deploy, **when** the new version is not healthy, **then** nothing is left running and the deploy fails.
3. **Given** a failed first deploy, **when** the operator deploys again, **then** it reuses the same settings.
4. **Given** a deployed app, **when** the server reboots, **then** the app starts again without operator action.

### User Story 2 - Upgrade to a green commit (Priority: P1)

As the operator, I want to deploy the newest green commit, or a green commit I choose, with the same command.

**Why this priority** — New code and operator-built courses reach the learner only through an upgrade.

**Independent test** — With the server running v1.2 and data on its volume, deploy a newer green commit. Verify the server runs that commit and the data is unchanged.

**Acceptance Scenarios**

1. **Given** no commit is named, **when** the operator deploys, **then** the newest green commit runs with the same volume and settings as before.
2. **Given** an earlier green commit is named, **when** the operator deploys it, **then** that commit is deployed through the same steps.
3. **Given** a commit that is not green, or is older than the first deployable commit, **when** the operator deploys it, **then** the deploy is refused and nothing changes.
4. **Given** the server runs the chosen commit and the app is healthy, **when** the operator deploys, **then** nothing changes and the command says so.
5. **Given** any deploy, **when** it ends, **then** the command reports the deployed commit, the commit it replaced, and the result.

### User Story 3 - Recover from a failed upgrade (Priority: P1)

As the learner, I want the app to keep working, with my data intact, when a new version fails to start.

**Why this priority** — Without this, a failed upgrade leaves the learner without the app until the operator repairs it by hand.

**Independent test** — Deploy a commit that adds a migration and then exits at start-up. Verify the previous version serves the data as it was before the deploy, and the command reports the failure.

**Acceptance Scenarios**

1. **Given** an upgrade, **when** the new version is not healthy, **then** the pre-deploy backup is restored, the previous version runs again, and the deploy fails.
2. **Given** an upgrade, **when** the image fails to build, **then** the running app is never stopped.
3. **Given** an upgrade, **when** the pre-deploy backup fails, **then** the previous version runs again with its data unchanged, and the deploy fails.
4. **Given** an upgrade, **when** the operator's connection drops before the old version stops, **then** the deploy stops and nothing changes.
5. **Given** the old version has stopped, **when** the operator's connection drops, **then** the deploy still finishes or rolls back on the server.
6. **Given** the app is down after an earlier deploy, **when** the operator deploys, **then** the deploy proceeds as an upgrade, including rollback (scenario 1).
7. **Given** a deploy of a commit that does not know the database's migrations, **when** the new version starts, **then** it is not healthy and the deploy rolls back.
8. **Given** the last deploy ended *Interrupted* after its pre-deploy backup, **when** a later rollback finds the previous version refuses the current database (FR-013), **then** it restores the interrupted deploy's backup.

### User Story 4 - Change a setting (Priority: P2)

As the operator, I want to change the passcode, the cookie secret or the time zone without editing files on the server.

**Why this priority** — A lost or leaked passcode needs a way out, but this is rare.

**Independent test** — Change each setting on a running server. Verify the app restarts with the new value and the data is unchanged. After a passcode change, verify the old passcode no longer unlocks the app.

**Acceptance Scenarios**

1. **Given** a deployed app, **when** the operator changes a setting, **then** the app restarts on the same version with the new value.
2. **Given** a new passcode or cookie secret, **when** the app restarts, **then** the learner is signed out and unlocks again with the current passcode.
3. **Given** a value the app would refuse at start-up, such as a passcode under 20 characters, **when** the operator enters it, **then** it is refused and nothing changes.
4. **Given** a setting change, **when** the app is not healthy after the restart, **then** the previous value is restored and the change fails.

### User Story 5 - View deploy status (Priority: P2)

As the operator, I want to see which commit the server runs and how recent deploys and setting changes ended, without changing anything.

**Why this priority** — Each deploy already reports its result; viewing status helps after a dropped connection or before deploying an older commit.

**Independent test** — After a successful and a rolled-back deploy, verify the running commit and both results are reported.

**Acceptance Scenarios**

1. **Given** past deploys and setting changes, **when** the operator checks the server, **then** they see the running commit and the recent results.
2. **Given** a deploy is running, **when** the operator checks the server, **then** they see that it is running and which commit it deploys.

### Edge Cases

- A deploy or setting change interrupts an in-app build. Neither waits for the build. After a restart, the build resumes through v1.1 restart recovery. After a rollback, the request returns to its pre-build state, as after a cancel, since backups exclude unfinished builds.
- The server is unreachable or SSH access is refused. The deploy fails and nothing changes.
- CI cannot be reached to check the commit. The deploy is refused.
- An operator starts a deploy or setting change while another is running on the server. The second is refused and nothing changes.
- The server loses power during a deploy. On restart, the previous version, the new version, or neither may be running. The deploy is recorded as *Interrupted*, the next deploy or check reports it, and deploying again recovers.
- Deploying a commit older than the database's migrations rolls back (US3 scenario 7). Going further back requires restoring an older backup by hand.
- The previous version also fails to start during a rollback. The deploy fails as *App down*.
- The passcode is not shown because the connection dropped during the first deploy. The operator sets a new one through a setting change.
- The operator upgrades by hand with the README steps. The next check reports the running commit; the deploy history omits the manual upgrade. The next deploy treats the running version as the previous version, even if its commit is not green.

## Requirements

### Functional Requirements

#### Running the command

- **FR-001** — The operator MUST be able to deploy Plato and change its settings with one command, run either on the server or from another computer with an SSH login on the server.
- **FR-002** — Over SSH, the command MUST use the operator's existing login and MUST NOT copy the operator's key or other credentials anywhere.
- **FR-003** — A server MUST NOT run more than one deploy or setting change at a time. One whose process on the server has ended MUST NOT block the next.
- **FR-004** — The command and the README's manual steps MUST operate on the same app, volume and settings, so either can follow the other.

#### Deploying

- **FR-005** — A deploy MUST use only green commits no older than the first deployable commit. With no commit named, it MUST use the newest green commit.
- **FR-006** — The server MUST build and run exactly the commit being deployed, and MUST finish building before it stops the running app.
- **FR-007** — The new version MUST use the same volume, settings and port as the one it replaces, and MUST start again without operator action after the server reboots.
- **FR-008** — An upgrade MUST take a pre-deploy backup before the new version starts.
- **FR-009** — An upgrade MUST succeed only when the new version is healthy. Otherwise it MUST restore the pre-deploy backup, start the previous version, and fail. If the previous version refuses the restored database (FR-013) and the last deploy ended *Interrupted* with a pre-deploy backup, it MUST restore that backup instead.
- **FR-010** — If the operator's connection drops before the old version stops, the deploy MUST stop without changes. After that point, it MUST finish or roll back on the server.
- **FR-011** — The server MUST be able to start the previous version without rebuilding it until the next deploy succeeds.
- **FR-012** — The server MUST keep the 5 most recent pre-deploy backups and remove older ones.
- **FR-013** — The app MUST refuse to start on a database with migrations it does not know.

#### Settings

- **FR-014** — The first deploy MUST generate the passcode and cookie secret, and MUST ask the operator for the learner's time zone.
- **FR-015** — The first successful deploy MUST show the passcode to the operator once. The command MUST NOT store it on the operator's computer.
- **FR-016** — Deploys MUST NOT change settings.
- **FR-017** — A setting change MUST read new values from a prompt or generate them, MUST NOT accept them as command-line arguments, and MUST NOT print secrets other than a new passcode, shown once.
- **FR-018** — A setting change MUST check the new value as the app does at start-up before changing anything, then restart the app on the same version. If the app is not healthy, it MUST restore the previous value and fail.

#### Status and documentation

- **FR-019** — The server MUST record each deploy and setting change that reaches it, including ones it refuses. Refusals made before the command reaches the server are reported only by the command. The operator MUST be able to view the running commit and the last 20 records.
- **FR-020** — The README MUST describe how to prepare the home server, deploy, change a setting and view status, and MUST retain the manual steps as a fallback.

### Key Entities

- **Green commit** — A commit on `main` whose CI run passed, and either ran every check, including the Docker drill, or changes only `docs/` or `.claude/` since the nearest commit whose run did.
- **First deployable commit** — The first commit with the deploy command and FR-013. The README names it.
- **First deploy** — A deploy to a server where no deploy has ended *Deployed* and Plato was not set up with the README's manual steps. A server set up by hand is upgraded instead.
- **Healthy** — The app has started, applied its migrations, and answered an authenticated request within 1 minute of starting.
- **Settings** — The passcode, cookie secret and the learner's time zone. They live on the server, outside the volume, and are not backed up. ChatGPT connections are not settings and are managed by `chatgpt:connect`.
- **Pre-deploy backup** — A backup of the database and built courses that holds everything the old version saved.
- **Deploy** — One attempt to put a green commit on the server: commit, operator, time, the version it replaced (none on the first deploy), and result. The result is one of:
  - *Deployed* — the new version is healthy.
  - *Refused* — the commit is not allowed, CI cannot be reached, or another deploy or setting change is running; nothing changed.
  - *Already running* — the server runs the chosen commit and the app is healthy; nothing changed.
  - *Not deployed* — the deploy failed before the new version started; the previous version, if any, runs with its data unchanged.
  - *Rolled back* — the new version was not healthy; the previous version runs on the pre-deploy backup.
  - *Failed* — a first deploy whose version was not healthy.
  - *Interrupted* — the process on the server ended without finishing, such as on power loss.
  - *App down* — the previous version also failed to start.
- **Setting change** — One attempt to change a setting: which setting, operator, time, and result (*Changed*, *Refused*, *Reverted*, *Interrupted*, or *App down*, meaning the app also failed with the previous value). Secret values are never recorded.

## Success Criteria

### Measurable Outcomes

- **SC-001** — An operator deploys Plato to a fresh home server, and later upgrades it, each with one command and no server-side steps beyond the README's preparation.
- **SC-002** — A successful upgrade keeps the app unavailable for under 2 minutes.
- **SC-003** — In a failed-upgrade drill, the previous version serves again with the data as it was before the deploy.

## Assumptions

- The home server is always on, runs Linux with Docker and git, starts Docker at boot, and runs one app.
- The operator runs the command as a user that can run Docker on the server, either locally or over SSH, as `chatgpt:connect` already requires.
- The operator has the command on the computer they run it from, and that computer can read the repository's CI results.
- The server can fetch the repository with its own read access.
- Upgrades happen when the learner is not studying, so a short outage is acceptable. Zero-downtime upgrades are not possible because SQLite allows one writer.
- Access from outside the home network, and HTTPS, are out of scope. The README's reverse proxy notes still apply.
- Pushing images to a registry is out of scope.
