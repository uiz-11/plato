#!/bin/sh
# v1.6 D41: what the tests use must not be in the app people get. Builds Release for the Simulator and looks in it for
# the test address, the late start, the late draw, the retry at a click, the forgetting of the language (v2.1 D54),
# the look, the trace and the plain-HTTP exception. A Debug build must hold all eight, or this looks wrong.
# Usage: ios/check-release.sh
set -eu
cd "$(dirname "$0")"
[ -f plato-host.txt ] || echo plato.invalid > plato-host.txt

# Prints how many of the eight are in the built app $1.
found() {
  n=0
  for word in PLATO_TEST_ADDRESS PLATO_TEST_LATE_START PLATO_TEST_LATE_DRAW PLATO_TEST_RETRY_AT_CLICK PLATO_TEST_FORGET_LANGUAGE PLATO_TEST_LOOK plato-test-trace; do
    if grep -rqa "$word" "$1"; then n=$((n + 1)); fi
  done
  if plutil -p "$1/Info.plist" | grep -q NSAllowsLocalNetworking; then n=$((n + 1)); fi
  echo "$n"
}

for configuration in Debug Release; do
  xcodebuild build -quiet -project Plato.xcodeproj -scheme Plato -configuration "$configuration" \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath build/release-check
done
products=build/release-check/Build/Products
debug=$(found "$products/Debug-iphonesimulator/Plato.app")
release=$(found "$products/Release-iphonesimulator/Plato.app")
echo "for the tests only: $debug of 8 in Debug, $release of 8 in Release"
[ "$debug" = 8 ] && [ "$release" = 0 ]
