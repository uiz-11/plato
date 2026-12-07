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
# previous-stale marks a plato-previous that a successful deploy could not
# remove, whatever runs end between it and the next deploy.

state=$HOME/.plato
lock=$state/lock
log=$state/log
last=$state/last.json
stale_previous=$state/previous-stale
# Set by a first deploy until the passcode is shown; it holds no secret.
passcode_unshown=$state/passcode-unshown
# While plato-previous exists: the first pre-deploy backup taken since it
# stopped, from before any newer version ran on the data (T009). A deploy cut
# short after starting one may leave data the previous version can't read.
earliest_backup=$state/pre-deploy-backup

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
# run_previous: the commit a deploy found running, "unknown" for an image
# without a commit label, or empty if none ran (spec: Deploy).
run_kind= run_commit= run_previous= run_setting= run_operator= run_started=
run_pid= run_result= run_ended=

# Writes last.json from the run_* fields, atomically.
write_last() {
  {
    echo "{"
    echo "  \"kind\": $(json_string "$run_kind"),"
    echo "  \"commit\": $(json_string "$run_commit"),"
    echo "  \"previous\": $(json_string "$run_previous"),"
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
  run_previous=$(json_get previous)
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

# The final report of a deploy, ended or cut short: the commit and the one it
# replaced (US2 scenario 5), with the result after it.
report_deploy() {
  [ "$run_kind" = deploy ] || return 0
  echo "Commit: ${deploy_sha:-$run_commit}"
  # A run cut short before it looked never recorded what ran.
  if [ -n "$run_previous" ] || [ -n "$run_result" ]; then
    echo "Previous: ${run_previous:-none}"
  else
    echo "Previous: unknown"
  fi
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
    report_deploy
  fi
  [ "$1" != deploy ] || prepare_deploy
  # This run shows the passcode only if it was unshown as the run began; the
  # worker clears the mark, so a later run never shows it (FR-015).
  local show=
  [ ! -e "$passcode_unshown" ] || show=1
  run_kind=$1 run_commit= run_previous= run_setting= run_operator=$(operator)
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
    echo "Interrupted: $(describe_run), ended without finishing." >&2
    report_deploy >&2
    exit 1
  fi
  # The passcode goes to the operator from the settings, never through the
  # log, once the first deploy succeeds (FR-015). A first deploy cut short
  # shows it at the next run that succeeds, even as Already running.
  if succeeded "$run_result" && [ -n "$show" ]; then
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
  test_hold ""
  result=
  case $1 in
    deploy)
      job_deploy "$2"
      # The record matters only while plato-previous is the previous version.
      # Kept if Docker can't be reached, as plato-previous may still be here.
      if { docker version >/dev/null 2>&1 && ! container_exists plato-previous; } ||
        [ -e "$stale_previous" ]; then
        rm -f "$earliest_backup"
      fi
      ;;
    *) die "Unknown worker job: $1" ;;
  esac
  run_result=$result run_ended=$(now)
  # The attached side shows the passcode; a dropped one never will, and the
  # operator then sets a new passcode (spec: Edge Cases).
  ! succeeded "$run_result" || rm -f "$passcode_unshown"
  write_last
  report_deploy
  echo "$run_result."
}

# test_hold <point>: PLATO_TEST_HOOKS=1 (scripts/deploy-drill.sh) waits while
# ~/.plato/test-hold<point> exists, so the drill can start a second run, drop
# the connection or kill the worker there; ~/.plato/test-held<point> says it
# waits. Points: "" as the worker starts, -start between the backup and the
# new version's start, -started once it started.
test_hold() {
  [ "${PLATO_TEST_HOOKS:-}" = 1 ] && [ -e "$state/test-hold$1" ] || return 0
  : >"$state/test-held$1"
  while [ -e "$state/test-hold$1" ]; do sleep 0.2; done
  rm -f "$state/test-held$1"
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
    : >"$passcode_unshown"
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

# answers [container]: the app in the container, `plato` unless named,
# answers an authenticated request now. The request runs inside the
# container, with the passcode from its own environment. 200, not a redirect:
# a rejected passcode answers 307 to /unlock.
answers() {
  docker exec "${1:-plato}" node -e '
    fetch("http://127.0.0.1:3000/", {
      headers: { authorization: `Bearer ${process.env.PLATO_PASSCODE}` },
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    }).then((r) => process.exit(r.status === 200 ? 0 : 1), () => process.exit(1))
  ' >/dev/null 2>&1
}

# healthy [container]: the app in the container, `plato` unless named,
# answers within 1 minute of starting (spec: Key Entities).
healthy() {
  local end=$((SECONDS + 60)) status name=${1:-plato}
  while [ $SECONDS -lt $end ]; do
    status=$(docker container inspect -f '{{.State.Status}} {{.RestartCount}}' "$name" 2>/dev/null) ||
      return 1
    # An app that exited at start-up is not healthy, even once restarted.
    [ "$status" = "running 0" ] || [ "$status" = "created 0" ] || return 1
    answers "$name" && return 0
    sleep 1
  done
  return 1
}

# running_commit [container]: the commit label of the container's image
# (plan: Running commit), "unknown" without one, or empty without the
# container. The container is `plato` unless named.
running_commit() {
  local label
  label=$(docker container inspect \
    -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "${1:-plato}" 2>/dev/null) ||
    return 0
  [ -n "$label" ] && [ "$label" != "<no value>" ] || label=unknown
  echo "$label"
}

# Set by job_deploy: the full commit being deployed, for the final report.
deploy_sha=

# already_running <sha>: if `plato` runs the commit, has not crashed since it
# started, and answers, says so and sets result; false otherwise. A Docker
# restart, as after a reboot, leaves the restart count at 0.
already_running() {
  [ -z "$leftover" ] && [ "$run_previous" = "$1" ] &&
    [ "$(docker container inspect -f '{{.State.Status}} {{.RestartCount}}' plato 2>/dev/null)" = "running 0" ] &&
    answers || return 1
  deploy_sha=$1
  echo "plato:$1 already runs and is healthy; nothing changed."
  result="Already running"
}

# job_deploy <commit>: deploys the commit and sets result.
job_deploy() {
  # plato-previous is left by an interrupted upgrade or a failed rollback. It
  # is then the previous version (plan: Deploy). One a successful deploy could
  # not remove is marked stale, and `plato` is the version that deploy checked,
  # even if runs that changed no container ended between them.
  local leftover=
  if container_exists plato-previous; then
    # Marked stale, it is older than the data on the volume even if `plato`
    # is gone, so it is never the previous version.
    if [ -e "$stale_previous" ]; then
      echo "Removing plato-previous, which the last deploy could not remove."
      if ! docker rm -f plato-previous >/dev/null; then
        run_previous=$(running_commit)
        echo "plato-previous could not be removed; nothing changed."
        result="Not deployed"
        return
      fi
    else
      leftover=1
    fi
  fi
  # The mark holds only until this run decides; from here plato-previous is
  # gone or the previous version.
  rm -f "$stale_previous"
  # Kept if Docker can't be reached, as plato-previous may then look absent.
  [ -n "$leftover" ] || ! docker version >/dev/null 2>&1 || rm -f "$earliest_backup"
  if [ -n "$leftover" ]; then
    run_previous=$(running_commit plato-previous)
  else
    run_previous=$(running_commit)
  fi
  # Recorded now, so a run that is cut short still names it.
  write_last
  [ -z "$leftover" ] ||
    echo "plato-previous is left from an earlier deploy, so it is the previous version."
  [ -f "$settings" ] || {
    echo "$settings is missing; nothing changed."
    result="Not deployed"
    return
  }
  local sha checked=
  # US2 scenario 4, before the fetch, so it needs no network: on main as the
  # checkout last fetched it. Any other commit, even one built by hand from
  # elsewhere, waits for the fetch and its check. A stopped or unhealthy app
  # is upgraded, even to the commit it runs (US3 scenario 5).
  if [ -n "$run_previous" ] &&
    sha=$(git -C "$checkout" rev-parse -q --verify "$1^{commit}") &&
    git -C "$checkout" merge-base --is-ancestor "$sha" refs/remotes/origin/main 2>/dev/null; then
    checked=1
    if already_running "$sha"; then return; fi
  fi
  # Exactly the commit being deployed, from the committed tree only (FR-006).
  echo "Fetching main into $checkout."
  if ! git -C "$checkout" fetch -q origin main; then
    echo "main could not be fetched into $checkout; nothing changed."
    result="Not deployed"
    return
  fi
  if ! sha=$(git -C "$checkout" rev-parse -q --verify "$1^{commit}") ||
    ! git -C "$checkout" merge-base --is-ancestor "$sha" FETCH_HEAD; then
    echo "$1 is not a commit on main; nothing changed."
    result="Not deployed"
    return
  fi
  # Again once fetched, unless checked above: a commit deployed by hand from
  # elsewhere may not have been in the checkout before.
  if [ -z "$checked" ] && already_running "$sha"; then return; fi
  deploy_sha=$sha
  # The previous version's image, for its backup, restore and rollback.
  local image=
  if [ -n "$run_previous" ] && ! pin_previous; then
    echo "The previous version's image could not be inspected or pinned; nothing changed."
    result="Not deployed"
    return
  fi
  # The running app keeps serving while the image builds (FR-006).
  echo "Building plato:$sha."
  if ! git -C "$checkout" archive "$sha" |
    docker build -q --build-arg PLATO_COMMIT="$sha" -t "plato:$sha" - >/dev/null; then
    echo "The image did not build; nothing changed."
    result="Not deployed"
    return
  fi
  if [ -n "$run_previous" ]; then
    upgrade "$sha"
  else
    first_start "$sha"
  fi
}

# create_plato <sha>: creates `plato` from plato:<sha> and prints its ID. As
# the README's `docker run`, so either can follow the other (FR-004), with the
# same volume, settings and port, and restarted with Docker, as after a
# reboot (FR-007).
create_plato() {
  docker create --name plato --restart unless-stopped -p 3000:3000 \
    -v plato-data:/data --env-file "$settings" "plato:$1"
}

# not_healthy <sha> <id>: says so with the app's last log lines, and removes
# the container.
not_healthy() {
  echo "plato:$1 is not healthy. Its last log lines:"
  docker logs --tail 20 "$2" 2>&1 | sed 's/^/  | /' || true
  docker rm -f "$2" >/dev/null 2>&1 || true
}

# first_start <sha>: starts plato:<sha> where no Plato ran.
first_start() {
  # Created, then started by ID, so a failure removes only this container,
  # never a `plato` someone else started meanwhile.
  echo "Starting plato:$1."
  local id
  if ! id=$(create_plato "$1"); then
    echo "plato:$1 could not be created; nothing changed."
    result="Not deployed"
    return
  fi
  if docker start "$id" >/dev/null && healthy; then
    result=Deployed
    return
  fi
  # Nothing is left running; the settings stay for the retry (US1).
  not_healthy "$1" "$id"
  result=Failed
}

# Pre-deploy backups, on the volume beside the README's scheduled ones. Names
# sort by time, so the newest 5 are the last (FR-012). The one just made
# (argv[2]) is always kept, even if a clock set back makes it sort earlier.
backups=/data/backups
prune_backups='
  const fs = require("node:fs")
  const [dir, keep] = process.argv.slice(1)
  const older = fs.readdirSync(dir).filter((n) => n.startsWith("pre-deploy-") && n !== keep)
  for (const name of older.sort().slice(0, keep ? -4 : -5)) {
    fs.rmSync(`${dir}/${name}`, { recursive: true, force: true })
    console.log(`Removed the pre-deploy backup ${name}.`)
  }
'

# pin_previous: sets image to the previous version's image, the container's
# even if built by hand (FR-011), and tags it plato:previous before the build.
# With Docker's containerd image store, a build that moves the tag the
# previous version runs, as when the app is down on the commit it runs, drops
# that image, so its backup, restore and rollback could not run (T009). The
# tag moves at each upgrade; the image pinned before goes unless in use.
pin_previous() {
  local old=plato pinned
  [ -z "$leftover" ] || old=plato-previous
  image=$(docker container inspect -f '{{.Image}}' "$old") || return 1
  pinned=$(docker image inspect -f '{{.Id}}' plato:previous 2>/dev/null) || pinned=
  docker tag "$image" plato:previous || return 1
  # Only once it has no tag left: one still tagged, such as plato:<commit> or
  # the README's `plato`, is prune_images' or the operator's.
  [ -z "$pinned" ] || [ "$pinned" = "$image" ] ||
    [ "$(docker image inspect -f '{{len .RepoTags}}' "$pinned" 2>/dev/null)" != 0 ] ||
    docker image rm "$pinned" >/dev/null 2>&1 || true
}

# answers_soon <container>: the app in the running container answers within
# a minute. One just started, as after a reboot, answers only once it
# listens; one that stops running, as one refusing the data, never does.
answers_soon() {
  local end=$((SECONDS + 60))
  while [ $SECONDS -lt $end ]; do
    answers "$1" && return 0
    [ "$(docker container inspect -f '{{.State.Status}}' "$1" 2>/dev/null)" = running ] || return 1
    sleep 1
  done
  return 1
}

# upgrade <sha>: replaces the running `plato` with plato:<sha> (plan: Deploy),
# with the previous version's image that job_deploy pinned.
upgrade() {
  local sha=$1 backup id= down=$SECONDS
  # A plato-previous still running would back up live data, keep port 3000
  # from the new version, and skip the staged restore on a rollback.
  # serving: the app served until this deploy stopped it, for the downtime.
  local was_running= serving=
  if [ -n "$leftover" ]; then
    local read_data=
    [ "$(docker container inspect -f '{{.State.Status}}' plato-previous 2>/dev/null)" != running ] ||
      was_running=1 serving=1
    # Running is not enough: one just started, as after a reboot, reads
    # "running 0" until it refuses the data and exits. Only one that answers
    # read it, even if it restarted before, as one refusing the data never
    # answers.
    [ -z "$was_running" ] || ! answers_soon plato-previous || read_data=1
    if ! docker stop plato-previous >/dev/null; then
      echo "plato-previous could not be stopped; nothing changed."
      result="Not deployed"
      return
    fi
    # One that ran served the data since the record, which it could read, so
    # this run's backup is the one from before any newer version ran. One
    # that does not answer may be refusing the data (FR-013).
    [ -z "$read_data" ] || rm -f "$earliest_backup"
  fi
  # Any `plato` beside plato-previous is a version the earlier deploy started.
  # served: the commit of one that served since, so the data may hold what
  # learners saved through it.
  # newer: a `plato` was left, so a newer version may have run on the data.
  local served= newer=
  if [ -n "$leftover" ] && container_exists plato; then
    newer=1
    echo "Removing the plato the earlier deploy left."
    local plato_running=
    [ "$(docker container inspect -f '{{.State.Status}}' plato 2>/dev/null)" != running ] ||
      plato_running=1 serving=1
    # Restoring the backup from before it ran would drop that silently, so a
    # rollback the previous version can't serve ends App down instead. One
    # stopped cleanly (exit 0, or 143 on SIGTERM), not crashed, may have
    # served before it was stopped by hand.
    if { [ -n "$plato_running" ] && answers_soon plato; } ||
      [[ $(docker container inspect -f '{{.State.Status}} {{.State.ExitCode}}' plato 2>/dev/null) =~ ^exited\ (0|143)$ ]]; then
      served=$(running_commit)
      rm -f "$earliest_backup"
    fi
    # One that served is stopped first, so it shuts down cleanly before the
    # backup. One that did not is killed (exit 137): a clean stop here, cut
    # short by a power loss, would read as served to the next deploy (D2).
    [ -z "$served" ] || docker stop plato >/dev/null 2>&1 || true
    docker rm -f plato >/dev/null || {
      # Whichever was running, stopped for this deploy, runs again.
      local back=1
      [ -z "$plato_running" ] || docker start plato >/dev/null || back=
      [ -z "$was_running" ] || docker start plato-previous >/dev/null || back=
      if [ -n "$back" ]; then
        echo "plato could not be removed; nothing changed."
        result="Not deployed"
      else
        echo "plato could not be removed, and what this deploy stopped did not start again."
        result="App down"
      fi
      return
    }
  fi
  if [ -z "$leftover" ]; then
    [ "$(docker container inspect -f '{{.State.Status}}' plato 2>/dev/null)" != running ] ||
      serving=1
  fi
  if [ -z "$leftover" ] && echo "Stopping plato and keeping it as plato-previous." &&
    ! { docker stop plato >/dev/null && docker rename plato plato-previous; }; then
    echo "plato could not be stopped and set aside, so it starts again."
    docker start plato >/dev/null 2>&1 || true
    # A `plato` that never stopped keeps its restart count, which healthy
    # reads as a failed start; it still serves if it answers.
    if healthy || answers; then result="Not deployed"; else result="App down"; fi
    return
  fi
  # Stopped first, so the backup holds everything the old version saved, made
  # by the old version's own db:backup (FR-008), with the app's settings, which
  # may place the database and built courses.
  backup=$backups/pre-deploy-$(date -u +%Y-%m-%dT%H-%M-%S-%3NZ)
  echo "Backing up the data to $backup."
  if ! docker run --rm --network none -v plato-data:/data --env-file "$settings" \
    "$image" node scripts/db-backup.ts "$backup" 2>&1 | sed 's/^/  | /'; then
    echo "The backup failed, so the previous version starts again $(on_data)."
    if restart_previous; then not_deployed; else result="App down"; fi
    return
  fi
  # On disk before the new version starts: a rollback after a power loss
  # restores it (spec: Edge Cases). The volume is on this host's disks.
  sync || echo "The backup could not be synced, so a power loss may lose it."
  # Kept from the first run since plato-previous stopped: a later one may
  # back up data a newer version wrote.
  # Synced, with its directory, as a power loss is what it is for: an
  # unsynced file may come back empty or gone, which reads as no record, and
  # a later run would then record a backup a newer version may have migrated.
  # Without a left plato-previous, this run's is the first whatever is there:
  # a record job_deploy kept, as Docker could not be reached, is from before.
  # After a newer version ran, this run's holds data it may have migrated,
  # so none is recorded, unless plato-previous answered on that data.
  if [ -z "$served" ] && { [ -z "$leftover" ] ||
    { [ ! -s "$earliest_backup" ] && { [ -z "$newer" ] || [ -n "${read_data:-}" ]; }; }; }; then
    if ! { echo "$backup" >"$earliest_backup"; } 2>/dev/null; then
      echo "$backup could not be recorded as the backup from before this deploy."
    elif ! sync "$earliest_backup" "$state" 2>/dev/null; then
      echo "$backup is recorded as the backup from before this deploy, but could not be synced, so a power loss may lose the record."
    fi
  fi
  test_hold -start
  echo "Starting plato:$sha."
  # Created, then started by ID: a container that never ran leaves the data
  # unchanged, so the previous version starts again without a restore. If
  # none was created, any `plato` here is someone else's.
  if ! id=$(create_plato "$sha") || ! docker start "$id" >/dev/null; then
    if [ -n "$id" ]; then
      docker rm -f "$id" >/dev/null 2>&1 || true
      if container_exists "$id"; then
        echo "plato:$sha could not be started or removed, so the previous version stays stopped as plato-previous. Remove plato, then start plato-previous as plato."
        result="App down"
        return
      fi
    fi
    echo "plato:$sha could not be created and started, so the previous version starts again $(on_data)."
    if restart_previous; then not_deployed; else result="App down"; fi
    return
  fi
  test_hold -started
  if healthy; then
    if [ -z "$serving" ]; then
      echo "The app was down before this deploy, and for $((SECONDS - down))s of it."
    else
      echo "The app was unavailable for $((SECONDS - down))s."
    fi
    # Without the mark, the next deploy would take plato-previous as an
    # interrupted run's previous version and remove this healthy `plato`.
    docker rm plato-previous >/dev/null || {
      if { : >"$stale_previous"; } 2>/dev/null; then
        echo "plato-previous could not be removed; the next deploy removes it."
      else
        echo "plato-previous could not be removed, nor marked for the next deploy to remove. Remove it by hand before the next deploy, which would otherwise take it as the previous version."
      fi
    }
    prune_images "$sha" "$run_previous" "$image"
    # Only a deploy that succeeds prunes (plan: Deploy): after failed ones,
    # the oldest backup may be the only one from before a migration. Pruning
    # that fails does not fail the deploy.
    docker exec plato node -e "$prune_backups" "$backups" "${backup##*/}" 2>&1 |
      sed 's/^/  | /' || echo "The older pre-deploy backups were not pruned."
    result=Deployed
    return
  fi
  not_healthy "$sha" "$id"
  # A new container that is still here would keep restarting, could take the
  # staged backup as its own restore, and holds the name `plato`.
  if container_exists "$id"; then
    local hint=
    ! hint=$(earlier_backup "$backup") || hint=", or $hint if the previous version refuses it"
    echo "plato:$sha could not be removed, so the previous version stays stopped as plato-previous. Remove plato, then restore $backup by hand$hint."
    result="App down"
    return
  fi
  echo "Restoring $backup and starting the previous version."
  # Without a backup, the previous version would run on data the new one may
  # have migrated, so it stays stopped: a failed rollback is restored by hand
  # (spec: Edge Cases).
  if ! stage_backup "$backup"; then
    # After a deploy cut short, this run's backup may hold data a newer
    # version migrated, which the previous version refuses (FR-013). Only
    # then is the earlier one restored: it drops what was saved since.
    local earlier
    refused_newer "$staged_out" && earlier=$(earlier_backup "$backup") || {
      if refused_newer "$staged_out" && [ -n "$served" ]; then
        local again="Deploy $served again"
        [ "$served" != unknown ] || again="Start that version again"
        echo "The backup could not be staged, as it holds data plato:$served migrated and served since the deploy that was cut short, so the previous version stays stopped as plato-previous. $again to serve that data, or restore an earlier pre-deploy backup by hand, losing what was saved since."
      elif refused_newer "$staged_out"; then
        echo "The backup could not be staged, as it holds data a newer version migrated, so the previous version stays stopped as plato-previous. Restore an earlier pre-deploy backup by hand."
      else
        echo "The backup could not be staged, so the previous version stays stopped as plato-previous. Restore $backup by hand."
      fi
      result="App down"
      return
    }
    echo "So it restores $earlier instead, from before the deploy that was cut short started a newer version."
    if ! stage_backup "$earlier"; then
      echo "Neither backup could be staged, so the previous version stays stopped as plato-previous. Restore $earlier by hand."
      result="App down"
      return
    fi
  fi
  if restart_previous staged; then result="Rolled back"; else result="App down"; fi
}

# stage_backup <backup>: stages it with the previous version's own db:restore
# ($image), which refuses one it can't read (FR-013), and keeps what it said
# in staged_out. The previous version swaps it in when it next starts. Held
# in memory, not a file, so a full disk never hides the refusal.
staged_out=
stage_backup() {
  local status=0
  staged_out=$(docker run --rm --network none -v plato-data:/data --env-file "$settings" \
    "$image" node scripts/db-restore.ts "$1" 2>&1) || status=$?
  [ -z "$staged_out" ] || printf '%s\n' "$staged_out" | sed 's/^/  | /'
  return "$status"
}

# refused_newer <output>: db:restore or the app's start-up refused data a
# newer version migrated (lib/db/files.ts, lib/db/migrate.ts; FR-013).
refused_newer() { grep -qF "migrated by a newer version of Plato" <<<"$1"; }

# Set by restart_previous once it restored the earlier backup.
restored_earlier=

# not_deployed: the result once the previous version runs again without the
# new one: Rolled back if restart_previous restored the earlier backup, as
# the data then changed.
not_deployed() {
  if [ -n "$restored_earlier" ]; then result="Rolled back"; else result="Not deployed"; fi
}

# earlier_backup <backup>: the first pre-deploy backup since plato-previous
# stopped, if that is not the one named; false otherwise. Only a deploy that
# found plato-previous left can have one.
earlier_backup() {
  local earlier
  [ -n "$leftover" ] && earlier=$(cat "$earliest_backup" 2>/dev/null) &&
    [ -n "$earlier" ] && [ "$earlier" != "$1" ] || return 1
  echo "$earlier"
}

# on_data: the data the previous version restarts on without a restore. A
# leftover plato-previous may find data a newer version wrote; one it can't
# read, it refuses at start-up (FR-013), and restart_previous restores the
# backup from before that version ran.
on_data() {
  if [ -n "$leftover" ]; then
    echo "on the data as the earlier deploy left it"
  else
    echo "with its data unchanged"
  fi
}

# restart_previous [staged]: plato-previous serves as `plato` again; false,
# saying where the previous version is left, if it does not. Unless a backup
# is staged, one left by a deploy cut short may refuse the data a newer
# version migrated (FR-013): if it says so, it then starts on the first
# pre-deploy backup since it stopped.
restart_previous() {
  # Its log from this start only: an earlier run's refusal is no reason to
  # drop the data saved since.
  local since ok=
  since=$(date -u +%Y-%m-%dT%H:%M:%S.%NZ)
  # Started and checked as plato-previous, renamed last: a power loss before
  # the rename leaves plato-previous, so the next deploy still finds the
  # rollback cut short and its record, even while it restores the earlier
  # backup.
  if ! docker start plato-previous >/dev/null; then
    echo "plato-previous could not be started, so the previous version stays stopped as plato-previous."
    return 1
  fi
  local earlier
  if healthy plato-previous; then
    ok=1
  # Never this run's own backup, which holds the data it refuses.
  elif [ -z "${1:-}" ] && earlier=$(earlier_backup "${backup:-}") &&
    refused_newer "$(docker logs --since "$since" --tail 50 plato-previous 2>&1)"; then
    echo "The previous version is not healthy on the data the deploy that was cut short left, so it restores $earlier, from before that deploy started a newer version."
    docker stop plato-previous >/dev/null 2>&1 || true
    if ! stage_backup "$earlier"; then
      echo "$earlier could not be staged, so the previous version stays stopped as plato-previous. Restore $earlier by hand."
      return 1
    fi
    if docker start plato-previous >/dev/null && healthy plato-previous; then
      restored_earlier=1 ok=1
    else
      # Its start may already have swapped the staged backup in.
      docker rename plato-previous plato >/dev/null 2>&1 || true
      echo "$earlier was staged, and the previous version, as plato, did not start healthy on it, which may have restored it already. Check the data before restoring $earlier by hand."
      return 1
    fi
  fi
  if ! docker rename plato-previous plato; then
    echo "plato-previous could not be renamed plato, so the previous version runs as plato-previous."
    return 1
  fi
  [ -z "$ok" ] || return 0
  echo "The previous version, as plato, is not healthy either."
  # A newer version that served since the deploy cut short was removed; the
  # data is its own (upgrade: served).
  if [ -n "${served:-}" ] && refused_newer "$(docker logs --since "$since" --tail 50 plato 2>&1)"; then
    local again="Deploy $served again"
    [ "$served" != unknown ] || again="Start that version again"
    echo "It refuses the data plato:$served migrated and served since the deploy that was cut short. $again to serve that data."
  fi
  return 1
}

# prune_images <sha> <previous> <previous image ID>: removes the
# plato:<commit> images the command built, but the new one and the one it
# replaced, by its commit or its image, as one built by hand may carry no
# commit label (FR-011, FR-012). Images under other tags, such as the
# README's `plato`, are the operator's.
prune_images() {
  local tag id
  while read -r tag id; do
    [[ $tag =~ ^[0-9a-f]{40}$ ]] && [ "$tag" != "$1" ] && [ "$tag" != "$2" ] &&
      [ "$id" != "$3" ] || continue
    docker image rm "plato:$tag" </dev/null >/dev/null 2>&1 && echo "Removed the image plato:$tag."
  done < <(docker image ls --no-trunc --format '{{.Tag}} {{.ID}}' plato 2>/dev/null)
  return 0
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
