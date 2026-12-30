set shell := ["bash", "-euo", "pipefail", "-c"]

default: check-ci

setup:
    node --version
    python3 --version

format:
    @echo "No auto-formatter configured yet (TypeScript/Astro + stdlib Python)."

lint: lint-ci

lint-ci:
    python3 -c "import glob, json; [json.load(open(p, encoding='utf-8')) for p in sorted(glob.glob('schemas/*.json'))]; print('schemas OK')"
    bash scripts/test-changelog-section.sh
    if command -v uvx >/dev/null 2>&1; then uvx vantage-check --strict docs/ AGENTS.md; else echo "skipping vantage-check (uvx not installed)"; fi

test:
    node --test src/lib/*.test.ts plugins/**/*.test.ts
    python3 -m unittest discover -s tools -p 'test_*.py' -v

test-e2e:
    npm run test:e2e

check: format lint test

check-ci: lint-ci test

done: check-ci
    git status --short

last-release:
    git tag -l 'v*' --sort=-v:refname | head -n 1

release *args:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -n "{{args}}" ]; then
      echo "error: 'just release' is versionless; edit CHANGELOG.md with a dated ## [X.Y.Z] - YYYY-MM-DD heading instead." >&2
      exit 2
    fi
    version="$(bash scripts/release-version.sh CHANGELOG.md)"
    bash scripts/changelog-section.sh "$version" >/dev/null
    echo "Release section verified for v${version}."
    echo "Next: ensure exact-SHA CI is green and tag/release via the release workflow."
