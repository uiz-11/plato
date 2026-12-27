#!/bin/bash
# `npm run mac:speech`: gets the speech model and builds the speech program
# into speech/ in the Plato folder (v3.1 decisions D4, D5). Each of the two has
# the checksum of what it is made from in its name, is made under a temporary
# name and renamed when whole, so a run that is killed leaves nothing half there.
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$here/../mac/lib.sh"
. "$here/pins"
dir="$HOME_DIR/speech"
# Tests put a stand-in here; Plato itself always uses the system's.
sandbox=${PLATO_SPEECH_SANDBOX:-/usr/bin/sandbox-exec}

if [ "$(uname -s)" != Darwin ] || [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" != 1 ]; then
  echo "plato: voice input needs a Mac with Apple silicon; nothing was fetched" >&2
  exit 0
fi
xcode-select -p >/dev/null 2>&1 && xcrun --find swiftc >/dev/null 2>&1 ||
  die "voice input needs Apple's Command Line Tools; install them with 'xcode-select --install', then run 'npm run mac:speech'"

checksum() { shasum -a 256 | cut -d' ' -f1; }

# get <address> <checksum> <file>
get() {
  # A download that stops coming fails, so that an upgrade can go on.
  curl -fL --retry 3 --connect-timeout 30 --speed-limit 1000 --speed-time 60 --progress-bar -o "$3" "$1" || die "could not download $1"
  [ "$(checksum <"$3")" = "$2" ] || { rm -f "$3"; die "$1 has the wrong checksum"; }
}

model="$dir/model-${MODEL_SHA256:0:16}.bin"
made_from=$({ cat "$here/hear.swift"; printf %s "$FRAMEWORK_SHA256"; } | checksum)
program="$dir/hear-${made_from:0:16}"

need=0
[ -f "$model" ] || need=$((need + MODEL_SIZE))
[ -d "$program" ] || need=$((need + FRAMEWORK_SIZE))
[ "$need" = 0 ] || echo "plato: voice input: downloading $((need / 1000000)) MB, once" >&2
mkdir -p "$dir" || die "could not make $dir"

if [ ! -f "$model" ]; then
  rm -f "$model.tmp"
  get "$MODEL_URL" "$MODEL_SHA256" "$model.tmp"
  mv "$model.tmp" "$model" || die "could not write $model"
fi

if [ ! -d "$program" ]; then
  work="$program.tmp"
  inside=build-apple/whisper.xcframework/macos-arm64_x86_64
  rm -rf "$work"
  mkdir -p "$work" || die "could not make $work"
  get "$FRAMEWORK_URL" "$FRAMEWORK_SHA256" "$work/framework.zip"
  unzip -q "$work/framework.zip" "$inside/whisper.framework/*" -d "$work/unzipped" &&
    mv "$work/unzipped/$inside/whisper.framework" "$work/" &&
    rm -rf "$work/unzipped" "$work/framework.zip" || die "could not unpack the framework"
  xcrun swiftc -O "$here/hear.swift" -F "$work" -framework whisper \
    -Xlinker -rpath -Xlinker @executable_path -o "$work/hear" ||
    die "could not build the speech program"
  mv "$work" "$program" || die "could not write $program"
fi

# Says while a recording comes in whether anybody speaks (D100). It only helps,
# so voice input is ready without it.
spoken="$dir/spoken-$(checksum <"$here/spoken.swift" | cut -c1-16)"
if [ ! -d "$spoken" ]; then
  work="$spoken.tmp"
  rm -rf "$work"
  mkdir -p "$work" || die "could not make $work"
  if xcrun swiftc -O "$here/spoken.swift" -o "$work/spoken"; then
    mv "$work" "$spoken" || die "could not write $spoken"
  else
    rm -rf "$work"
    echo "plato: voice input: could not build the program that listens for a voice; it works without" >&2
  fi
fi

# One second of silence, as Plato will start it: it proves that the program
# works, and prepares the graphics code for the first recording.
cache=$(cd "$(getconf DARWIN_USER_CACHE_DIR)" && pwd -P) || die "no cache folder"
{ printf '\n'; head -c 32000 /dev/zero; } |
  env -i HOME=/var/empty PATH=/usr/bin:/bin "$sandbox" -D "METAL=$cache/com.apple.metal" \
    -p "$(cat "$here/profile.sb")" "$program/hear" "$model" --warm >/dev/null ||
  die "the speech program does not run"
echo "plato: voice input is ready" >&2
