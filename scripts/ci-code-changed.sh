#!/bin/sh
# Reads changed paths, one per line, and prints code=true or code=false for CI.
# Only docs/ and .claude/ skip the checks, except the wireframes: the word list's
# tests read them (test/wireframes-b.ts), so a change there runs the checks.
if grep -E '^docs/[^/]+/wireframes/' >/dev/null "$1" ||
  grep -qvE '^(docs|\.claude)/' "$1"; then
  echo "code=true"
else
  echo "code=false"
fi
