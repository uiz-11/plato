#!/bin/sh
# The "Plato address" build phase (v1.6 D41): puts the private-network name from ios/plato-host.txt, which is never
# committed, into the app as plato-host.txt. Without a usable one the build fails.
# Usage: copy-host.sh <plato-host.txt> <destination>
set -eu
from=$1
to=$2
if [ ! -f "$from" ]; then
  echo "error: ios/plato-host.txt is missing. Put the computer's private-network name in it, on one line." >&2
  exit 1
fi
host=$(tr -d '[:space:]' < "$from")
if [ "$(grep -c . "$from")" != 1 ] || ! printf '%s' "$host" | grep -Eq '^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$'; then
  echo "error: ios/plato-host.txt must hold one host name: letters, digits, - and . only." >&2
  exit 1
fi
mkdir -p "$(dirname "$to")"
printf '%s\n' "$host" > "$to"
