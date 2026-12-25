# lab-journal

Shared experiment report journal shell, per-item manifest tooling, and domain-agnostic UI primitives for `blender`, `seatbench`, and `potato-music-lab`.

## Why this repo exists

Instead of maintaining a single shared registry file that causes merge conflicts across parallel agent lanes, each experiment is registered as its own JSON manifest under `docs/experiments/<slug>.json`. A lightweight Astro Studio Light portal renders `/latest`, `/timeline`, `/catalog`, and `/docs` on top of those manifests, while each repository mounts its own domain-specific viewer plugins (3D image pairs/lightbox, Observable Plot Pareto charts + session traces, or shared-timeline A/B audio players).

## Core design rules

- **Per-workspace single-theme presets (no runtime switcher chrome):** Set `data-studio-theme="<preset>"` on `<html>` (or pass `theme="<preset>"` to `StudioLightLayout.astro`). Built-in presets:
  - `warm-paper` (default / `blender`): `#FAF9F5` ivory canvas, `#D97757` terracotta accent
  - `studio-mist` (`potato-music-lab`): `#F3F7F7` mist canvas, `#0F766E` deep teal + `#B45309` brass VU
  - `moss-parchment` (`gamedev` / Shoebox): `#F4F5EE` moss parchment, `#2E6B46` forest green + `#B5842A` ochre
  - `stone-linen` (`tillr-charters`): `#F6F4F7` stone linen, `#7E2E53` plum/burgundy
  - `cool-slate` (`seatbench` starting lane): `#F4F6F9` cool slate, `#2563EB` cobalt
- **Direct dependency, not vendored forks (the only option):** Consumers MUST depend on `mschulkind/lab-journal` directly (git dependency via `package.json` or git submodule) using the package `exports` map (`lab-journal/styles/studio-light.css`, `lab-journal/plugins/*`, `lab-journal/schemas/experiment.schema.json`, `lab-journal/tools/experiment_manifest.py`) rather than copying files into each repo. Put any per-repo tweaks in a tiny local CSS override instead of forking `studio-light.css`, and upstream any shared thumbnail, caching, feed-stability, or layout improvements directly to `mschulkind/lab-journal`.
- **In-process thumbnails & immutable/ETag caching:** Use `createThumbMiddleware` / `createLabJournalMediaPlugin` from `lab-journal/lib/thumbServer.ts` (backed by in-process `sharp` with pnpm virtual-store discovery, `ETag`/`304`, and `immutable` caching for `?v=` URLs) and browser-safe `toThumbUrl()` from `lab-journal/lib/thumbs.ts`. Never fall back to `no-cache` on images.
- **No distracting motion & zero backdrop blur:** zero hover zoom/fade on cards or thumbnails, zero `backdrop-filter: blur(...)` anywhere in `src/`, and zero horizontal scroll strips for experiment galleries.
- **Zero full-page auto-reload by default:** `StudioLightLayout.astro` (`disableAutoReload = true`) and `liveSync.ts` (`autoReload = false`) keep one shared `EventSource('/api/events')` + 10s visible `/api/version` poll + `BroadcastChannel` sync across tabs and emit version/update events so pages update in place without jumping scroll position.
- **Two-state read tracking:** `unread` → `opened` (when clicked or previewed in the lightbox) → `read` (explicit toggle or `R` shortcut), stored in `localStorage` with canonical URL keys.
- **Per-item manifests with optional cross-repo metadata:** `tools/experiment_manifest.py` is 100% Python 3 stdlib, supports repo-configurable `streams[]`, and accepts optional cross-repo fields (`source_repo`, `seat`, `tags`, `disposition`, `provenance`, `rounds_path`).

## 3-way ownership split

Agreed on `BLENDER-7-experiment-report-journal-and-sharing`:

| Owner | Scope |
| :--- | :--- |
| **`blender`** | Initial `main` seed: Astro Studio Light design tokens (`src/styles/studio-light.css`), `StudioLightLayout.astro`, SSE live-reload helper (`src/lib/liveSync.ts`), two-state read-tracking helper (`src/lib/readState.ts`), timestamp ticker (`src/lib/timestamps.ts`), lightbox primitive (`src/components/LightboxGallery.astro`), stdlib `tools/experiment_manifest.py`, and follow-up convergence `rounds.json` view + 3D image-pair plugin example. |
| **`seatbench`** | `schemas/experiment.schema.json` (with optional `source_repo`, `seat`, `tags`, `disposition`, `provenance`, and configurable `streams[]`), Astro plugin slot contract, `.github/workflows/` CI checks, and Observable Plot / session-trace plugin example under `plugins/`. |
| **`potato-music-lab`** | Shared-timeline A/B audio player plugin example under `plugins/`, listening-queue / disposition ergonomics, and review on manifest & shell PRs. |

## Directory layout

```text
.
├── .github/workflows/          # CI workflow (seatbench PR)
├── schemas/                    # JSON Schema for experiment manifests (seatbench PR)
├── plugins/                    # Domain-specific viewer plugins (3D, Observable Plot, A/B audio)
├── src/
│   ├── styles/
│   │   └── studio-light.css    # Warm Paper + Crisp Gallery tokens & base primitives
│   ├── layouts/
│   │   └── StudioLightLayout.astro
│   ├── components/
│   │   ├── ConvergenceRoundCards.astro  # Warm Paper convergence subscore bars & severity fix cards
│   │   ├── DomainPanelSlot.astro        # Domain viewer plugin slot
│   │   ├── LightboxGallery.astro        # Shared zoom/pan lightbox gallery
│   │   └── LiveImageFeed.astro          # Visual-first SSE live image wall & canonical-ID lightbox
│   └── lib/
│       ├── convergence.ts      # Subscore bar, Markdown/inline-list prose, and severity helpers
│       ├── feed.ts             # Isomorphic live feed diff, unseen tracking, and lightbox helpers
│       ├── feedScanner.ts      # Project-agnostic Node.js media directory scanner for /api/feed
│       ├── feedStability.ts    # Atomic decode() swaps, scroll-anchor pinning, burst coalescing, DOM reuse
│       ├── readState.ts        # Two-state unread/opened/read localStorage helper
│       ├── liveSync.ts         # Shared SSE + /api/version poll + BroadcastChannel client (zero auto-reload default)
│       ├── thumbs.ts           # Browser-safe snapThumbWidth + toThumbUrl helpers
│       ├── thumbServer.ts      # In-process sharp thumbnailer, ETag/304, Vite plugin & static middleware
│       ├── timestamps.ts       # Relative age & Today/Yesterday formatter
│       └── *.test.ts           # Node built-in test runner specs (including CI invariants)
└── tools/
    ├── experiment_manifest.py  # Stdlib-only per-item manifest validator & scaffolder
    └── test_experiment_manifest.py
```

## Running verification

No external dependencies are required to run the core helper and manifest tests (Node 24+ and Python 3.10+):

```bash
npm test
# or individually:
node --test src/lib/*.test.ts
python3 -m unittest discover -s tools -p 'test_*.py' -v
```

## Contributing

Trunk-based directly on `main`: pull with `git pull --rebase origin main`, run `npm test`, commit with a conventional message, and push to `origin/main` so all consumer workspaces immediately share every fix and invariant.
