#!/bin/sh
# copy-host.sh takes exactly one host name and names the file when it does not get one (v1.6 D41), and the build
# runs it: without the file, no app.
# Usage: ios/copy-host-test.sh
set -eu
cd "$(dirname "$0")"
dir=$(mktemp -d)
saved=
trap '[ -z "$saved" ] || mv "$dir/saved" plato-host.txt; rm -rf "$dir"' EXIT

fail() { echo "FAILED: $1"; exit 1; }

for good in 'plato.invalid' 'plato.invalid\n' 'my-mac.example-1.test\n'; do
  printf "$good" > "$dir/host"
  ./copy-host.sh "$dir/host" "$dir/out" || fail "refused '$good'"
  [ "$(cat "$dir/out")" = "$(cat "$dir/host")" ] || fail "changed '$good'"
done
for bad in '' '\n' 'plato.invalid/evil' 'plato .invalid' ' plato.invalid' 'plato.invalid:8443' 'https://plato.invalid' \
  'a.test\nb.test\n' '-plato.invalid'; do
  printf -- "$bad" > "$dir/host"
  rm -f "$dir/out"
  if ./copy-host.sh "$dir/host" "$dir/out" 2> "$dir/said"; then fail "took '$bad'"; fi
  grep -q 'ios/plato-host.txt' "$dir/said" || fail "does not name the file for '$bad'"
  [ ! -e "$dir/out" ] || fail "wrote an address for '$bad'"
done

# The same through the build, with no file at all.
if [ -f plato-host.txt ]; then mv plato-host.txt "$dir/saved"; saved=1; fi
if xcodebuild build -project Plato.xcodeproj -scheme Plato -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath build/host-check > "$dir/build" 2>&1; then fail "built without an address"; fi
grep -q 'error: ios/plato-host.txt is missing' "$dir/build" || fail "the build does not say the address is missing"
echo "copy-host.sh: passed"
