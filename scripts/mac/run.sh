#!/bin/bash
# The launcher launchd starts (v1.6 D14, D15). Copied into the Plato folder by
# `service.sh install`. Reads PLATO_MAC_HOME, PLATO_MAC_PORT and PLATO_NODE
# from the plist; everything secret comes from `env` in the folder.
set -u
D=${PLATO_MAC_HOME:?PLATO_MAC_HOME is not set}
cd "$D" || exit 1
log() { echo "$(date '+%F %T') run.sh: $*"; }

# A stop halfway through an upgrade leaves one complete before-upgrade/.
if [ -d before-upgrade.old ] && [ ! -d before-upgrade ]; then
  mv before-upgrade.old before-upgrade
fi
rm -rf before-upgrade.old before-upgrade.tmp previous.tmp current.tmp

# Point a link at a target in one step.
relink() {
  rm -f "$2.tmp" && ln -s "$1" "$2.tmp" || return 1
  mv -fh "$2.tmp" "$2" 2>/dev/null || mv -fT "$2.tmp" "$2"
}

# The data as it was before the upgrade, then the new release (D15).
upgrade() {
  local target=$1 old
  [ -d "$target" ] || { log "release $target is missing"; return 1; }
  old=$(readlink current) || { log "current is not a link"; return 1; }
  mkdir before-upgrade.tmp || return 1
  # Everything but credentials/, backups/ and the lock; WAL files go along.
  for f in data/* data/.[!.]*; do
    [ -e "$f" ] || continue
    case "$(basename "$f")" in credentials | backups | plato.lock) continue ;; esac
    cp -R "$f" before-upgrade.tmp/ || return 1
  done
  if [ -d before-upgrade ]; then
    mv before-upgrade before-upgrade.old || return 1
  fi
  mv before-upgrade.tmp before-upgrade || return 1
  rm -rf before-upgrade.old
  basename "$old" >previous.tmp && mv -f previous.tmp previous || return 1
  relink "$target" current || return 1
  log "upgraded from $old to $target"
}

if [ -L ready ]; then
  target=$(readlink ready)
  rm -f ready # so a later restart never repeats it
  upgrade "$target" || log "upgrade failed, starting $(readlink current) as it was"
  rm -rf before-upgrade.tmp previous.tmp current.tmp
fi

set -a
# shellcheck disable=SC1091
. ./env
set +a
export HOSTNAME=127.0.0.1
export PORT=${PLATO_MAC_PORT:-3000}
export NODE_ENV=production
export PLATO_SERVICE=1
export PLATO_DB_PATH="$D/data/plato.db"
export PLAYWRIGHT_BROWSERS_PATH="$D/browsers"
cd current || exit 1
exec "${PLATO_NODE:-/opt/homebrew/bin/node}" server.js
