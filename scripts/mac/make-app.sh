#!/bin/bash
# Compiles Plato.app (v1.6 FR-007) into the folder given: it opens
# http://127.0.0.1:3000/ in the default browser, with Plato's icon.
# Usage: make-app.sh <folder>   (Applications, or a test folder)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
dest="${1:?usage: make-app.sh <folder>}"
mkdir -p "$dest"
app="$dest/Plato.app"
[ ! -e "$app" ] || { echo "plato: $app is there already" >&2; exit 1; }
osacompile -o "$app" -e 'open location "http://127.0.0.1:3000/"'
cp "$HERE/Plato.icns" "$app/Contents/Resources/applet.icns"
# osacompile also names its own icon asset (CFBundleIconName); without that
# name the system reads applet.icns. Changing the bundle breaks osacompile's
# signature, so it is signed again, ad hoc, as the first one was.
/usr/libexec/PlistBuddy -c "Delete :CFBundleIconName" "$app/Contents/Info.plist" 2>/dev/null || true
codesign --force --deep --sign - "$app" 2>/dev/null
# The system caches icons by the bundle's modification time.
touch "$app"
