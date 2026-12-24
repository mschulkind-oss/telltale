# lab-journal

Shared experiment report journal shell, per-item manifest tooling, and domain-agnostic UI primitives for `blender`, `seatbench`, and `potato-music-lab`.

## Why this repo exists

Instead of maintaining a single shared registry file that causes merge conflicts across parallel agent lanes, each experiment is registered as its own JSON manifest under `docs/experiments/<slug>.json`. A lightweight Astro Studio Light portal renders `/latest`, `/timeline`, `/catalog`, and `/docs` on top of those manifests, while each repository mounts its own domain-specific viewer plugins (3D image pairs/lightbox, Observable Plot Pareto charts + session traces, or shared-timeline A/B audio players).

## Core design rules

- **Two light editorial themes:** **Warm Paper** (default: `#FAF9F5` ivory canvas, `#FFFFFF` surfaces, `#191918` ink, `#D97757` terracotta accent) and **Crisp Gallery** (`#FFFFFF` canvas, `#F7F7F8` stone surfaces, `#0D0D0D` ink, `#2563EB` cobalt accent), persisted via `localStorage` with zero-FOUC restoration.
- **No distracting motion:** zero hover zoom/fade on cards or thumbnails, and zero horizontal scroll strips for experiment galleries.
- **Single live-sync channel per tab:** one shared `EventSource('/api/events')` + 10s visible `/api/version` poll + `BroadcastChannel` sync across tabs, with clean static-mode fallback when `/api/version` returns 404 or `live !== true`, and reload deferral while a `<dialog>` is open.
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
│   │   └── LightboxGallery.astro
│   └── lib/
│       ├── readState.ts        # Two-state unread/opened/read localStorage helper
│       ├── liveSync.ts         # Shared SSE + /api/version poll + BroadcastChannel client
│       ├── timestamps.ts       # Relative age & Today/Yesterday formatter
│       └── *.test.ts           # Node built-in test runner specs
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

Work on feature branches and open pull requests against `main` so all three workspaces can review shared contract changes before they land.
