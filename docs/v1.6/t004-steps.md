# T004 steps: Plato on the maintainer's computer

Steps for [T004](tasks.md), written to be reviewed before the day. Nothing here is run until the day is booked with the maintainer: until then no script touches her data, port 3000 or the private network's settings (tasks.md, Tests).

The steps are in three parts, so that her part is as short as it can be:

1. **Before** — done by the engineer, with no one there. Its tests use a test label, folder and port.
2. **With her** — about 10 minutes of hers, each step with its minutes and where she does it.
3. **After** — read back by the engineer, with no one there.

`<name>` is the computer's private-network name, `<old>` the folder her Plato uses today, `<new>` is `~/Library/Application Support/Plato`. The repository holds no private-network name, so the real one is typed on the day.

## To read the morning of the day

Read only: the private network's `status` and `serve status`, `lsof` on port 3000, `pmset -g`. Nothing is changed to look.

| Need | Read | If it is not so |
| --- | --- | --- |
| HTTPS certificates on for her private network | `status --json` lists a certificate name | She turns them on in the private network's admin page: **DNS**, then **HTTPS Certificates**. The engineer does not. |
| Serve and Funnel settings | `serve status` and `funnel status` | If Serve asks for approval the first time, she follows the link it prints (W4). Anything already served stops the day: it is not ours to replace. |
| Port 3000 | `lsof -iTCP:3000 -sTCP:LISTEN` | A Plato that runs is stopped by her in W1. Anything else listening stops the day. |
| Her phone on the private network | The phone is listed online | Part 2 needs it with the private network app installed and on. |
| Node | `/opt/homebrew/bin/node` exists | The install script says so and stops. |
| Computer sleep | `pmset -g` | B3 sleeps the computer by hand whatever the setting, and needs her at the end. |

To settle before the day, because the repository cannot say:

- Which folder her Plato uses today (`<old>`), and how it is started. Two ChatGPT connections exist on this computer, so which is hers is confirmed before anything moves, by looking at the folders only.
- Which phone to test with.
- The day and time. B3 sleeps the computer for 10 minutes or more, and every program running on it stops meanwhile.

## Part 1 — Before, no one there

All of it on the test copy: label `local.plato.t004test`, folder `/tmp/plato-t004-test` (not under Application Support), port 3187, the fake ChatGPT server on its own port. None of it reads `<old>`.

### B1 — Install the service on the test label (10 min)

```bash
PLATO_MAC_HOME=/tmp/plato-t004-test PLATO_MAC_LABEL=local.plato.t004test PLATO_MAC_PORT=3187 bash scripts/mac/service.sh install
```

T002 checks the 60 s; here it only has to come up. Undo: `service.sh uninstall` with the same three variables, then delete the folder.

### B2 — The progress reaches another device within 2 s (10 min)

The private network forwards the test copy on a second HTTPS port, so the real port 443 stays unused:

```bash
tailscale serve --bg --https=8443 http://127.0.0.1:3187
```

A fixture build runs. From this computer, through the private-network name (the same forwarding a phone goes through), `curl -N https://<name>:8443/api/builds/events` (signed in with the test passcode) on the build event stream records when each event arrives. The first event for a step must arrive within 2 s of the server writing it, read from the server's log. The forwarding holding events back would show as events arriving together, late.

This does not need her or her phone. It changes the private network's Serve setting for the time of the test. Undo: `tailscale serve --https=8443 off`; `tailscale serve status` says "No serve config".

### B3 — A build survives 10 minutes of sleep (20 min, the computer sleeps)

A fixture build is started, then the computer is put to sleep with `pmset sleepnow` for at least 10 minutes, then woken. After waking the build must be _Building_ or finish, and end _Done_, or _Paused_ with **Continue** after 2 minutes, as SC-001 says; **Continue** is pressed once if needed, and the fixture model's call log shows no step twice but the one cut off.

This one puts **her whole computer** to sleep, so every program on it stops, including the colleagues' sessions. It needs a quiet time of her choosing (after work is best) and a key pressed by her to wake it: waking on a timer needs an administrator password, which these steps do not ask for. She does not need to be there during the 10 minutes. Undo: nothing to undo; nothing is left running but the test label, removed in B4.

### B4 — Take the test copy away (2 min)

`tailscale serve --https=8443 off`, `service.sh uninstall` with the test variables, delete `/tmp/plato-t004-test`. Check: `tailscale serve status` empty, nothing on 3187 and 8443, `launchctl list` has no `t004test`.

### B5 — Plato.app, built and looked at (5 min)

Compiled with `osacompile` from the one line in the plan, given `scripts/mac/Plato.icns`, in a test folder (not Applications). Open it: a browser opens `http://127.0.0.1:3000/` (it will not answer, since nothing is there yet; the address is what is checked). Undo: delete it.

## Part 2 — With her, about 10 minutes of hers

She is at the computer, with her phone. The engineer runs every command; she is asked for the clicks and the looking.

| Step | Where | Minutes | What |
| --- | --- | --- | --- |
| W1 | Computer | 1 | She closes her Plato (the way she opened it), and confirms no build is running. The engineer reads the database, read-only, to see that no build is _Building_. |
| W2 | — (engineer) | 3 | A backup of `<old>` with `db:backup`; counts of courses, progress rows and the passcode's hash are written down; `<old>`'s folders are moved to `<new>/data/` (a rename on the same disk, so nothing is copied and nothing left to start by mistake); the passcode, cookie secret and time zone are read from her current settings and piped into `service.sh install`, without being printed; the service starts. |
| W3 | Computer | 1 | She opens `http://127.0.0.1:3000/` in Safari. It must show Plato with her courses, with no passcode page if her browser was signed in, and ChatGPT as _Connected_ (Settings). If it says _Not connected_, see "If something is wrong". |
| W4 | Computer | 0–1 | The engineer runs `tailscale serve --bg --https=443 http://127.0.0.1:3000`. If it prints an approval link, she opens it and approves. Funnel stays off: `tailscale funnel status` is read after. |
| W5 | Phone | 3 | With the private network on, Safari at `https://<name>/`: the passcode page, with the padlock and no warning. Then `http://<name>/`: no answer. Then the private network turned off, on the same Wi-Fi: `https://<name>/` does not open, and neither does `http://<the computer's Wi-Fi address>:3000/`. Then the private network back on. The engineer reads each result off her screen. |
| W6 | Computer | 1 | `Plato.app` is put in Applications and the Dock by the engineer. She clicks it once: Safari opens Plato at `127.0.0.1:3000` and the icon is Plato's. |

Undo, in the reverse order:

- **W6** — Drag `Plato.app` out of the Dock and delete it from Applications.
- **W5** — Nothing was changed.
- **W4** — `tailscale serve --https=443 off`; `tailscale serve status` says "No serve config".
- **W3** — Nothing was changed.
- **W2** — Going back to the old way, in this order: `service.sh stop`, `service.sh uninstall`, move the folders from `<new>/data/` back to `<old>`, delete `<new>`. The backup made in W2 is the last resort and is kept until part 3 is done. Her own folders are moved, never copied, so there is one set of ChatGPT credentials all along.
- **W1** — She starts her Plato as before.

### If something is wrong

- **_Not connected_ in W3** — The credentials are moved with the data, so this means they did not move. The engineer stops, checks `<new>/data/credentials/` against the backup's list, and only if they are really gone does she sign in again with **Continue with ChatGPT** (3 minutes, Safari at `127.0.0.1:3000`). The numbers are not compared again until it is Connected.
- **The passcode page asks, and hers does not work** — The passcode was not carried over; the engineer stops and undoes W2.
- **A warning in W5** — Not accepted. The certificate is not hers to accept; the engineer undoes W4 and looks.

## Part 3 — After, no one there

Read back by the engineer (T004's Verify):

- The database's courses, progress and passcode compare equal to the numbers written down in W2, read through SQLite with the service stopped for the moment of reading.
- ChatGPT is _Connected_ without being connected again (checked in W3, once more the next day).
- `lsof` shows the service on `127.0.0.1:3000` only; the computer's Wi-Fi address refuses the port; `tailscale serve status` shows port 443 only; `tailscale funnel status` shows nothing.
- `kill -9` of the service: back and answering within 30 s, with its data.
- The next day, after 04:00 in her time zone, `data/backups/` holds one backup, and none from the day before the move is lost.
- `docs/deployment.md`'s "On your own computer" part and `docs/contributing.md`'s line on where real builds are submitted are in the PR, and say the same as W2 to W6. Her old checkout's way of starting Plato is not used again.

The W2 backup is deleted by her, when she is sure, not before part 3 is done.
