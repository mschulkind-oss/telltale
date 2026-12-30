# Roadmap

**Reconciled:** 2026-12-30

Prioritize verified live UX defects and shared-contract fixes first, then absorb duplicated consumer code onto the single Astro stack, then expand to workflow-charter integration and optional standalone viewing. This page owns ordering and release grouping; once an item grows into its own design or plan document, link it here and keep execution state there.

## v0.2: Uniform lightbox, VersionExplorer fixes, and consumer absorption

Fix the highest-impact live UX defects and absorb duplicated consumer UI, Markdown, and asset-verification code onto one Astro stack.

1. Uniform 2D grouped lightbox and no-hover-motion invariant — first because inconsistent modals across galleries, feeds, and version explorers are the top live UX defect reported across consumers.

   Action: upgrade [LightboxGallery.astro](../src/components/LightboxGallery.astro) to support 2D grouped navigation (left/right within a group, up/down across groups), wheel zoom, drag pan, rich metadata header, and `data-read-storage-key`; replace the bare modal in [VersionExplorer.astro](../src/components/VersionExplorer.astro) with it; and add a `:hover` `transform` prohibition check to [invariants.test.ts](../src/lib/invariants.test.ts). First stop: verify `npm test` and confirm no `:hover` `transform` rules remain in `src/`.

2. `VersionExplorer` project-scoped URLs and landmark fix — second because multi-project sites collide on global `?v=` query parameters and currently render nested `<main>` landmarks.

   Action: add an optional `basePath` prop to [VersionExplorer.astro](../src/components/VersionExplorer.astro) for `${basePath}/${id}/` routing (keeping `?v=` as fallback when omitted) and remove the nested `<main>` element. First stop: cover both routing modes with tests.

3. Export shared read-state UI components — unblocks consumers carrying local `ReadStateControls.astro` and `ReadToggle.astro` wrappers so they can delete their local component directories.

   Action: add `ReadStateControls.astro` and `ReadToggle.astro` under `src/components/` backed by [readState.ts](../src/lib/readState.ts) and export them via [package.json](../package.json). First stop: verify both read `data-read-storage-key` from `<html>` without hardcoding a global key.

4. Shared safe Markdown document renderer and post-build link/asset verifier — stops consumers from duplicating YAML frontmatter stripping, link rewriting, and GFM heading slugging, and catches broken doc/media links before publish.

   Action: add a shared Markdown doc helper (strip YAML frontmatter before parsing, rewrite repo-relative `.md` and asset links, preserve GFM `--` anchors, keep `Updated ` outside `<time data-ts-ms>`) plus a small verifier that flags broken internal links, missing images, and raw frontmatter in built HTML.

5. Reference-driven asset staging, audio A/B deck, and Iteration Lineage polish — absorbs remaining non-Astro audio/iteration features and fail-fast missing-route checks so audio-heavy consumers can migrate off bespoke Node servers and large local CSS overrides.

   Action: add a schema/staging check that fails fast when any asset referenced in `docs/experiments/*.json` or `docs/iterations/*.json` is missing from served routes, support pinning two arbitrary [iteration DAG](./glossary.md#iteration-dag) nodes side-by-side in the shared audio A/B player, and absorb flattened Iteration Lineage styles into [studio-light.css](../src/styles/studio-light.css).

6. Absorb reusable layout primitives and document integration recipes — reduces consumer-local wrapper churn and sharp onboarding edges.

   Action: upstream reusable `PairCard`, `KpiStrip`, `DocProse`, `FrontmatterCard`, and `DayTimelineSection` components where shared across consumers; document the [domain panel](./glossary.md#domain-panel) chart slot pattern (including null-over-zero display conventions); and add a dev-proxy recipe for `/api/version` and `/api/events`.

7. Versioned releases and consumer upgrade hygiene — stops sibling repositories from drifting across arbitrary commits and eliminates recurring submodule friction.

   Action: establish semver tags and a changelog, document jailed submodule onboarding (`git -c protocol.yolo.allow=always submodule add ...`), keep Python `__pycache__` out of worktree status checks, and publish concise consumer upgrade notes.

## v0.3: Workflow charter integration, perf gates, and standalone viewer

Expand reach to workflow-charter artifacts and zero-footprint repositories without adding a second UI stack.

8. Workflow charter pull importers and domain panels — lets notebooks display exported judge deductions, polish round progression, Pareto archives, and research source/claim matrices without coupling charter tools to `lab-journal`.

   Action: publish the versioned [experiment manifest](./glossary.md#experiment-manifest) schema contract and add thin pull importers plus reusable `DomainPanelSlot` panels for each export format.

9. Default-on route performance profiling and CPU-second budget gates — turns existing timing helpers into an automatic regression guard across all routes.

   Action: build on [perfLogger.ts](../src/lib/perfLogger.ts) and [perfBudgets.ts](../src/lib/perfBudgets.ts) so every route logs structured server/client timing by default and CI fails regressions in CPU seconds rather than wall time.

10. Optional zero-footprint standalone viewer CLI — covers repositories that want standard media, image diff triptych, or A/B audio inspection without custom pages or an in-repo Astro setup.

    Action: design and build `lab-journal serve <dir-or-manifest>` reusing the exact same Astro shell (zero second UI stack), consuming a directory or flat JSON manifest directly.

## Boundaries

- Parallel plain-Node/ESM UI template stack — intentionally excluded by [charter.md](./charter.md) and [operating-principles.md](./operating-principles.md). Maintaining a second HTML/CSS renderer alongside Astro doubles testing and styling drift without covering a cell the single Astro stack (plus the optional standalone viewer) cannot reach.
