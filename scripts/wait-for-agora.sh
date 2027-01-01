#!/bin/sh
# Runs a command when it is its turn on this computer and no CI of Agora runs on
# it: Agora's tests measure time, and ours would make them fail. Without a
# command, the script that called it has the turn until it ends.
# The rules are in Agora's tools/ci_wait.sh. Anywhere else nothing waits.
wait=${AGORA_CI_WAIT:-$HOME/Developer/acai/agora/tools/ci_wait.sh}
[ ! -x "$wait" ] || exec "$wait" "$@"
[ $# -eq 0 ] || exec "$@"
