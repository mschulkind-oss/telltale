#!/usr/bin/env bash
set -euo pipefail

link_base=""
changelog="CHANGELOG.md"
version=""

while [ $# -gt 0 ]; do
  case "$1" in
    --link-base)
      link_base="${2:-}"
      if [ -z "$link_base" ]; then
        echo "error: --link-base requires a URL" >&2
        exit 2
      fi
      shift 2
      ;;
    --changelog)
      changelog="${2:-}"
      if [ -z "$changelog" ]; then
        echo "error: --changelog requires a path" >&2
        exit 2
      fi
      shift 2
      ;;
    -*)
      echo "error: unknown option: $1" >&2
      exit 2
      ;;
    *)
      if [ -n "$version" ]; then
        echo "error: unexpected extra argument: $1" >&2
        exit 2
      fi
      version="$1"
      shift
      ;;
  esac
done

if [ -z "$version" ]; then
  echo "usage: changelog-section.sh [--link-base <url>] [--changelog <path>] <version>" >&2
  exit 2
fi

if [ ! -f "$changelog" ]; then
  echo "error: changelog not found: $changelog" >&2
  exit 1
fi

python3 - "$changelog" "$version" "$link_base" <<'PY'
import re
import sys
from pathlib import Path

changelog_path = Path(sys.argv[1])
version = sys.argv[2]
link_base = sys.argv[3].rstrip("/")

text = changelog_path.read_text(encoding="utf-8")
header_re = re.compile(
    rf"^## \[{re.escape(version)}\] - \d{{4}}-\d{{2}}-\d{{2}}\s*$",
    re.MULTILINE,
)
match = header_re.search(text)
if not match:
    print(f"error: version {version} section not found in {changelog_path}", file=sys.stderr)
    sys.exit(1)

rest = text[match.end():]
next_header = re.search(r"^## \[", rest, re.MULTILINE)
body = (rest[:next_header.start()] if next_header else rest).strip()

if not body:
    print(f"error: version {version} section is empty", file=sys.stderr)
    sys.exit(1)

meaningful_lines = [
    ln.strip()
    for ln in body.splitlines()
    if ln.strip() and not ln.strip().startswith("### ")
]
if len(meaningful_lines) == 0 or len(" ".join(meaningful_lines)) < 20:
    print(f"error: version {version} section is a stub (needs real release notes)", file=sys.stderr)
    sys.exit(1)

placeholder_re = re.compile(r"\b(TBD|TODO|FIXME|PLACEHOLDER)\b", re.IGNORECASE)
if placeholder_re.search(body):
    print(f"error: version {version} section contains placeholder text", file=sys.stderr)
    sys.exit(1)

slop_patterns = [
    r"\bvarious improvements\b",
    r"\bmisc fixes\b",
    r"\bunder the hood\b",
    r"\bwe're excited\b",
    r"\bwe are excited\b",
]
for pat in slop_patterns:
    if re.search(pat, body, re.IGNORECASE):
        print(f"error: version {version} section matches disallowed phrase: {pat}", file=sys.stderr)
        sys.exit(1)

if link_base:
    def rewrite_link(m: re.Match[str]) -> str:
        label, target = m.group(1), m.group(2)
        if re.match(r"^(https?://|mailto:|#)", target):
            return m.group(0)
        clean = target.lstrip("./")
        return f"[{label}]({link_base}/{clean})"

    body = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", rewrite_link, body)

print(body)
PY
