import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import {
  createRoutePerfMiddleware,
  formatServerTiming,
  normalizeRouteKey,
  summarizePerfRecords,
} from './perfLogger.ts';

function createMockReq(url: string, method = 'GET') {
  const req = new EventEmitter() as any;
  req.url = url;
  req.method = method;
  req.headers = {};
  return req;
}

function createMockRes() {
  const res = new EventEmitter() as any;
  const headers = new Map<string, string>();
  res.statusCode = 200;
  res.headersSent = false;
  res.body = '';
  res.setHeader = (k: string, v: any) => headers.set(k.toLowerCase(), String(v));
  res.getHeader = (k: string) => headers.get(k.toLowerCase());
  res.writeHead = (code: number) => {
    res.statusCode = code;
    res.headersSent = true;
    return res;
  };
  res.write = (chunk: any) => {
    res.headersSent = true;
    res.body += String(chunk);
    return true;
  };
  res.end = (chunk?: any) => {
    res.headersSent = true;
    if (chunk) res.body += String(chunk);
    res.emit('finish');
    return res;
  };
  return res;
}

test('normalizeRouteKey groups dynamic paths cleanly', () => {
  assert.equal(normalizeRouteKey('/house/rooms/pinano-room?foo=1'), '/house/rooms/:slug');
  assert.equal(normalizeRouteKey('/api/thumb?path=%2Frenders%2Fa.png&w=640'), '/api/thumb');
  assert.equal(normalizeRouteKey('/renders/house-rooms/kitchen/hero.png'), '/renders/house-rooms/*');
  assert.equal(normalizeRouteKey('/docs/research/foo.html'), '/docs/*');
  assert.equal(normalizeRouteKey('/house'), '/house');
});

test('formatServerTiming includes total, cpu, and sanitized marks', () => {
  const hdr = formatServerTiming(42.567, 18.234, [{ name: 'Disk Scan!', durMs: 31.2, desc: 'ok' }]);
  assert.match(hdr, /total;dur=42\.57/);
  assert.match(hdr, /cpu;dur=18\.23/);
  assert.match(hdr, /disk_scan;dur=31\.20;desc="ok"/);
});

test('middleware emits Server-Timing, logs slow routes, and serves /api/perf', () => {
  const logs: string[] = [];
  const mw = createRoutePerfMiddleware({
    warnMs: 0,
    slowMs: 0,
    verbose: true,
    logger: (line) => logs.push(line),
  });

  const req = createMockReq('/house/rooms/pinano-room');
  const res = createMockRes();
  mw(req, res, () => {
    res.markPerf?.('load_pack', 12.4);
    res.setPerfCache?.('HIT');
    res.end('<html>ok</html>');
  });

  const st = res.getHeader('Server-Timing');
  assert.ok(st && st.includes('total;dur=') && st.includes('load_pack;dur=12.40'));
  assert.equal(res.getHeader('X-Cache'), 'HIT');
  assert.equal(logs.length, 1);
  assert.match(logs[0], /\[perf:SLOW\] GET \/house\/rooms\/pinano-room -> 200/);

  const perfReq = createMockReq('/api/perf');
  const perfRes = createMockRes();
  mw(perfReq, perfRes, () => {
    throw new Error('should not call next for /api/perf');
  });
  const data = JSON.parse(perfRes.body);
  assert.equal(data.server.totalRequests, 1);
  assert.equal(data.server.cacheHitRate, 1);
  assert.equal(data.server.routes[0].route, '/house/rooms/:slug');
});

test('summarizePerfRecords aggregates p50, p95, max, errors, and cache hit rate', () => {
  const summary = summarizePerfRecords([
    { ts: '', method: 'GET', route: '/a', url: '/a', status: 200, wallMs: 10, cpuMs: 5, bytes: 100, cache: 'HIT', slow: false, marks: [] },
    { ts: '', method: 'GET', route: '/a', url: '/a', status: 200, wallMs: 20, cpuMs: 8, bytes: 100, cache: 'MISS', slow: false, marks: [] },
    { ts: '', method: 'GET', route: '/a', url: '/a', status: 500, wallMs: 600, cpuMs: 50, bytes: 50, cache: null, slow: true, marks: [] },
  ]);
  assert.equal(summary.totalRequests, 3);
  assert.equal(summary.slowRequests, 1);
  assert.equal(summary.errorRequests, 1);
  assert.equal(summary.cacheHitRate, 0.5);
  assert.equal(summary.routes[0].p50WallMs, 20);
  assert.equal(summary.routes[0].p95WallMs, 600);
});
