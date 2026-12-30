---
title: "Operating Principles"
status: accepted
date: 2026-12-30
summary: "Adopted general engineering principles, project invariants, and standing rulings for lab-journal."
vantage:
  status-chip: true
---

# Operating Principles

This document records the general engineering principles adopted for `lab-journal`, plus project-specific invariants and standing rulings with their current enforcement status.

## Adopted General Principles

Each rule states its sharp test inline. Full rationale lives in the shared `engineering-principles` skill library (cited by card name).

| Card | Rule | Sharp Test |
| :--- | :--- | :--- |
| `principle-zero` | When a rule is repeatedly violated, make the violation impossible or visible where it happens rather than adding a reminder. | *Does this fix remove a decision someone has to remember, or does it add one?* |
| `fill-the-matrix` | Support one blessed path per cell of the support matrix rather than co-equal competing stacks. | *Does adding this second tool cover a cell of the support matrix that the first tool genuinely cannot reach?* |
| `extension-point-design` | Design public extension seams (schemas, `DomainPanelSlot`, theme presets) on the first real consumer so authors never build permanent workarounds. | *Who pays if the seam is missing: us (a local refactor), or an external author we have never met (a workaround we inherit forever)?* |
| `truthful-observable-state` | Keep missing measurements distinct from zero and skipped checks distinct from passes. | *Can every number or badge on this surface be traced back to a specific recorded event — and does a gap in the record show up as a gap, rather than as a good result?* |
| `runtime-evidence-is-human-reviewable` | Pair routes and media pipelines with structured, bounded timing and performance evidence so slowness is diagnosed without reading source. | *When this system is slow, stuck, or behaving unexpectedly, can an operator trace the causal chain from its recorded runtime evidence alone — without opening a source file?* |
| `prose-plus-mechanical-enforcement` | Pair design and UX rules with automated tests or CI gates, and state gaps honestly where no check exists yet. | *If an agent is tired, compacted, or rushing, can it skip this required step and still report completion?* |

## Project-Specific Invariants and Standing Rulings

All entries below were ratified on `2026-12-30`.

1. **Direct dependency, zero vendored forks.**
   [Consumer repositories](./glossary.md#consumer-repository) depend on `lab-journal` directly via package exports and keep per-repo styling to small local CSS overrides instead of copying core stylesheets, components, or middleware.
   **Enforced by:** `exports` map in [package.json](../package.json) and review convention (versioned release and upgrade hygiene queued on [roadmap.md](./roadmap.md)).

2. **Single UI stack (Astro plus framework-agnostic `src/lib/`).**
   Standing ruling (2026-12-30): do not maintain a parallel plain-Node HTML template renderer alongside Astro. Absorb shared features into Astro components and shared `src/lib/` helpers, and migrate bespoke Node renderers onto the single stack.
   **Enforced by:** [charter.md](./charter.md) and review convention.

3. **Zero `backdrop-filter: blur(...)` anywhere in `src/`.**
   Avoids expensive blur compositing on desktop and mobile GPUs.
   **Enforced by:** [invariants.test.ts](../src/lib/invariants.test.ts) and [mobileInvariants.test.ts](../src/lib/mobileInvariants.test.ts).

4. **Zero `:hover` transform motion and zero dimming of photos or text.**
   Interactive cards, tiles, links, and buttons never translate or scale on `:hover`; use cursor, border, or subtle background tint only.
   **Enforced by:** not yet mechanically enforced — adding a `:hover` `transform` check to [invariants.test.ts](../src/lib/invariants.test.ts) is first on [roadmap.md](./roadmap.md).

5. **Zero full-page auto-reload by default.**
   `StudioLightLayout.astro` defaults `disableAutoReload = true` and `liveSync.ts` defaults `autoReload = false` so live updates never interrupt audio playback, open lightboxes, or scroll position.
   **Enforced by:** [invariants.test.ts](../src/lib/invariants.test.ts).

6. **Anti-jank live feed and immutable/ETag image caching.**
   The [anti-jank feed](./glossary.md#anti-jank-feed) uses offscreen `decode()`, `0 px` scroll anchoring, burst coalescing, and in-place DOM reuse (no `innerHTML` or `replaceChildren` teardown). `thumbServer.ts` never emits `Cache-Control: no-cache`, and `thumbs.ts` stays browser-safe with zero `node:` imports.
   **Enforced by:** [invariants.test.ts](../src/lib/invariants.test.ts) and [feedStability.test.ts](../src/lib/feedStability.test.ts).

7. **Mobile touch floor.**
   Shared layouts and interactive views maintain `viewport-fit=cover`, `env(safe-area-inset-*)`, `100dvh`, `touch-action: manipulation`, `overscroll-behavior: contain`, `>= 44px` tap targets, and touch/pointer double-fire guards.
   **Enforced by:** [mobileInvariants.test.ts](../src/lib/mobileInvariants.test.ts) and documented in [mobile-e2e.md](./mobile-e2e.md).

8. **CPU-second performance budgets over wall-clock time.**
   Route and indexer performance tests gate regressions in CPU time so noisy host load does not cause flakes.
   **Enforced by:** [perfBudgets.test.ts](../src/lib/perfBudgets.test.ts) and [versions.test.ts](../src/lib/versions.test.ts).

9. **Per-workspace read-state storage keys.**
   Read-state tracking never hardcodes a single global `localStorage` key when `data-read-storage-key` is configured on `<html>`.
   **Enforced by:** [readState.test.ts](../src/lib/readState.test.ts) (full component propagation queued on [roadmap.md](./roadmap.md)).
