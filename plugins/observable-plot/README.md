# Observable Plot Pareto Plugin Example

Demonstrates mounting a domain-specific interactive chart (`ParetoChart.astro`) inside `src/components/DomainPanelSlot.astro` for `seatbench` seat and experiment views.

## Usage in a consumer Astro repo

```bash
npm install @observablehq/plot
```

Pass an array of `ParetoPoint` records (`{ model, quality, cost_usd, latency_ms, source }`) derived from `tillr-trace` / `tokenbadger` manifests and external priors. Missing costs stay `null` and are omitted from the scatter plot rather than plotted as `0`.

See `sample-data.json` for a minimal fixture.
