# Roadmap

**Reconciled:** 2026-12-30

Prioritize verified live UX defects and shared-contract fixes first, then absorb duplicated consumer code onto the single Astro stack, then expand to workflow-charter integration and optional standalone viewing. This page owns ordering and release grouping; once an item grows into its own design or plan document, link it here and keep execution state there.

## v0.2: Consumer absorption and release hygiene

Absorb duplicated consumer UI, Markdown, audio/iteration, and asset-verification code onto one Astro stack and establish predictable releases.

1. Export shared read-state UI components — unblocks consumers carrying local `ReadStateControls.astro` and `ReadToggle.astro` wrappers so they can delete their local component directories.

   Action: add `ReadStateControls.astro` and `ReadToggle.astro` under `src/components/` backed by [readState.ts](../src/lib/readState.ts) and export them via [package.json](../package.json). First stop: verify both read `data-read-storage-key` from `<html>` without hardcoding a global key.

2. Shared safe Markdown document renderer and post-build link/asset verifier — stops consumers from duplicating YAML frontmatter stripping, link rewriting, and GFM heading slugging, and catches broken doc/media links before publish.

   Action: add a shared Markdown doc helper (strip YAML frontmatter before parsing, rewrite repo-relative `.md` and asset links, preserve GFM `--` anchors, keep `Updated ` outside `<time data-ts-ms>`) plus a small verifier that flags broken internal links, missing images, and raw frontmatter in built HTML.

3. Reference-driven asset staging, audio A/B deck, and Iteration Lineage polish — absorbs remaining non-Astro audio/iteration features and fail-fast missing-route checks so audio-heavy consumers can migrate off bespoke Node servers and large local CSS overrides.

   Action: add a schema/staging check that fails fast when any asset referenced in `docs/experiments/*.json` or `docs/iterations/*.json` is missing from served routes, support pinning two arbitrary [iteration DAG](./glossary.md#iteration-dag) nodes side-by-side in the shared audio A/B player, and absorb flattened Iteration Lineage styles into [studio-light.css](../src/styles/studio-light.css).

4. Absorb reusable layout primitives and document integration recipes — reduces consumer-local wrapper churn and sharp onboarding edges.

   Action: upstream reusable `PairCard`, `KpiStrip`, `DocProse`, `FrontmatterCard`, and `DayTimelineSection` components where shared across consumers; document the [domain panel](./glossary.md#domain-panel) chart slot pattern (including null-over-zero display conventions); and add a dev-proxy recipe for `/api/version` and `/api/events`.

5. Versioned releases and consumer upgrade hygiene — stops sibling repositories from drifting across arbitrary commits and eliminates recurring submodule friction.

   Action: establish semver tags and a changelog, document jailed submodule onboarding (`git -c protocol.yolo.allow=always submodule add ...`), keep Python `__pycache__` out of worktree status checks, and publish concise consumer upgrade notes.

## v0.3: Workflow charter integration, perf gates, and standalone viewer

Expand reach to workflow-charter artifacts and zero-footprint repositories without adding a second UI stack.

6. Workflow charter pull importers and domain panels — lets notebooks display exported judge deductions, polish round progression, Pareto archives, and research source/claim matrices without coupling charter tools to `lab-journal`.

   Action: publish the versioned [experiment manifest](./glossary.md#experiment-manifest) schema contract and add thin pull importers plus reusable `DomainPanelSlot` panels for each export format.

7. Default-on route performance profiling and CPU-second budget gates — turns existing timing helpers into an automatic regression guard across all routes.

   Action: build on [perfLogger.ts](../src/lib/perfLogger.ts) and [perfBudgets.ts](../src/lib/perfBudgets.ts) so every route logs structured server/client timing by default and CI fails regressions in CPU seconds rather than wall time.

8. Optional zero-footprint standalone viewer CLI — covers repositories that want standard media, image diff triptych, or A/B audio inspection without custom pages or an in-repo Astro setup.

    Action: design and build `lab-journal serve <dir-or-manifest>` reusing the exact same Astro shell (zero second UI stack), consuming a directory or flat JSON manifest directly.

## Boundaries

- Parallel plain-Node/ESM UI template stack — intentionally excluded by [charter.md](./charter.md) and [operating-principles.md](./operating-principles.md). Maintaining a second HTML/CSS renderer alongside Astro doubles testing and styling drift without covering a cell the single Astro stack (plus the optional standalone viewer) cannot reach.
