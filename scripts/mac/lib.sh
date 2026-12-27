#!/bin/bash
# Shared by service.sh and upgrade.sh (v1.6 D10, D11, D20). Source it.
HOME_DIR=${PLATO_MAC_HOME:-$HOME/Library/Application Support/Plato}
LABEL=${PLATO_MAC_LABEL:-local.plato.service}
PORT=${PLATO_MAC_PORT:-3000}
# The checkout to release; tests point it at a fixture repository.
SOURCE=${PLATO_MAC_SOURCE:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}

die() { echo "plato: $*" >&2; exit 1; }

# Point a link at a target in one step.
relink() {
  rm -f "$2.tmp" && ln -s "$1" "$2.tmp" || return 1
  mv -fh "$2.tmp" "$2" 2>/dev/null || mv -fT "$2.tmp" "$2"
}

# Gets what voice input needs, before a release is put in place (v3.1). Without
# it Plato runs all the same, so a failure only says what to run.
fetch_speech() {
  bash "$SOURCE/scripts/speech/fetch.sh" >&2 ||
    echo "plato: voice input is not set up; run 'npm run mac:speech'" >&2
}

# Builds (unless PLATO_MAC_SKIP_BUILD=1, for tests with a ready .next), copies
# the release of the checkout's commit into releases/<commit> and prints the
# commit. A complete release that is already there is used as it is (D11).
make_release() {
  [ -z "$(git -C "$SOURCE" status --porcelain)" ] ||
    die "the checkout has uncommitted changes; commit or stash them first"
  local commit
  commit=$(git -C "$SOURCE" rev-parse --short=12 HEAD) || die "not a git checkout"
  mkdir -p "$HOME_DIR/releases"
  if [ -d "$HOME_DIR/releases/$commit" ]; then
    echo "$commit"
    return 0
  fi
  if [ "${PLATO_MAC_SKIP_BUILD:-}" != 1 ]; then
    (cd "$SOURCE" && npm run build) >&2 || die "the build failed"
  fi
  local out="$SOURCE/.next/standalone" tmp="$HOME_DIR/releases/$commit.tmp"
  [ -f "$out/server.js" ] || die "$out/server.js is missing"
  rm -rf "$tmp"
  {
    cp -R "$out" "$tmp" &&
      mkdir -p "$tmp/lib/db" "$tmp/scripts" &&
      cp "$SOURCE/lib/db/files.ts" "$tmp/lib/db/files.ts" &&
      cp "$SOURCE/scripts/db-backup.ts" "$SOURCE/scripts/db-restore.ts" "$tmp/scripts/" &&
      cp -R "$SOURCE/scripts/speech" "$tmp/scripts/speech" &&
      mv "$tmp" "$HOME_DIR/releases/$commit"
  } >&2 || { rm -rf "$tmp"; die "copying the release failed; run it again"; }
  echo "$commit"
}

