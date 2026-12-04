# Plato's server side (docs/v1.2/plan.md). `npm run server` runs this text
# with `bash -c`, on the server or over SSH, so nothing is copied there
# (FR-002). The arguments carry no secrets: those, answers and the go-ahead
# arrive on stdin, one line each, after this script asks on stdout with
#   plato:ask <secret|answer|go> <name>
# The script never exits 255, which the operator side reads as SSH failing.
set -euo pipefail
trap '[ $? -ne 255 ] || exit 1' EXIT

# Answers are read from fd 3; every other command gets no stdin, so nothing
# the script runs can swallow them.
exec 3<&0 0</dev/null

die() {
  echo "$*" >&2
  exit 1
}

# ask <secret|answer|go> <name> <variable>: reads one line into the variable.
# A closed stdin means the operator is gone: end without changes (FR-010).
ask() {
  echo "plato:ask $1 $2"
  IFS= read -r "$3" <&3 || die "The command was disconnected; nothing changed."
}

require() {
  local missing=() tool
  for tool in "$@"; do
    command -v "$tool" >/dev/null 2>&1 || missing+=("$tool")
  done
  [ ${#missing[@]} -eq 0 ] || die "The server is missing: ${missing[*]}."
}

usage() {
  echo "usage: plato.sh <deploy [commit] | set <setting> | status>" >&2
  exit 2
}

[ $# -ge 1 ] || usage
command=$1
shift
case $command in
  deploy | set | status)
    require docker git flock
    # Later v1.2 tasks implement each command (T006–T011).
    die "The server can't $command yet."
    ;;
  selftest)
    # Plays the stdin channel for scripts/lib/server/transport.test.ts.
    [ "${PLATO_TEST_HOOKS:-}" = 1 ] || usage
    ask secret passcode secret
    ask answer time-zone zone
    ask go deploy go
    [ "$go" = go ] || die "No go-ahead; nothing changed."
    echo "Got a ${#secret}-character secret and time zone $zone."
    ;;
  *) usage ;;
esac
