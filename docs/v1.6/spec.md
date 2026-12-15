# Feature Specification: Plato v1.6

**Feature Branch:** Unassigned

**Created:** 2026-12-14

**Status:** Draft

**Baseline:** [Plato v1.5 specification](../v1.5/spec.md)

**Input** — v1.6 makes Plato something the learner can use every day from their phone. Plato runs on the learner's own computer all the time, starting by itself, and a phone app installed from TestFlight opens it. Only the learner's own devices on their private network can reach it. Plato backs up its data every day. Two small player changes come along: a lesson that resumes on a later day says where the learner left off, and a build that fails says why in plain words.

## User Scenarios & Testing

### User Story 1 - Use Plato from a phone app (Priority: P1)

As a learner, I want Plato as an app on my phone, so that I can take a lesson or a review wherever I am.

**Why this priority** — Plato already lays out every page for a phone, but the learner has to find it in a browser. An app on the home screen is what makes it a daily habit.

**Independent test** — Install the app from TestFlight on a phone in the learner's private network, sign in once, take a lesson step and a review, then quit and reopen it.

**Acceptance Scenarios**

1. **Given** the app is installed and the computer is awake, **when** the learner opens it for the first time, **then** Plato asks for the passcode once and shows Today, full screen, with no browser bar.
2. **Given** the learner has signed in, **when** they quit and reopen the app, **then** Plato opens signed in, on Today.
3. **Given** the computer is asleep, off, or out of the network, **when** the learner opens the app, from scratch or by switching back to it, **then** it says Plato can't be reached and offers to try again; when the computer is back, trying again opens Plato.
4. **Given** the learner is partway through a lesson step, **when** the connection drops and comes back, **then** trying again returns to the same step, with every step completed before the drop kept (v1 SC-002).

### User Story 2 - Plato always running on my computer (Priority: P1)

As a learner, I want Plato to be there whenever my computer is on, so that I never have to start it, and my builds carry on by themselves.

**Why this priority** — The phone app is useless if Plato is not running. Today someone has to start it by hand.

**Independent test** — Log out and back in on the computer, put it to sleep and wake it, and stop Plato's process, checking each time that Plato comes back by itself with its data, and that a build left running carries on.

**Acceptance Scenarios**

1. **Given** the learner logs in to the computer, **when** the login finishes, **then** Plato is running without anyone starting it.
2. **Given** Plato stops unexpectedly, **when** a few seconds pass, **then** it is running again, with its data.
3. **Given** a build is running, **when** the computer sleeps and wakes, **then** the build carries on from where it was (v1.4 FR-011), and the phone app can reach Plato again.
4. **Given** a device outside the learner's private network, or one on the same Wi-Fi but not in the private network, **when** it tries to open Plato, **then** it cannot reach it.

### User Story 3 - A backup every day (Priority: P2)

As a learner, I want my courses and progress backed up every day, so that a mistake doesn't cost me weeks of learning.

**Why this priority** — Once Plato runs all the time on one computer, all of the learner's progress lives in one place.

**Independent test** — Let the daily backup run, change some progress, restore the backup, and check the progress is back as it was at the backup.

**Acceptance Scenarios**

1. **Given** Plato is running, **when** a day passes, **then** a new backup is on the computer, and backups older than 30 days are gone.
2. **Given** a backup, **when** it is restored as the README says, **then** courses and progress are as they were at the backup, and ChatGPT shows _Not connected_ until it is connected again (README, Backups).

### User Story 4 - "Last time" when a lesson resumes (Priority: P3)

As a learner, I want a short reminder of where I was when I come back to a lesson on another day, so that I can pick up the thread.

**Why this priority** — Sessions are short, so a lesson often spans days. Plato already returns to the place (v1.3 FR-012), but says nothing about how long ago or how far the learner had got.

**Independent test** — Leave a lesson halfway through Read, come back the next day, and check the reminder; come back the same day and check there is none.

**Acceptance Scenarios**

1. **Given** the learner left a lesson partway through and last worked on it on an earlier day, **when** they resume it, **then** a one-line reminder shows above the resumed place, such as "Last time you read up to The method is not the secret."
2. **Given** they last worked on it earlier the same day, **when** they resume it, **then** no reminder shows.

### User Story 5 - Failure reasons in plain words (Priority: P3)

As a learner, I want to understand why a lesson wasn't built and what I can do, so that I'm not left with a line that reads like a log.

**Why this priority** — QA's walk-through found that the reasons on Syllabus and Today show file paths, internal names and "and 69 more problems".

**Independent test** — With a fake builder, make each step fail, and check the reason the learner sees on Syllabus, Today and the build page.

**Acceptance Scenarios**

1. **Given** a build step fails its checks, **when** the learner sees the reason, **then** it says in one plain sentence which part didn't pass and what they can do, with no file path, internal name or problem count.
2. **Given** the learner wants the details, **when** they open the build, **then** the full technical reason is still in its activity, as today.

### Edge Cases

- Connecting ChatGPT is done in a browser on the computer; on the phone, Plato's ChatGPT page says so instead of starting the connection.
- A build that is running when the computer sleeps does not spend plan usage while asleep; it carries on after waking (US2 scenario 3).
- An upgrade is not applied while a build is running; it waits until the build ends or the learner pauses it (README, Upgrades).
- A backup that fails is retried the next day; Plato keeps running and the last good backup stays.
- A lesson resumed the next day at its very start, or at a step with nothing read yet, shows no "Last time" reminder.
- A request declined at Key questions keeps the model's own reason, which is already written for the learner.

## Requirements

### Functional Requirements

#### Always running

- **FR-001** — Plato MUST run on the learner's computer whenever the learner is logged in: it starts at login, restarts after it stops unexpectedly, and keeps its data across restarts. It uses the learner's existing data on that computer; nothing is rebuilt or reconnected.
- **FR-002** — Plato MUST be reachable only over HTTPS from the learner's own devices in their private network. Other devices, including ones on the same Wi-Fi, cannot reach it. The passcode still protects it (v1.1 FR-001).
- **FR-003** — While the computer sleeps, Plato is unreachable and builds are paused by the system; after waking, it is reachable again and builds carry on (v1.4 FR-011). Plato does not keep the computer awake.
- **FR-004** — Only the always-running Plato opens the learner's data. Real builds that the team runs for release checks MUST be submitted to it, not run against the data by a second copy of Plato.
- **FR-005** — Upgrading Plato MUST keep the learner's data and MUST NOT interrupt a running build: an upgrade waits until no build is running.

#### The phone app

- **FR-006** — A phone app, installed from TestFlight, MUST open the always-running Plato full screen, with Plato's phone layout.
  - The passcode is asked once; the app stays signed in as a browser does (one year).
  - Each time the app opens, from scratch or by switching back to it, it MUST check that Plato answers before showing anything the learner can act on. When Plato cannot be reached, then or later, the app MUST say so and offer to try again, instead of a blank or browser error page.
  - Trying again when Plato is back opens the page the learner was on before the connection was lost in this run of the app; after opening from scratch, it opens Today.
  - Connecting ChatGPT is done on the computer (Edge Cases).
- **FR-007** — On the computer, the learner uses Plato in a browser at the same address.

#### Backups

- **FR-008** — Plato MUST back itself up once a day, on the same computer, as `npm run db:backup` does, and keep 30 days of backups. A backup never stops or slows Plato.

#### "Last time"

- **FR-009** — When a lesson resumes on a later day than the learner last worked on it, Plato MUST show a one-line reminder above the resumed place (v1.3 FR-012) naming the last section they read. It is built from the lesson's published text, with no model call, and goes when the learner moves on.

#### Failure reasons

- **FR-010** — A build that fails its checks MUST show the learner one plain sentence: which part did not pass, and what they can do (**Try again**, **Rebuild from a step…** or edit the request, v1.4 FR-005, v1.5 FR-005). It names no file, internal name or count of problems. The wireframes set the sentences. The full technical reason stays in the build's activity.

### Changes to the Baseline

- v1 Assumptions: Plato is still desktop-first in a browser, and also has a phone app (FR-006).
- v1.1 FR-001: the passcode still protects Plato, now reached only from the learner's private network (FR-002).
- v1.2 FR-009 and v1.4 FR-005: the reason a part was not built is a plain sentence; the technical one moves to the build's activity (FR-010).
- v1.3 FR-012: a lesson resumed on a later day also shows "Last time" (FR-009).
- Deployment: the documented way to run Plato on the learner's computer is the always-running service; the Docker deployment stays for servers.

### Key Entities

- **Always-running Plato** — The one Plato on the learner's computer that starts at login, holds the learner's data, and is what the phone app and the computer's browser open (FR-001, FR-004).
- **Last time** — The one-line reminder shown when a lesson resumes on a later day (FR-009).

## Success Criteria

### Measurable Outcomes

- **SC-001** — On the learner's computer and phone: after a login, Plato answers within 60 s with no one starting it; after its process is killed, within 30 s; after the computer wakes, the phone app reaches it within 30 s of trying again. A build left running over a sleep finishes with no step run twice. A phone on the same Wi-Fi but outside the private network, and a public address, get no answer.
- **SC-002** — On a TestFlight build on the learner's phone: the first launch asks for the passcode and shows Today with no browser bar; the next 5 launches over 2 days ask for nothing. With the computer asleep, the app shows its "can't be reached" page within 10 s both when opened from scratch and when switched back to from the background with a lesson step on screen; after waking the computer, one **Try again** opens that lesson step in the second case and Today in the first. A lesson step and a review answered on the phone are on the computer's Plato within 2 s.
- **SC-003** — Over 3 simulated days the backup runs once a day while a build runs, the build finishes, and a 31-day-old backup is removed. One backup restored on a test copy brings back the courses and progress of that day.
- **SC-004** — With a fake clock: a lesson left halfway through Read and resumed the next day shows the reminder naming the last section read; resumed the same day, at its start, or after **Read from the start**, it shows none. The reminder makes no model call.
- **SC-005** — With a fake builder failing each step's checks in turn: the reason on Syllabus, Today and the build page is one sentence from the wireframes for that step, contains no `/`, no slug and no "more problems", and the build's activity still holds the full reason.

## Assumptions

- Plato is set up once on the learner's computer by the team; the learner does not install anything on the computer.
- The phone app is a thin shell: everything the learner sees is Plato's own pages. A TestFlight build expires after 90 days, as Agora's does, and the team uploads a new one before then. The learner creates the app in App Store Connect once.
- The learner's computer is a Mac in the same private network as the phone, as for Agora.
- Out of scope: learning offline on the phone, backups off the computer (iCloud or an external drive), keeping the computer awake, push notifications, a lesson summary, and a "key idea so far" in the reminder, which would need a model call or a change to how lessons are built.
</content>
</invoke>
