# lab-journal

Docs: [charter](docs/charter.md), [operating principles](docs/operating-principles.md), [roadmap](docs/roadmap.md), [glossary](docs/glossary.md).

`lab-journal` is a single-stack shared visual and media lab notebook library (Astro + framework-agnostic TypeScript `src/lib/` + `studio-light.css` + JSON schemas + stdlib Python validators). Keep development trunk-based on `main`.

## Verification

```bash
npm test                                  # TypeScript unit/invariant tests + Python manifest/store tests
npm run test:e2e                          # Mobile touch Chromium harness (requires Playwright/Chromium)
uvx vantage-check --strict docs/ AGENTS.md
```

## Working Rules

- Never add a parallel non-Astro HTML template renderer; absorb shared UI into Astro components and `src/lib/`.
- Keep `src/` free of `backdrop-filter: blur(...)` and `:hover` `transform` motion.
- Keep external ticket IDs and private consumer repository names out of tracked foundational docs.
