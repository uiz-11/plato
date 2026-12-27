#!/bin/bash
# `npm run mac:upgrade`: stage the checkout's commit as the next release
# (v1.6 D11, D20, D22). The server applies it between builds.
set -u
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
[ -L "$HOME_DIR/current" ] || die "no service is installed in $HOME_DIR"
# Releases that a before-v2- copy names stay while the copy does (D168). Asked
# first: if it cannot be answered nothing is built, linked or removed, since
# going on with four releases is the bug that loses v1.6.
named=$(node "$(dirname "${BASH_SOURCE[0]}")/keep-releases.ts" "$HOME_DIR/data/backups") ||
  die "could not read which releases the copies in $HOME_DIR/data/backups name"
commit=$(make_release) || exit 1
fetch_speech
if [ "$(readlink "$HOME_DIR/current")" = "releases/$commit" ]; then
  # A release staged before is not wanted any more.
  if [ -L "$HOME_DIR/next" ]; then
    rm -f "$HOME_DIR/next"
    echo "releases/$commit is already running; the staged upgrade is withdrawn"
  else
    echo "releases/$commit is already running"
  fi
  exit 0
fi
relink "releases/$commit" "$HOME_DIR/next" || die "could not link next"
# Keep what can still start: current, next, ready and previous (D22), and what
# a before-v2- copy names (D168).
keep=" $commit $(basename "$(readlink "$HOME_DIR/current")") "
[ -f "$HOME_DIR/previous" ] && keep="$keep$(cat "$HOME_DIR/previous") "
[ -L "$HOME_DIR/ready" ] && keep="$keep$(basename "$(readlink "$HOME_DIR/ready")") "
for n in $named; do keep="$keep$n "; done
for r in "$HOME_DIR"/releases/*; do
  [ -e "$r" ] || continue
  case "$keep" in *" $(basename "$r") "*) ;; *) rm -rf "$r" ;; esac
done
echo "releases/$commit is staged; it starts when no answer or backup is running and the learner is away"
