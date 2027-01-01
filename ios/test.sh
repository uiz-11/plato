#!/bin/sh
# The phone app's tests on the iOS Simulator (v1.6 D54), here and in CI.
# Usage: ios/test.sh [xcodebuild arguments, such as -only-testing:PlatoUITests/OpeningTests]
# Results: ios/build/Plato.xcresult, with the screenshots as attachments.
set -eu
cd "$(dirname "$0")"
../scripts/wait-for-agora.sh
# A made-up address when there is none: the tests open the fake Plato, never this one.
[ -f plato-host.txt ] || echo plato.invalid > plato-host.txt
rm -rf build/Plato.xcresult
destination=${PLATO_SIMULATOR:-platform=iOS Simulator,name=iPhone 17,OS=27.2}
# v3.1 D63: the rule of who gets the microphone, on the Mac.
tools=$(mktemp -d)
xcrun swiftc -parse-as-library -o "$tools/rule" Plato/PlatoAddress.swift Plato/MicrophoneRule.swift microphone-rule-test.swift
"$tools/rule"
rm -rf "$tools"
# v3.1 D65: the Simulator's microphone is the Mac's. The app has no right to it there; the tests' mock needs none.
device=$(printf '%s\n' "$destination" | sed -n 's/.*id=\([^,]*\).*/\1/p')
[ -n "$device" ] || device=$(printf '%s\n' "$destination" | sed -n 's/.*name=\([^,]*\).*/\1/p')
xcrun simctl bootstatus "$device" -b >/dev/null
xcrun simctl privacy "$device" revoke microphone io.github.uiz-11.plato
exec xcodebuild test -project Plato.xcodeproj -scheme Plato -destination "$destination" \
  -derivedDataPath build/derived -resultBundlePath build/Plato.xcresult "$@"
