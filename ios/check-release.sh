#!/bin/sh
# v1.6 D41: what the tests use must not be in the app people get. Builds Release for the Simulator and looks in it for
# the test address, the late start, the late draw, the retry at a click, the forgetting of the language (v2.1 D54),
# the look, the trace, the mock microphone (v3.1 D65) and the plain-HTTP exception. A Debug build must hold all nine, or
# this looks wrong.
# Also that both have the camera's and the microphone's reason in English and Chinese (v3 D104, v3.1 D64).
# Usage: ios/check-release.sh
set -eu
cd "$(dirname "$0")"
[ -f plato-host.txt ] || echo plato.invalid > plato-host.txt

# Prints how many of the nine are in the built app $1.
found() {
  n=0
  for word in PLATO_TEST_ADDRESS PLATO_TEST_LATE_START PLATO_TEST_LATE_DRAW PLATO_TEST_RETRY_AT_CLICK PLATO_TEST_FORGET_LANGUAGE PLATO_TEST_LOOK plato-test-trace mockCaptureDevicesEnabled; do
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

# v3 D104, v3.1 D64: why the app asks for the camera and for the microphone, in both languages, as iOS reads it.
check_reason() { # what, key, English, Chinese
  for configuration in Debug Release; do
    app="$products/$configuration-iphonesimulator/Plato.app"
    reason() { plutil -extract "$key" raw -o - "$1"; }
    key=$2
    if [ "$(reason "$app/Info.plist")" != "$3" ] || [ "$(reason "$app/en.lproj/InfoPlist.strings")" != "$3" ] ||
      [ "$(reason "$app/zh-Hans.lproj/InfoPlist.strings")" != "$4" ]; then
      echo "the $1's reason is not right in $configuration" >&2
      exit 1
    fi
    echo "the $1's reason is in $configuration in both languages"
  done
}
check_reason camera NSCameraUsageDescription "Plato uses the camera to take pictures for your messages." \
  "用于拍摄照片，并添加到你的消息中。"
check_reason microphone NSMicrophoneUsageDescription "Plato uses the microphone to turn your speech into text. The sound is handled only on your computer." \
  "用于将你说的话转为文字，语音只在你的电脑上处理。"

echo "for the tests only: $debug of 9 in Debug, $release of 9 in Release"
[ "$debug" = 9 ] && [ "$release" = 0 ]
