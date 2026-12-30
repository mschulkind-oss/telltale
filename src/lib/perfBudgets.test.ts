import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateRouteBudgets,
  formatPerfTable,
  parseServerTimingCpuMs,
  runRoutePerfSuite,
  type RoutePerfBudget,
  type RoutePerfMeasurement,
} from './perfBudgets.ts';

function sampleMeasurement(
  route: string,
  overrides: Partial<RoutePerfMeasurement['warm']> = {},
  coldOverrides: Partial<RoutePerfMeasurement['cold']> = {}
): RoutePerfMeasurement {
  return {
    route,
    cold: {
      status: 200,
      bytes: 1024,
      wallMs: 120,
      cpuMs: 45,
      serverTiming: 'total;dur=120.00, cpu;dur=45.00',
      cache: 'MISS',
      ...coldOverrides,
    },
    warm: {
      status: 200,
      bytes: 1024,
      wallMs: 40,
      cpuMs: 12,
      serverTiming: 'total;dur=40.00, cpu;dur=12.00',
      cache: 'HIT',
      ...overrides,
    },
  };
}

test('parseServerTimingCpuMs extracts cpu duration from Server-Timing header', () => {
  assert.equal(parseServerTimingCpuMs('total;dur=48.12, cpu;dur=19.45, feed_scan;dur=3.1'), 19.45);
  assert.equal(parseServerTimingCpuMs('cpu;dur=0.50'), 0.5);
  assert.equal(parseServerTimingCpuMs('total;dur=10.0'), null);
  assert.equal(parseServerTimingCpuMs(''), null);
});

test('evaluateRouteBudgets passes when all routes meet cpu, wall, status, and cache budgets', () => {
  const budgets: RoutePerfBudget[] = [
    { route: '/house', maxCpuMs: 200, maxWarmWallMs: 500 },
    { route: '/api/live', maxCpuMs: 50, maxWarmWallMs: 100, expectWarmCacheHit: true },
  ];
  const measurements = [
    sampleMeasurement('/house', { cpuMs: 120, wallMs: 320, cache: '' }),
    sampleMeasurement('/api/live', { cpuMs: 8, wallMs: 20, cache: 'HIT' }),
  ];

  const report = evaluateRouteBudgets(measurements, budgets);
  assert.equal(report.passed, true);
  assert.equal(report.violations.length, 0);
  assert.deepEqual(report.summary, {
    totalRoutes: 2,
    passedRoutes: 2,
    failedRoutes: 0,
    violationCount: 0,
  });
});

test('evaluateRouteBudgets reports cpu, warm wall, status, and missing cache HIT violations', () => {
  const budgets: RoutePerfBudget[] = [
    { route: '/', maxCpuMs: 100, maxWarmWallMs: 200 },
    { route: '/api/versions', maxCpuMs: 50, maxWarmWallMs: 100, expectWarmCacheHit: true },
    { route: '/broken', maxCpuMs: 100, maxWarmWallMs: 200 },
  ];
  const measurements = [
    sampleMeasurement('/', { cpuMs: 140.5, wallMs: 280.2 }),
    sampleMeasurement('/api/versions', { cpuMs: 10, wallMs: 15, cache: 'MISS' }),
    sampleMeasurement('/broken', { status: 'TIMEOUT', cpuMs: null, wallMs: 30000 }, { status: 500 }),
  ];

  const report = evaluateRouteBudgets(measurements, budgets);
  assert.equal(report.passed, false);
  assert.equal(report.summary.failedRoutes, 3);
  assert.ok(report.violations.some((v) => v.route === '/' && v.metric === 'cpuMs'));
  assert.ok(report.violations.some((v) => v.route === '/' && v.metric === 'warmWallMs'));
  assert.ok(report.violations.some((v) => v.route === '/api/versions' && v.metric === 'cache'));
  assert.ok(report.violations.some((v) => v.route === '/broken' && v.metric === 'status'));
});

test('formatPerfTable renders readable columns and violation summary', () => {
  const budgets: RoutePerfBudget[] = [
    { route: '/house', maxCpuMs: 50, maxWarmWallMs: 200 },
  ];
  const measurements = [sampleMeasurement('/house', { cpuMs: 75.3, wallMs: 120.4, cache: 'MISS' })];
  const evaluation = evaluateRouteBudgets(measurements, budgets);
  const table = formatPerfTable(measurements, evaluation);

  assert.match(table, /ROUTE\s+ST\s+BYTES\s+COLD\s+WARM\s+CPU\s+CACHE\s+RESULT/);
  assert.match(table, /\/house/);
  assert.match(table, /75\.3ms/);
  assert.match(table, /FAIL/);
  assert.match(table, /Budget result: FAIL \(0\/1 routes within budget, 1 violations\)/);
});

test('runRoutePerfSuite reads top-level /api/perf recent and falls back to server.recent', async () => {
  const makeMockFetch = (perfPayload: unknown): typeof fetch => {
    return (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/api/perf?reset=1')) {
        return new Response('{}', { status: 200 });
      }
      if (url.endsWith('/api/perf')) {
        return new Response(JSON.stringify(perfPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/with-header')) {
        return new Response('ok', {
          status: 200,
          headers: { 'server-timing': 'total;dur=20.0, cpu;dur=7.5' },
        });
      }
      return new Response('ok', { status: 200 });
    }) as typeof fetch;
  };

  const topLevel = await runRoutePerfSuite({
    baseUrl: 'http://localhost:4321',
    routes: ['/no-header', '/with-header'],
    repeatDelayMs: 0,
    fetchImpl: makeMockFetch({
      server: { routes: [] },
      recent: [
        { url: '/no-header', cpuMs: 42.34 },
        { url: '/with-header', cpuMs: 99.9 },
      ],
    }),
  });
  assert.equal(topLevel.measurements[0].warm.cpuMs, 42.3);
  assert.equal(topLevel.measurements[1].warm.cpuMs, 7.5);

  const legacyNested = await runRoutePerfSuite({
    baseUrl: 'http://localhost:4321',
    routes: ['/legacy'],
    repeatDelayMs: 0,
    fetchImpl: makeMockFetch({
      server: {
        routes: [],
        recent: [{ url: '/legacy', cpuMs: 18.76 }],
      },
    }),
  });
  assert.equal(legacyNested.measurements[0].warm.cpuMs, 18.8);
});
