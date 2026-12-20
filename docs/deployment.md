# Deployment

Plato runs as **one** Docker container, always on, with everything it keeps (the SQLite database, the courses it builds, ChatGPT sign-ins) on a persistent volume mounted at `/data`. SQLite has one writer, so never run two containers on the same volume. The server applies database migrations at start-up.

The same steps deploy Plato on your own computer or on a server. On your own computer you open it at `http://localhost:3000`. On a server you put HTTPS in front of it ([step 6](#6-on-a-server-put-https-in-front)), because the session cookie is sent only over HTTPS.

The *learner* uses the app. Whoever deploys and maintains it follows these steps; often that is the learner too.

For every environment variable, see [Environment](../README.md#environment). For backups and restores, see [Backups](../README.md#backups) and [Restore](../README.md#restore).

## Requirements

- **Docker** with BuildKit, which is the default from Docker Engine 23 and in Docker Desktop. The daemon must be running: `docker ps` answers without an error. On a Linux server, make it start at boot with `sudo systemctl enable --now docker`, so the container comes back after a reboot.
- **git** and **openssl**.
- **Network access while building**, to these hosts over HTTPS:
  - Docker Hub, for the `node` base image: `registry-1.docker.io`, `auth.docker.io`, `production.cloudflare.docker.com`;
  - the npm registry: `registry.npmjs.org`;
  - Google Fonts, for the app's fonts: `fonts.googleapis.com`, `fonts.gstatic.com`;
  - the Debian package mirror: `deb.debian.org` (plain HTTP, port 80);
  - Playwright's Chromium download: `cdn.playwright.dev`, with `playwright.download.prss.microsoft.com` as its fallback.
- **At least 1 GB of memory and one CPU core.** Before it publishes a course it built, the app checks the course's display in headless Chromium, one check at a time, for a few seconds. In tests the app used about 90 MB idle and peaked near 410 MB while checking a four-lesson course. Longer courses need more. While a check runs, the app can be slow to respond for up to about two seconds; the browser runs at low CPU priority.
- **On a server, also**: a domain name that points at it, ports 80 and 443 open, and SSH access as a user that can run `docker`, such as a member of the `docker` group.

## 1. Get the code

```bash
git clone https://github.com/uiz-11/plato.git
```

```bash
cd plato && git checkout main
```

Deploy `main` when its [CI](https://github.com/uiz-11/plato/actions/workflows/ci.yml?query=branch%3Amain) is green. Run every later command from this folder.

## 2. Write the secrets

Write the passcode, the cookie secret and the learner's time zone once into `~/plato.env`. It lives outside the checkout so it is never committed. Set `TZ_NAME` at the start of the command to the learner's [IANA time zone](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones), such as `Europe/London`; a day in Plato starts at 04:00 in that zone.

```bash
TZ_NAME=UTC; if [ -e ~/plato.env ]; then echo "~/plato.env already exists; keeping it"; else printf 'PLATO_PASSCODE=%s\nPLATO_COOKIE_SECRET=%s\nPLATO_TIME_ZONE=%s\n' "$(openssl rand -hex 16)" "$(openssl rand -hex 32)" "$TZ_NAME" > ~/plato.env && chmod 600 ~/plato.env; fi
```

The command never replaces an existing file: new secrets would change the passcode and sign everyone out. To change the time zone later, edit `PLATO_TIME_ZONE` in the file and replace the container as in [Upgrades](#upgrades).

Show the passcode and save it in a password manager:

```bash
grep PLATO_PASSCODE ~/plato.env
```

It unlocks the app. If you write your own passcode instead, it must be at least 20 characters.

## 3. Build the image

```bash
docker build -t plato .
```

The first build takes several minutes. It installs the dependencies, builds the app, and installs headless Chromium for the display check.

## 4. Start the container

```bash
docker run -d --name plato --restart unless-stopped -p 127.0.0.1:3000:3000 -v plato-data:/data --env-file ~/plato.env plato
```

- `-p 127.0.0.1:3000:3000` serves the app on this machine only. On a server, the HTTPS proxy from step 6 is the way in.
- `-v plato-data:/data` keeps the data on the Docker volume `plato-data`, which outlives the container.
- `--restart unless-stopped` restarts it after a crash or a reboot.

If a container named `plato` already exists, Docker refuses to start another. Remove the old one first with `docker rm -f plato`; the volume keeps the data.

## 5. Check that it started

Wait a few seconds, then check all three:

```bash
docker ps --filter name=plato --format '{{.Names}} {{.Status}}'
```

It should show `plato Up …`, not `Restarting` and not nothing.

```bash
docker logs plato
```

It should contain `✓ Ready` and must not contain `Plato cannot start`. The server prints `✓ Ready` before it checks the environment, so `Ready` alone doesn't mean it started. When a setting is wrong, it lists every problem and exits, for example:

```text
Plato cannot start: the environment is invalid (§12.1).
  - PLATO_TIME_ZONE is not a known time zone: "Mars/Base"
```

Fix `~/plato.env`, then run `docker rm -f plato` and step 4 again.

```bash
curl -sI http://localhost:3000/
```

It should answer `HTTP/1.1 307 Temporary Redirect` with `location: /unlock`, the passcode gate.

## 6. On a server: put HTTPS in front

Skip this step on your own computer.

The session cookie is HTTPS-only, so the app can't be unlocked over plain `http://` from another machine. Run a reverse proxy on the server that terminates HTTPS and forwards to `127.0.0.1:3000`. Whatever proxy you use, it must:

- forward the `Host` header the browser sent, with its port, or the app refuses form submissions;
- pass `/api/builds/events` through unbuffered. The app sends `X-Accel-Buffering: no`, which nginx honors; configure other proxies not to buffer `text/event-stream`;
- allow idle reads longer than 15 seconds, the stream's keep-alive interval.

**Caddy** meets all three with its defaults, gets the certificate itself and redirects port 80 to HTTPS. [Install Caddy](https://caddyserver.com/docs/install), put this in `/etc/caddy/Caddyfile` with your domain, and run `sudo systemctl reload caddy`:

```text
plato.example.com {
	reverse_proxy 127.0.0.1:3000
}
```

**nginx**, in a `server` block that already listens on 443 with your certificate (for example from Certbot):

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 1h;
}
```

and a block that redirects plain HTTP, unless Certbot already added one:

```nginx
server {
    listen 80;
    server_name plato.example.com;
    return 301 https://$host$request_uri;
}
```

## 7. Open the app

Open the app in a browser:

- on your own computer, <http://localhost:3000>, in a browser on the same machine. Use Chrome, Edge or Firefox: some browsers drop the HTTPS-only session cookie even on `localhost`, and then the passcode seems to be accepted but the gate keeps coming back;
- on a server, `https://` and your domain, such as `https://plato.example.com`.

Enter the passcode from `~/plato.env`. Plato opens **Today**, with Today, Library, New request and Settings in the sidebar. On a first visit, a dialog offers to build courses with your ChatGPT plan: choose **Continue with ChatGPT** to connect now (on your own computer), or **Not now** to connect later as in step 8.

## 8. Connect ChatGPT

Plato builds the courses the learner requests with the learner's ChatGPT plan. ChatGPT returns its sign-in only to `http://127.0.0.1` on the browser's own machine, so how you connect depends on where Plato runs.

**On your own computer**: in the app opened at `http://localhost:3000`, choose **Continue with ChatGPT** and sign in. It is in Settings, under Connections, and in the offer Today shows on a first visit.

**On a server**: connect from the learner's computer. You need there:

- Node 24 (see `.nvmrc`), and a Plato checkout with `npm ci` run;
- SSH access to the server as a user that can run `docker`.

From that checkout, run (with your SSH user and server):

```bash
npm run chatgpt:connect -- you@plato.example.com
```

Open the address it prints and sign in with ChatGPT. The command reads the server's identity over SSH, so ChatGPT issues the session to the server rather than to your computer. It then sends the session over SSH into the `plato` container and keeps no copy. From then on only the server uses and refreshes it. Run it again to reconnect. Add `--switch` to add another account or workspace, or `--container <name>` if the container has another name.

ChatGPT can't show usage or revoke access for the server separately. To remove access, disconnect in Settings, then remove Plato in ChatGPT settings.

## On your own computer, always running (a Mac)

Instead of Docker, a Mac can keep Plato running from a LaunchAgent, which starts again after a restart or a crash. The steps, the folder, upgrading and going back are in the README under [Always-on service on a Mac](../README.md#always-on-service-on-a-mac). Three things matter here:

- **The passcode.** `bash scripts/mac/service.sh install` asks for it in the terminal, twice, and shows nothing as you type. It needs at least 20 characters, and the script never makes one up: with no terminal and no `PLATO_PASSCODE=` line on its standard input it stops before it builds or writes anything. It is kept only in `env` (mode 600), never in the plist, the log or the shell's history.
- **`Plato.app`.** `bash scripts/mac/make-app.sh /Applications` compiles a small app that opens `http://127.0.0.1:3000/` in your default browser, with Plato's icon. Drag it to the Dock. Use `127.0.0.1`, which is the address ChatGPT returns to; some browsers drop the login cookie on `localhost`.
- **Other data is left alone.** The install writes only into `~/Library/Application Support/Plato/` and the plist. To undo it, run `service.sh uninstall`, which keeps the folder, and delete `Plato.app`. The folder holds your learning record and the passcode, so do not delete it: rename it (for example to `Plato-old`) and delete the renamed folder only when you are sure you do not want the record.

## Upgrades

New code and the courses in `content/` ship in the image. To upgrade, pull `main` when its CI is green, rebuild, and replace the container. The volume keeps the data, and the server migrates the database at start-up.

```bash
git pull && docker build -t plato .
```

```bash
docker rm -f plato
```

```bash
docker run -d --name plato --restart unless-stopped -p 127.0.0.1:3000:3000 -v plato-data:/data --env-file ~/plato.env plato
```

Then check it as in [step 5](#5-check-that-it-started).

### From v1.6 to v2

The first start of v2 on v1.6 data copies the database and the folders `built/`, `course-sources/` and `builds/` into `/data/backups/before-v2-<time>/` on the volume, checks the copy, applies the migrations, and only then removes the courses (README: _Upgrading from v1.6 to v2_). Nothing of the courses is removed unless a complete copy holds it, and a start that is killed finishes what is left at the next start. Before upgrading, make sure the volume has room for two copies of its data: the copy, and the container's own backups.

Check that it worked: `docker logs plato` shows the copy's name and no error, the container is running, and the copy is whole:

```bash
docker exec plato sh -c 'C="$(ls -d /data/backups/before-v2-????????-?????? | sort | tail -1)" && ls "$C"'
```

It lists `built`, `course-sources`, `builds`, `plato.db` and `release.txt` (the last only if the launcher knew the release it came from; a server install has none). Then open Plato, and **Settings** shows ChatGPT as **Connected**.

To go back, stop the container, keep the volume as it is, and start v1.6 on the copy. Build v1.6 again from its tag (`git checkout v1.6`, then the build above under another name), and run it on a new volume made from the copy:

```bash
docker rm -f plato
docker volume create plato-data-v16
docker run --rm -v plato-data:/from -v plato-data-v16:/to alpine sh -c 'C="$(ls -d /from/backups/before-v2-????????-?????? | sort | tail -1)" && cp -R "$C"/. /to/ && rm -f /to/release.txt'
```

Start the v1.6 image with `-v plato-data-v16:/data` and the same environment file. What the learner did in v2 stays in the old volume, and is not merged. The ChatGPT credentials are not in the copy: connect ChatGPT again in Settings.

Each rebuild leaves the previous image behind, untagged. Remove old ones with:

```bash
docker image prune -f
```

## Stop, start and remove

- Stop: `docker stop plato`. Start again: `docker start plato`.
- Logs: `docker logs plato`, or `docker logs -f plato` to follow them.
- Remove the container but keep the data: `docker rm -f plato`.
- Remove everything, including all progress and built courses: `docker rm -f plato && docker volume rm plato-data`. Take a [backup](../README.md#backups) first if there is anything to keep.
