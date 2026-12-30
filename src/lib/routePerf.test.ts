import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatPerfConsoleLine,
  installRoutePerfObserver,
  shortResourceName,
  summarizeResources,
} from './routePerf.ts';

test('shortResourceName strips origin and truncates long URLs', () => {
  assert.equal(shortResourceName('https://blender.localhost/api/thumb?path=a.png&w=640'), '/api/thumb?path=a.png&w=640');
  const long = `https://blender.localhost/${'a'.repeat(120)}`;
  assert.ok(shortResourceName(long).endsWith('...'));
  assert.ok(shortResourceName(long).length <= 96);
});

test('summarizeResources picks slowest resources and totals transfer bytes', () => {
  const s = summarizeResources(
    [
      { name: 'https://blender.localhost/a.js', initiatorType: 'script', duration: 15.2, transferSize: 1000 },
      { name: 'https://blender.localhost/big.png', initiatorType: 'img', duration: 420.5, transferSize: 50000 },
      { name: 'https://blender.localhost/b.css', initiatorType: 'link', duration: 88.1, transferSize: 2000 },
    ],
    2
  );
  assert.equal(s.count, 3);
  assert.equal(s.totalBytes, 53000);
  assert.equal(s.slowest.length, 2);
  assert.equal(s.slowest[0].name, '/big.png');
  assert.equal(s.slowest[1].name, '/b.css');
});

test('formatPerfConsoleLine produces readable single-line diagnostics', () => {
  const line = formatPerfConsoleLine({
    pathname: '/house',
    ttfbMs: 12.4,
    domInteractiveMs: 55.2,
    domContentLoadedMs: 60.1,
    loadCompleteMs: 180.5,
    fcpMs: 70.0,
    lcpMs: 150.2,
    cls: 0.0123,
    longTaskCount: 1,
    longTaskMaxMs: 68.4,
    longTaskTotalMs: 68.4,
    resourceCount: 14,
    totalTransferBytes: 204800,
    slowestResources: [{ name: '/api/thumb?path=x.png', type: 'img', durMs: 95.3, bytes: 40000 }],
  });
  assert.match(line, /\[lab-journal perf\] \/house/);
  assert.match(line, /ttfb=12\.4ms/);
  assert.match(line, /lcp=150\.2ms/);
  assert.match(line, /longTasks=1\(max=68\.4ms\)/);
  assert.match(line, /slowest=\[\/api\/thumb\?path=x\.png \(95\.3ms\)\]/);
});

test('installRoutePerfObserver treats unfired 0 navigation timings as null', () => {
  const prevWindow = (globalThis as any).window;
  const prevDocument = (globalThis as any).document;
  const prevPerformance = (globalThis as any).performance;
  const prevObserver = (globalThis as any).PerformanceObserver;

  let navEntry: Record<string, unknown> = {};
  (globalThis as any).window = {
    location: { pathname: '/test' },
    setTimeout: () => 0,
    addEventListener: () => {},
  };
  (globalThis as any).document = {
    readyState: 'loading',
    hidden: false,
    addEventListener: () => {},
  };
  (globalThis as any).performance = {
    getEntriesByType: (type: string) => (type === 'navigation' ? [navEntry] : []),
  };
  (globalThis as any).PerformanceObserver = undefined;

  try {
    const api = installRoutePerfObserver({ beaconUrl: null, logToConsole: false });
    assert.ok(api);

    navEntry = {
      startTime: 0,
      responseStart: 0,
      domInteractive: 0,
      domContentLoadedEventEnd: 0,
      loadEventEnd: 0,
    };
    const unfired = api.summary();
    assert.equal(unfired.ttfbMs, null);
    assert.equal(unfired.domInteractiveMs, null);
    assert.equal(unfired.domContentLoadedMs, null);
    assert.equal(unfired.loadCompleteMs, null);

    navEntry = {
      startTime: 0,
      responseStart: 15.24,
      domInteractive: 42.1,
      domContentLoadedEventEnd: 0,
      loadEventEnd: 0,
    };
    const partial = api.summary();
    assert.equal(partial.ttfbMs, 15.2);
    assert.equal(partial.domInteractiveMs, 42.1);
    assert.equal(partial.domContentLoadedMs, null);
    assert.equal(partial.loadCompleteMs, null);

    navEntry = {
      startTime: 10,
      responseStart: 22.5,
      domInteractive: 40,
      domContentLoadedEventEnd: 55,
      loadEventEnd: 110,
    };
    const complete = api.summary();
    assert.equal(complete.ttfbMs, 12.5);
    assert.equal(complete.domInteractiveMs, 30);
    assert.equal(complete.domContentLoadedMs, 45);
    assert.equal(complete.loadCompleteMs, 100);
  } finally {
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
    if (prevDocument === undefined) delete (globalThis as any).document;
    else (globalThis as any).document = prevDocument;
    if (prevPerformance === undefined) delete (globalThis as any).performance;
    else (globalThis as any).performance = prevPerformance;
    if (prevObserver === undefined) delete (globalThis as any).PerformanceObserver;
    else (globalThis as any).PerformanceObserver = prevObserver;
  }
});
