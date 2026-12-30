#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
extractor="$repo_root/scripts/changelog-section.sh"
ver_script="$repo_root/scripts/release-version.sh"

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

cat >"$tmpdir/valid.md" <<'MD'
# Changelog

## [Unreleased]

Nothing yet.

## [0.2.0] - 2026-12-30

The uniform lightbox now replaces the version explorer's separate modal.

### Added

- Support project-scoped version URLs with `basePath`. See [Roadmap](docs/roadmap.md).
- Keep external links untouched: [Example](https://example.com/guide).
MD

got_ver="$("$ver_script" "$tmpdir/valid.md")"
if [ "$got_ver" != "0.2.0" ]; then
  echo "FAIL: expected version 0.2.0, got $got_ver" >&2
  exit 1
fi

out="$("$extractor" --changelog "$tmpdir/valid.md" --link-base "https://github.com/org/repo/blob/v0.2.0" 0.2.0)"
echo "$out" | grep -q "https://github.com/org/repo/blob/v0.2.0/docs/roadmap.md" || {
  echo "FAIL: relative link was not rewritten" >&2
  exit 1
}
echo "$out" | grep -q "https://example.com/guide" || {
  echo "FAIL: external link was altered" >&2
  exit 1
}

if "$extractor" --changelog "$tmpdir/valid.md" 9.9.9 >/dev/null 2>&1; then
  echo "FAIL: missing version should fail" >&2
  exit 1
fi

cat >"$tmpdir/stub.md" <<'MD'
# Changelog

## [0.3.0] - 2026-12-31

### Added

- TBD
MD

if "$extractor" --changelog "$tmpdir/stub.md" 0.3.0 >/dev/null 2>&1; then
  echo "FAIL: placeholder section should fail" >&2
  exit 1
fi

cat >"$tmpdir/slop.md" <<'MD'
# Changelog

## [0.4.0] - 2026-12-31

Various improvements and misc fixes under the hood for better performance.
MD

if "$extractor" --changelog "$tmpdir/slop.md" 0.4.0 >/dev/null 2>&1; then
  echo "FAIL: slop phrase section should fail" >&2
  exit 1
fi

echo "changelog-section tests: OK"
