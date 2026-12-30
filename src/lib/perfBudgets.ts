/**
 * Shared route performance budget definitions, runner, evaluator, and formatter
 * for `mschulkind/lab-journal` portals.
 *
 * Uses server-measured CPU milliseconds (from `/api/perf` / `Server-Timing`) as
 * the primary enforcement signal so loaded machines do not cause flaky failures,
 * paired with warm wall-ms, HTTP status, and optional cache-hit assertions.
 */

import { performance } from 'node:perf_hooks';

export interface RoutePerfBudget {
  route: string;
  maxCpuMs: number;
  maxWarmWallMs: number;
  maxColdWallMs?: number;
  maxBytes?: number;
  expectWarmCacheHit?: boolean;
}

export interface RouteHitResult {
  status: number | string;
  bytes: number;
  wallMs: number;
  cpuMs: number | null;
  serverTiming: string;
  cache: string;
}

export interface RoutePerfMeasurement {
  route: string;
  cold: RouteHitResult;
  warm: RouteHitResult;
}

export interface BudgetViolation {
  route: string;
  metric: 'status' | 'cpuMs' | 'warmWallMs' | 'coldWallMs' | 'bytes' | 'cache';
  actual: number | string | null;
  limit: number | string;
  message: string;
}

export interface PerfBudgetReport {
  passed: boolean;
  violations: BudgetViolation[];
  summary: {
    totalRoutes: number;
    passedRoutes: number;
    failedRoutes: number;
    violationCount: number;
  };
}

export interface RunRoutePerfSuiteOptions {
  baseUrl: string;
  routes: string[];
  repeatDelayMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export const DEFAULT_LAB_JOURNAL_BUDGETS: RoutePerfBudget[] = [
  { route: '/', maxCpuMs: 800, maxWarmWallMs: 1500 },
  { route: '/feed', maxCpuMs: 800, maxWarmWallMs: 1500 },
  { route: '/reports', maxCpuMs: 800, maxWarmWallMs: 1500 },
  { route: '/versions', maxCpuMs: 800, maxWarmWallMs: 1500 },
  { route: '/docs', maxCpuMs: 800, maxWarmWallMs: 1500 },
  { route: '/api/version', maxCpuMs: 100, maxWarmWallMs: 150, expectWarmCacheHit: true },
  { route: '/api/live', maxCpuMs: 100, maxWarmWallMs: 150, expectWarmCacheHit: true },
  { route: '/api/feed', maxCpuMs: 100, maxWarmWallMs: 150, expectWarmCacheHit: true },
  { route: '/api/catalog', maxCpuMs: 100, maxWarmWallMs: 150, expectWarmCacheHit: true },
  { route: '/api/versions', maxCpuMs: 100, maxWarmWallMs: 150, expectWarmCacheHit: true },
  { route: '/api/thumb', maxCpuMs: 150, maxWarmWallMs: 250 },
];

export function parseServerTimingCpuMs(header: string): number | null {
  if (!header) return null;
  const match = header.match(/(?:^|,)\s*cpu\s*;[^,]*dur=([0-9]+(?:\.[0-9]+)?)/i);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function findBudget(route: string, budgets: RoutePerfBudget[]): RoutePerfBudget | undefined {
  const exact = budgets.find((b) => b.route === route);
  if (exact) return exact;
  const pathname = route.split('?')[0];
  return budgets.find((b) => b.route === pathname);
}

function isCacheHit(cacheHeader: string): boolean {
  return /hit|304|not-modified/i.test(cacheHeader || '');
}

export function evaluateRouteBudgets(
  measurements: RoutePerfMeasurement[],
  budgets: RoutePerfBudget[] = DEFAULT_LAB_JOURNAL_BUDGETS
): PerfBudgetReport {
  const violations: BudgetViolation[] = [];
  const failedRoutes = new Set<string>();

  const fail = (v: BudgetViolation) => {
    violations.push(v);
    failedRoutes.add(v.route);
  };

  for (const m of measurements) {
    const budget = findBudget(m.route, budgets);

    for (const [phase, hit] of [
      ['cold', m.cold],
      ['warm', m.warm],
    ] as const) {
      if (typeof hit.status !== 'number' || hit.status >= 400) {
        fail({
          route: m.route,
          metric: 'status',
          actual: hit.status,
          limit: '<400',
          message: `${phase} request returned status ${hit.status}`,
        });
      }
    }

    if (!budget) continue;

    if (m.warm.cpuMs !== null && m.warm.cpuMs > budget.maxCpuMs) {
      fail({
        route: m.route,
        metric: 'cpuMs',
        actual: Number(m.warm.cpuMs.toFixed(1)),
        limit: budget.maxCpuMs,
        message: `warm cpu ${m.warm.cpuMs.toFixed(1)}ms exceeded budget ${budget.maxCpuMs}ms`,
      });
    }

    if (m.warm.wallMs > budget.maxWarmWallMs) {
      fail({
        route: m.route,
        metric: 'warmWallMs',
        actual: Number(m.warm.wallMs.toFixed(1)),
        limit: budget.maxWarmWallMs,
        message: `warm wall ${m.warm.wallMs.toFixed(1)}ms exceeded budget ${budget.maxWarmWallMs}ms`,
      });
    }

    if (budget.maxColdWallMs !== undefined && m.cold.wallMs > budget.maxColdWallMs) {
      fail({
        route: m.route,
        metric: 'coldWallMs',
        actual: Number(m.cold.wallMs.toFixed(1)),
        limit: budget.maxColdWallMs,
        message: `cold wall ${m.cold.wallMs.toFixed(1)}ms exceeded budget ${budget.maxColdWallMs}ms`,
      });
    }

    if (budget.maxBytes !== undefined && m.warm.bytes > budget.maxBytes) {
      fail({
        route: m.route,
        metric: 'bytes',
        actual: m.warm.bytes,
        limit: budget.maxBytes,
        message: `warm payload ${m.warm.bytes} bytes exceeded budget ${budget.maxBytes}`,
      });
    }

    if (budget.expectWarmCacheHit && !isCacheHit(m.warm.cache)) {
      fail({
        route: m.route,
        metric: 'cache',
        actual: m.warm.cache || 'MISS',
        limit: 'HIT',
        message: `expected warm cache HIT, got ${m.warm.cache || 'none'}`,
      });
    }
  }

  return {
    passed: violations.length === 0,
    violations,
    summary: {
      totalRoutes: measurements.length,
      passedRoutes: measurements.length - failedRoutes.size,
      failedRoutes: failedRoutes.size,
      violationCount: violations.length,
    },
  };
}

interface PerfEndpointRouteSummary {
  route: string;
  avgCpuMs?: number;
  p95WallMs?: number;
}

async function hitOnce(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<RouteHitResult> {
  const t0 = performance.now();
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    const buf = Buffer.from(await res.arrayBuffer());
    const wallMs = Number((performance.now() - t0).toFixed(1));
    const serverTiming = res.headers.get('server-timing') || '';
    const cache = res.headers.get('x-cache') || '';
    return {
      status: res.status,
      bytes: buf.length,
      wallMs,
      cpuMs: parseServerTimingCpuMs(serverTiming),
      serverTiming,
      cache,
    };
  } catch (err: unknown) {
    const wallMs = Number((performance.now() - t0).toFixed(1));
    const name = err instanceof Error ? err.name : 'ERR';
    return {
      status: 'TIMEOUT',
      bytes: 0,
      wallMs,
      cpuMs: null,
      serverTiming: '',
      cache: name,
    };
  }
}

export async function runRoutePerfSuite(
  options: RunRoutePerfSuiteOptions
): Promise<{ measurements: RoutePerfMeasurement[]; perfServer: unknown }> {
  const {
    baseUrl,
    routes,
    repeatDelayMs = 650,
    timeoutMs = 30_000,
    fetchImpl = fetch,
  } = options;
  const origin = baseUrl.replace(/\/+$/, '');

  try {
    await fetchImpl(`${origin}/api/perf?reset=1`, { signal: AbortSignal.timeout(5_000) });
  } catch {
    // Non-fatal: server might not expose /api/perf (e.g. pure static host)
  }

  const measurements: RoutePerfMeasurement[] = [];
  for (const route of routes) {
    const url = `${origin}${route.startsWith('/') ? route : `/${route}`}`;
    const cold = await hitOnce(url, timeoutMs, fetchImpl);
    if (repeatDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, repeatDelayMs));
    }
    const warm = await hitOnce(url, timeoutMs, fetchImpl);
    measurements.push({ route, cold, warm });
  }

  let perfServer: unknown = null;
  try {
    const perfRes = await fetchImpl(`${origin}/api/perf`, { signal: AbortSignal.timeout(5_000) });
    if (perfRes.ok) {
      const json = (await perfRes.json()) as {
        recent?: Array<{ url?: string; cpuMs?: number }>;
        server?: { routes?: PerfEndpointRouteSummary[]; recent?: Array<{ url?: string; cpuMs?: number }> };
      };
      perfServer = json.server ?? null;
      const recent = json.recent ?? json.server?.recent ?? [];
      for (const m of measurements) {
        if (m.warm.cpuMs !== null) continue;
        const match = [...recent].reverse().find((r) => r.url === m.route && typeof r.cpuMs === 'number');
        if (match && typeof match.cpuMs === 'number') {
          m.warm.cpuMs = Number(match.cpuMs.toFixed(1));
        }
      }
    }
  } catch {
    // Non-fatal: rely on Server-Timing headers collected during requests
  }

  return { measurements, perfServer };
}

export function formatPerfTable(
  measurements: RoutePerfMeasurement[],
  evaluation?: PerfBudgetReport
): string {
  const failedRoutes = new Set((evaluation?.violations ?? []).map((v) => v.route));
  const lines: string[] = [
    `${'ROUTE'.padEnd(28)} ${'ST'.padStart(4)} ${'BYTES'.padStart(8)} ${'COLD'.padStart(9)} ${'WARM'.padStart(9)} ${'CPU'.padStart(8)} ${'CACHE'.padEnd(6)} RESULT`,
  ];

  for (const m of measurements) {
    const cpuText = m.warm.cpuMs === null ? '-' : `${m.warm.cpuMs.toFixed(1)}ms`;
    const statusText = String(m.warm.status);
    const result = failedRoutes.has(m.route) ? 'FAIL' : 'PASS';
    lines.push(
      `${m.route.padEnd(28)} ${statusText.padStart(4)} ${String(m.warm.bytes).padStart(8)} ${(m.cold.wallMs.toFixed(1) + 'ms').padStart(9)} ${(m.warm.wallMs.toFixed(1) + 'ms').padStart(9)} ${cpuText.padStart(8)} ${(m.warm.cache || '-').padEnd(6)} ${result}`
    );
  }

  if (evaluation) {
    lines.push('');
    lines.push(
      `Budget result: ${evaluation.passed ? 'PASS' : 'FAIL'} (${evaluation.summary.passedRoutes}/${evaluation.summary.totalRoutes} routes within budget, ${evaluation.summary.violationCount} violations)`
    );
    for (const v of evaluation.violations) {
      lines.push(`  - ${v.route}: [${v.metric}] ${v.message}`);
    }
  }

  return lines.join('\n');
}
