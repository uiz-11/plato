#!/bin/sh
# Waits while Agora's CI runs on this computer: its tests measure time, and ours
# would make them fail. Anywhere else, as in our own CI, it does nothing.
# The rules (30 minutes at most, once a run) are in Agora's tools/ci_wait.sh.
wait=${AGORA_CI_WAIT:-$HOME/Developer/acai/agora/tools/ci_wait.sh}
[ ! -x "$wait" ] || exec "$wait"
