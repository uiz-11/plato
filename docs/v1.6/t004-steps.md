# T004 steps: Plato on the maintainer's computer

Steps for [T004](tasks.md), to be reviewed before the day. Her Plato starts empty: she chooses a passcode and connects ChatGPT once, and Plato data already on the computer is not used, moved, changed or deleted (FR-001).

Nothing here is run until the day is booked. Until then no script touches her data, port 3000 or the private network's settings (tasks.md, Tests), and the service is tried only under a test label, folder and port. The search for `plato.db` (P0) is agreed, by file name only, in her home folder, without opening any file. The sleep test is not part of this day: it is done in T011, on a test copy beside her running Plato.

The steps are in four parts, so that her time is as short as it can be:

1. **Before** — the engineer alone, on a test copy.
2. **The private network** — with her and her phone, first thing on the day.
3. **Set-up** — with her.
4. **After** — the engineer alone.

Her time in all: about 15 minutes in one visit, the sum of the steps (part 2's 3 to 4 and part 3's 11 to 12), to be booked as 20 so that a sign-in that goes wrong does not end the visit, and what she does beforehand (see "To read on the day": 0 to 7 minutes, read when the day is booked). Every number below is a step's own, and this is the one total.

In time the order is 1, then 2 and 3 as one visit, then 4: parts 2 and 3 are the same meeting.

`<name>` is the computer's private-network name, `<new>` is `~/Library/Application Support/Plato`. The repository holds no private-network name, so the real one is typed on the day.

## To read on the day

Read when the day is booked, not after she has sat down: the two needs that only she can meet (HTTPS certificates, the private network's app on her phone) can stop the visit, so what she must do beforehand is told to her then, with its minutes (0 to 7 in all). The rest is read again just before the visit.

Read only: the private network's `status`, `serve status` and `funnel status`, `lsof` on port 3000, `pmset -g`. Nothing is changed to look.

| Need | Read | If it is not so |
| --- | --- | --- |
| HTTPS certificates on for her private network | `status --json` lists a certificate name | She turns them on in the private network's admin page: **DNS**, then **HTTPS Certificates** (about 2 minutes). The engineer does not. |
| Serve and Funnel | `serve status` and `funnel status` | The first `serve` may print an approval link: she opens it (step N1). Anything already served stops the day: it is not ours to replace. |
| Port 3000 | `lsof -iTCP:3000 -sTCP:LISTEN` | Anything listening stops the day. |
| Her phone on the private network | Listed online, with the private network's app installed | Part 2 and S7 need it, and only she can install it and sign in (about 5 minutes). |
| Her browser | The computer's default browser | Every step on the computer uses it, not Safari: some browsers drop the login cookie on a local `http` address (`docs/deployment.md`), and hers is the one that is her own. `Plato.app` opens it. The phone steps use Safari on the phone. |
| Node | `/opt/homebrew/bin/node` exists | The install script says so and stops. |

## Part 1 — Before, the engineer alone

On a test copy: label `local.plato.t004test`, folder `/tmp/plato-t004-test`, port 3187, the fake ChatGPT on its own port. Nothing here reads or lists her folders.

The LaunchAgent passes only three variables, so the test copy's own `env`, in `/tmp/plato-t004-test/env`, gets the extra lines the fixture needs: `PLATO_TEST_HOOKS='1'`, `PLATO_BUILDER_FIXTURE='leap-years'`, `PLATO_CHATGPT_FAKE_URL='http://127.0.0.1:<fake port>'`, and `PLATO_BUILDER_CALL_LOG`. They go in after `install` and the service is restarted. They are never written to `<new>/env`: her `env` is made once by `install`, by S1, and holds three lines. Only part 2 uses this test copy, and N4 removes it before part 3; part 3 never uses it.

### P1 — The passcode question (10 min)

On the test label, through a pseudo-terminal, since the engineer's session has no terminal anyone can type into; the first real Terminal is S1. The whole `service.sh install` is run, not `write-env`: it asks twice and shows nothing while it is typed; two that differ, and one under 20 characters, are each refused with no release built, no download and no file written; a good one gives a service that answers. A passcode with an apostrophe, such as a sentence with "don't" in it, is accepted, the service starts, and the passcode signs in; it is in no screen output, plist or `plato.log`. The passcode is in `env` (mode 600), not in the plist, the log or the shell's history. D31. The script never makes a passcode up: when none was obtained (standard input at `/dev/null`, or a pipe with no `PLATO_PASSCODE=` line, and no terminal) it is refused like the other two.

### P2 — The release and Chromium, ready before she sits down (about 10 min, timed)

The first install builds Plato and downloads Chromium, which she should not wait for. With the day booked, make both in `<new>`, with the same functions `install` uses (`make_release`, `download_chromium` in `scripts/mac/lib.sh`), from the commit to release, in the clean checkout `install` will be run from, after `npm ci` there. `install` then finds a release of the same commit; from another checkout, or another commit, it would build again while she waits:

```bash
PLATO_MAC_HOME="$HOME/Library/Application Support/Plato" bash -c '. scripts/mac/lib.sh; make_release && download_chromium'
```

`<new>` then holds `releases/` and `browsers/` and no `data/`, no `env`, no link. `install` finds the release complete, links it and starts. The time of `install` after this is measured on the test label first; if it is more than 1 minute, S1 says so. Undo: `rm -r <new>/releases <new>/browsers` (after S1's undo, the same two folders in the renamed one), which hold nothing of hers.

### P3 — `Plato.app` (5 min)

Compiled by `scripts/mac/make-app.sh` in a test folder, not in Applications; only the script, the icon and the signature are checked (`osadecompile` of its script, the icon file against `scripts/mac/Plato.icns`, `codesign --verify`). It is not opened: with nothing on port 3000 it would only open a browser on her screen. It is first opened in S2. If nothing opens, `http://127.0.0.1:3000/` is typed by hand. Undo: delete it.

### P0 — The search for other Plato data

A search of her home folder for `plato.db` lists the folders that hold Plato data; all but the team's checkouts, so the team's own data folder is on the list. It is read-only: it looks at file names, sizes and modification times, and opens no file. She has agreed to it. Result: two files, both in the team's own data folder (`plato-t014-data`, and its `t012-backup`); nothing else. That folder is not deleted between S0 and S5, or the before-and-after comparison would not match.

## Part 2 — The private network, with her and her phone (3 to 4 min of hers; the same visit as part 3)

A test copy (label, folder and port of part 1) is forwarded on a second HTTPS port, so the real port 443 stays unused until S6. A fixture build is held inside a step with the builder gate (`/api/test/builder-gate`, as T002's tests do) and released one step at a time, at least 3 s apart; fixture builds alone end in under a second and would show nothing.

| Step | Where | Minutes | What |
| --- | --- | --- | --- |
| N1 | Computer | 0–1 | The engineer runs `tailscale serve --bg --https=8443 http://127.0.0.1:3187`. If it prints an approval link (the first use of Serve), she opens it and approves. |
| N2 | Computer | — | First check, by the engineer, and the one that carries the 2 s: a small script reads `https://<name>:8443/api/builds/events` (signed in with the test passcode) and stamps each event with the computer's clock when it arrives, and stamps each gate release with the same clock. Each event of a released step arrives within 2 s of its release. It is another path than the phone's, so it is recorded as indirect. |
| N3 | Phone | 3 | What the phone adds, judged by her: she opens `https://<name>:8443/` in Safari and signs in with the test passcode, 20 of the same letter, which is quick to type on a phone (the step is timed on its first run, and the minutes here are changed to what it took). She watches the fixture build's page. In a Terminal window a small script releases one gate step when she presses Return, prints the step's number, and asks "does the phone show it? y/n" before it will release the next; no one calls anything aloud. At least 5 steps pass, each answered y. An answer of n, or none within 30 seconds, fails N3: the script writes the step number and the time and stops, and does not ask again. The seconds on her phone are not measured; the 2 s rest on N2. |
| N4 | Computer | — | Away again: `tailscale serve --https=8443 off`, then the test label is uninstalled and its folder deleted. `serve status` shows no config, nothing listens on 3187 or 8443. |

Undo: N4 is the undo. If Serve was approved, that stays approved; it changes nothing by itself.

## Part 3 — Set-up, with her (11 to 12 minutes of hers)

She is at the computer with her phone. The engineer runs every command except where marked. Plato's own data folders are untouched throughout.

| Step | Where | Minutes | What |
| --- | --- | --- | --- |
| S0 | — | — | Just before: `lsof` on the folders P0 listed shows no process using them, and each folder's files with their sizes and modification times are listed. The team submits no build until S5. |
| S1 | Computer, Terminal | 2 | The engineer opens a separate Terminal window with `service.sh install` typed and ready, and does not run it from the engineer's own session, which has no terminal she can type into. She presses Return in that window. It asks "Passcode:" and, after she types it, "Again:"; nothing shows while she types, not even dots. She chooses it, at least 20 characters, and types it only there, never in a chat, where it would be kept. The service starts. |
| S2 | Computer | 1 | The engineer opens `Plato.app`; her browser shows the passcode page; she types her passcode. Today shows no courses. |
| S3 | Computer | 3 | In Settings, **Continue with ChatGPT**, and she signs in. If "You're using your ChatGPT plan" shows, **Got it**. ChatGPT shows _Connected_. This is done on the computer, before the phone. |
| S4 | Computer | 1 | The engineer stops and starts the service once. She reloads: still signed in, still _Connected_. |
| S5 | — | — | `lsof` and the file lists of S0 again: the same. The team may submit builds again. |
| S6 | Computer | 0–1 | The engineer runs `tailscale serve --bg --https=443 http://127.0.0.1:3000` (the approval link of N1, if it was not needed then). `serve status` shows only 443; `funnel status` shows nothing. |
| S7 | Phone | 3 | With the private network on, Safari opens `https://<name>/`: the passcode page, with no warning; she signs in. Then the private network off, on the same Wi-Fi: `https://<name>/` does not open, nor does `http://<the computer's Wi-Fi address>:3000/`. Then the private network back on. Plain HTTP is checked from the computer: `curl http://<name>/` gets no answer; on the phone only that the address shown is never `http://`, since Safari may turn it into `https://` by itself. |
| S8 | Computer | 1 | `Plato.app` is put in Applications and the Dock by the engineer. She clicks it once: Plato opens in her browser, with Plato's icon. |

Her time: S1 to S4 and S8 on the computer, S7 on the phone, 11 to 12 minutes with P2 done ahead; part 2's 3 to 4 come before it in the same visit, so 15 in all (the total at the top).

### Undo, in the reverse order

- **S8** — Drag `Plato.app` out of the Dock and delete it from Applications.
- **S7, S5, S4, S2** — Nothing was changed.
- **S6** — First: `tailscale serve --https=443 off`, so the phone cannot reach a half-removed Plato; `serve status` says no config.
- **S3** — Not undone by **Disconnect**: it revokes the session at ChatGPT. Removing the service leaves the connection where it is, in `<new>/data/credentials/`.
- **S1** — `service.sh stop`, then `service.sh uninstall`; then `<new>` is **renamed**, `mv <new> <new>.undone-<date>`, not deleted: it may already hold her passcode, her ChatGPT connection and what she built. She decides later whether to delete it.
- **P2, P3** — `<new>` is renamed by S1's undo, so they are deleted in the renamed folder (`<new>.undone-<date>/releases` and `browsers`), or left there with it for her to decide. Before S1 they are deleted in `<new>`.

## Part 4 — After, the engineer alone

- `lsof` shows the service on `127.0.0.1:3000` only; the computer's Wi-Fi address refuses the port.
- `kill -9` of the service: back and answering within 30 s, her browser still signed in, ChatGPT still _Connected_.
- The next day, after 04:00 in her time zone, `<new>/data/backups/` holds one backup.
- `docs/deployment.md`'s "On your own computer" part says the same as S1 to S8.
- SC-001's "after a log-in Plato answers within 60 s" is T011's, which logs out and in on its first day; here only the kill is checked.

## Result of the day

Set up on the maintainer's computer from commit 4757564; every step done so far went as written except N3, which needed a second run. Done after that: S8's first click on the Dock icon (reported by the maintainer, not observed by anyone else: see S1–S8 below), the `kill -9` check and the 04:00 backup (Part 4), below.

- **P0–P3**: `plato.db` was found twice, both in the team's data folder. The release and Chromium were made in 14 s, so `install` took under 1 s. `Plato.app` was checked as a script, icon and signature. The passcode question was run through a pseudo-terminal on the test label: two that differ, and one under 20 characters, were refused with nothing written; a sentence with an apostrophe was accepted and signed in, and appeared in no output, plist or log.
- **N1–N4**: Serve needed no approval link. N2 over the private network: the next event came 709, 579, 488, 393 and 296 ms after the five releases (indirect). N3 failed the first time (no answer within 30 s: she did not know what to look at on the phone); the second time all five steps were answered y. The test copy was removed and `serve status` was empty.
- **S1–S8**: the passcode was typed only by her, in a Terminal window. `env` has mode 600 and three lines; the plist and the log hold no `PLATO_PASSCODE`. After the restart she was still signed in and ChatGPT was still _Connected_. The 181 files of the team's data folder were the same before and after, line by line. Serve showed only 443 and Funnel was off. On the phone `https://<name>/` opened the passcode page with no warning; with the private network off, it and the Wi-Fi address did not open. `Plato.app` is in Applications and the Dock; its first click was reported by the maintainer: she clicked it and Plato opened in her browser. Nobody else saw it, and she did not say whether the icon was Plato's, so the icon was not checked.
- **Part 4**: the service listens on `127.0.0.1:3000` only and the Wi-Fi address refuses the port. The `kill -9` check was done once no course was being built, with her agreement: the service's process was killed, and within 1 s launchd started a new one, still the same release (e3b991402cd2). Its data was as before: the four builds done, the one request, one ChatGPT connection with one credentials file, `integrity_check` ok, three backups. Her browser was still signed in. The backup of the next day, made at 04:09 in her time zone, is in `data/backups/` (three backups in all).
- **Left over**: `data/` holds a `plato.lock-journal` that the plan does not list; it was reported to the lead and is not part of the check.

