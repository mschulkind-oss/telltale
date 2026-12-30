---
title: "Project Charter"
status: accepted
date: 2026-12-30
summary: "Mission, single-stack working model, state boundaries, and non-goals for lab-journal."
vantage:
  status-chip: true
---

# Project Charter

## Core Thesis and Audience

`lab-journal` is a shared, local-first visual and media lab notebook platform for inspecting, comparing, and steering iterative creative, engineering, and AI-agent work across repositories. It gives every workspace a fast, consistent, high-craft review surface without reinventing lightboxes, thumbnailers, live feeds, or design tokens — while leaving [consumer repositories](./glossary.md#consumer-repository) free to write custom HTML, CSS, and domain pages alongside the shared primitives.

It serves maintainers, engineers, artists, and coding agents who produce renders, photographs, audio A/B clips, diffs, benchmarks, or branching iteration histories and want to review them locally in a browser on desktop and mobile.

## Working Model: One UI Stack, Two Consumption Modes

`lab-journal` keeps **one UI stack** — Astro components, framework-agnostic TypeScript helpers under `src/lib/`, and [Studio Light](./glossary.md#studio-light) CSS — paired with language-agnostic flat-JSON schemas and stdlib Python validators.

1. **Primary mode — Embedded Astro library:** A [consumer repository](./glossary.md#consumer-repository) depends on `lab-journal` directly and runs a thin local Astro site. This is the blessed path whenever a repository wants custom HTML, CSS, routes, or [domain panels](./glossary.md#domain-panel) alongside [Studio Light](./glossary.md#studio-light) layouts, the [uniform lightbox](./glossary.md#uniform-lightbox), [anti-jank feeds](./glossary.md#anti-jank-feed), and version/iteration explorers.
2. **Optional mode — Zero-footprint standalone viewer (planned):** A CLI (`lab-journal serve <dir-or-manifest>`) that runs the exact same Astro shell against a directory or flat manifest. It covers repositories that only want standard media, diff triptych, or A/B audio inspection without maintaining custom pages or an in-repo Astro setup.
3. **Single stack rule:** Do not maintain a parallel plain-Node HTML template renderer or duplicate CSS stack. Consumers carrying bespoke Node renderers migrate onto the shared Astro stack so every bug fix, layout invariant, and accessibility improvement lands once.

## State, Storage, and Ephemerality Model

- **Canonical on disk (consumer-owned):** [experiment manifests](./glossary.md#experiment-manifest), asset/version/[iteration DAG](./glossary.md#iteration-dag) JSON files, Markdown research documents, and raw media artifacts (renders, photos, audio).
- **Ephemeral and rebuildable:** in-process `sharp` thumbnail cache, generated route and search indices, SSE version beacons, and browser `localStorage` read-state (`unread` → `opened` → `read`, keyed via `data-read-storage-key`).

No database server, cloud service, or external network access is required to build or browse a notebook.

## Non-Goals

1. Never own domain build, render, simulation, CAD, or DSP pipelines.
2. Never maintain parallel UI frameworks or duplicate template stacks.
3. Never require a database server, cloud account, or network access to view local notebooks.
4. Never own task queuing, issue tracking, or general repository Markdown review workflows.

## What Stays Out

Tools at the edges may overlap when used standalone; when paired, each stays in its center of gravity:

| Layer or Neighbor Role | Stays Out | Seam with `lab-journal` |
| :--- | :--- | :--- |
| Domain build, render, CAD, DSP, and capture pipelines | Owned by each [consumer repository](./glossary.md#consumer-repository). | Emits raw media and flat JSON manifests validated by `lab-journal` schemas. |
| Domain data normalizers and bespoke visualizations | Owned by each [consumer repository](./glossary.md#consumer-repository). | Mounts custom widgets as [domain panels](./glossary.md#domain-panel) inside `DomainPanelSlot`. |
| General Markdown documentation viewer and planning index (such as Vantage) | Owns prose/design-doc review, open-question routing, and planning indices. | `lab-journal` only renders repo-linked research notes inside a notebook view. |
| Cross-project ticketing and discussion hubs | Owns issue tracking, surveys, and cross-workspace coordination. | Feature requests, bugs, and release feedback live in the tracker, not in tracked repo docs. |
| Work-queue and lane orchestrators | Owns isolated agent execution, gating, and landing. | `lab-journal` consumes exported run artifacts via thin pull importers. |
