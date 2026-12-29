/**
 * Shared server-side route performance logging middleware for `mschulkind/lab-journal` portals.
 *
 * Wraps every HTTP route (HTML pages, `/api/*`, `/api/thumb`, `/renders/*`, `/assets/*`):
 * - Measures wall time (`process.hrtime.bigint()`) and process CPU delta (`process.cpuUsage()`).
 * - Tracks response status, byte count, and cache state (`X-Cache` / `res.locals.perfCache`).
 * - Emits standard `Server-Timing` HTTP response header (`total`, `cpu`, plus custom marks).
 * - Keeps a bounded ring buffer and exposes `/api/perf` (summary + slowest + recent)
 *   and `/api/perf/client` (POST beacon collector for client Web Vitals / resource timings).
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

export interface PerfStageMark {
  name: string;
  durMs: number;
  desc?: string;
}

export interface RoutePerfRecord {
  ts: string;
  method: string;
  route: string;
  url: string;
  status: number;
  wallMs: number;
  cpuMs: number;
  bytes: number;
  cache: string | null;
  slow: boolean;
  marks: PerfStageMark[];
}

export interface ClientPerfRecord {
  ts: string;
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
  slowestResources: Array<{ name: string; type: string; durMs: number; bytes: number }>;
}

export interface RoutePerfAggregate {
  route: string;
  count: number;
  errorCount: number;
  slowCount: number;
  cacheHits: number;
  avgWallMs: number;
  p50WallMs: number;
  p95WallMs: number;
  maxWallMs: number;
  avgCpuMs: number;
  maxCpuMs: number;
  totalBytes: number;
}

export interface PerfLoggerOptions {
  /** Emit a warning log line above this wall time (ms). Default: 100. */
  warnMs?: number;
  /** Mark record as slow above this wall time (ms). Default: 500. */
  slowMs?: number;
  /** Max server records kept in the in-memory ring buffer. Default: 500. */
  maxEntries?: number;
  /** Max client beacon records kept in the in-memory ring buffer. Default: 200. */
  maxClientEntries?: number;
  /** Log every request verbosely when true (default: true). */
  verbose?: boolean;
  /** Custom log sink (defaults to `console.log`). Set `null` to silence logs in tests. */
  logger?: ((line: string) => void) | null;
  /** Skip logging/recording for specific pathnames (defaults to skipping `/api/events` SSE). */
  skipPaths?: Set<string>;
}

export interface PerfResponse extends ServerResponse {
  markPerf?: (name: string, durMs: number, desc?: string) => void;
  setPerfCache?: (state: string) => void;
}

export function normalizeRouteKey(rawUrl: string): string {
  const pathname = (rawUrl || '/').split('?')[0] || '/';
  if (pathname === '/api/thumb') return '/api/thumb';
  if (pathname.startsWith('/renders/')) {
    const rest = pathname.slice('/renders/'.length);
    const parts = rest.split('/').filter(Boolean);
    if (parts.length === 0) return '/renders/';
    return parts.length === 1 ? `/renders/${parts[0]}` : `/renders/${parts[0]}/*`;
  }
  if (pathname.startsWith('/assets/')) {
    const rest = pathname.slice('/assets/'.length);
    const parts = rest.split('/').filter(Boolean);
    return parts.length <= 1 ? pathname : `/assets/${parts[0]}/*`;
  }
  if (pathname.startsWith('/_astro/')) return '/_astro/*';
  if (pathname.startsWith('/house/rooms/')) return '/house/rooms/:slug';
  if (pathname.startsWith('/docs/')) return '/docs/*';
  if (pathname.startsWith('/v2/docs/')) return '/v2/docs/*';
  return pathname;
}

export function sanitizeTimingToken(name: string): string {
  return String(name || 'stage')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'stage';
}

export function formatServerTiming(
  wallMs: number,
  cpuMs: number,
  marks: PerfStageMark[] = []
): string {
  const parts = [
    `total;dur=${wallMs.toFixed(2)}`,
    `cpu;dur=${cpuMs.toFixed(2)}`,
  ];
  for (const m of marks) {
    const token = sanitizeTimingToken(m.name);
    const desc = m.desc ? `;desc="${m.desc.replace(/"/g, "'")}"` : '';
    parts.push(`${token};dur=${Math.max(0, m.durMs).toFixed(2)}${desc}`);
  }
  return parts.join(', ');
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function summarizePerfRecords(records: RoutePerfRecord[]): {
  totalRequests: number;
  slowRequests: number;
  errorRequests: number;
  cacheHitRate: number | null;
  routes: RoutePerfAggregate[];
  slowest: RoutePerfRecord[];
} {
  const byRoute = new Map<string, RoutePerfRecord[]>();
  let slowRequests = 0;
  let errorRequests = 0;
  let cacheTotal = 0;
  let cacheHits = 0;

  for (const rec of records) {
    if (rec.slow) slowRequests += 1;
    if (rec.status >= 400) errorRequests += 1;
    if (rec.cache) {
      cacheTotal += 1;
      if (/hit|304|not-modified/i.test(rec.cache)) cacheHits += 1;
    }
    const bucket = byRoute.get(rec.route);
    if (bucket) bucket.push(rec);
    else byRoute.set(rec.route, [rec]);
  }

  const routes: RoutePerfAggregate[] = [];
  for (const [route, list] of byRoute.entries()) {
    const walls = list.map((r) => r.wallMs).sort((a, b) => a - b);
    const cpus = list.map((r) => r.cpuMs).sort((a, b) => a - b);
    const sumWall = walls.reduce((s, v) => s + v, 0);
    const sumCpu = cpus.reduce((s, v) => s + v, 0);
    routes.push({
      route,
      count: list.length,
      errorCount: list.filter((r) => r.status >= 400).length,
      slowCount: list.filter((r) => r.slow).length,
      cacheHits: list.filter((r) => r.cache && /hit|304|not-modified/i.test(r.cache)).length,
      avgWallMs: Number((sumWall / list.length).toFixed(2)),
      p50WallMs: Number(percentile(walls, 50).toFixed(2)),
      p95WallMs: Number(percentile(walls, 95).toFixed(2)),
      maxWallMs: Number(walls[walls.length - 1].toFixed(2)),
      avgCpuMs: Number((sumCpu / list.length).toFixed(2)),
      maxCpuMs: Number(cpus[cpus.length - 1].toFixed(2)),
      totalBytes: list.reduce((s, r) => s + r.bytes, 0),
    });
  }
  routes.sort((a, b) => b.p95WallMs - a.p95WallMs);

  const slowest = [...records].sort((a, b) => b.wallMs - a.wallMs).slice(0, 20);
  return {
    totalRequests: records.length,
    slowRequests,
    errorRequests,
    cacheHitRate: cacheTotal > 0 ? Number((cacheHits / cacheTotal).toFixed(4)) : null,
    routes,
    slowest,
  };
}

export class PerfStore {
  readonly serverRecords: RoutePerfRecord[] = [];
  readonly clientRecords: ClientPerfRecord[] = [];
  readonly maxEntries: number;
  readonly maxClientEntries: number;

  constructor(maxEntries = 500, maxClientEntries = 200) {
    this.maxEntries = maxEntries;
    this.maxClientEntries = maxClientEntries;
  }

  pushServer(rec: RoutePerfRecord): void {
    this.serverRecords.push(rec);
    if (this.serverRecords.length > this.maxEntries) {
      this.serverRecords.splice(0, this.serverRecords.length - this.maxEntries);
    }
  }

  pushClient(rec: ClientPerfRecord): void {
    this.clientRecords.push(rec);
    if (this.clientRecords.length > this.maxClientEntries) {
      this.clientRecords.splice(0, this.clientRecords.length - this.maxClientEntries);
    }
  }

  clear(): void {
    this.serverRecords.length = 0;
    this.clientRecords.length = 0;
  }

  snapshot() {
    return {
      generatedAt: new Date().toISOString(),
      server: summarizePerfRecords(this.serverRecords),
      recent: this.serverRecords.slice(-50).reverse(),
      client: {
        count: this.clientRecords.length,
        recent: this.clientRecords.slice(-30).reverse(),
      },
    };
  }
}

export function createRoutePerfMiddleware(options: PerfLoggerOptions = {}) {
  const warnMs = options.warnMs ?? 100;
  const slowMs = options.slowMs ?? 500;
  const verbose = options.verbose ?? (process.env.LAB_JOURNAL_PERF_VERBOSE !== '0');
  const logger = options.logger === undefined ? (line: string) => console.log(line) : options.logger;
  const skipPaths = options.skipPaths ?? new Set(['/api/events']);
  const store = new PerfStore(options.maxEntries ?? 500, options.maxClientEntries ?? 200);

  function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total <= 65536) chunks.push(chunk);
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          resolve(null);
        }
      });
      req.on('error', () => resolve(null));
    });
  }

  function middleware(req: IncomingMessage, res: PerfResponse, next: () => void): void {
    const rawUrl = req.url || '/';
    const pathname = rawUrl.split('?')[0] || '/';

    // Built-in perf inspection endpoint
    if ((req.method === 'GET' || req.method === 'HEAD') && (pathname === '/api/perf' || pathname === '/api/perf.json')) {
      const parsed = new URL(rawUrl, 'http://localhost');
      if (parsed.searchParams.get('reset') === '1') {
        store.clear();
      }
      const body = JSON.stringify(store.snapshot(), null, 2);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'HEAD') res.end();
      else res.end(body);
      return;
    }

    // Built-in client beacon endpoint
    if (req.method === 'POST' && pathname === '/api/perf/client') {
      readJsonBody(req).then((payload) => {
        if (payload && typeof payload.pathname === 'string') {
          const rec: ClientPerfRecord = {
            ts: new Date().toISOString(),
            pathname: String(payload.pathname),
            ttfbMs: typeof payload.ttfbMs === 'number' ? payload.ttfbMs : null,
            domInteractiveMs: typeof payload.domInteractiveMs === 'number' ? payload.domInteractiveMs : null,
            domContentLoadedMs: typeof payload.domContentLoadedMs === 'number' ? payload.domContentLoadedMs : null,
            loadCompleteMs: typeof payload.loadCompleteMs === 'number' ? payload.loadCompleteMs : null,
            fcpMs: typeof payload.fcpMs === 'number' ? payload.fcpMs : null,
            lcpMs: typeof payload.lcpMs === 'number' ? payload.lcpMs : null,
            cls: typeof payload.cls === 'number' ? payload.cls : 0,
            longTaskCount: typeof payload.longTaskCount === 'number' ? payload.longTaskCount : 0,
            longTaskMaxMs: typeof payload.longTaskMaxMs === 'number' ? payload.longTaskMaxMs : 0,
            longTaskTotalMs: typeof payload.longTaskTotalMs === 'number' ? payload.longTaskTotalMs : 0,
            slowestResources: Array.isArray(payload.slowestResources)
              ? payload.slowestResources.slice(0, 10)
              : [],
          };
          store.pushClient(rec);
          if (logger && verbose) {
            logger(
              `[perf:client] ${rec.pathname} ttfb=${rec.ttfbMs ?? '-'}ms fcp=${rec.fcpMs ?? '-'}ms lcp=${rec.lcpMs ?? '-'}ms longTasks=${rec.longTaskCount} (max=${rec.longTaskMaxMs}ms) cls=${rec.cls}`
            );
          }
        }
        res.statusCode = 204;
        res.end();
      });
      return;
    }

    if (skipPaths.has(pathname)) {
      next();
      return;
    }

    const startWallNs = process.hrtime.bigint();
    const startCpu = process.cpuUsage();
    const marks: PerfStageMark[] = [];
    let bytes = 0;
    let cacheState: string | null = null;
    let finalized = false;

    res.markPerf = (name: string, durMs: number, desc?: string) => {
      marks.push({ name, durMs, desc });
    };
    res.setPerfCache = (state: string) => {
      cacheState = state;
      if (!res.headersSent) {
        res.setHeader('X-Cache', state);
      }
    };

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    const origWriteHead = res.writeHead.bind(res);

    const applyTimingHeader = () => {
      if (res.headersSent) return;
      const wallMs = Number(process.hrtime.bigint() - startWallNs) / 1e6;
      const cpu = process.cpuUsage(startCpu);
      const cpuMs = (cpu.user + cpu.system) / 1000;
      const existing = res.getHeader('Server-Timing');
      const header = formatServerTiming(wallMs, cpuMs, marks);
      res.setHeader('Server-Timing', existing ? `${existing}, ${header}` : header);
    };

    res.writeHead = function patchedWriteHead(...args: any[]) {
      applyTimingHeader();
      return origWriteHead(...args);
    } as typeof res.writeHead;

    res.write = function patchedWrite(chunk: any, ...args: any[]) {
      if (chunk) {
        bytes += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk));
      }
      applyTimingHeader();
      return origWrite(chunk, ...args);
    } as typeof res.write;

    res.end = function patchedEnd(chunk?: any, ...args: any[]) {
      if (chunk && typeof chunk !== 'function') {
        bytes += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk));
      }
      applyTimingHeader();
      return origEnd(chunk, ...args);
    } as typeof res.end;

    const finalize = () => {
      if (finalized) return;
      finalized = true;
      const wallMs = Number((Number(process.hrtime.bigint() - startWallNs) / 1e6).toFixed(2));
      const cpu = process.cpuUsage(startCpu);
      const cpuMs = Number(((cpu.user + cpu.system) / 1000).toFixed(2));
      const status = res.statusCode || 200;
      if (!cacheState) {
        const hdr = res.getHeader('X-Cache');
        if (hdr) cacheState = String(hdr);
        else if (status === 304) cacheState = '304';
      }
      const isSlow = wallMs >= slowMs;
      const route = normalizeRouteKey(rawUrl);
      const rec: RoutePerfRecord = {
        ts: new Date().toISOString(),
        method: req.method || 'GET',
        route,
        url: rawUrl,
        status,
        wallMs,
        cpuMs,
        bytes,
        cache: cacheState,
        slow: isSlow,
        marks,
      };
      store.pushServer(rec);

      if (logger && (verbose || wallMs >= warnMs || status >= 400)) {
        const tag = isSlow ? '[perf:SLOW]' : wallMs >= warnMs ? '[perf:WARN]' : '[perf]';
        const cachePart = cacheState ? ` cache=${cacheState}` : '';
        const marksPart =
          marks.length > 0
            ? ` marks=[${marks.map((m) => `${m.name}:${m.durMs.toFixed(1)}ms`).join(',')}]`
            : '';
        logger(
          `${tag} ${rec.method} ${rec.url} -> ${status} wall=${wallMs.toFixed(1)}ms cpu=${cpuMs.toFixed(1)}ms bytes=${bytes}${cachePart}${marksPart}`
        );
      }
    };

    res.on('finish', finalize);
    res.on('close', finalize);
    next();
  }

  return Object.assign(middleware, { store });
}
