#!/bin/sh
# The phone app's tests on the iOS Simulator (v1.6 D54), here and in CI.
# Usage: ios/test.sh [xcodebuild arguments, such as -only-testing:PlatoUITests/OpeningTests]
# Results: ios/build/Plato.xcresult, with the screenshots as attachments.
set -eu
cd "$(dirname "$0")"
# A made-up address when there is none: the tests open the fake Plato, never this one.
[ -f plato-host.txt ] || echo plato.invalid > plato-host.txt
rm -rf build/Plato.xcresult
exec xcodebuild test -project Plato.xcodeproj -scheme Plato -destination "${PLATO_SIMULATOR:-platform=iOS Simulator,name=iPhone 17,OS=27.2}" \
  -derivedDataPath build/derived -resultBundlePath build/Plato.xcresult "$@"
