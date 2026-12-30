---
title: "Glossary"
status: accepted
date: 2026-12-30
summary: "Shared domain terms, exclusions, and origins for lab-journal."
vantage:
  status-chip: true
---

# Glossary

Canonical terms used across `lab-journal` documentation. Each entry states what the term means, what it excludes, and where it originated.

## Anti-jank feed

A live-updating media wall that swaps images atomically after offscreen `decode()`, pins scroll position at `0 px`, coalesces Server-Sent Events (SSE) bursts, and reuses existing DOM nodes in place. Not a full-page reload or an `innerHTML`/`replaceChildren` teardown.

**Origin:** coined in `lab-journal` (`c175c0c`).

## Consumer repository

A project repository that mounts `lab-journal` (either as an embedded Astro site or via the planned standalone viewer) to present its own experiments, assets, versions, or iterations. Not `lab-journal` itself and not a vendored fork.

**Origin:** standard in `lab-journal` documentation (`cb039f7`).

## Domain panel

A consumer-supplied visualization or inspection widget mounted inside `DomainPanelSlot` for domain-specific metrics (such as Pareto charts or audio analyzers). Not a core layout primitive owned by `lab-journal`.

**Origin:** coined in `lab-journal` (`03987d2`).

## Experiment manifest

A per-item flat JSON file (`docs/experiments/<slug>.json`) describing one experiment's metadata, media, reports, and provenance so parallel work never collides on a shared registry file. Not a database table or monolithic index.

**Origin:** coined in `lab-journal` (`cb039f7`).

## Iteration DAG

An immutable directed acyclic graph (`lab-journal.iteration/v1`) recording branching rounds, forks, and diffs of an iterative creative or engineering run. Not a linear commit log or mutable task list.

**Origin:** coined in `lab-journal` (`7c07fc5`).

## Studio Light

`lab-journal`'s warm, print-inspired light-mode design system with static per-workspace theme presets (`warm-paper`, `studio-mist`, `moss-parchment`, `stone-linen`, `cool-slate`) and zero runtime theme-switcher chrome. Not a dark-mode dashboard or runtime-switchable theme engine.

**Origin:** coined in `lab-journal` (`cb039f7`, presets finalized `af9fc6f`).

## Uniform lightbox

The single shared 2D grouped media modal used everywhere an image is opened (wheel zoom, drag pan, left/right navigation within a group, up/down navigation across groups, metadata header, Escape/backdrop close, and touch gestures). Not a per-component ad-hoc image overlay.

**Origin:** formalized in `lab-journal` foundational docs (2026-12-30).
