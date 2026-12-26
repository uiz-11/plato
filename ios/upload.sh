#!/bin/sh
# Builds the phone app for the learner's phone, signs it for her team and uploads it to TestFlight (v1.6 T007).
# Needs: Xcode signed in to the team once (Settings > Accounts), the app created in App Store Connect, and two files
# git ignores, each one line: ios/plato-host.txt, the computer's private-network name, and ios/team-id.txt, the Apple
# Team ID. Neither is ever printed: what xcodebuild says goes to a log, which may hold them.
# Usage: ios/upload.sh <build number> [--no-upload]
#   <build number>  one higher than the last upload's.
#   --no-upload     stops before signing and uploading. Needs no signed-in Xcode and sends nothing.
set -eu
usage="usage: ios/upload.sh <build number> [--no-upload]"
fail() { echo "upload: $1" >&2; exit 1; }

[ $# -ge 1 ] && [ $# -le 2 ] || fail "$usage"
build=$1
printf '%s\n' "$build" | grep -Eqx '[1-9][0-9]{0,8}' || fail "$usage"
upload=1
if [ $# -eq 2 ]; then
  [ "$2" = --no-upload ] || fail "$usage"
  upload=
fi
cd "$(dirname "$0")"

# The one line of file $1, without the space around it.
line() { [ ! -f "$1" ] || sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' "$1"; }
team=$(line team-id.txt)
[ "$(printf '%s\n' "$team" | wc -l)" -eq 1 ] && printf '%s\n' "$team" | grep -Eqx '[A-Z0-9]{10}' ||
  fail "ios/team-id.txt must hold the Apple Team ID, 10 letters and digits, on one line"

# ios/test.sh and ios/check-release.sh write plato.invalid when there is no address: an app with it opens no Plato.
# `.invalid` is no one's address, whatever is before it.
real() { [ -s "$1" ] && ! grep -Eqi '\.invalid\.?[[:space:]]*$' "$1"; }
real plato-host.txt || fail "ios/plato-host.txt has no real address: put the computer's private-network name in it, on one line"

./check-release.sh || fail "the app has the wrong reason for the camera, or its Release build holds something made for the tests"

out=$(mktemp -d "${TMPDIR:-/tmp}/plato-upload.XXXXXX")
log=$out/xcodebuild.log
# The archive is left unsigned: signing it for development needs a registered phone. -exportArchive signs it for App
# Store Connect with a distribution profile made automatically, which needs none.
xcodebuild archive -project Plato.xcodeproj -scheme Plato -configuration Release -destination generic/platform=iOS \
  -derivedDataPath build/upload -archivePath "$out/Plato.xcarchive" \
  CURRENT_PROJECT_VERSION="$build" CODE_SIGNING_ALLOWED=NO > "$log" 2>&1 || fail "the archive failed; see $log"

# What is in the archive is what goes to the phone, so it is looked at there.
app=$out/Plato.xcarchive/Products/Applications/Plato.app
real "$app/plato-host.txt" && cmp -s "$app/plato-host.txt" plato-host.txt ||
  fail "the app in the archive does not hold the address of ios/plato-host.txt"
[ "$(plutil -extract CFBundleVersion raw "$app/Info.plist")" = "$build" ] ||
  fail "the app in the archive is not build $build"

if [ -z "$upload" ]; then
  echo "upload: build $build is ready and was not sent; the archive is in $out"
  exit 0
fi

# Without the last key, Xcode may change the build number as it uploads.
cat > "$out/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>upload</string>
<key>teamID</key><string>$team</string>
<key>signingStyle</key><string>automatic</string>
<key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
xcodebuild -exportArchive -archivePath "$out/Plato.xcarchive" -exportOptionsPlist "$out/ExportOptions.plist" \
  -exportPath "$out/export" -allowProvisioningUpdates >> "$log" 2>&1 || fail "the upload failed; see $log"
echo "upload: build $build sent to App Store Connect; the archive is in $out"
