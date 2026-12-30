#!/usr/bin/env bash
set -euo pipefail

changelog="${1:-CHANGELOG.md}"
if [ ! -f "$changelog" ]; then
  echo "error: changelog not found: $changelog" >&2
  exit 1
fi

version="$(
  sed -nE 's/^## \[([0-9]+\.[0-9]+\.[0-9]+)\] - [0-9]{4}-[0-9]{2}-[0-9]{2}$/\1/p' "$changelog" | head -n 1
)"

if [ -z "$version" ]; then
  echo "error: no dated release section (## [X.Y.Z] - YYYY-MM-DD) found in $changelog" >&2
  exit 1
fi

printf '%s\n' "$version"
