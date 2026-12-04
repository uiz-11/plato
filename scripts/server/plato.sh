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

case ${1:-} in
  deploy | set | status)
    require docker git flock
    # Later v1.2 tasks implement each command (T006–T011).
    die "The server can't $1 yet."
    ;;
  *)
    echo "usage: plato.sh <deploy [commit] | set <setting> | status>" >&2
    exit 2
    ;;
esac
