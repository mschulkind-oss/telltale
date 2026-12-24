# lab-journal Plugins

Domain-specific viewer islands mount inside `src/components/DomainPanelSlot.astro` so the shared Studio Light shell stays clean and zero-dependency.

## Plugin contract

Every plugin folder under `plugins/<name>/` should:

1. Accept plain JSON props (no server-side mutations or hardcoded repo paths).
2. Respect Warm Paper and Crisp Gallery CSS tokens (`--bg-canvas`, `--bg-surface`, `--ink-primary`, `--ink-muted`, `--accent`, `--border-default` / `--hairline`).
3. Follow Studio Light motion rules: zero hover zoom/fade on cards or charts, and zero horizontal scroll strips.
4. Keep heavy browser libraries lazy-loaded (`client:visible`) in Astro consumer repos.

## Reference plugins

- `plugins/observable-plot/` — Quality vs. PPI Cost / Latency Pareto scatter chart + session-trace summary example (maintained by `seatbench`).
