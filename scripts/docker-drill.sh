#!/usr/bin/env bash
# Restart and restore drill against the Docker image (§12.2, T22). It runs the
# docs/deployment.md and the README's Backups and Restore steps (v1.1 T012).
#
#   scripts/docker-drill.sh [image]   (default plato:ci)
#
# Starts the image on a named volume, then checks that:
#   1. data written to the database survives a container restart, and a
#      replacement container on the same volume;
#   2. a scheduled-style `npm run db:backup` writes a backup that, copied off
#      the host and back with `docker cp`, `npm run db:restore` plus a restart
#      puts back as the database was at the backup;
#   3. the server's end of `chatgpt:connect` connects the app (T013);
#   4. a backup restored onto a fresh volume keeps the courses the app
#      published and their Done builds, and leaves out the credentials and
#      unfinished builds (T013);
#   5. the display check passes on a fixture course in the image, with the
#      image's own Chromium (T014).
# Requests are written straight to SQLite and read back through the pipeline
# endpoint, so the running server is what is checked.
set -euo pipefail

image=${1:-plato:ci}
repo=$(cd "$(dirname "$0")/.." && pwd)
name=plato-drill
display=plato-drill-display
volume=plato-drill-data
port=${DRILL_PORT:-3200}
passcode=drill-passcode-at-least-20-chars
url=http://127.0.0.1:$port

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
  docker rm -fv "$display" >/dev/null 2>&1 || true
  [ -z "${offhost:-}" ] || rm -rf "$offhost"
}
trap cleanup EXIT
cleanup
offhost=$(mktemp -d)
# plato.env, as docs/deployment.md writes it.
printf 'PLATO_PASSCODE=%s\nPLATO_COOKIE_SECRET=%s\nPLATO_TIME_ZONE=UTC\n' \
  "$passcode" drill-cookie-secret >"$offhost/plato.env"

start() {
  docker run -d --name "$name" --restart unless-stopped -p "$port:3000" -v "$volume:/data" \
    --env-file "$offhost/plato.env" "$image" >/dev/null
  wait_ready
}

wait_ready() {
  for _ in $(seq 1 30); do
    if curl -fsS "$url/unlock" -o /dev/null 2>/dev/null; then return; fi
    sleep 1
  done
  docker logs "$name"
  echo "server did not start"
  exit 1
}

add_request() {
  docker exec "$name" node -e "
    const db = require('better-sqlite3')(process.env.PLATO_DB_PATH);
    db.prepare('INSERT INTO course_request (id, text, created_at) VALUES (?, ?, ?)').run('$1', 'Drill $1', Date.now());
  "
}

# The open requests' ids, sorted, one per line.
requests() {
  curl -fsS -H "authorization: Bearer $passcode" "$url/api/pipeline/requests" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).map(r=>r.id).sort().join(" ")))'
}

expect_requests() {
  local got
  got=$(requests)
  if [ "$got" != "$1" ]; then
    docker logs "$name"
    echo "after $2: expected requests [$1], got [$got]"
    exit 1
  fi
  echo "ok: $2 -> [$got]"
}

start
if docker logs "$name" 2>&1 | grep -q "not on its own mounted volume"; then
  echo "the server warned that /data is not a mounted volume"
  exit 1
fi
expect_requests "" "first start"

add_request a
expect_requests "a" "writing a request"

docker restart "$name" >/dev/null
wait_ready
expect_requests "a" "a restart"

docker rm -f "$name" >/dev/null
start
expect_requests "a" "a new container on the same volume"

# The cron line: the default path, /data/backups/plato-<timestamp>/.
docker exec "$name" npm run db:backup
backup=$( (docker exec "$name" sh -c 'ls -d /data/backups/plato-*' || true) | head -n 1)
backup=${backup##*/}
[ -n "$backup" ] || { echo "db:backup wrote no backup"; exit 1; }
docker cp "$name:/data/backups/." "$offhost/"
add_request b
expect_requests "a b" "a write after the backup"

# Restore from the off-host copy, as the README does. It goes into /data/,
# which exists even on a fresh volume.
docker cp "$offhost/$backup" "$name:/data/"
docker exec "$name" npm run db:restore -- "/data/$backup"
docker restart "$name" >/dev/null
wait_ready
docker logs "$name" 2>&1 | grep -q "Restored the database" ||
  { docker logs "$name"; echo "no restore message at start"; exit 1; }
expect_requests "a" "restoring the backup"
docker exec "$name" sh -c 'ls /data/plato.db.pre-restore-* >/dev/null' ||
  { echo "the replaced database was not kept"; exit 1; }

# The app's view: a page's text, through the bearer gate.
page() {
  curl -fsS -H "authorization: Bearer $passcode" "$url$1"
}

# The status word beside the ChatGPT connection's light.
connection_status() {
  page /settings | node -e '
    let s = ""
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const m = s.match(/data-slot="connection-status"[^>]*>([\s\S]*?)<\/span>/)
      console.log(m ? m[1].replace(/<[^>]*>/g, "").trim() : "")
    })'
}

sql() {
  docker exec "$name" node -e "
    const db = require('better-sqlite3')(process.env.PLATO_DB_PATH);
    console.log(JSON.stringify(db.prepare(process.argv[1]).all()));
  " "$1"
}

# 3. Connect: what `chatgpt:connect` runs over SSH after signing in on the
# learner's computer with the server's host ID.
host_id=$(docker exec "$name" node scripts/chatgpt-import.mjs info |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).hostId))')
case "$host_id" in urn:uuid:*) ;; *) echo "no host id: $host_id"; exit 1 ;; esac
node -e '
  const scopes = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct".split(" ");
  console.log(JSON.stringify({ name: "Drill", record: {
    issuer: "https://auth.openai.com", subject: "drill-user", email: "drill@example.test",
    client_id: "oaiapp_drill", ext_agent_host_id: process.argv[1], id_token: null,
    access_token: "drill-access", refresh_token: "drill-refresh", token_type: "Bearer",
    expires_in: 3600, scopes, saved_at: new Date().toISOString(), earliest_refresh_at: null } }));
' "$host_id" | docker exec -i "$name" node scripts/chatgpt-import.mjs import | grep -q '"outcome":"connected"' ||
  { echo "the import did not connect"; exit 1; }
[ "$(connection_status)" = "Connected" ] ||
  { echo "after the import: expected Connected, got [$(connection_status)]"; exit 1; }
docker exec "$name" sh -c 'ls /data/credentials/*.json >/dev/null' ||
  { echo "no credentials file on the volume"; exit 1; }
echo "ok: chatgpt-import -> Connected"

# 4. A course the app built and published, with its Done build, and a build
# still running. The course is the leap-years fixture under a suffixed id.
course=leap-years-7d1l
done_request=00000000-0000-4000-8000-00000000000c
mkdir -p "$offhost/$course"
cp -R "$repo/e2e/fixtures/content/courses/leap-years/." "$offhost/$course/"
sed "s/^id: leap-years$/id: $course/" "$repo/e2e/fixtures/content/courses/leap-years/course.yaml" >"$offhost/$course/course.yaml"
docker exec "$name" mkdir -p /data/built/courses
docker cp "$offhost/$course" "$name:/data/built/courses/$course"
docker exec "$name" sh -c "printf '{\"courses\": [{\"id\": \"$course\", \"requestId\": \"$done_request\", \"publishedAt\": \"2026-12-01T00:00:00.000Z\"}]}\n' > /data/built/published.json"
add_request "$done_request"
add_request d
docker exec "$name" node -e "
  const db = require('better-sqlite3')(process.env.PLATO_DB_PATH);
  const now = Date.now();
  db.prepare(\"INSERT INTO build (id, seq, request_id, origin, state, stage, course_id, progress, created_at, finished_at, updated_at) VALUES ('done-build', 1, '$done_request', 'app', 'done', 'publish', '$course', 1000, ?, ?, ?)\").run(now, now, now);
  db.prepare(\"INSERT INTO build (id, seq, request_id, origin, state, pause_reason, created_at, updated_at) VALUES ('running-build', 2, 'd', 'app', 'paused', 'usage_limit', ?, ?)\").run(now, now);
"
library=$(page /library)
grep -q "Why leap years exist" <<<"$library" ||
  { echo "the built course is not in the library"; exit 1; }

docker exec "$name" npm run db:backup
full=$(docker exec "$name" sh -c 'ls -d /data/backups/plato-* | sort | tail -n 1')
full=${full##*/}
rm -rf "$offhost/full"
mkdir "$offhost/full"
docker cp "$name:/data/backups/$full" "$offhost/full/"
contents=$(cd "$offhost/full/$full" && find . -type f | sort | tr '\n' ' ')
case "$contents" in
  *credentials*) echo "the backup has credentials: $contents"; exit 1 ;;
esac
echo "ok: the backup holds $contents"

# A fresh volume: a new server, then the restore.
docker rm -f "$name" >/dev/null
docker volume rm "$volume" >/dev/null
start
expect_requests "" "a fresh volume"
docker cp "$offhost/full/$full" "$name:/data/"
docker exec "$name" npm run db:restore -- "/data/$full"
docker restart "$name" >/dev/null
wait_ready
docker logs "$name" 2>&1 | grep -q "1 built courses" ||
  { docker logs "$name"; echo "the built catalog was not restored"; exit 1; }
library=$(page /library)
grep -q "Why leap years exist" <<<"$library" ||
  { echo "the restored course is not in the library"; exit 1; }
builds=$(sql "SELECT id, state FROM build ORDER BY id")
[ "$builds" = '[{"id":"done-build","state":"done"}]' ] ||
  { echo "after restore: expected only the Done build, got $builds"; exit 1; }
[ "$(connection_status)" = "Not connected" ] ||
  { echo "after restore: expected Not connected, got [$(connection_status)]"; exit 1; }
if docker exec "$name" sh -c 'ls /data/credentials/*.json >/dev/null 2>&1'; then
  echo "credentials came back with the restore"; exit 1
fi
echo "ok: a fresh-volume restore keeps the course and its Done build, without credentials or unfinished work"

# 5. T014: the display check in the image, with its PLATO_CHROMIUM_PATH. A
# throwaway container, because the preview route needs test hooks, which the
# drill's server never has. The image has no tsx; node runs the check's source.
docker create --name "$display" -e PLATO_TEST_HOOKS=1 \
  -e PLATO_CONTENT_DIR=/tmp/content --env-file "$offhost/plato.env" "$image" >/dev/null
docker cp "$repo/e2e/fixtures/content" "$display:/tmp/content"
docker cp "$repo/scripts/lib/display-check.ts" "$display:/app/scripts/"
docker start "$display" >/dev/null
docker exec "$display" sh -c 'test -x "$PLATO_CHROMIUM_PATH"' ||
  { echo "the image has no PLATO_CHROMIUM_PATH browser"; exit 1; }
docker exec "$display" node --input-type=module -e '
  const { displayCheck, formatDisplayCheck } = await import("/app/scripts/display-check.ts")
  const app = {
    baseURL: "http://127.0.0.1:3000",
    headers: { authorization: `Bearer ${process.env.PLATO_PASSCODE}` },
  }
  let ready = false
  for (let i = 0; i < 30 && !ready; i++) {
    ready = await fetch(`${app.baseURL}/unlock`).then((r) => r.ok, () => false)
    if (!ready) await new Promise((r) => setTimeout(r, 1000))
  }
  if (!ready) throw new Error("the display container did not start")
  const result = await displayCheck({ app, courseId: "how-encryption-works", outDir: null })
  console.log(formatDisplayCheck(result))
  process.exitCode = result.ok ? 0 : 1
' || { docker logs "$display"; echo "the display check failed in the image"; exit 1; }
echo "ok: the display check passes in the image"

echo "drill passed"
