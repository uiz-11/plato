# Deployment

Plato runs on a server the learner runs: **one** container from the `Dockerfile`, always on, with everything it keeps on a persistent volume at `/data`. SQLite has one writer, so never run two containers on the volume. The server applies database migrations at start-up.

This guide covers a local deployment (for trying the production build, or for an agent checking a change), a production server, and the extra steps a sandboxed cloud container needs. For the environment variables, see [Environment](../README.md#environment). For backups and restores, see [Backups](../README.md#backups) and [Restore](../README.md#restore).

## Local deployment

Run the same image as production on your own machine. You need Docker and a checkout of the branch to deploy. For the development server instead, see [Development](../README.md#development); it needs Node 24 (`.nvmrc`).

1. Write the secrets once into an env file **outside the checkout**, so they are never committed:

   ```bash
   printf 'PLATO_PASSCODE=%s\nPLATO_COOKIE_SECRET=%s\nPLATO_TIME_ZONE=UTC\n' "$(openssl rand -hex 16)" "$(openssl rand -hex 32)" > ~/plato.env && chmod 600 ~/plato.env
   ```

2. Build the image from the repository root:

   ```bash
   docker build -t plato .
   ```

3. Start the container. Remove an earlier one first: two containers on one volume corrupt the database.

   ```bash
   docker rm -f plato 2>/dev/null; docker run -d --name plato --restart unless-stopped -p 3000:3000 -v plato-data:/data --env-file ~/plato.env plato
   ```

4. Open <http://localhost:3000> and unlock it with `PLATO_PASSCODE` from the env file.

To start from empty data, remove the volume as well: `docker rm -f plato && docker volume rm plato-data`.

### Verify

A deployment is up when all of these hold:

- `docker ps` shows `plato` as `Up`, not `Restarting`.
- `docker logs plato` shows `✓ Ready` and no list of environment problems. If the environment is wrong, the server lists every problem and exits with status 1.
- `curl -sI http://localhost:3000/` answers `307` with `location: /unlock`, the passcode gate.
- In a browser, entering the passcode at `/unlock` leads to **Today**, with Today, Library, New request and Settings in the sidebar. A first visit also shows the *Build courses with your ChatGPT plan* dialog.

An agent can check the last point with Playwright:

```js
// node verify.cjs ~/plato.env
const { chromium } = require('playwright');
const pass = require('fs').readFileSync(process.argv[2], 'utf8').match(/PLATO_PASSCODE=(.*)/)[1];
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('http://localhost:3000/');           // redirects to /unlock
  await page.locator('input[type=password]').fill(pass);
  await page.keyboard.press('Enter');
  await page.waitForURL('http://localhost:3000/');
  console.log(await page.locator('body').innerText()); // should include "Today"
  await page.screenshot({ path: 'today.png' });
  await browser.close();
})();
```

### In a sandboxed cloud container

Agent sandboxes such as Claude Code on the web route traffic through a proxy that re-signs TLS with its own CA and allows only some hosts. Running the steps above there unchanged hits three problems:

| Symptom | Cause | Fix |
| --- | --- | --- |
| `failed to connect to the docker API at unix:///var/run/docker.sock` | The daemon isn't running. | Start it in the background with `dockerd > dockerd.log 2>&1 &` and wait until `docker ps` answers. |
| `npm ci` fails with `SELF_SIGNED_CERT_IN_CHAIN` | Build containers don't trust the proxy's CA. | Build from a copy of the Dockerfile that installs the CA, below. |
| The Chromium step fails with `Unable to locate package …` | Debian's mirrors (`deb.debian.org`) are blocked or plain HTTP. | Leave that step out of the copy, below. |

**Don't change the repository's `Dockerfile` for this.** Write a copy outside the checkout (the path of the CA bundle depends on the sandbox; in Claude Code on the web it is `/root/.ccr/ca-bundle.crt`):

```bash
CA_DIR=/root/.ccr   # the folder holding ca-bundle.crt
OUT=/tmp/Dockerfile.local
python3 - "$OUT" <<'PY'
import sys
d = open('Dockerfile').read()
d = d.replace('ENV NEXT_TELEMETRY_DISABLED=1', '''ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=ccr ca-bundle.crt /etc/ssl/certs/ccr-ca.crt
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ccr-ca.crt \\
    npm_config_cafile=/etc/ssl/certs/ccr-ca.crt \\
    SSL_CERT_FILE=/etc/ssl/certs/ccr-ca.crt''', 1)
start = d.index('RUN --mount=from=deps,source=/app/node_modules/playwright-core')
end = d.index('# The SQLite file lives')
d = d[:start] + d[end:]
open(sys.argv[1], 'w').write(d)
PY
```

```bash
docker build --network host --build-context ccr="$CA_DIR" -f /tmp/Dockerfile.local -t plato .
```

Then run and verify as above. The image works, with one limit: without Chromium, the display check of a course the app builds itself fails, so in-app builds can't publish. Browsing, studying, requests and settings all work. If the sandbox's network allows a Debian mirror, keep the Chromium step and point apt at the mirror over HTTPS instead.

`localhost:3000` in a cloud sandbox is reachable only inside that sandbox, and the container goes away with the session. Use it to check a change, not to host the app.

## Production server

The steps a learner follows on the server that hosts Plato.

### First start

On the server, from a checkout of `main`, write the secrets once into `~/plato.env`, outside the checkout (set your own time zone):

```bash
printf 'PLATO_PASSCODE=%s\nPLATO_COOKIE_SECRET=%s\nPLATO_TIME_ZONE=UTC\n' "$(openssl rand -hex 16)" "$(openssl rand -hex 32)" > ~/plato.env && chmod 600 ~/plato.env
```

```bash
docker build -t plato .
```

```bash
docker run -d --name plato --restart unless-stopped -p 3000:3000 -v plato-data:/data --env-file ~/plato.env plato
```

Keep the passcode from `~/plato.env` in your password manager. You need it to unlock the app and, as `PLATO_PASSCODE`, for the operator commands.

### Upgrades

For new code or operator-built courses, which ship in the image: pull `main` when CI is green, rebuild, and replace the container. The volume keeps the data.

```bash
git pull && docker build -t plato .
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

