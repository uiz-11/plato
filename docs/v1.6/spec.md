# Feature Specification: Plato v1.6

**Feature Branch:** Unassigned

**Created:** 2026-12-14

**Status:** Draft

**Baseline:** [Plato v1.5 specification](../v1.5/spec.md)

**Input** — v1.6 makes Plato something the learner can use every day from their phone. Plato runs on the learner's own computer all the time, starting by itself, and a phone app installed from TestFlight opens it. Only the learner's own devices on their private network can reach it. Plato backs up its data every day. Two small player changes come along: a lesson that resumes on a later day says where the learner left off, and a build that fails says why in plain words. A button next to Settings switches between light and dark, and on the phone a long note on what a course leaves out starts short.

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
3. **Given** a build is running, **when** the computer sleeps and wakes, **then** the build keeps its completed steps and carries on, repeating at most the step that was interrupted (v1.1 FR-013), and the phone app can reach Plato again.
4. **Given** a device outside the learner's private network, or one on the same Wi-Fi but not in the private network, **when** it tries to open Plato, **then** it cannot reach it.

### User Story 3 - A backup every day (Priority: P2)

As a learner, I want my courses and progress backed up every day, so that a mistake doesn't cost me weeks of learning.

**Why this priority** — Once Plato runs all the time on one computer, all of the learner's progress lives in one place.

**Independent test** — Let the daily backup run, change some progress, restore the backup, and check the progress is back as it was at the backup.

**Acceptance Scenarios**

1. **Given** Plato is running, **when** a day passes, **then** a new backup is on the computer; a backup 30 days old stays and one older than that is gone.
2. **Given** a backup, **when** it is restored as the README says (Restore), **then** courses and progress are as they were at the backup, and ChatGPT shows _Not connected_ until it is connected again (README, Backups).

### User Story 4 - "Last time" when a lesson resumes (Priority: P3)

As a learner, I want a short reminder of where I was when I come back to a lesson on another day, so that I can pick up the thread.

**Why this priority** — Sessions are short, so a lesson often spans days. Plato already returns to the place (v1.3 FR-012), but says nothing about how long ago or how far the learner had got.

**Independent test** — Leave a lesson halfway through Read, come back the next learning day, and check the line above the resumed section; come back the same learning day and check it is unchanged.

**Acceptance Scenarios**

1. **Given** the learner left a lesson partway through and last worked on it on an earlier learning day, **when** they resume it, **then** the line above the resumed section's heading says when they stopped there, for example "You stopped here 2 days ago · Read from the start", instead of "Picking up where you stopped · Read from the start".
2. **Given** they last worked on it earlier the same learning day, **when** they resume it, **then** the line reads "Picking up where you stopped", as today.

### User Story 5 - Failure reasons in plain words (Priority: P3)

As a learner, I want to understand why a lesson wasn't built and what I can do, so that I'm not left with a line that reads like a log.

**Why this priority** — QA's walk-through found that the reasons on Syllabus and Today show file paths, internal names and "and 69 more problems".

**Independent test** — With a fake builder, make each step fail, and check the reason the learner sees on Syllabus, Today and the build page.

**Acceptance Scenarios**

1. **Given** a build step fails its checks, **when** the learner sees the reason, **then** it says in one plain sentence which part didn't pass and what they can do, with no file path, internal name or problem count.
2. **Given** the learner wants the details, **when** they open the build, **then** the full technical reason is still in its activity, as today.

### Edge Cases

- Connecting ChatGPT is done on the computer, in Plato opened from the Plato app (FR-007), which is at the computer's own address, because ChatGPT returns the learner there. At the private-network address, which is what the phone app opens, Plato's ChatGPT page says to set up ChatGPT from the Plato app on the computer instead of starting the connection, and shows no address. The wireframes set the words.
- A build that is running when the computer sleeps spends no plan usage while asleep. After waking it carries on by itself, or, after a long outage, is _Paused_ until the learner continues it (v1.1 FR-011, FR-013).
- An upgrade is not applied while a build is running; it waits until the build ends or the learner pauses it (deployment, Upgrades).
- A lesson resumed on a later learning day where Read has no saved section (v1.3 FR-012) shows no "Last time" line, as it shows no "Picking up" line today.
- A request declined at Key questions keeps the model's own reason, which is already written for the learner.

## Requirements

### Functional Requirements

#### Always running

- **FR-001** — Plato MUST run on the learner's computer whenever the learner is logged in: it starts at login, restarts after it stops unexpectedly, and keeps its data across restarts. It starts with empty data: when it is set up, the learner chooses a passcode and connects ChatGPT once. The set-up does not use, move, change or delete Plato data already on that computer.
- **FR-002** — Plato MUST be reachable from other devices only over HTTPS, and only from the learner's own devices in their private network. Other devices, including ones on the same Wi-Fi, cannot reach it. On the computer itself, Plato also answers at the computer's own address (FR-007), which no other device can reach. The passcode still protects it (v1.1 FR-001).
- **FR-003** — While the computer sleeps, Plato is unreachable and a running build stops with it; after waking, Plato is reachable again and the build resumes as after any interruption, keeping completed steps and repeating at most the interrupted one (v1.1 FR-013). Plato does not keep the computer awake.
- **FR-004** — Only the always-running Plato writes the learner's data. A second copy of Plato MUST NOT run against it.
- **FR-005** — Upgrading Plato MUST keep the learner's data and MUST NOT interrupt a running build: an upgrade waits until no build is running.

#### The phone app

- **FR-006** — A phone app, installed from TestFlight, MUST open the always-running Plato full screen, with Plato's phone layout.
  - The passcode is asked once; the app stays signed in as a browser does (one year).
  - Each time the app opens, from scratch or by switching back to it, it MUST check that Plato answers before showing anything the learner can act on. When Plato cannot be reached, then or later, the app MUST say so and offer to try again, instead of a blank or browser error page. That page is drawn by the app itself, since Plato's pages cannot load then.
  - Trying again when Plato is back opens the page the learner was on before the connection was lost in this run of the app; after opening from scratch, it opens Today.
  - Connecting ChatGPT is done from the Plato app on the computer (Edge Cases).
- **FR-007** — On the computer, a Plato app, in Applications and kept in the Dock, MUST open Plato in the browser at the computer's own address, as typing that address does: Today, or the passcode page when the passcode is asked. It is only a shortcut, not a Mac version of Plato, and does nothing else; while Plato is not answering, the browser shows its own error, and Plato restarts by itself (FR-001). Plato also opens in a browser at the private-network address; both addresses open the same Plato and the same data.

#### Backups

- **FR-008** — Plato MUST back itself up once a day, on the same computer, as `npm run db:backup` does, and keep the backups of the last 30 days. Plato keeps answering while a backup runs. A backup that fails is tried again the next day and leaves the earlier backups in place.

#### "Last time"

- **FR-009** — When Read resumes at a saved section (v1.3 FR-012) on a later learning day than the learner last worked on that lesson, the line above that section's heading MUST say how many learning days ago they stopped there, in place of "Picking up where you stopped"; **Read from the start** stays. The heading below already names the section, so the line does not repeat it. Only Read has a saved section; a lesson resumed at Recall or later shows no such line. A learning day is Plato's day, which starts at 04:00 in the learner's time zone. It needs no model call, and shows for as long as the "Picking up" line does today. The wireframes set its words and look.

#### Failure reasons

- **FR-010** — A build step that fails its checks, at Key questions, Scope, Research, Write, Check or Publish, MUST show the learner one plain sentence: which part did not pass, and what they can do (**Try again**, **Rebuild from a step…** or edit the request, v1.4 FR-005, v1.5 FR-005). It names no file, internal name or count of problems. The wireframes set the sentences. The full technical reason stays in the build's activity. A request declined at Key questions keeps the model's own reason (Edge Cases).

#### Light and dark

- **FR-011** — Plato MUST have a button next to Settings, on the phone and on the computer, that switches between light and dark in one press. A screen reader says what the press will do, such as "Switch to dark". The place and look are the maintainer's pick.
  - Until it is pressed, Plato follows the device, as today, also when the device changes while a page is open. After that it stays as chosen, also after a reload and when the device changes. A page never shows the other look first.
  - When a press brings back what the device shows at that moment, Plato follows the device again.
  - Each browser, and the phone app, keeps its own choice, one for each address Plato is opened at (FR-007). It applies to every page of Plato; the player has no button, and the phone app's own "can't be reached" page (FR-006) always follows the device.

#### What a course leaves out

- **FR-012** — On the phone's _Syllabus_, a note on what the course leaves out that takes 5 lines or more MUST show its first 3 lines and a **Show more** button, which shows all of it; **Show less** then shortens it again. A shorter note, and every note on the computer, shows whole. A policy note is a paragraph of its own below it and always shows whole, however long.
  - The lines are counted at the width the page has. When the width or the text size changes, the button follows the new count, and an open note stays open.
  - The button works by keyboard and tells a screen reader whether the note is open. A screen reader reads the whole note either way.
  - While the note is short, a source number in view opens its source, and a hidden one cannot be pressed or reached.

### Changes to the Baseline

- v1 Assumptions: Plato is still desktop-first in a browser, and also has a phone app (FR-006).
- v1 FR-025: on the phone, the scope exclusions on _Syllabus_ may start short; the policy note never does (FR-012).
- v1 FR-028: the _general knowledge_ label is no longer shown to the learner, on text already built too; the check before publication stays the same, and _uncertain_ and _contested_ still show.
- v1.1 FR-001: the passcode still protects Plato, now reached only from the learner's private network (FR-002).
- v1.2 FR-009 and v1.4 FR-005: the reason a part was not built is a plain sentence; the technical one moves to the build's activity (FR-010).
- v1.3 FR-012: on a later learning day, the resume line says how long ago the learner stopped (FR-009).
- The **D** key, which switched light and dark and was shown nowhere, no longer does anything (FR-011).
- Deployment: the documented way to run Plato on the learner's computer is the always-running service; the Docker deployment stays for servers.

### Key Entities

- **Always-running Plato** — The one Plato on the learner's computer that starts at login, holds the learner's data, and is what the phone app, the Plato app on the computer and the computer's browser open (FR-001, FR-004, FR-007).
- **Plato app** — A shortcut on the computer, not a Mac version of Plato, that opens the always-running Plato in the browser at the computer's own address (FR-007). Not the phone app.
- **Last time** — The resume line saying how long ago the learner stopped, shown when Read resumes on a later learning day (FR-009).

## Success Criteria

### Measurable Outcomes

- **SC-001** — On the learner's computer, in one run:
  - after the set-up, Plato asks for the passcode the learner chose, Today shows no courses, and ChatGPT shows _Connected_ after connecting once; the set-up leaves the Plato data already on the computer unchanged;
  - after a log-in, Plato answers within 60 s with no one starting it; after its process is killed, within 30 s;
  - with a fake builder, a build running when the computer sleeps for at least 10 minutes (read from the system's sleep log), longer than v1.1 FR-013's brief outage: after waking it either carries on by itself or shows _Paused_ with **Continue**; either way it finishes, after **Continue** if shown; the fake builder's record shows every completed step once and at most the interrupted step twice;
  - a phone in the private network gets an answer over HTTPS with no certificate warning, and none over plain HTTP; a phone on the same Wi-Fi but outside the private network, and a public address, get no answer; on the computer, the Plato app is in Applications and kept in the Dock, opens the computer's own address (Today, after the passcode on a new browser), and connecting ChatGPT there succeeds, and that address gets no answer from the phone or another device on the Wi-Fi;
  - while Plato idles for 10 minutes, it holds no power assertion keeping the computer awake;
  - a second copy of Plato started against the same data does not start, and the database is unchanged by it;
  - with a fake builder partway through a step, an upgrade does not restart Plato until the build ends or is paused, and no step runs twice.
- **SC-002** — On a TestFlight build on the learner's phone:
  - the first launch asks for the passcode and shows Today with no browser bar; 3 more launches, each after quitting the app, ask for nothing, the last at least 24 hours after the first launch;
  - the app shows its "can't be reached" page within 10 s in each of: the computer asleep, the computer off, and the phone's private-network connection off with the computer awake; each both when the app is opened from scratch and when it is switched back to from the background with a lesson step on screen. After the cause is undone, one **Try again** opens that lesson step in the second case and Today in the first. The computer is turned off only once, so for that cause **Try again** is checked after opening from scratch;
  - with the connection cut partway through a lesson, after the first step is completed, **Try again** returns to the same step, and the completed step is still completed;
  - a lesson step and a review answered on the phone show as answered on the computer's Plato within 2 s of the answer, on reload;
  - the ChatGPT page on the phone has no connect action, shows no address, and says to set up ChatGPT from the Plato app on the computer, as the wireframes word it.
- **SC-003** — With a fake clock over 3 days and a fake builder running: exactly 3 backups are made; a page requested while a backup runs answers within twice its time without one, measured; the build finishes. A backup dated 30 days back stays and one 31 days back is removed. A backup made to fail leaves the earlier ones and is made the next day. One backup restored on a test copy brings back that day's courses and progress, and ChatGPT shows _Not connected_.
- **SC-004** — With a fake clock and the learner's time zone set: a lesson left halfway through Read at 03:59 and resumed at 04:01 shows the wireframes' line for 1 day ago above the saved section's heading, with **Read from the start**; resumed 3 learning days later, the line for 3 days; left at 04:01 and resumed at 23:59 the same learning day, it shows "Picking up where you stopped". A lesson with no saved section shows neither. **Read from the start** works from both lines. Showing the line makes no model call.
- **SC-005** — With a fake builder failing each step's checks in turn: the reason on Syllabus, Today and the build page is the wireframes' sentence for that step, contains no `/`, no slug and no "more problems", and the build's activity still holds the full reason. A request declined at Key questions still shows the model's own reason.
- **SC-006** — On the phone's and the computer's layout, with the device set to light: Plato is light; one press makes it dark, and it is still dark after a reload, on a lesson step, and after the device goes dark and back to light. A second press makes it light, and it then follows the device to dark. The same holds with light and dark swapped. No page is reloaded for a change of the device, and after each reload the first frame already has the right look. A choice in one browser changes nothing in another. The button is found by the name of what it will do, works by keyboard, and is as large to touch as Settings. The player has no button, and the **D** key changes nothing. On the learner's phone, the app keeps its choice after quitting and reopening, and its "can't be reached" page follows the phone.
- **SC-007** — On the phone's layout, at 390 px and at 320 px, with lines counted as drawn and a policy note of at least 5 lines in each case:
  - A note of 4 lines shows whole with no button. One of 5 lines and one of 9 show 3 lines and **Show more**; one press shows every line, and **Show less** brings back the 3.
  - A note of 4 lines at 390 px and 5 at 320 px has no button at the first and has one at the second, also when the width changes with the page open. Opened at 320 px, a note of 9 lines is still open after the width changes to 390 px.
  - The button is found by its role and name, works by keyboard, and says whether the note is open. A screen reader gets the note's whole text while it is short. A source number in view opens its source; a hidden one cannot be reached until the note is open.
  - On the computer's layout, the same text shows whole with no button. In every case the policy note shows whole, with nothing pressed.
- **SC-008** — In a lesson with a claim of each label (v1 FR-028), built before v1.6, whose claims do not use the labels' own words: in Read, in the explanation after an answer and in Reread, the _general knowledge_ claim reads as the text around it, with no label on the page or to a screen reader; the _uncertain_ and _contested_ claims there show theirs. Publication still accepts a body paragraph with only a _general knowledge_ label, and refuses one with no citation and no label.

## Assumptions

- Plato, with its Plato app, is set up once on the learner's computer by the team; the learner does not install anything on the computer.
- The phone app is a thin shell: everything the learner sees is Plato's own pages, except the app's own "can't be reached" page (FR-006). A TestFlight build expires after 90 days, as Agora's does, and the team uploads a new one before then. The learner creates the app in App Store Connect once.
- The learner's computer is a Mac in the same private network as the phone, as for Agora.
- Out of scope: learning offline on the phone, a Mac app with its own window, backups off the computer (iCloud or an external drive), keeping the computer awake, push notifications, a lesson summary, a "key idea so far" in the resume line, which would need a model call or a change to how lessons are built, and a resume line at Recall or later.
