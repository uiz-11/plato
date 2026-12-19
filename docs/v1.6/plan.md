# Implementation Plan: Plato v1.6

**Branch** — `docs/v1.6-plan` | **Date** — 2026-12-14 | **Spec** — [Plato v1.6](spec.md)

**Input** — [Feature specification](spec.md) and [wireframes](wireframes/index.html)

**Baseline** — Plato v1.5 (tag `v1.5`). Line references are to `main` at `bc9bdd1`.

## Summary

Plato runs on the learner's Mac as a login service: launchd keeps one Node server running from a release folder, on the computer's own address only, and Tailscale puts HTTPS in front of it for the learner's own devices. The server takes a lock beside its database, so a second copy cannot start; it makes the daily backup; and it applies an upgrade itself when no build is running. The phone app is one native screen around a web view, with its own "can't be reached" page. On the Mac, the Plato app is a one-line AppleScript that opens the browser. In the web app, the ChatGPT card says where to connect, the resume line counts learning days, and a failed step shows a fixed sentence. There is no new table and no migration.

## Technical Context

As in [v1.5](../v1.5/plan.md#technical-context). Changes:

- **Language** — Swift for the phone app, shell for the service scripts. The server stays TypeScript on Node ≥ 24.
- **Dependencies** — No new npm package and no Swift package. The computer needs Homebrew's `node` and the Tailscale app, both installed there; building the phone app needs Xcode and the maintainer's Apple developer account, as Agora's does.
- **Storage** — The database is unchanged. The always-running Plato keeps its data in one new folder ([On the computer](#on-the-computer)).
- **Testing** — Vitest and Playwright as today. The phone app has XCUITests on the iOS Simulator against a fake Plato.
- **Environment** — One new variable, `PLATO_SERVICE=1`, set only by the service. It turns on what belongs to the always-running Plato: the daily backup, applying a staged upgrade, and the ChatGPT card's line for the private network.

## Constitution Check

- Learner data stays on the learner's computer. Backups stay there too, without ChatGPT credentials (v1.1).
- Plato listens on `127.0.0.1` only. Devices outside the private network have no route to it (FR-002).
- No model call is added.
- The repository is public: the computer's private-network name, the passcode and the Apple team ID are never committed.

## Project Structure

### Documentation (this feature)

```text
docs/v1.6/
├── spec.md          # Learner requirements
├── plan.md          # Design decisions
├── tasks.md         # Implementation and release checks
├── decisions.md     # Decisions made during tasks
└── wireframes/      # Can't reach Plato, the ChatGPT card, last time, failure reasons
```

### Source Code (repository root)

```text
scripts/mac/                                  Install, upgrade, launcher, Plato.app
instrumentation.ts, lib/db/                   The lock; the daily backup
lib/builds/runner.ts                          Apply a staged upgrade between builds
lib/env.ts, README.md, docs/deployment.md     PLATO_SERVICE; running on your own computer
lib/chatgpt/install.ts, components/plato/chatgpt/   The card at the private-network address
components/plato/player/read-place.tsx        The resume line
lib/builds/present.ts, components/plato/builds/     Failure sentences
ios/                                          The phone app and its tests
```

**Structure Decision** — The phone app lives in this repository, because its bridge and Plato's pages change together.

## Implementation Details

### On the computer

FR-001, FR-002. Everything is in `~/Library/Application Support/Plato/`, apart from the LaunchAgent:

| Path | What it holds |
| --- | --- |
| `data/` | `plato.db`, `built/`, `course-sources/`, `credentials/`, `builds/`, `backups/` |
| `env` | Passcode, cookie secret and time zone, readable only by the learner's user |
| `releases/<commit>/` | One built Plato: the standalone server with the backup and restore scripts, as the Docker image has them |
| `current` | Link to the release that runs |
| `before-upgrade/` | The data as it was before the last upgrade ([Upgrades](#upgrades)) |
| `run.sh` | The launcher that launchd starts |
| `plato.log` | The server's output |

- **Service** — A LaunchAgent, as Agora's: starts at login and restarts after any exit. launchd waits at most 10 s between starts, inside SC-001's 30 s. The launcher reads `env`, sets `HOSTNAME=127.0.0.1`, `PORT=3000` and `PLATO_SERVICE=1`, and runs `current`'s `server.js`. The plist holds no secret.
- **Own copy** — The service never runs from a checkout, since teammates build in those.
- **Node** — Homebrew's `node`, by its full path. `better-sqlite3` 13 ships Node-API binaries, so a Homebrew upgrade of Node does not break a release.
- **Display check** — The install script downloads the Chromium build that matches the release's `playwright-core`.
- **Private network** — `tailscale serve` forwards HTTPS on the computer's private-network name to `127.0.0.1:3000`, and keeps doing so after a restart. Only port 443 is served, so plain HTTP gets no answer. Funnel, which would make Plato public, stays off. Plato needs no change: it already reads the forwarded host and protocol (`install.ts:31-33`).
- **Empty at first** — The service starts with an empty `data/`. At set-up the learner types the passcode on the computer: run in a terminal with no `env` yet, `service.sh install` asks for it twice without showing it, and refuses one under 20 characters (`lib/auth/config.ts`) before it builds or writes anything. The install script makes the cookie secret. She then connects ChatGPT once, in the app. Plato data already on the computer stays where it is, untouched.
- **Power** — Plato takes no power assertion. Nothing is added to keep the computer awake (FR-003).

### One Plato per database

FR-004. At start-up, before a staged restore and before migrations, the server opens `plato.lock` beside the database as a SQLite file and holds an exclusive transaction on it until it exits. If the lock is taken, it logs that another Plato is using this data and exits with status 1, having written nothing.

- Tried on this computer: a second process is refused, and after `kill -9` of the first a new one gets the lock at once. A PID file would be left behind by a kill.
- It applies to every server, `next dev` and Docker included. Scripts that read the database or stage a restore do not take it.
- A Plato older than v1.6 does not know the lock. It does not open this data by itself: a server opens only the database its `PLATO_DB_PATH` names, and the folder is new, so no old checkout or script names it.
- Real builds for release checks stay in the team's own data folder, with its own ChatGPT connection, as today. No test course appears in the learner's Library.

### Upgrades

FR-005: "an upgrade waits until no build is running". The server decides when, because only its runner starts builds; a script that looked at the database could stop Plato just as the next build starts.

1. `npm run mac:upgrade`, in a clean checkout of the commit to release, builds Plato, copies it to `releases/<commit>/` and links it as `next`.
2. Before each decision on the queue (`runner.ts`, `tick`), the runner looks for `next`. If it is there and no build is _Building_, it starts no more builds, waits for a running backup to end, renames `next` to `ready` and exits. An idle runner looks every 5 s.
3. The launcher sees `ready` and removes it. With no Plato running, it copies `data/`, without `credentials/` and `backups/`, under a temporary name, and renames it to `before-upgrade/` when it is complete, in place of the last copy. Then it points `current` to the new release and starts it. If the copy fails, it logs why and starts the current release; someone runs `mac:upgrade` again. `ready` is gone either way, so a later restart never changes the release.

- After a crash during a build, the build is still _Building_, so the same release starts again and finishes it first.
- A paused build does not hold an upgrade (FR-005). A release that cannot resume a paused build must say so in its plan.
- To go back, the README gives the steps: with the service stopped, rename `data/` to `after-upgrade/` and `before-upgrade/` to `data/`, move `credentials/` and `backups/` across, and link the previous release. Whole folders change places, because a `plato.db-wal` left beside an older `plato.db` would write the newer data into it. What was learned since the upgrade stays in `after-upgrade/` and is not merged. A daily backup would not do here: it leaves out queued and paused builds, and their work has spent plan usage. ChatGPT credentials are not copied, since the current ones stay valid. The last 2 releases are kept.

### Sleep and wake

FR-003 needs no new code. After waking, a call to ChatGPT that was cut off fails as a temporary problem and the runner retries it (`drive.ts`): either it goes through, or after 2 minutes the build is _Paused_ with **Continue**. Committed steps replay, and the interrupted one repeats once. A connection that died silently is noticed by Node's `fetch` after at most 5 minutes. SC-001 checks this with a real sleep.

### Daily backup

FR-008. With `PLATO_SERVICE=1`, the server checks at start-up and every 10 minutes whether the current learning day (04:00 to 04:00) has a backup. If not, it runs `scripts/db-backup.ts` as a child process, so pages and builds go on while files are copied.

- **Complete or absent** — A backup is written under a temporary name and renamed when it is complete, for `db:backup` too. Today one killed midway leaves a folder with the database but not the courses, which would pass for that day's backup. Leftovers are removed at the next backup.
- **Once a day** — A backup is `backups/plato-<timestamp>/`, as `db:backup` names it, with the server's clock, so tests can move it. One try per learning day: a failed one is logged and tried again the next day, or after a restart. A day on which the computer was off has no backup; the next start makes one.
- **30 days** — After a backup succeeds, folders with that name whose timestamp is more than 30 days old are removed. Other files in `backups/` are left alone.
- The Docker deployment keeps its cron lines (README, Backups).

### The phone app

FR-006. One view controller holds a `WKWebView`, with the launch screen and the _Can't reach Plato_ page drawn natively over it, following wireframes A1–A5 and their rules table. The web view's default data store keeps the session cookie, so the passcode is asked once.

- **Address** — The private-network name is built in from a file that is not committed, as Agora's is. A build without it fails.
- **Timeout** — 6 s, in the wireframes' range (at least 5 s, and the page within 10 s). It covers the check and every page load, from its first request to its response, because the web view's own limit is 60 s. The web view's own time, before that request and from the response until the page begins to draw, is not counted: it says nothing about Plato. It has 30 s each time, after which _Can't reach Plato_ shows too.
- **An early failure is tried again** — A network error, 502, 503 or 504 before the 6 s are over is not final: the app tries again until they are. The private network may need a moment after the phone wakes, and Plato a few seconds to restart.
- **The check** — A request for a small static file of Plato's, on a new connection and past every cache, so that only a running Plato answers it. Any answer counts, a redirect to the passcode page included, except 502, 503 and 504.
- **Can't reach Plato** — The wireframes' rule: no answer before the timeout, a network error, or 502, 503 or 504. Any other answer is Plato's.

| When | What the app does |
| --- | --- |
| Opening from scratch | Loads Today under the launch screen and makes the check at the same time, with no pill. If either can't reach Plato, _Can't reach Plato_ shows; Plato's answer for the page ends the check. |
| Switching back to a Plato page | Taps are blocked and the keyboard is closed from the moment the app goes to the background, so nothing gets through on return. The app makes the check, with the pill from 1 s. On an answer, Plato's page is as it was; otherwise _Can't reach Plato_ shows. |
| Switching back to _Can't reach Plato_ | The same as **Try again**: the learner has often just turned the private network on. |
| In use, loading another page | If the load can't reach Plato, _Can't reach Plato_ shows. A load stopped by a newer one, or by the app because the link goes to Safari, is not a failure. |
| In use, an action or a move inside Plato | Plato's pages use `fetch` for these, which the web view does not report. A script the app adds to each page tells it when a `fetch` to Plato fails, gets a 502, 503 or 504, or has had no answer for 3 s, and again every 3 s while it still waits. Each time the app makes the check, with no pill, fade or blocked taps, and shows _Can't reach Plato_ only if the check fails, because a `fetch` also fails when the learner leaves a page. The page shows at most 9 s after the connection is lost. |
| **Try again** | Makes the check; then loads the last page that was open in this run, or Today after opening from scratch. Loading it again takes the step from what Plato saved, with any unsent text from the page's own storage (v1 SC-002). |

- **Links** — A link to another site opens in Safari. A Plato link that opens a new tab, as a lesson's source numbers do (`citation-chip.tsx`), opens in a sheet over the lesson; the web view ignores such a tap unless the app handles it.
- **The sheet** — Its bar has the title "Sources" and **Done**, and swiping down closes it too; the lesson stays as it was underneath. It shows only the course's sources, at the one tapped. A style the app adds to the sheet's web view hides the rest of the page (the header, the tabs, the build indicator, the course header, the connection notice), so the same lesson can't be opened twice. If the sheet can't reach Plato, it closes and _Can't reach Plato_ shows; the sheet's page never counts as the last page that was open.
- **Layout** — The web view fills the safe area, and the app paints the rest in the page's background colour. Plato's phone layout is unchanged.
- **Web content closed by iOS** — The app loads the last page again.
- **Release** — A script archives and uploads the app, as Agora's `ios_upload.sh` does. CI builds and tests it on a macOS runner when `ios/` changes.

### The Plato app on the computer

FR-007. `Plato.app` is compiled by `osacompile` from one line, `open location "http://127.0.0.1:3000/"`, given Plato's [icon](#the-icon), and put in Applications and the Dock when Plato is set up. `127.0.0.1` is the address ChatGPT returns to, and signing in there works in Safari.

### The icon

Plato has none: `app/favicon.ico` is the Next.js starter's. The phone app and `Plato.app` each need one, so one design is drawn and the maintainer picks it: a 1024 px opaque PNG for the phone app, an `.icns` for `Plato.app`, and a new `favicon.ico`, so the browser tab matches.

### The ChatGPT card

FR-006, Edge Cases; wireframes B. `appOrigin` already tells the computer's own address from any other (`install.ts:42`). At any other address, with `PLATO_SERVICE=1`, the card follows the wireframes' B table: the Mac line replaces the server command, and each action that goes through ChatGPT's sign-in has no button and is greyed in ⋯. Without the variable, a server shows the command as today. The server action already starts no ChatGPT sign-in there (`app/actions/settings.ts`), so the card is not the only guard. The first-visit offer opens Settings, as the wireframes' last B row says.

The two ⋯ menus with `gap-2` on a phone (`connection-settings.tsx:317`, `build-view.tsx:836`) lose it, at any address.

### Last time

FR-009; wireframes C. The saved section is a draft with the time it was saved (`read-place.tsx`, `draft.updated_at`). When Read resumes, the line compares that time's learning day with today's, using the server's time zone and `learningDay` (`lib/engine/day.ts`), and picks the wireframes' words.

- **What "last worked" needs** — Today the time changes only when the learner reaches another section. Someone who reads for five minutes inside one section on Tuesday would be told on Wednesday that they stopped on Monday. So leaving Read saves the section again with the time they left, if the learner has scrolled since Read opened or since they last left it. Switching away from the phone app or the browser tab is leaving too, though the page stays open. Looking at Read and leaving without scrolling changes nothing.
- The words are chosen once when Read opens, so the line does not change while it is on screen.

### Failure sentences

FR-010; wireframes D. One pure function in `lib/builds/present.ts` makes the sentence from the build's kind, the step that failed, the part's name and whether the state offers an action. Every place that gives the reason today calls it: Today's card, the request tile, Syllabus's ⓘ, the build page, what the build page tells a screen reader (`announcement`, `present.ts:312`), and the toast.

- **Stored reason** — `build.not_built_reason` keeps the technical text, so builds that failed before v1.6 get the sentence too, and the activity keeps the full reason as today (`machine.ts:279-281`).
- **Declined** — A request Key questions declined is told from a failed check as `requests.ts:549-554` does: it failed before its last try. It keeps the model's own reason.
- **Missing course** — "Its course can't be opened on this server. The server log says why." (`status.ts:323`) is not a failed check and keeps its words.
- **Second part** — Shown where the wireframes' table says, from the same checks that offer the actions (`canRebuild`, `canTryAgain`). ChatGPT blocking builds removes it for a lesson or checkpoint build only; a course build can still be edited and rebuilt from ⋯.
- **Look** — Only the failed step's row changes (D2).

## Complexity Tracking

| Choice | Why | Simpler option rejected |
| --- | --- | --- |
| The runner applies upgrades | No build can start between the check and the stop | A script that checks the database and restarts Plato: it can interrupt a build that has just started (FR-005) |
| A backup timer in the server | Runs at the next start when the computer was off | A launchd calendar job: skipped when the computer is off at that time |
| A native phone app | FR-006 needs a page that shows when Plato's own pages cannot load, and TestFlight | Adding Plato to the home screen: no page of its own when Plato is down |
| `PLATO_SERVICE` | The private network and a Docker server both reach Plato over HTTPS through a proxy, and need different cards | Guessing from the host name |

## What the maintainer does

Each is once, and the team says when:

1. Turn on HTTPS certificates in the Tailscale admin console; they are off today. The certificate puts the computer's private-network name in a public log, as every HTTPS certificate does. The name can be seen, but Plato still cannot be reached.
2. Create the app in App Store Connect, as for Agora.
3. Pick the icon (T010). Be there when Plato is set up, to choose the passcode and connect ChatGPT (T004).
4. During the release checks, lend her phone; on the first day be at the computer to wake it from two sleeps, one of at least 10 minutes, to log out and in, and to turn it off and on again once; and open the app once more that evening and once on the next day, at least 24 hours after the first launch. If the code that connects ChatGPT has changed since T004, connect it once more, on a test copy (T011).

## Release checks

- CI, with the phone app's tests, and SC-003 to SC-005 from their tasks.
- SC-001 on the maintainer's computer and SC-002 on her phone, on the release build.
- No real build: no prompt changes.

### Release check results (T011)

Run on the release build, server code at `e3b9914` (the build the maintainer's service runs; `5a81069`, the last v1.6 commit before the v2 tables, has the same server code). A test copy under its own label, folder and port ran beside her own Plato, with the fixture builder and a fake ChatGPT. Entries marked _computer_ were read on the computer; the others are the maintainer's report from her phone, which the team could not see.

The phone app's build was not written down on days 1 and 2. The maintainer reports that the app was 1.6 (2) at the first launch (21:02 on 2026-12-17) and at the third (about 21:05 on 2026-12-18); build 2 was uploaded at 19:30 on 2026-12-17. This rests on her word. Builds 1 and 2 differ only in `ios/`; the server is the same.

**Day 1 (2026-12-17), test copy**

| Check | Result |
| --- | --- |
| Opens with no browser bar; a lesson step and a review answered on the phone | Passed. On the computer both were in the database within 1.5 s (_computer_). |
| Connection cut and **Try again** mid-lesson | Passed (her report). |
| Opening from scratch, switching back, dark mode | No anomaly (her report); one cold-start time was given for the three cases, so it is not a measure of each. |
| VoiceOver reads the failing page | **Not tested, and will not be: the maintainer's decision.** She could not operate VoiceOver on day 1 and skipped the step; the rule in T006's Verify and D48 stays as it is, and the app's tests only see the announcement sent (T006, D48). |
| Sleep of under a minute | Passed (_computer_: slept 20:26:12 to 20:26:53, woken by a key; a first try was woken early and redone). |
| Sleep of at least 10 minutes, fixture build held inside a step | Passed (_computer_). Held build count 1 before sleep. `Entering Sleep` 20:28:26, one `DarkWake` at 20:38:21 (not a key), `Wake` by key 20:50:50: 22 min 24 s. After waking the build was still building, and finished once released. The builder's call log has 17 calls for each of the 2 builds, the same counts as an uninterrupted run, no step twice. |
| Log out and in | Passed (_computer_). Login 20:55:42; the service answered at 20:55:53, 11 s later (limit 60 s). `kill -9` of its process: answering again after 1 s (limit 30 s). |
| Computer turned off and on | Service answered by 21:00:24 after the boot at 20:59 (_computer_). The phone showed _Can't reach Plato_ while it was off, and **Try again** opened Today (her report). |

The test copy, its folder and its worktree were removed after, and the address was pointed back at her own Plato (`tailscale serve status` read back: 443 to `127.0.0.1:3000`, tailnet only; `tailscale funnel status` shows it off).

**Day 1 (2026-12-17), her own Plato**

| Check | Result |
| --- | --- |
| First launch with the passcode she chose; Today shows her courses; no browser bar; the icon on the home screen | Passed (her report). First launch 21:02. |
| Second launch (after quitting the app) asks for nothing | Passed (her report). |
| The ChatGPT page has no connect action, shows no address, and says to set it up on the computer | Passed (her report). |
| Private network off: _Can't reach Plato_ within 10 s from scratch; on again, **Try again** opens Today | Passed (her report). |
| Public address gets no answer: cellular, private network off, the computer's private-network name, the home's public address on 443 and 3000 | Reported as all unreachable (her word: she did not say which addresses she tried). |
| Same Wi-Fi, outside the private network: the computer's Wi-Fi address on 3000 and 443; plain HTTP on the private name | No answer (_computer_, from the computer itself, so it shows what listens, not a second device). Port 3000 listens on `127.0.0.1` only. |
| HTTPS to the private name | 200 with the certificate verified and no warning (_computer_). |
| `Plato.app` in Applications and the Dock | Yes (_computer_). |
| While idle for 10 minutes, Plato holds no power assertion | Passed (_computer_), on a second run. 42 samples of `pmset -g assertions`, 21:35:36 to 21:45:52 on 2026-12-18 (10 min 16 s, 15 s apart): the service's process (pid 835, the one listening on port 3000) held none in any of them. No phone check was planned in that time; whether she touched the app is not known. Other programs held assertions (each Claude session's `caffeinate`), so only Plato held none. The first run (40 samples, 21:02:16 to 21:12:02 on 2026-12-17: also none) lasted 9 min 46 s, which is 14 s short of 10 minutes, and began in the minute of her first launch, so it is not counted. |

**Not run on her computer.** _A second copy started against the same data does not start_ and _an upgrade does not restart Plato until the build ends or is paused_ have test evidence only (T001's and T002's tests). The maintainer accepted both on that evidence, and the result that rests on her word (the public addresses she tried), as passed.

**Day 2 (2026-12-18), her own Plato**

| Check | Result |
| --- | --- |
| Third launch, after quitting the app, at least 24 hours after the first launch (21:02 on 2026-12-17): asks for nothing and opens on Today | Passed (her report): she quit the app and opened it again at about 21:05 on 2026-12-18 (the time of her message), was not asked for the passcode, and saw Today straight away. That is about 24 hours 3 minutes after the first launch, so the 24 hours are met by about 3 minutes, on two times that are not exact. |

No log on the computer records a launch: the service writes no request log, and `plato.db` was last changed at 21:00 on 2026-12-17, before the first launch. So both launch times and the missing passcode rest on her word; this row cannot be checked on the computer.

**SC-002, in sum.** On her own Plato three launches were made (the first with the passcode; the second on day 1 and the third on day 2, each after quitting the app, asked for nothing), all by her report. This is the maintainer's decision: one launch on day 2 instead of three, so SC-002 now says 2 more launches, the last at least 24 hours after the first.

**Day 2 (2026-12-18), the Sources sheet, on the phone (T007)**

On 1.6 (2). Each row is her short report; nothing here was seen on the computer.

| Check | Result |
| --- | --- |
| Phone dark: the sheet is dark from the moment it opens, also while empty (D53) | Passed (her report): 0 white flashes in 3 openings. She did not say whether she saw the sheet empty, so the empty case rests on T006's tests. |
| Plato light on a dark phone: the bar, the sheet and the pill have Plato's look (D52) | Reported light. She did not name the bar, the sheet and the pill one by one, so which parts she looked at is not recorded. The pill is covered by T006's tests only. |
| Plato dark on a light phone (D52) | Reported dark, the same limit. |
| Plato following the phone, the phone switched between light and dark with the sheet open: the bar, the sheet and the page change together (D52) | Passed (her report): they changed together. The direction or directions she switched are not recorded. |
| The loading pill (D46) in the looks above | **Not seen.** She did not mention it. It shows only when the sheet is still empty after 2 s, which a fast connection may never do. Not counted as checked here; T006's tests cover it. |

**Closing v1.6.** T007 is ticked on this record. T011 is ticked on the maintainer's decision to accept as passed what had no direct check: the two SC-001 checks with test evidence only, and the public-address result on her word. Also her decision: VoiceOver reading "Still can't reach Plato." is not tested (above). The loading pill and the parts of the sheet she did not name are written as not seen or not named, above.

## Open questions

None.
