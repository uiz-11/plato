#!/usr/bin/env bash
# Deploy and rollback drill for `npm run server` (docs/v1.2 plan: Verification,
# tasks T002). It deploys fixture commits that layer on plato:ci, so the real
# backup, restore and migration checks run, without building Plato again.
#
#   scripts/deploy-drill.sh [local] [ssh]   (default: both)
#
# `local` runs the command on this machine; `ssh` runs it over SSH to
# $USER@localhost, which needs a key login there (CI sets one up). The
# operator side runs with PLATO_TEST_HOOKS=1, which replaces its CI check:
# the drill names each fixture commit.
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
marker=$HOME/.plato-deploy-drill
ssh_host=$(id -un)@localhost
port=${DRILL_PORT:-3300}
passcode=drill-passcode-at-least-20-chars
modes=("$@")
[ ${#modes[@]} -gt 0 ] || modes=(local ssh)
for mode in "${modes[@]}"; do
  case $mode in
    local | ssh) ;;
    *)
      echo "usage: scripts/deploy-drill.sh [local] [ssh]" >&2
      exit 2
      ;;
  esac
done

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

step() { echo "==> $*"; }

docker image inspect "$base" >/dev/null 2>&1 ||
  fail "$base is missing; build it first: docker build -t $base ."

# --- Server state ------------------------------------------------------------

# What a deploy leaves on the server. Fixture images are removed by tag.
server_state() {
  docker ps -a --format '{{.Names}}' | grep -xE 'plato|plato-previous' || true
  docker volume ls --format '{{.Name}}' | grep -x plato-data || true
  local path
  for path in "$HOME/plato.env" "$HOME/.plato" "$checkout"; do
    [ ! -e "$path" ] || echo "$path"
  done
}

reset_server() {
  docker rm -f plato plato-previous >/dev/null 2>&1 || true
  docker volume rm plato-data >/dev/null 2>&1 || true
  rm -rf "$HOME/plato.env" "$HOME/.plato" "$checkout"
  # The marker lists the fixture commits, also those of a drill that died.
  local sha
  [ ! -e "$marker" ] || while read -r sha; do
    [ -z "$sha" ] || docker image rm "plato:$sha" >/dev/null 2>&1 || true
  done <"$marker"
}

work=
cleanup() {
  docker rm -f plato-drill-fixture >/dev/null 2>&1 || true
  docker volume rm plato-drill-fixture-data >/dev/null 2>&1 || true
  docker image rm plato-drill-fixture >/dev/null 2>&1 || true
  if [ -e "$marker" ]; then
    reset_server
    rm -f "$marker"
  fi
  [ -z "$work" ] || rm -rf "$work"
}

# A marker left by a drill that died says its leftovers are the drill's own,
# unless the checkout has since become a real one: the drill's checkout comes
# from its throwaway origin.git, a real one from elsewhere.
if [ -e "$marker" ]; then
  if [ -e "$checkout" ]; then
    url=$(git -C "$checkout" remote get-url origin 2>/dev/null || true)
    [[ $url == */origin.git ]] || fail "$marker is left from an earlier drill, but
$checkout is not the drill's checkout (origin: ${url:-none}), so Plato may be
deployed here since. Remove $marker once that is checked."
  else
    # The drill clones its checkout before it leaves anything else, and
    # removes it last, so leftovers without one are not the drill's.
    left=$(server_state)
    [ -z "$left" ] || fail "$marker is left from an earlier drill, but there is
no drill checkout at $checkout, so Plato may be deployed here since:
$left
Remove $marker once that is checked."
  fi
  echo "Removing what an earlier drill left."
  reset_server
  rm -f "$marker"
fi
left=$(server_state)
[ -z "$left" ] || fail "Plato looks deployed here, so the drill would replace it:
$left"
touch "$marker"
trap cleanup EXIT
work=$(mktemp -d)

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
    printf '%s\n' "$@"
  } >"$work/fixtures/Dockerfile"
  [ "$name" = unchanged ] || stage_files "$name"
  fixtures add -A
  fixtures commit -qm "Deploy drill fixture: $name"
  fixture[$name]=$(fixtures rev-parse HEAD)
  echo "${fixture[$name]}" >>"$marker"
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
git clone -q --bare "$work/fixtures" "$origin"
for name in unchanged exits migration migration-exits; do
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
    docker build -q -t plato-drill-fixture - >/dev/null
}

# Serves Today with the passcode, as the deploy's health check asks.
fixture_serves() {
  fixture_run -d >/dev/null
  for _ in $(seq 1 30); do
    if curl -fsS -H "authorization: Bearer $passcode" \
      "http://127.0.0.1:$port/" -o /dev/null 2>/dev/null; then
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
  ")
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
echo "    unchanged serves, exits exits, migration migrates, migration-exits does both"

# --- Server and command ------------------------------------------------------

# The server as the README prepares it: a checkout of `main`.
prepare_server() {
  reset_server
  git clone -q -b main "$origin" "$checkout"
}

# server <args...>: `npm run server` in the current mode, with the CI check
# replaced. Sets $out (stdout and stderr) and $code.
server() {
  local host=()
  [ "$mode" = local ] || host=(--host "$ssh_host")
  code=0
  out=$(cd "$repo" && PLATO_TEST_HOOKS=1 npx --no-install tsx scripts/server.ts \
    "$@" "${host[@]}" </dev/null 2>&1) || code=$?
  printf '%s\n' "$out" | sed 's/^/    | /'
}

# expect <code> <text>: the last command exited with code and printed text.
expect() {
  [ "$code" = "$1" ] || fail "exited $code, expected $1"
  grep -qF -- "$2" <<<"$out" || fail "expected output: $2"
}

# Cases for every mode. The server side implements nothing yet: T006–T011
# replace these with each story's checks.
cases() {
  step "[$mode] The command reaches the server and runs its script"
  server status
  expect 1 "The server can't status yet."

  step "[$mode] The override takes a named fixture commit as green"
  server deploy "${fixture[unchanged]:0:12}"
  expect 1 "The server can't deploy yet."
  grep -qF "deploying ${fixture[unchanged]:0:12} as named." <<<"$out" ||
    fail "expected the override to deploy the named commit"
}

if [[ " ${modes[*]} " == *" ssh "* ]]; then
  ssh -o BatchMode=yes -o ConnectTimeout=5 "$ssh_host" true ||
    fail "ssh $ssh_host needs a key login for the ssh mode"
fi

# Without a commit there is no CI to pick one, so the override refuses before
# the server is contacted.
step "The override refuses a deploy without a commit, contacting no server"
mode=ssh ssh_host=nobody@plato.invalid server deploy
expect 1 "Refused: With PLATO_TEST_HOOKS=1 the CI check is off, so name the commit."

for mode in "${modes[@]}"; do
  prepare_server
  cases
done

step "Deploy drill passed (${modes[*]})"
