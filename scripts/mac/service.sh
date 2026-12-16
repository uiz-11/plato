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

write_env() {
  [ -e "$HOME_DIR/env" ] && return 0 # never read or changed (D18)
  local passcode="" secret="" zone line
  if [ ! -t 0 ]; then
    while IFS= read -r line; do
      case "$line" in
        PLATO_PASSCODE=*) passcode=${line#*=} ;;
        PLATO_COOKIE_SECRET=*) secret=${line#*=} ;;
      esac
    done
  fi
  [ -n "$passcode" ] || passcode=$(openssl rand -hex 24)
  [ -n "$secret" ] || secret=$(openssl rand -hex 32)
  zone=${PLATO_TIME_ZONE:-$(readlink /etc/localtime | sed 's#.*/zoneinfo/##')}
  [ -n "$zone" ] || die "no time zone: set PLATO_TIME_ZONE"
  case "$passcode$secret$zone" in *\'*) die "a value has a quote in it" ;; esac
  (
    umask 077
    printf "PLATO_PASSCODE='%s'\nPLATO_COOKIE_SECRET='%s'\nPLATO_TIME_ZONE='%s'\n" \
      "$passcode" "$secret" "$zone" >"$HOME_DIR/env.tmp"
  ) && mv "$HOME_DIR/env.tmp" "$HOME_DIR/env" && chmod 600 "$HOME_DIR/env"
}

install() {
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
  write-env) mkdir -p "$HOME_DIR" && write_env ;; # what install does first
  status)
    echo "label $LABEL, folder $HOME_DIR, port $PORT"
    pid=$(job_pid); echo "process: ${pid:-none}"
    [ -L "$HOME_DIR/current" ] && echo "release: $(readlink "$HOME_DIR/current")"
    echo "answers: $(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$PORT/" || true)"
    ;;
  *) echo "usage: service.sh install|start|stop|uninstall|status|plist" >&2; exit 2 ;;
esac
