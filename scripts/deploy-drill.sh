#!/usr/bin/env bash
# Deploy and rollback drill for `npm run server` (docs/v1.2 plan: Verification,
# tasks T002). It deploys fixture commits that layer on plato:ci, so once the
# server side deploys (T006–T011) the real backup, restore and migration
# checks run, without building Plato again.
#
#   scripts/deploy-drill.sh
#
# It runs the command on this machine, the server's way without --host. SSH
# runs are release evidence (T013). The operator side runs with
# PLATO_TEST_HOOKS=1, which replaces its CI check: the drill names each
# fixture commit.
#
# It restarts Docker to show the app comes back as after a reboot: with
# `sudo systemctl restart docker`, or the command in DRILL_RESTART_DOCKER
# where Docker is not a systemd service.
#
# The server side uses the real names: container `plato`, volume `plato-data`,
# ~/plato.env, ~/.plato and the checkout ~/plato. So run it only where Plato
# is not deployed; it refuses to start if any of those exist, and removes
# them when it ends.
#
# Fixtures, commits on `main` of a throwaway origin the checkout fetches from:
#   unchanged        plato:ci as it is
#   exits            exits at start-up
#   migration        adds a migration, which plato:ci then counts as newer
#   migration-exits  applies that migration, then exits at start-up
#   next             plato:ci again, as a newer commit to upgrade to
#   broken           fails to build
#   side             plato:ci on a branch other than main
# Each story's cases come with its task (T006–T011).
set -euo pipefail

# Associative arrays, and empty arrays under `set -u`, need bash 4.4.
if ((BASH_VERSINFO[0] < 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] < 4))); then
  echo "scripts/deploy-drill.sh needs bash 4.4 or newer, not $BASH_VERSION" >&2
  exit 2
fi

repo=$(cd "$(dirname "$0")/.." && pwd)
base=plato:ci
checkout=$HOME/plato
if [ "$repo" -ef "$checkout" ]; then
  echo "scripts/deploy-drill.sh uses $checkout as the server's checkout, so run it
from a clone elsewhere, not from $repo." >&2
  exit 2
fi
port=${DRILL_PORT:-3300}
passcode=drill-passcode-at-least-20-chars
if [ $# -gt 0 ]; then
  echo "usage: scripts/deploy-drill.sh" >&2
  exit 2
fi

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

step() { echo "==> $*"; }

docker image inspect "$base" >/dev/null 2>&1 ||
  fail "$base is missing; build it first: docker build -t $base ."

# --- Server state ------------------------------------------------------------

# Every image built from a fixture carries this label, so a killed drill's
# images are listed too.
drill_label=org.plato.deploy-drill

# What a deploy leaves on the server, and any image built from a fixture.
server_state() {
  docker ps -a --format '{{.Names}}' | grep -xE 'plato|plato-previous' || true
  docker volume ls --format '{{.Name}}' | grep -x plato-data || true
  docker image ls --filter "label=$drill_label" \
    --format 'image {{.Repository}}:{{.Tag}} {{.ID}}'
  local path
  for path in "$HOME/plato.env" "$HOME/.plato" "$checkout"; do
    [ ! -e "$path" ] || echo "$path"
  done
}

# Removes the server state and the images this run built from its fixtures.
reset_server() {
  docker rm -f plato plato-previous >/dev/null 2>&1 || true
  docker volume rm plato-data >/dev/null 2>&1 || true
  # The pin plato.sh tags, only on an image a fixture built.
  [ "$(docker image inspect -f "{{ index .Config.Labels \"$drill_label\" }}" plato:previous 2>/dev/null)" != true ] ||
    docker image rm plato:previous >/dev/null 2>&1 || true
  rm -rf "$HOME/plato.env" "$HOME/.plato" "$checkout"
  local sha
  for sha in "${fixture_shas[@]}"; do
    docker image rm "plato:$sha" >/dev/null 2>&1 || true
  done
}

# The fixture checks' container, volume and image, and every image built from
# a fixture: rebuilding plato-drill-fixture leaves the previous build untagged,
# and only this run's carry the label, as the drill refuses to start otherwise.
remove_fixture_run() {
  docker rm -f plato-drill-fixture >/dev/null 2>&1 || true
  docker volume rm plato-drill-fixture-data >/dev/null 2>&1 || true
  docker image rm plato-drill-fixture >/dev/null 2>&1 || true
  docker image ls -q --filter "label=$drill_label" | sort -u |
    xargs -r docker image rm -f >/dev/null 2>&1 || true
}

# One drill at a time, as they share all of the above.
command -v flock >/dev/null || fail "flock is missing; install util-linux."
command -v timeout >/dev/null || fail "timeout is missing; install coreutils."
exec 9>"$HOME/.plato-deploy-drill.lock"
flock -n 9 || fail "another deploy drill is running here."

# The drill removes only what it made. A drill killed before its cleanup
# leaves its state behind, and the next one refuses until that is removed.
left=$(server_state)
[ -z "$left" ] || fail "Plato looks deployed here, or a killed drill left this behind,
so the drill would replace it. Remove it by hand once that is checked:
$left"
docker container inspect plato-drill-fixture >/dev/null 2>&1 &&
  fail "the container plato-drill-fixture is left from a killed drill; remove it."
docker volume inspect plato-drill-fixture-data >/dev/null 2>&1 &&
  fail "the volume plato-drill-fixture-data is left from a killed drill; remove it."

fixture_shas=()
work=
# The server's containers go first: an image a container still uses can't be
# removed, and a leftover labelled image makes the next drill refuse.
cleanup() {
  reset_server || true
  remove_fixture_run
  [ -z "$work" ] || rm -rf "$work"
}
trap cleanup EXIT
work=$(mktemp -d -t plato-deploy-drill.XXXXXX)

# --- Fixture commits ---------------------------------------------------------

origin=$work/origin.git
git init -q -b main "$work/fixtures"
fixtures() { git -C "$work/fixtures" "$@"; }
fixtures config user.name "Deploy drill"
fixtures config user.email "deploy-drill@plato.invalid"

# commit_fixture <name> <Dockerfile lines>: commits a fixture whose Dockerfile adds
# the lines to plato:ci, after removing the previous fixture's files.
declare -A fixture
commit_fixture() {
  local name=$1
  shift
  find "$work/fixtures" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
  {
    echo "# Deploy drill fixture: $name (scripts/deploy-drill.sh)"
    echo "FROM $base"
    echo "LABEL $drill_label=true"
    # Its own commit, not plato:ci's, as the Dockerfile labels a build.
    echo "ARG PLATO_COMMIT"
    echo 'LABEL org.opencontainers.image.revision=$PLATO_COMMIT'
    printf '%s\n' "$@"
  } >"$work/fixtures/Dockerfile"
  [ "$name" = unchanged ] || stage_files "$name"
  fixtures add -A
  fixtures commit -qm "Deploy drill fixture: $name"
  fixture[$name]=$(fixtures rev-parse HEAD)
  fixture_shas+=("${fixture[$name]}")
}

# The migration sorts after every real one: max(created_at) then exceeds the
# newest migration plato:ci knows, so plato:ci reads the database as newer.
migration_when=4102444800000
stage_files() {
  case $1 in
    exits)
      cat >"$work/fixtures/drill-start.cjs" <<'EOF'
console.error("Deploy drill fixture: exits at start-up.")
process.exit(1)
EOF
      ;;
    migration | migration-exits)
      echo 'CREATE TABLE `deploy_drill` (`id` integer PRIMARY KEY NOT NULL);' \
        >"$work/fixtures/9000_deploy_drill.sql"
      cat >"$work/fixtures/add-migration.cjs" <<EOF
// Adds 9000_deploy_drill to the image's migration journal.
const fs = require("node:fs")
const path = "lib/db/migrations/meta/_journal.json"
const journal = JSON.parse(fs.readFileSync(path, "utf8"))
journal.entries.push({
  idx: journal.entries.length,
  version: "6",
  when: $migration_when,
  tag: "9000_deploy_drill",
  breakpoints: true,
})
fs.writeFileSync(path, JSON.stringify(journal, null, 2))
EOF
      [ "$1" = migration ] || cat >"$work/fixtures/drill-start.cjs" <<'EOF'
// Starts the app, whose start-up migrates the volume's database, then exits
// once the fixture's migration is there.
const { spawn } = require("node:child_process")
const Database = require("better-sqlite3")
const app = spawn("node", ["server.js"], { stdio: "inherit" })
const started = Date.now()
const timer = setInterval(() => {
  let migrated = false
  try {
    const db = new Database(process.env.PLATO_DB_PATH, { readonly: true, fileMustExist: true })
    migrated = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'deploy_drill'").get()
    db.close()
  } catch {}
  if (!migrated && Date.now() - started < 60000) return
  clearInterval(timer)
  app.kill()
  console.error(migrated
    ? "Deploy drill fixture: migrated, then exits at start-up."
    : "Deploy drill fixture: the app did not migrate in time.")
  process.exit(migrated ? 1 : 2)
}, 200)
EOF
      ;;
  esac
}

migration_lines=(
  "COPY 9000_deploy_drill.sql lib/db/migrations/"
  "COPY add-migration.cjs /tmp/"
  "RUN node /tmp/add-migration.cjs"
)
exit_lines=(
  "COPY drill-start.cjs ./"
  'CMD ["node", "drill-start.cjs"]'
)

step "Committing the fixtures"
commit_fixture unchanged
commit_fixture exits "${exit_lines[@]}"
commit_fixture migration "${migration_lines[@]}"
commit_fixture migration-exits "${migration_lines[@]}" "${exit_lines[@]}"
commit_fixture next
commit_fixture broken 'RUN echo "Deploy drill fixture: fails to build." && false'
fixtures checkout -qb side
commit_fixture side
fixtures checkout -q main
git clone -q --bare "$work/fixtures" "$origin"
for name in unchanged exits migration migration-exits next broken side; do
  echo "    $name ${fixture[$name]}"
done

# --- The fixtures behave as named --------------------------------------------
# Built from `git archive` as the server builds, on a scratch volume.

fixture_run() {
  docker run "$@" --name plato-drill-fixture -v plato-drill-fixture-data:/data \
    -e PLATO_PASSCODE="$passcode" -e PLATO_COOKIE_SECRET=drill-cookie-secret \
    -e PLATO_TIME_ZONE=UTC -p "127.0.0.1:$port:3000" plato-drill-fixture
}

fixture_build() {
  git -C "$origin" archive "${fixture[$1]}" |
    docker build -q --build-arg PLATO_COMMIT="${fixture[$1]}" \
      -t plato-drill-fixture - >/dev/null
  local label
  label=$(docker image inspect plato-drill-fixture \
    -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}')
  [ "$label" = "${fixture[$1]}" ] ||
    fail "fixture $1 is labelled with commit '$label', not ${fixture[$1]}"
}

# Serves Today with the passcode, as the deploy's health check asks.
fixture_serves() {
  fixture_run -d >/dev/null
  local status
  for _ in $(seq 1 30); do
    # 200, not a redirect: a rejected passcode answers 307 to /unlock.
    status=$(curl -sS -o /dev/null -w '%{http_code}' \
      -H "authorization: Bearer $passcode" "http://127.0.0.1:$port/" \
      2>/dev/null || true)
    if [ "$status" = 200 ]; then
      docker rm -f plato-drill-fixture >/dev/null
      return
    fi
    sleep 1
  done
  docker logs plato-drill-fixture
  fail "fixture $1 did not serve"
}

# Exits non-zero at start-up, saying so.
fixture_exits() {
  local code=0 out
  # Longer than migration-exits waits for the migration, so it can say why.
  out=$(timeout 120 docker run --rm --name plato-drill-fixture \
    -v plato-drill-fixture-data:/data -e PLATO_PASSCODE="$passcode" \
    -e PLATO_COOKIE_SECRET=drill-cookie-secret plato-drill-fixture 2>&1) ||
    code=$?
  # A timeout ends only the docker client; the container would keep running.
  docker rm -f plato-drill-fixture >/dev/null 2>&1 || true
  [ "$code" = 1 ] || fail "fixture $1 exited $code, not 1: $out"
  grep -q "Deploy drill fixture: .*exits at start-up" <<<"$out" ||
    fail "fixture $1 did not exit as the fixture: $out"
}

# migrated <yes|no>: whether the scratch volume's database has the fixture's
# migration, read with plato:ci.
migrated() {
  local found
  found=$(docker run --rm -v plato-drill-fixture-data:/data "$base" node -e "
    const db = require('better-sqlite3')(process.env.PLATO_DB_PATH, { readonly: true, fileMustExist: true })
    const table = db.prepare(\"SELECT count(*) FROM sqlite_master WHERE name = 'deploy_drill'\").pluck().get()
    const max = db.prepare('SELECT max(created_at) FROM __drizzle_migrations').pluck().get()
    console.log(table === 1 && max === $migration_when ? 'yes' : 'no')
  ") || fail "could not read the fixture volume's database"
  [ "$found" = "$1" ] || fail "the database has the fixture migration: $found, expected $1"
}

fresh_volume() {
  docker volume rm plato-drill-fixture-data >/dev/null 2>&1 || true
}

step "Checking the fixtures"
fixture_build unchanged
fresh_volume
fixture_serves unchanged
migrated no
fixture_build exits
fixture_exits exits
migrated no
fixture_build migration
fixture_serves migration
migrated yes
# The migration lands although the app then exits (US3).
fresh_volume
fixture_build migration-exits
fixture_exits migration-exits
migrated yes
fresh_volume
docker image rm plato-drill-fixture >/dev/null
git -C "$origin" archive "${fixture[broken]}" | docker build -q - >/dev/null 2>&1 &&
  fail "fixture broken built"
echo "    unchanged serves, exits exits, migration migrates, migration-exits does both, broken does not build"

# --- Server and command ------------------------------------------------------

# The server as the README prepares it: a checkout of `main`.
prepare_server() {
  reset_server
  git clone -q -b main "$origin" "$checkout"
}

# server <args...>: `npm run server` with the CI check replaced, and $input,
# if set, as the operator's answers. Sets $out (stdout and stderr) and $code.
input=
server() {
  code=0
  # Without the lock's descriptor, so nothing the server starts can hold it.
  out=$(cd "$repo" && printf '%s' "$input" | PLATO_TEST_HOOKS=1 npx --no-install \
    tsx scripts/server.ts "$@" 9>&- 2>&1) || code=$?
  input=
  printf '%s\n' "$out" | sed 's/^/    | /'
}

# expect <code> <text>: the last command exited with code and printed text.
expect() {
  [ "$code" = "$1" ] || fail "exited $code, expected $1"
  grep -qF -- "$2" <<<"$out" || fail "expected output: $2"
}

# The override's refusals come before the server is contacted. Without a
# commit there is no CI to pick one; with --host it would skip CI for a real
# server, so an unreachable host shows none is tried.
step "The override refuses a deploy without a commit"
server deploy
expect 1 "Refused: With PLATO_TEST_HOOKS=1 the CI check is off, so name the commit."

step "The override refuses a deploy over SSH, contacting no server"
server deploy "${fixture[unchanged]:0:12}" --host nobody@plato.invalid
expect 1 "Refused: PLATO_TEST_HOOKS=1 turns the CI check off"

prepare_server

step "The command reaches the server and runs its script"
server status
expect 1 "The server can't status yet."

# --- First deploy (T007; FR-006, FR-007, FR-014, FR-015) ---------------------

# serves <passcode>: the app on port 3000 answers Today with the passcode
# within a minute, as the deploy's health check asks.
serves() {
  local status
  for _ in $(seq 1 60); do
    status=$(curl -sS -o /dev/null -w '%{http_code}' \
      -H "authorization: Bearer $1" http://127.0.0.1:3000/ 2>/dev/null || true)
    [ "$status" != 200 ] || return 0
    sleep 1
  done
  return 1
}

step "A first deploy without a time zone changes nothing"
server deploy "${fixture[unchanged]:0:12}"
expect 1 "No time-zone was given; nothing changed."
[ ! -e "$HOME/plato.env" ] || fail "it wrote ~/plato.env"
[ ! -e "$HOME/.plato/last.json" ] || fail "it wrote last.json"
[ -z "$(docker ps -aq --filter name='^plato')" ] || fail "it left a container"

step "A first deploy that is not healthy leaves nothing running"
# An unknown time zone is asked again (FR-014).
input=$'Mars/Olympus\nEurope/Berlin\n'
server deploy "${fixture[exits]:0:12}"
expect 1 'Not a known time zone: "Mars/Olympus"'
expect 1 "plato:${fixture[exits]} is not healthy."
expect 1 "Failed."
grep -qF "Passcode" <<<"$out" && fail "a failed deploy showed the passcode"
[ -z "$(docker ps -aq --filter name='^plato$')" ] || fail "the failed deploy left a container"
grep -qx "PLATO_TIME_ZONE=Europe/Berlin" "$HOME/plato.env" || fail "the time zone was not kept"
[ "$(stat -c %a "$HOME/plato.env")" = 600 ] || fail "~/plato.env is readable by others"
settings=$(cat "$HOME/plato.env")

step "A retry reuses the settings and shows the passcode once"
server deploy "${fixture[unchanged]:0:12}"
expect 0 "Deployed."
grep -qF "time zone" <<<"$out" && fail "the retry asked for the time zone again"
[ "$(cat "$HOME/plato.env")" = "$settings" ] || fail "the retry changed the settings"
passcode=$(sed -n 's/^PLATO_PASSCODE=//p' "$HOME/plato.env")
expect 0 "Passcode: $passcode"
grep -qF "$passcode" "$HOME/.plato/log" "$HOME/.plato/last.json" &&
  fail "the passcode reached the server's deploy state"
running=$(docker inspect -f '{{.Config.Image}} {{.HostConfig.RestartPolicy.Name}}' plato)
[ "$running" = "plato:${fixture[unchanged]} unless-stopped" ] ||
  fail "plato runs $running"
serves "$passcode" || fail "the deployed app does not unlock with its passcode"
server deploy "${fixture[unchanged]:0:12}"
grep -qF "Passcode" <<<"$out" && fail "a later deploy showed the passcode again"

# A reboot's effect on the app: Docker starts again and restarts it (FR-007).
# DRILL_RESTART_DOCKER names the command where Docker isn't a systemd service.
restart_docker() {
  if [ -n "${DRILL_RESTART_DOCKER:-}" ]; then
    bash -c "$DRILL_RESTART_DOCKER"
  elif systemctl is-active --quiet docker 2>/dev/null; then
    sudo -n systemctl restart docker
  else
    fail "can't restart Docker here; set DRILL_RESTART_DOCKER to a command that does"
  fi
  for _ in $(seq 1 60); do
    docker info >/dev/null 2>&1 && return
    sleep 1
  done
  fail "Docker did not come back after the restart"
}

step "The app serves again after Docker restarts"
started=$(docker inspect -f '{{.State.StartedAt}}' plato)
restart_docker
serves "$passcode" || fail "the app did not serve after Docker restarted"
[ "$(docker inspect -f '{{.State.StartedAt}}' plato)" != "$started" ] ||
  fail "the app kept running through the restart, so it shows nothing"

# --- Lock and worker (T006; FR-003, FR-010) ----------------------------------
# PLATO_TEST_HOOKS=1 holds the server's worker while ~/.plato/test-hold exists.

hold() { touch "$HOME/.plato/test-hold"; }
release() { rm -f "$HOME/.plato/test-hold"; }

# last_field <key>: a field of ~/.plato/last.json, as plato.sh writes it.
last_field() {
  sed -n "s/^  \"$1\": \"\{0,1\}\([^\",]*\).*/\1/p" "$HOME/.plato/last.json" 2>/dev/null
}

# start_held <commit>: starts a deploy in its own session, as an SSH login
# would run, and waits until its worker runs. Sets $held (the session) and
# $worker (the worker's process).
start_held() {
  hold
  # setsid runs it without forking, so $held leads its own session.
  PLATO_TEST_HOOKS=1 setsid bash -c 'cd "$1" && exec npx --no-install tsx scripts/server.ts deploy "$2"' \
    held "$repo" "$1" </dev/null 9>&- >"$work/held.out" 2>&1 &
  held=$!
  worker=
  for _ in $(seq 1 100); do
    # An earlier run of the same commit has a result.
    if [ "$(last_field commit)" = "$1" ] && [ "$(last_field result)" = null ]; then
      worker=$(last_field pid)
      [ "$worker" = null ] || break
      worker=
    fi
    sleep 0.1
  done
  [ -n "$worker" ] || fail "the worker for $1 did not start"
}

step "A second deploy is refused while one runs"
start_held "${fixture[unchanged]:0:12}"
before=$(cat "$HOME/.plato/last.json")
server deploy "${fixture[exits]:0:12}"
expect 1 "Refused: the deploy of ${fixture[unchanged]:0:12} by"
expect 1 "is still running; nothing changed."
[ "$(cat "$HOME/.plato/last.json")" = "$before" ] || fail "the refusal wrote last.json"
release
wait "$held" || true
[ "$(last_field result)" = "Already running" ] || fail "the held deploy did not finish"

step "A dropped connection does not stop the worker"
start_held "${fixture[unchanged]:0:12}"
# What a dropped SSH session sends: a hangup, then its processes are gone.
kill -HUP -- "-$held" 2>/dev/null || true
sleep 0.5
kill -KILL -- "-$held" 2>/dev/null || true
wait "$held" 2>/dev/null || true
kill -0 "$worker" 2>/dev/null || fail "the worker stopped with the connection"
release
for _ in $(seq 1 100); do
  [ "$(last_field result)" = null ] || break
  sleep 0.1
done
[ "$(last_field result)" = "Already running" ] || fail "the worker did not finish"

step "A killed worker blocks nothing and reads Interrupted"
start_held "${fixture[unchanged]:0:12}"
# The worker leads its own session; killing it all is a power loss's effect.
kill -KILL -- "-$worker"
wait "$held" || true
sed 's/^/    | /' "$work/held.out"
grep -qF "Interrupted: the deploy of ${fixture[unchanged]:0:12} by" "$work/held.out" ||
  fail "the attached run did not report Interrupted"
release
server deploy "${fixture[next]:0:12}"
expect 0 "Interrupted: the deploy of ${fixture[unchanged]:0:12} by"
[ "$(last_field commit)" = "${fixture[next]:0:12}" ] || fail "the next deploy did not run"
step "Deploying the running commit changes nothing"
server deploy "${fixture[next]:0:12}"
expect 0 "plato:${fixture[next]} already runs and is healthy; nothing changed."
expect 0 "Already running."

# --- Upgrade (T008; FR-005, FR-006, FR-008, FR-011, FR-012, FR-016, SC-002) ---

# running: the commit `plato` runs and its restart policy.
running() { docker inspect -f '{{.Config.Image}} {{.HostConfig.RestartPolicy.Name}}' plato; }

# requests: the learner's requests on the volume, read in the running app.
requests() {
  docker exec plato node -e "
    const db = require('better-sqlite3')(process.env.PLATO_DB_PATH, { readonly: true })
    for (const r of db.prepare('SELECT id, text FROM course_request ORDER BY id').all()) console.log(r.id, r.text)"
}

# pre_deploy_backups: the pre-deploy backups on the volume, oldest first.
pre_deploy_backups() { docker exec plato sh -c 'cd /data/backups && ls -d pre-deploy-* | sort'; }

step "A commit that is not on main is not deployed, and the app keeps serving"
server deploy "${fixture[side]:0:12}"
expect 1 "${fixture[side]:0:12} is not a commit on main; nothing changed."
expect 1 "Not deployed."
[ "$(running)" = "plato:${fixture[next]} unless-stopped" ] || fail "plato runs $(running)"
serves "$passcode" || fail "the app stopped serving"

step "A deploy of an earlier commit by name keeps the data and settings, and is down under 2 minutes"
for id in drill-upgrade-1 drill-upgrade-2; do
  docker exec plato node -e "
    const db = require('better-sqlite3')(process.env.PLATO_DB_PATH)
    db.prepare('INSERT INTO course_request (id, text, created_at) VALUES (?, ?, ?)').run('$id', 'Drill $id', Date.now())"
done
data=$(requests)
grep -q drill-upgrade-2 <<<"$data" || fail "the drill's requests were not written"
# Five older pre-deploy backups and a scheduled one, so pruning shows.
docker exec plato sh -c 'cd /data && mkdir -p backups && cd backups &&
  for d in 1 2 3 4 5; do mkdir pre-deploy-2026-01-0${d}T00-00-00Z; done &&
  mkdir plato-2026-01-01T00-00-00-000Z'
began=$SECONDS
server deploy "${fixture[unchanged]:0:12}"
took=$((SECONDS - began))
expect 0 "Deployed."
expect 0 "Commit: ${fixture[unchanged]}"
expect 0 "Previous: ${fixture[next]}"
grep -qF "plato:ask" <<<"$out" && fail "the upgrade asked for a setting"
[ "$(cat "$HOME/plato.env")" = "$settings" ] || fail "the upgrade changed the settings"
[ "$(running)" = "plato:${fixture[unchanged]} unless-stopped" ] || fail "plato runs $(running)"
serves "$passcode" || fail "the upgraded app does not unlock with the same passcode"
[ "$(requests)" = "$data" ] || fail "the upgrade changed the data"
docker container inspect plato-previous >/dev/null 2>&1 && fail "plato-previous was left"
down=$(sed -n 's/^.*The app was unavailable for \([0-9]*\)s\.$/\1/p' <<<"$out")
[ -n "$down" ] && [ "$down" -lt 120 ] || fail "the app was down ${down:-for an unknown time}, not under 2 minutes"
echo "    down ${down}s of a ${took}s deploy"
backups=$(pre_deploy_backups)
[ "$(wc -l <<<"$backups")" = 5 ] || fail "kept these pre-deploy backups: $backups"
grep -qx pre-deploy-2026-01-01T00-00-00Z <<<"$backups" && fail "the oldest pre-deploy backup was kept"
newest=$(tail -n 1 <<<"$backups")
docker exec plato test -f "/data/backups/$newest/plato.db" || fail "the pre-deploy backup $newest has no database"
docker exec plato test -d /data/backups/plato-2026-01-01T00-00-00-000Z ||
  fail "pruning removed a scheduled backup"

step "A newer commit deploys, and only two deployed images are kept"
# A stale image from an earlier deploy, labelled so a killed drill's is found.
stale=$(printf 'f%.0s' $(seq 1 40))
fixture_shas+=("$stale")
docker build -q --label "$drill_label=true" -t "plato:$stale" - <<<"FROM $base" >/dev/null
server deploy "${fixture[next]:0:12}"
expect 0 "Deployed."
expect 0 "Commit: ${fixture[next]}"
expect 0 "Previous: ${fixture[unchanged]}"
[ "$(running)" = "plato:${fixture[next]} unless-stopped" ] || fail "plato runs $(running)"
[ "$(requests)" = "$data" ] || fail "the deploy changed the data"
# The previous version's image stays, to start without a rebuild (FR-011).
for sha in "${fixture[next]}" "${fixture[unchanged]}"; do
  docker image inspect "plato:$sha" >/dev/null 2>&1 || fail "plato:$sha was removed"
done
for sha in "$stale" "${fixture[exits]}"; do
  docker image inspect "plato:$sha" >/dev/null 2>&1 && fail "plato:$sha was kept"
done
docker image inspect "$base" >/dev/null 2>&1 || fail "$base was removed"

# --- Rollback (T009; FR-009, SC-003, spec: Edge Cases) ------------------------

# sql <query>: the rows of the volume's database as JSON, read in the running
# app.
sql() {
  docker exec plato node -e "
    const db = require('better-sqlite3')(process.env.PLATO_DB_PATH, { readonly: true })
    console.log(JSON.stringify(db.prepare(process.argv[1]).all()))" "$1"
}

# add_build <id>: a learner's request with an in-app build running, as a
# deploy finds one mid-build.
add_build() {
  docker exec plato node -e "
    const db = require('better-sqlite3')(process.env.PLATO_DB_PATH)
    const id = process.argv[1], now = Date.now()
    db.prepare('INSERT INTO course_request (id, text, created_at) VALUES (?, ?, ?)').run(id, 'Drill ' + id, now)
    const seq = db.prepare('SELECT coalesce(max(seq), 0) + 1 FROM build').pluck().get()
    db.prepare(\"INSERT INTO build (id, seq, request_id, origin, state, stage, created_at, updated_at) VALUES (?, ?, ?, 'app', 'building', 'write', ?, ?)\").run(id + '-build', seq, id, now, now)" "$1"
}

# builds_of <request id>: the states of its builds.
builds_of() { sql "SELECT state FROM build WHERE request_id = '$1'"; }

# unmigrated: the volume's database has no trace of the fixture's migration.
unmigrated() {
  [ "$(sql "SELECT name FROM sqlite_master WHERE name = 'deploy_drill'")" = "[]" ] &&
    [ "$(sql "SELECT created_at FROM __drizzle_migrations WHERE created_at = $migration_when")" = "[]" ]
}

# rolled_back <commit>: after a rollback, plato runs the commit, serves, and
# holds the data as before the deploy.
rolled_back() {
  [ "$(running)" = "plato:$1 unless-stopped" ] || fail "plato runs $(running)"
  [ "$(docker inspect -f '{{.State.Status}}' plato)" = running ] || fail "plato is not running"
  docker container inspect plato-previous >/dev/null 2>&1 && fail "plato-previous was left"
  serves "$passcode" || fail "the previous version does not serve"
  [ "$(requests)" = "$data" ] || fail "the data is not as it was before the deploy"
  unmigrated || fail "the database keeps the new version's migration"
}

# wait_result <result>: waits up to 3 minutes for the worker to end with it.
wait_result() {
  for _ in $(seq 1 1800); do
    [ "$(last_field result)" = null ] || break
    sleep 0.1
  done
  [ "$(last_field result)" = "$1" ] || fail "the run ended $(last_field result), not $1"
}

# cut_at <point> <commit>: starts a deploy that the server's worker holds at
# the point (plato.sh: test_hold), then kills the worker with its session and
# restarts Docker, as a power loss there would.
cut_at() {
  touch "$HOME/.plato/test-hold$1"
  PLATO_TEST_HOOKS=1 setsid bash -c 'cd "$1" && exec npx --no-install tsx scripts/server.ts deploy "$2"' \
    held "$repo" "$2" </dev/null 9>&- >"$work/held.out" 2>&1 &
  held=$!
  for _ in $(seq 1 1200); do
    [ ! -e "$HOME/.plato/test-held$1" ] || break
    sleep 0.1
  done
  [ -e "$HOME/.plato/test-held$1" ] || { cat "$work/held.out"; fail "the deploy of $2 did not reach $1"; }
  worker=$(last_field pid)
  # The new version may now run: give a migrating one the time to migrate.
  if [ "$1" = -started ]; then
    for _ in $(seq 1 120); do
      [ "$(docker inspect -f '{{.RestartCount}}' plato 2>/dev/null)" = 0 ] || break
      sleep 1
    done
  fi
  kill -KILL -- "-$worker"
  wait "$held" || true
  rm -f "$HOME/.plato/test-hold$1" "$HOME/.plato/test-held$1"
  restart_docker
}

data=$(requests)

step "An image that fails to build never stops the app (US3 scenario 2)"
started=$(docker inspect -f '{{.State.StartedAt}}' plato)
server deploy "${fixture[broken]:0:12}"
expect 1 "The image did not build; nothing changed."
expect 1 "Not deployed."
[ "$(docker inspect -f '{{.State.StartedAt}}' plato)" = "$started" ] || fail "the app was restarted"
[ "$(running)" = "plato:${fixture[next]} unless-stopped" ] || fail "plato runs $(running)"
serves "$passcode" || fail "the app stopped serving"

step "A failed backup starts the previous version again with its data unchanged (US3 scenario 3)"
# A file where the backups go, so the old version's db:backup fails.
docker exec plato sh -c 'mv /data/backups /data/backups.drill && touch /data/backups'
server deploy "${fixture[unchanged]:0:12}"
docker exec plato sh -c 'rm /data/backups && mv /data/backups.drill /data/backups' ||
  fail "could not put /data/backups back, as plato does not run; the deploy said: $out"
expect 1 "The backup failed, so the previous version starts again with its data unchanged."
expect 1 "Not deployed."
grep -qF "Starting plato:" <<<"$out" && fail "the new version started without a backup"
rolled_back "${fixture[next]}"

step "A version that migrates and exits at start-up rolls back to the data before the deploy (US3 scenario 1, SC-003)"
# An in-app build the rollback interrupts returns to its pre-build state, as
# backups exclude unfinished builds (spec: Edge Cases).
add_build drill-rollback
[ "$(builds_of drill-rollback)" = '[{"state":"building"}]' ] || fail "the build was not added"
data=$(requests)
began=$SECONDS
server deploy "${fixture[migration-exits]:0:12}"
expect 1 "plato:${fixture[migration-exits]} is not healthy."
expect 1 "Deploy drill fixture: migrated, then exits at start-up."
expect 1 "Restoring /data/backups/pre-deploy-"
expect 1 "Commit: ${fixture[migration-exits]}"
expect 1 "Previous: ${fixture[next]}"
expect 1 "Rolled back."
[ "$(last_field result)" = "Rolled back" ] || fail "last.json reads $(last_field result)"
rolled_back "${fixture[next]}"
[ "$(builds_of drill-rollback)" = "[]" ] || fail "the interrupted build is $(builds_of drill-rollback), not gone"
echo "    rolled back in $((SECONDS - began))s"

step "A dropped connection does not stop a rollback (US3 scenario 4)"
start_held "${fixture[exits]:0:12}"
kill -HUP -- "-$held" 2>/dev/null || true
sleep 0.5
kill -KILL -- "-$held" 2>/dev/null || true
wait "$held" 2>/dev/null || true
release
wait_result "Rolled back"
rolled_back "${fixture[next]}"

step "A deploy while the app is down proceeds as an upgrade and rolls back (US3 scenario 5)"
docker stop plato >/dev/null
server deploy "${fixture[exits]:0:12}"
expect 1 "plato:${fixture[exits]} is not healthy."
expect 1 "Rolled back."
rolled_back "${fixture[next]}"

step "An upgrade keeps an in-app build a restart interrupts, for restart recovery"
add_build drill-restart
data=$(requests)
server deploy "${fixture[unchanged]:0:12}"
expect 0 "Deployed."
[ "$(requests)" = "$data" ] || fail "the upgrade changed the data"
grep -qE '^\[\{"state":"(queued|building|paused)"\}\]$' <<<"$(builds_of drill-restart)" ||
  fail "the interrupted build is $(builds_of drill-restart), not active"

step "Power loss between stopping the app and starting the new version: the next deploy recovers"
cut_at -start "${fixture[next]:0:12}"
docker container inspect plato >/dev/null 2>&1 && fail "a plato container is here"
[ "$(docker inspect -f '{{.State.Status}}' plato-previous)" = exited ] ||
  fail "plato-previous is not stopped"
server deploy "${fixture[next]:0:12}"
expect 0 "Interrupted: the deploy of ${fixture[next]:0:12} by"
expect 0 "plato-previous is left from an earlier deploy, so it is the previous version."
expect 0 "Previous: ${fixture[unchanged]}"
expect 0 "Deployed."
[ "$(running)" = "plato:${fixture[next]} unless-stopped" ] || fail "plato runs $(running)"
[ "$(requests)" = "$data" ] || fail "the deploy changed the data"
[ ! -e "$HOME/.plato/pre-deploy-backup" ] || fail "the backup record was kept"

step "Power loss once a migrating version started: the next deploy rolls back to the backup from before it"
cut_at -started "${fixture[migration-exits]:0:12}"
server deploy "${fixture[exits]:0:12}"
expect 1 "Interrupted: the deploy of ${fixture[migration-exits]:0:12} by"
expect 1 "Removing the plato the earlier deploy left."
expect 1 "was migrated by a newer version of Plato than this one"
expect 1 "instead, from before the deploy that was cut short started a newer version."
expect 1 "Previous: ${fixture[next]}"
expect 1 "Rolled back."
rolled_back "${fixture[next]}"

step "A rollback whose previous version fails too ends App down, and deploying again recovers"
# An upgrade by hand with the README's steps, to a version that exits.
git -C "$checkout" archive "${fixture[exits]}" |
  docker build -q --build-arg PLATO_COMMIT="${fixture[exits]}" -t "plato:${fixture[exits]}" - >/dev/null
docker rm -f plato >/dev/null
docker run -d --name plato --restart unless-stopped -p 3000:3000 -v plato-data:/data \
  --env-file "$HOME/plato.env" "plato:${fixture[exits]}" >/dev/null
server deploy "${fixture[exits]:0:12}"
expect 1 "Previous: ${fixture[exits]}"
expect 1 "The previous version, as plato, is not healthy either."
expect 1 "App down."
[ "$(last_field result)" = "App down" ] || fail "last.json reads $(last_field result)"
server deploy "${fixture[next]:0:12}"
# The previous version restarts at start-up, so the deploy may find it either
# way: down, or running between two restarts.
expect 0 "Deployed."
grep -qE "^The app was (down before this deploy|unavailable for)" <<<"$out" ||
  fail "the deploy did not report the downtime"
[ "$(requests)" = "$data" ] || fail "the deploy changed the data"

step "A commit that does not know the database's migrations rolls back (US3 scenario 6, FR-013)"
server deploy "${fixture[migration]:0:12}"
expect 0 "Deployed."
server deploy "${fixture[unchanged]:0:12}"
expect 1 "was migrated by a newer version of Plato than this one"
expect 1 "Rolled back."
[ "$(running)" = "plato:${fixture[migration]} unless-stopped" ] || fail "plato runs $(running)"
serves "$passcode" || fail "the previous version does not serve"
[ "$(requests)" = "$data" ] || fail "the data is not as it was before the deploy"

step "Deploy drill passed"
