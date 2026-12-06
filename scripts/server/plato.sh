# Plato's server side (docs/v1.2/plan.md). `npm run server` runs this text
# with `bash -c`, on the server or over SSH, so nothing is copied there
# (FR-002). Arguments carry no secrets: secrets and answers arrive on stdin,
# one line each, after the script asks on stdout with `plato:ask <name>`.
# The script never exits 255, which the operator side reads as SSH failing.
set -euo pipefail
trap '[ $? -ne 255 ] || exit 1' EXIT

# Answers come on fd 3; other commands get no stdin, so none can swallow them.
exec 3<&0 0</dev/null

die() {
  echo "$*" >&2
  exit 1
}

# ask <name> <variable>: reads one line into the variable.
ask() {
  echo "plato:ask $1"
  IFS= read -r "$2" <&3 || die "No $1 was given; nothing changed."
}

require() {
  local missing=() tool
  for tool in "$@"; do
    command -v "$tool" >/dev/null 2>&1 || missing+=("$tool")
  done
  [ ${#missing[@]} -eq 0 ] || die "The server is missing: ${missing[*]}."
}

# --- Server state (plan: Server state) ---------------------------------------
# ~/.plato holds the lock, the worker's log and last.json, the current or last
# deploy or setting change. None holds secrets. Refusals never write last.json.

state=$HOME/.plato
lock=$state/lock
log=$state/log
last=$state/last.json

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# The names the README's manual steps use, so either can follow the other
# (FR-004): settings outside the volume, and the checkout from server
# preparation.
settings=$HOME/plato.env
checkout=$HOME/plato

# A JSON string, or null for an empty value.
json_string() {
  if [ -z "$1" ]; then
    printf null
  else
    local s=${1//\\/\\\\}
    printf '"%s"' "${s//\"/\\\"}"
  fi
}

# The run last.json describes, one field a line so json_get can read it back.
run_kind= run_commit= run_setting= run_operator= run_started= run_pid=
run_result= run_ended=

# Writes last.json from the run_* fields, atomically.
write_last() {
  {
    echo "{"
    echo "  \"kind\": $(json_string "$run_kind"),"
    echo "  \"commit\": $(json_string "$run_commit"),"
    echo "  \"setting\": $(json_string "$run_setting"),"
    echo "  \"operator\": $(json_string "$run_operator"),"
    echo "  \"started\": $(json_string "$run_started"),"
    echo "  \"pid\": ${run_pid:-null},"
    echo "  \"result\": $(json_string "$run_result"),"
    echo "  \"ended\": $(json_string "$run_ended")"
    echo "}"
  } >"$last.tmp"
  mv -f "$last.tmp" "$last"
}

# json_get <key>: a field of last.json as write_last wrote it; empty for null.
json_get() {
  sed -n "s/^  \"$1\": //p" "$last" |
    sed 's/,$//; s/^null$//; s/^"\(.*\)"$/\1/; s/\\\(.\)/\1/g'
}

# Reads last.json into the run_* fields; false if there is none.
read_last() {
  [ -f "$last" ] || return 1
  run_kind=$(json_get kind)
  run_commit=$(json_get commit)
  run_setting=$(json_get setting)
  run_operator=$(json_get operator)
  run_started=$(json_get started)
  run_pid=$(json_get pid)
  run_result=$(json_get result)
  run_ended=$(json_get ended)
}

# What the run_* fields describe, as "the deploy of <commit> by <operator>, started <time>".
describe_run() {
  local what
  if [ "$run_kind" = set ]; then
    what="the $run_setting change"
  else
    what="the deploy of ${run_commit:-an unknown commit}"
  fi
  echo "$what by $run_operator, started $run_started"
}

# Who runs this: the login, and the SSH client's address if any.
operator() {
  local who
  who=$(id -un)
  [ -z "${SSH_CONNECTION:-}" ] || who="$who from ${SSH_CONNECTION%% *}"
  echo "$who"
}

# A deploy or setting change ends with one of these (spec: Key Entities).
succeeded() {
  case $1 in
    Deployed | "Already running" | Changed) return 0 ;;
    *) return 1 ;;
  esac
}

# start_worker <kind> <commit or setting>: takes the lock, hands the run to a
# detached worker and follows its log (FR-003, FR-010). Exits with the run's
# result: 0 if it succeeded, 1 otherwise.
start_worker() {
  [ -n "${BASH_EXECUTION_STRING:-}" ] || die "Run plato.sh through bash -c."
  mkdir -p -m 700 "$state"
  # The worker inherits fd 9 and so holds the lock; this side closes its
  # copy once the worker runs. A dead worker's lock goes with it (FR-003).
  # The worker's children inherit it too: close it (9>&-) for anything that
  # should outlive the worker.
  exec 9>>"$lock"
  if ! flock -n 9; then
    if read_last && [ -z "$run_result" ]; then
      die "Refused: $(describe_run), is still running; nothing changed."
    fi
    die "Refused: another deploy or setting change is running; nothing changed."
  fi
  # Holding the lock, an unfinished last.json means its run was interrupted.
  if read_last && [ -z "$run_result" ]; then
    echo "Interrupted: $(describe_run), ended without finishing."
  fi
  [ "$1" != deploy ] || prepare_deploy
  run_kind=$1 run_commit= run_setting= run_operator=$(operator)
  run_started=$(now) run_pid= run_result= run_ended=
  if [ "$1" = deploy ]; then run_commit=$2; else run_setting=$2; fi
  write_last
  : >"$log"
  # setsid: no hangup or signal from the operator's session reaches the
  # worker, so a dropped connection never stops it (FR-010). This side is not
  # a process group leader, so setsid runs the worker without forking and $!
  # is its process.
  PLATO_WORKER=1 setsid bash -c "$BASH_EXECUTION_STRING" plato worker "$@" \
    </dev/null >>"$log" 2>&1 3<&- &
  local pid=$!
  # Not this shell's job any more, so it reports no kill of the worker.
  disown "$pid"
  exec 9>&-
  # The log, until the worker ends; then its result.
  tail -n +1 -f --pid="$pid" "$log" || true
  read_last || die "Interrupted: last.json is gone."
  if [ -z "$run_result" ]; then
    die "Interrupted: $(describe_run), ended without finishing."
  fi
  # The passcode goes to the operator from the settings, never through the
  # log, and only when the first deploy succeeds (FR-015).
  if [ "$run_result" = Deployed ] && [ -n "$first_deploy" ]; then
    show_passcode
  fi
  succeeded "$run_result" || exit 1
}

# The detached worker: records its process, runs the job, and records the
# result. It ends without one only if it is killed, which reads Interrupted.
worker() {
  [ "${PLATO_WORKER:-}" = 1 ] || die "The worker runs only from start_worker."
  read_last || die "last.json is gone."
  run_pid=$$
  write_last
  # PLATO_TEST_HOOKS=1 (scripts/deploy-drill.sh): wait while the drill holds
  # the run, so it can start a second run, drop the connection or kill this.
  if [ "${PLATO_TEST_HOOKS:-}" = 1 ]; then
    while [ -e "$state/test-hold" ]; do sleep 0.2; done
  fi
  result=
  case $1 in
    deploy) job_deploy "$2" ;;
    *) die "Unknown worker job: $1" ;;
  esac
  run_result=$result run_ended=$(now)
  write_last
  echo "$run_result."
}

# --- Settings (plan: First deploy) -------------------------------------------
# The passcode, cookie secret and time zone live in ~/plato.env, outside the
# volume, as `docker run --env-file` reads them. Only the passcode is ever
# printed, and only to the attached operator (FR-015).

# Set by prepare_deploy: no `plato` or `plato-previous` container is here.
first_deploy=

container_exists() { docker container inspect "$1" >/dev/null 2>&1; }

# random_hex <bytes>: that many random bytes, as hex.
random_hex() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }

# Under the lock, before the worker starts, as only this side can ask. A
# first deploy without ~/plato.env asks for the time zone and generates the
# secrets, so a retry reuses them (FR-014). An existing file is kept as is.
prepare_deploy() {
  git -C "$checkout" rev-parse --git-dir >/dev/null 2>&1 ||
    die "No checkout of Plato at $checkout; prepare the server first. Nothing changed."
  # Otherwise every container would look absent.
  docker version >/dev/null 2>&1 ||
    die "Docker can't be reached as $(id -un); nothing changed."
  if ! container_exists plato && ! container_exists plato-previous; then
    first_deploy=1
  fi
  # Only a first deploy writes settings; others never change them (FR-016).
  [ -n "$first_deploy" ] && [ ! -e "$settings" ] || return 0
  local zone
  ask time-zone zone
  # The operator side checks it is a time zone the app knows; this keeps the
  # env file to one plain line.
  [[ $zone =~ ^[A-Za-z][A-Za-z0-9_+/-]*$ ]] ||
    die "Not a time zone: \"$zone\"; nothing changed."
  # printf is a builtin, so the secrets reach no process's arguments.
  (
    umask 077
    printf 'PLATO_PASSCODE=%s\nPLATO_COOKIE_SECRET=%s\nPLATO_TIME_ZONE=%s\n' \
      "$(random_hex 16)" "$(random_hex 32)" "$zone" >"$settings.tmp"
  )
  mv -f "$settings.tmp" "$settings"
  echo "Wrote $settings with a new passcode and cookie secret, and the time zone $zone."
}

show_passcode() {
  local passcode
  passcode=$(sed -n 's/^PLATO_PASSCODE=//p' "$settings")
  echo "Passcode: $passcode"
  echo "This is the only time it is shown. Keep it in your password manager: it unlocks the app, and the operator commands take it as PLATO_PASSCODE."
}

# --- Deploy (plan: Deploy, First deploy) -------------------------------------

# healthy: the app in `plato` answers an authenticated request within 1
# minute of starting (spec: Key Entities). The request runs inside the
# container, with the passcode from its own environment.
healthy() {
  local end=$((SECONDS + 60)) status
  while [ $SECONDS -lt $end ]; do
    status=$(docker container inspect -f '{{.State.Status}} {{.RestartCount}}' plato 2>/dev/null) ||
      return 1
    # An app that exited at start-up is not healthy, even once restarted.
    [ "$status" = "running 0" ] || [ "$status" = "created 0" ] || return 1
    # 200, not a redirect: a rejected passcode answers 307 to /unlock.
    if docker exec plato node -e '
      fetch("http://127.0.0.1:3000/", {
        headers: { authorization: `Bearer ${process.env.PLATO_PASSCODE}` },
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      }).then((r) => process.exit(r.status === 200 ? 0 : 1), () => process.exit(1))
    ' >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# job_deploy <commit>: deploys the commit and sets result.
job_deploy() {
  if container_exists plato || container_exists plato-previous; then
    # Upgrades, with their backup and rollback, are T008 and T009's.
    echo "Plato already runs here, and the server can't upgrade it yet; nothing changed."
    result="Not deployed"
    return
  fi
  [ -f "$settings" ] || {
    echo "$settings is missing; nothing changed."
    result="Not deployed"
    return
  }
  # Exactly the commit being deployed, from the committed tree only (FR-006).
  local sha
  echo "Fetching main into $checkout."
  if ! git -C "$checkout" fetch -q origin main ||
    ! sha=$(git -C "$checkout" rev-parse -q --verify "$1^{commit}") ||
    ! git -C "$checkout" merge-base --is-ancestor "$sha" FETCH_HEAD; then
    echo "$1 is not a commit on main; nothing changed."
    result="Not deployed"
    return
  fi
  echo "Building plato:$sha."
  if ! git -C "$checkout" archive "$sha" |
    docker build -q --build-arg PLATO_COMMIT="$sha" -t "plato:$sha" - >/dev/null; then
    echo "The image did not build; nothing changed."
    result="Not deployed"
    return
  fi
  # As the README's `docker run`, so either can follow the other (FR-004),
  # and restarted with Docker, as after a reboot (FR-007).
  # Created, then started by ID, so a failure removes only this container,
  # never a `plato` someone else started meanwhile.
  echo "Starting plato:$sha."
  local id
  if ! id=$(docker create --name plato --restart unless-stopped -p 3000:3000 \
    -v plato-data:/data --env-file "$settings" "plato:$sha"); then
    echo "plato:$sha could not be created; nothing changed."
    result="Not deployed"
    return
  fi
  if docker start "$id" >/dev/null && healthy; then
    result=Deployed
    return
  fi
  # Nothing is left running; the settings stay for the retry (US1).
  echo "plato:$sha is not healthy. Its last log lines:"
  docker logs --tail 20 "$id" 2>&1 | sed 's/^/  | /' || true
  docker rm -f "$id" >/dev/null 2>&1 || true
  result=Failed
}

case ${1:-} in
  deploy)
    require docker git flock setsid tail
    [ -n "${2:-}" ] || die "Name the commit to deploy."
    start_worker deploy "$2"
    ;;
  set | status)
    require docker git flock setsid tail
    # Later v1.2 tasks implement each command (T010, T011).
    die "The server can't $1 yet."
    ;;
  worker)
    shift
    worker "$@"
    ;;
  *)
    echo "usage: plato.sh <deploy [commit] | set <setting> | status>" >&2
    exit 2
    ;;
esac
