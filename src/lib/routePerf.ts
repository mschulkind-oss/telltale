/**
 * Lightweight client-side route performance observer for `mschulkind/lab-journal`.
 *
 * Collects Navigation Timing (TTFB, DOM interactive/loaded, load complete),
 * paint/LCP, long tasks, CLS, and the top-5 slowest resources.
 * Exposes `window.__labJournalPerf` and logs a concise grouped console summary.
 */

export interface ClientResourceTiming {
  name: string;
  type: string;
  durMs: number;
  bytes: number;
}

export interface ClientPerfSnapshot {
  pathname: string;
  ttfbMs: number | null;
  domInteractiveMs: number | null;
  domContentLoadedMs: number | null;
  loadCompleteMs: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  cls: number;
  longTaskCount: number;
  longTaskMaxMs: number;
  longTaskTotalMs: number;
  resourceCount: number;
  totalTransferBytes: number;
  slowestResources: ClientResourceTiming[];
}

function roundMs(value: number | undefined | null): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Number(value.toFixed(1));
}

function navTimingMs(end: unknown, start: unknown): number | null {
  if (typeof end !== 'number' || !Number.isFinite(end) || end <= 0) return null;
  const origin = typeof start === 'number' && Number.isFinite(start) ? start : 0;
  return roundMs(end - origin);
}

export function shortResourceName(rawName: string): string {
  try {
    const u = new URL(rawName, 'http://localhost');
    const pathAndQuery = `${u.pathname}${u.search}`;
    return pathAndQuery.length > 96 ? `${pathAndQuery.slice(0, 93)}...` : pathAndQuery;
  } catch {
    return rawName.length > 96 ? `${rawName.slice(0, 93)}...` : rawName;
  }
}

export function summarizeResources(
  entries: Array<{
    name?: string;
    initiatorType?: string;
    duration?: number;
    transferSize?: number;
  }>,
  topN = 5
): { count: number; totalBytes: number; slowest: ClientResourceTiming[] } {
  let totalBytes = 0;
  const normalized: ClientResourceTiming[] = entries.map((e) => {
    const bytes = typeof e.transferSize === 'number' && e.transferSize > 0 ? e.transferSize : 0;
    totalBytes += bytes;
    return {
      name: shortResourceName(String(e.name || '')),
      type: String(e.initiatorType || 'other'),
      durMs: roundMs(e.duration) ?? 0,
      bytes,
    };
  });
  normalized.sort((a, b) => b.durMs - a.durMs);
  return {
    count: normalized.length,
    totalBytes,
    slowest: normalized.slice(0, topN),
  };
}

export function formatPerfConsoleLine(snap: ClientPerfSnapshot): string {
  const top = snap.slowestResources
    .slice(0, 3)
    .map((r) => `${r.name} (${r.durMs}ms)`)
    .join(', ');
  return (
    `[lab-journal perf] ${snap.pathname}` +
    ` ttfb=${snap.ttfbMs ?? '-'}ms` +
    ` fcp=${snap.fcpMs ?? '-'}ms` +
    ` lcp=${snap.lcpMs ?? '-'}ms` +
    ` dcl=${snap.domContentLoadedMs ?? '-'}ms` +
    ` load=${snap.loadCompleteMs ?? '-'}ms` +
    ` longTasks=${snap.longTaskCount}(max=${snap.longTaskMaxMs}ms)` +
    ` cls=${snap.cls}` +
    ` res=${snap.resourceCount}/${Math.round(snap.totalTransferBytes / 1024)}KB` +
    (top ? ` slowest=[${top}]` : '')
  );
}

export interface InstallRoutePerfOptions {
  beaconUrl?: string | null;
  logToConsole?: boolean;
}

export function installRoutePerfObserver(options: InstallRoutePerfOptions = {}) {
  if (typeof window === 'undefined' || typeof performance === 'undefined') return null;

  const state: ClientPerfSnapshot = {
    pathname: window.location.pathname || '/',
    ttfbMs: null,
    domInteractiveMs: null,
    domContentLoadedMs: null,
    loadCompleteMs: null,
    fcpMs: null,
    lcpMs: null,
    cls: 0,
    longTaskCount: 0,
    longTaskMaxMs: 0,
    longTaskTotalMs: 0,
    resourceCount: 0,
    totalTransferBytes: 0,
    slowestResources: [],
  };

  let reported = false;
  const beaconUrl =
    options.beaconUrl === undefined ? '/api/perf/client' : options.beaconUrl;
  const logToConsole = options.logToConsole ?? true;

  function collectSnapshot(): ClientPerfSnapshot {
    const navEntries = performance.getEntriesByType?.('navigation') as any[] | undefined;
    const nav = navEntries?.[0];
    if (nav) {
      state.ttfbMs = navTimingMs(nav.responseStart, nav.startTime);
      state.domInteractiveMs = navTimingMs(nav.domInteractive, nav.startTime);
      state.domContentLoadedMs = navTimingMs(nav.domContentLoadedEventEnd, nav.startTime);
      state.loadCompleteMs = navTimingMs(nav.loadEventEnd, nav.startTime);
    }

    const paintEntries = performance.getEntriesByType?.('paint') as any[] | undefined;
    if (paintEntries) {
      const fcp = paintEntries.find((p) => p.name === 'first-contentful-paint');
      if (fcp) state.fcpMs = roundMs(fcp.startTime);
    }

    const resEntries = (performance.getEntriesByType?.('resource') as any[] | undefined) || [];
    const resSummary = summarizeResources(resEntries, 5);
    state.resourceCount = resSummary.count;
    state.totalTransferBytes = resSummary.totalBytes;
    state.slowestResources = resSummary.slowest;
    return { ...state, slowestResources: [...state.slowestResources] };
  }

  function observe(type: string, cb: (entries: any[]) => void) {
    if (typeof PerformanceObserver === 'undefined') return;
    try {
      const po = new PerformanceObserver((list) => cb(list.getEntries()));
      po.observe({ type, buffered: true } as PerformanceObserverInit);
    } catch {
      // Unsupported entry type in this browser
    }
  }

  observe('largest-contentful-paint', (entries) => {
    const last = entries[entries.length - 1];
    if (last) state.lcpMs = roundMs(last.startTime);
  });

  observe('longtask', (entries) => {
    for (const e of entries) {
      const d = roundMs(e.duration) ?? 0;
      state.longTaskCount += 1;
      state.longTaskTotalMs = Number((state.longTaskTotalMs + d).toFixed(1));
      if (d > state.longTaskMaxMs) state.longTaskMaxMs = d;
    }
  });

  observe('layout-shift', (entries) => {
    for (const e of entries) {
      if (!e.hadRecentInput && typeof e.value === 'number') {
        state.cls = Number((state.cls + e.value).toFixed(4));
      }
    }
  });

  function flushReport() {
    if (reported) return;
    reported = true;
    const snap = collectSnapshot();
    if (logToConsole) {
      console.info(formatPerfConsoleLine(snap));
    }
    if (beaconUrl && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      try {
        navigator.sendBeacon(
          beaconUrl,
          new Blob([JSON.stringify(snap)], { type: 'application/json' })
        );
      } catch {
        // Never disrupt user interaction for telemetry
      }
    }
  }

  const api = {
    state,
    summary: () => collectSnapshot(),
    flush: () => flushReport(),
  };
  (window as Window & { __labJournalPerf?: typeof api }).__labJournalPerf = api;

  if (document.readyState === 'complete') {
    window.setTimeout(flushReport, 150);
  } else {
    window.addEventListener('load', () => window.setTimeout(flushReport, 150), { once: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushReport();
  });

  return api;
}
