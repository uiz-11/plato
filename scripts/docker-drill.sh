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
#   4. a backup restored onto a fresh volume keeps the subjects and leaves
#      out the credentials (T013, v2 T011).
# Subjects are written straight to SQLite and read back from Today, so the
# running server is what is checked.
set -euo pipefail

image=${1:-plato:ci}
repo=$(cd "$(dirname "$0")/.." && pwd)
name=plato-drill
volume=plato-drill-data
port=${DRILL_PORT:-3200}
passcode=drill-passcode-at-least-20-chars
url=http://127.0.0.1:$port

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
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

add_subject() {
  docker exec "$name" node -e "
    const db = require('better-sqlite3')(process.env.PLATO_DB_PATH);
    const now = Date.now();
    db.prepare(\"INSERT INTO subject (id, name, left_out, created_at, last_worked_at) VALUES (?, ?, '', ?, ?)\").run('$1', 'Drill $1', now, now);
  "
}

# The app's view: a page's text, through the bearer gate.
page() {
  curl -fsS -H "authorization: Bearer $passcode" "$url$1"
}

# The subjects Today shows, sorted, on one line.
subjects() {
  page / |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log([...new Set([...s.matchAll(/Drill ([a-z])\b/g)].map(m=>m[1]))].sort().join(" ")))'
}

expect_subjects() {
  local got
  got=$(subjects)
  if [ "$got" != "$1" ]; then
    docker logs "$name"
    echo "after $2: expected subjects [$1], got [$got]"
    exit 1
  fi
  echo "ok: $2 -> [$got]"
}

start
if docker logs "$name" 2>&1 | grep -q "not on its own mounted volume"; then
  echo "the server warned that /data is not a mounted volume"
  exit 1
fi
expect_subjects "" "first start"

add_subject a
expect_subjects "a" "writing a subject"

docker restart "$name" >/dev/null
wait_ready
expect_subjects "a" "a restart"

docker rm -f "$name" >/dev/null
start
expect_subjects "a" "a new container on the same volume"

# The cron line: the default path, /data/backups/plato-<timestamp>/.
docker exec "$name" npm run db:backup
backup=$( (docker exec "$name" sh -c 'ls -d /data/backups/plato-*' || true) | head -n 1)
backup=${backup##*/}
[ -n "$backup" ] || { echo "db:backup wrote no backup"; exit 1; }
docker cp "$name:/data/backups/." "$offhost/"
add_subject b
expect_subjects "a b" "a write after the backup"

# Restore from the off-host copy, as the README does. It goes into /data/,
# which exists even on a fresh volume.
docker cp "$offhost/$backup" "$name:/data/"
docker exec "$name" npm run db:restore -- "/data/$backup"
docker restart "$name" >/dev/null
wait_ready
docker logs "$name" 2>&1 | grep -q "Restored the database" ||
  { docker logs "$name"; echo "no restore message at start"; exit 1; }
expect_subjects "a" "restoring the backup"
docker exec "$name" sh -c 'ls /data/plato.db.pre-restore-* >/dev/null' ||
  { echo "the replaced database was not kept"; exit 1; }

# The status word beside the ChatGPT connection's light.
connection_status() {
  page /settings/connections | node -e '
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

# 4. A subject the learner has, with ChatGPT connected: the backup keeps the
# subject and leaves out the credentials.
add_subject "kept-subject"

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
expect_subjects "" "a fresh volume"
docker cp "$offhost/full/$full" "$name:/data/"
docker exec "$name" npm run db:restore -- "/data/$full"
docker restart "$name" >/dev/null
wait_ready
names=$(sql "SELECT id FROM subject ORDER BY id")
[[ "$names" == *kept-subject* ]] ||
  { echo "after restore: the subject is gone: $names"; exit 1; }
[ "$(connection_status)" = "Not connected" ] ||
  { echo "after restore: expected Not connected, got [$(connection_status)]"; exit 1; }
if docker exec "$name" sh -c 'ls /data/credentials/*.json >/dev/null 2>&1'; then
  echo "credentials came back with the restore"; exit 1
fi
echo "ok: a fresh-volume restore keeps the subjects, without credentials"

echo "drill passed"
