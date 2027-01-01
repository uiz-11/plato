#!/bin/sh
# Reads changed paths, one per line, and prints code=true or code=false for CI.
# Only docs/ and .claude/ skip the checks.
if grep -qvE '^(docs|\.claude)/' "$1"; then
  echo "code=true"
else
  echo "code=false"
fi
