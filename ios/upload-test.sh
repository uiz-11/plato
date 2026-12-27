#!/bin/sh
# upload.sh stops before it sends anything when something is missing or wrong, and prints neither the address nor the
# Team ID (v1.6 T007). It runs on a copy, with a stand-in for xcodebuild: nothing is built, signed or sent.
# Usage: ios/upload-test.sh
set -eu
cd "$(dirname "$0")"
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
fail() { echo "FAILED: $1"; cat "$dir/said" 2>/dev/null || true; exit 1; }

mkdir -p "$dir/ios" "$dir/bin"
cp upload.sh check-release.sh "$dir/ios/"
# Makes what upload.sh and check-release.sh look at, says the secrets as xcodebuild may, and notes each call.
cat > "$dir/bin/xcodebuild" <<'STUB'
#!/bin/sh
set -eu
echo "$*" >> "$CALLS"
all=" $* "
after() { printf '%s\n' "$all" | sed -n "s|.* $1 \([^ ]*\) .*|\1|p"; }
plist() {
  printf '<plist version="1.0"><dict><key>CFBundleVersion</key><string>%s</string>%s</dict></plist>' "$1" "${2:-}"
}
case "$all" in
*" build "*)
  en="Plato uses the camera to take pictures for your messages."
  zh="用于拍摄照片，并添加到你的消息中。"
  mic_en="Plato uses the microphone to turn your speech into text. The sound is handled only on your computer."
  mic_zh="用于将你说的话转为文字，语音只在你的电脑上处理。"
  reason() {
    printf '<key>NSCameraUsageDescription</key><string>%s</string>' "$1"
    printf '<key>NSMicrophoneUsageDescription</key><string>%s</string>' "$2"
  }
  configuration=$(after -configuration)
  app=build/release-check/Build/Products/$configuration-iphonesimulator/Plato.app
  mkdir -p "$app/en.lproj" "$app/zh-Hans.lproj"
  words="PLATO_TEST_ADDRESS PLATO_TEST_LATE_START PLATO_TEST_LATE_DRAW PLATO_TEST_RETRY_AT_CLICK PLATO_TEST_FORGET_LANGUAGE PLATO_TEST_LOOK plato-test-trace mockCaptureDevicesEnabled"
  network='<key>NSAllowsLocalNetworking</key><true/>'
  if [ "$configuration" = Release ]; then words=${LEFT:-}; network=; fi
  echo "$words" > "$app/Plato"
  plist 1 "$network$(reason "$en" "$mic_en")" > "$app/Info.plist"
  plist 1 "$(reason "$en" "$mic_en")" > "$app/en.lproj/InfoPlist.strings"
  plist 1 "$(reason "${OTHER_REASON:-$zh}" "$mic_zh")" > "$app/zh-Hans.lproj/InfoPlist.strings"
  ;;
*" archive "*)
  cat plato-host.txt
  [ -z "${ARCHIVE_FAILS:-}" ] || exit 65
  app=$(after -archivePath)/Products/Applications/Plato.app
  mkdir -p "$app"
  if [ -n "${OTHER_HOST:-}" ]; then echo "$OTHER_HOST"; else cat plato-host.txt; fi > "$app/plato-host.txt"
  number=${OTHER_BUILD:-$(printf '%s\n' "$all" | sed -n 's/.*CURRENT_PROJECT_VERSION=\([0-9]*\).*/\1/p')}
  plist "$number" > "$app/Info.plist"
  ;;
*" -exportArchive "*)
  [ -d "$(after -archivePath)/Products/Applications/Plato.app" ] || exit 66
  options=$(after -exportOptionsPlist)
  cat "$options"
  cp "$options" "$SENT"
  [ -z "${UPLOAD_FAILS:-}" ] || exit 70
  ;;
esac
STUB
chmod +x "$dir/bin/xcodebuild"
export CALLS="$dir/calls" SENT="$dir/sent" TMPDIR="$dir/tmp"

host=my-mac.example-1.test
team=ABCDE12345
fresh() {
  rm -rf "$CALLS" "$SENT" "$TMPDIR" "$dir/ios/build"
  mkdir "$TMPDIR"
  : > "$CALLS"
  echo "$host" > "$dir/ios/plato-host.txt"
  echo "$team" > "$dir/ios/team-id.txt"
}
run() {
  code=0
  PATH="$dir/bin:$PATH" "$dir/ios/upload.sh" "$@" > "$dir/said" 2>&1 || code=$?
  if grep -qi -e "$host" -e "$team" "$dir/said"; then fail "printed the address or the Team ID ($*)"; fi
}
# It ended with an error that says $1, and nothing was signed or sent.
stopped() {
  [ "$code" -ne 0 ] || fail "went on: $1"
  grep -q -- "$1" "$dir/said" || fail "does not say '$1'"
  [ ! -e "$SENT" ] || fail "sent the app: $1"
}
# As [stopped], before anything was built.
stopped_early() { stopped "$1"; [ ! -s "$CALLS" ] || fail "built first: $1"; }

for bad in '' 0 -1 1.2 abc 07; do fresh; run "$bad"; stopped_early 'usage:'; done
fresh; run; stopped_early 'usage:'
fresh; run 7 --upload; stopped_early 'usage:'

fresh; rm "$dir/ios/team-id.txt"; run 7; stopped_early 'ios/team-id.txt'
for bad in '' 'ABCDE1234' 'ABCDE123456' 'abcde12345' 'ABCDE 2345' 'ABCDE12345\nABCDE12345'; do
  fresh; printf "$bad" > "$dir/ios/team-id.txt"; run 7; stopped_early 'ios/team-id.txt'
done

fresh; rm "$dir/ios/plato-host.txt"; run 7; stopped_early 'ios/plato-host.txt'
for bad in '' 'plato.invalid' 'plato.invalid\n' 'Plato.INVALID\n' 'other.invalid\n'; do
  fresh; printf "$bad" > "$dir/ios/plato-host.txt"; run 7; stopped_early 'ios/plato-host.txt'
done

fresh; export LEFT=plato-test-trace; run 7; unset LEFT
stopped 'made for the tests'
grep -q '9 of 9 in Debug, 1 of 9 in Release' "$dir/said" || fail "stopped for something else than the tests' things"
if grep -q archive "$CALLS"; then fail "archived an app with the tests' things in it"; fi
fresh; export OTHER_REASON=x; run 7; unset OTHER_REASON; stopped "the camera's reason is not right in Debug"
if grep -q archive "$CALLS"; then fail "archived an app without the camera's reason"; fi
fresh; export ARCHIVE_FAILS=1; run 7; unset ARCHIVE_FAILS; stopped 'the archive failed'
fresh; export OTHER_HOST=plato.invalid; run 7; unset OTHER_HOST; stopped 'does not hold the address'
fresh; export OTHER_HOST=old-mac.example-1.test; run 7; unset OTHER_HOST; stopped 'does not hold the address'
fresh; export OTHER_BUILD=1; run 7; unset OTHER_BUILD; stopped 'is not build 7'

fresh; run 7 --no-upload
[ "$code" -eq 0 ] || fail "--no-upload failed"
grep -q 'was not sent' "$dir/said" || fail "--no-upload does not say so"
grep -q ' archive \|^archive ' "$CALLS" || fail "--no-upload made no archive"
[ ! -e "$SENT" ] || fail "--no-upload sent the app"

fresh; run 7
[ "$code" -eq 0 ] || fail "did not upload"
grep -q 'build 7 sent' "$dir/said" || fail "does not say what was sent"
for value in "$team" app-store-connect upload automatic; do
  grep -q "<string>$value</string>" "$SENT" || fail "the upload has no $value"
done
[ "$(plutil -extract manageAppVersionAndBuildNumber raw "$SENT")" = false ] || fail "Xcode may change the build number"
grep '^archive ' "$CALLS" | grep -q 'CODE_SIGNING_ALLOWED=NO' || fail "the archive is signed"
grep '^archive ' "$CALLS" | grep -q -- ' -scheme Plato -configuration Release ' || fail "the archive is not the app's Release build"
fresh; export UPLOAD_FAILS=1; run 7; unset UPLOAD_FAILS
[ "$code" -ne 0 ] && grep -q 'the upload failed' "$dir/said" || fail "a failed upload looks sent"
echo "upload.sh: passed"
