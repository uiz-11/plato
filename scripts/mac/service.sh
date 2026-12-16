#!/bin/bash
# Plato as a LaunchAgent on this Mac (v1.6 D10, D18, D21).
#   service.sh install | stop | start | uninstall | status | plist
set -u
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
DOMAIN="gui/$(id -u)"
PLIST=${PLATO_MAC_PLIST:-$HOME/Library/LaunchAgents/$LABEL.plist}

plist() {
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$HOME_DIR/run.sh</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PLATO_MAC_HOME</key><string>$HOME_DIR</string>
    <key>PLATO_MAC_PORT</key><string>$PORT</string>
    <key>PLATO_NODE</key><string>${PLATO_NODE:-/opt/homebrew/bin/node}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME_DIR/plato.log</string>
  <key>StandardErrorPath</key><string>$HOME_DIR/plato.log</string>
</dict>
</plist>
EOF
}

# The process ID launchd has for the job, or nothing.
job_pid() {
  launchctl print "$DOMAIN/$LABEL" 2>/dev/null | awk '$1 == "pid" && $2 == "=" { print $3 }'
}

# The shortest passcode Plato accepts; a test compares it with
# MIN_PASSCODE_LENGTH in lib/auth/config.ts (D31).
MIN_PASSCODE_LENGTH=20

# What write_env needs, found before anything is built, downloaded or written
# (D31). With no env there: the passcode is typed twice in a terminal, nothing
# showing, or comes from a PLATO_PASSCODE= line on standard input; with
# neither, or with two that differ or one that is too short, this stops with
# status 1 and never makes one up. It never prints the passcode.
ask_for_env() {
  # ${#PASSCODE} counts characters in the locale in use; in the C locale it
  # counts bytes, and the server (lib/auth/config.ts) counts characters.
  local LC_ALL=en_US.UTF-8
  [ -e "$HOME_DIR/env" ] && return 0 # never read or changed (D18)
  PASSCODE="" SECRET="" ZONE=""
  local again line
  if [ -t 0 ]; then
    printf 'Choose a passcode for Plato, at least %d characters.\nNothing shows while you type it.\nPasscode: ' \
      "$MIN_PASSCODE_LENGTH" >&2
    IFS= read -rs PASSCODE
    printf '\nAgain: ' >&2
    IFS= read -rs again
    printf '\n' >&2
    [ "$PASSCODE" = "$again" ] || die "the two passcodes are not the same; run install again"
  else
    while IFS= read -r line; do
      case "$line" in
        PLATO_PASSCODE=*) PASSCODE=${line#*=} ;;
        PLATO_COOKIE_SECRET=*) SECRET=${line#*=} ;;
      esac
    done
  fi
  [ -n "$PASSCODE" ] ||
    die "no passcode: run install in a terminal and type one, or give a PLATO_PASSCODE= line on standard input"
  [ "${#PASSCODE}" -ge "$MIN_PASSCODE_LENGTH" ] ||
    die "the passcode has ${#PASSCODE} characters; it needs at least $MIN_PASSCODE_LENGTH"
  [ -n "$SECRET" ] || SECRET=$(openssl rand -hex 32)
  ZONE=${PLATO_TIME_ZONE:-$(readlink /etc/localtime | sed 's#.*/zoneinfo/##')}
  [ -n "$ZONE" ] || die "no time zone: set PLATO_TIME_ZONE"
}

# A value for env, which the launcher reads as shell: an apostrophe becomes '\''.
quoted() {
  local sq="'\\''"
  printf "'%s'" "${1//\'/$sq}"
}

write_env() {
  [ -e "$HOME_DIR/env" ] && return 0 # never read or changed (D18)
  (
    umask 077
    printf "PLATO_PASSCODE=%s\nPLATO_COOKIE_SECRET=%s\nPLATO_TIME_ZONE=%s\n" \
      "$(quoted "$PASSCODE")" "$(quoted "$SECRET")" "$(quoted "$ZONE")" >"$HOME_DIR/env.tmp"
  ) && mv "$HOME_DIR/env.tmp" "$HOME_DIR/env" && chmod 600 "$HOME_DIR/env"
}

install() {
  ask_for_env # before anything is built, downloaded or written (D31)
  mkdir -p "$HOME_DIR/data" "$(dirname "$PLIST")"
  write_env || die "could not write env"
  cp "$(dirname "${BASH_SOURCE[0]}")/run.sh" "$HOME_DIR/run.sh" && chmod 755 "$HOME_DIR/run.sh"
  # The first release has no runner to hand it over, so it goes to current (D21).
  if [ ! -L "$HOME_DIR/current" ]; then
    local commit
    commit=$(make_release) || exit 1
    relink "releases/$commit" "$HOME_DIR/current" || die "could not link current"
  fi
  download_chromium
  plist >"$PLIST"
  start
}

start() {
  [ -f "$PLIST" ] || die "no $PLIST: run install"
  [ -n "$(job_pid)" ] && { echo "already running"; return 0; }
  launchctl bootstrap "$DOMAIN" "$PLIST" || die "launchctl bootstrap failed"
}

# Returns when the old process has really exited: renaming data/ while it
# still has the database open would be unsafe (D10).
stop() {
  local pid
  pid=$(job_pid)
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null
  [ -n "$pid" ] || return 0
  local i
  for i in $(seq 1 60); do
    kill -0 "$pid" 2>/dev/null || return 0
    sleep 0.5
  done
  die "process $pid is still running after 30 s"
}

case "${1:-}" in
  install) install ;;
  start) start ;;
  stop) stop ;;
  uninstall) stop && rm -f "$PLIST" ;;
  plist) plist ;;
  write-env) ask_for_env && mkdir -p "$HOME_DIR" && write_env ;; # what install does first
  status)
    echo "label $LABEL, folder $HOME_DIR, port $PORT"
    pid=$(job_pid); echo "process: ${pid:-none}"
    [ -L "$HOME_DIR/current" ] && echo "release: $(readlink "$HOME_DIR/current")"
    echo "answers: $(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$PORT/" || true)"
    ;;
  *) echo "usage: service.sh install|start|stop|uninstall|status|plist" >&2; exit 2 ;;
esac
