/**
 * Node-only thumbnail generation, HTTP ETag/304 caching, and Vite/Astro middleware
 * shared across all `mschulkind/lab-journal` portals.
 *
 * Uses in-process `sharp` (with pnpm virtual-store discovery) so thumbnails work
 * identically on host and inside containers with zero Python venv assumptions.
 */

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { snapThumbWidth } from './thumbs.ts';

export const THUMB_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

const DEFAULT_MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
};

type SharpFactory = (input: string) => {
  rotate(): any;
  flatten(opts: { background: string }): any;
  resize(opts: { width: number; withoutEnlargement: boolean }): any;
  jpeg(opts: { quality: number; progressive: boolean; mozjpeg: boolean }): {
    toFile(outPath: string): Promise<unknown>;
  };
};

let sharpCached: SharpFactory | null | undefined;

/** Computes a deterministic cache filename for a resized thumbnail. */
export function thumbCacheFilename(
  relPath: string,
  width: number,
  mtimeMs: number,
  size: number
): string {
  const key = `${relPath}|${width}|${Math.round(mtimeMs)}|${size}`;
  const hash = crypto.createHash('sha1').update(key).digest('hex').slice(0, 24);
  return `${hash}_${width}.jpg`;
}

function tryLoadSharpFromNodeModules(req: NodeRequire, baseDir: string): SharpFactory | null {
  try {
    const direct = path.join(baseDir, 'node_modules', 'sharp');
    if (fs.existsSync(direct)) {
      const mod = req(direct);
      if (typeof mod === 'function') return mod as SharpFactory;
    }
  } catch {
    // Continue searching
  }

  try {
    const pnpmDir = path.join(baseDir, 'node_modules', '.pnpm');
    if (fs.existsSync(pnpmDir)) {
      const entries = fs.readdirSync(pnpmDir);
      const sharpDir = entries.find((name) => name.startsWith('sharp@'));
      if (sharpDir) {
        const candidate = path.join(pnpmDir, sharpDir, 'node_modules', 'sharp');
        const mod = req(candidate);
        if (typeof mod === 'function') return mod as SharpFactory;
      }
    }
  } catch {
    // Continue searching
  }

  return null;
}

/**
 * Loads `sharp` via direct resolution first, then searches `node_modules/sharp`
 * and pnpm's virtual store (`node_modules/.pnpm/sharp@*`) starting from `searchFrom`,
 * `process.cwd()`, and walking up from this module's directory.
 */
export function loadSharp(searchFrom?: string): SharpFactory | null {
  if (sharpCached !== undefined) return sharpCached;
  const req = createRequire(import.meta.url);

  try {
    const mod = req('sharp');
    if (typeof mod === 'function') {
      sharpCached = mod as SharpFactory;
      return sharpCached;
    }
  } catch {
    // Fall through to directory walk
  }

  const roots = new Set<string>();
  if (searchFrom) roots.add(path.resolve(searchFrom));
  roots.add(process.cwd());

  let cursor = path.resolve(import.meta.dirname);
  for (let i = 0; i < 6; i += 1) {
    roots.add(cursor);
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  for (const baseDir of roots) {
    const loaded = tryLoadSharpFromNodeModules(req, baseDir);
    if (loaded) {
      sharpCached = loaded;
      return sharpCached;
    }
  }

  sharpCached = null;
  return null;
}

function runPythonFallback(
  srcPath: string,
  dstPath: string,
  width: number,
  quality: number,
  fallbackPythonScript: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'python3',
      [fallbackPythonScript, srcPath, dstPath, String(width), String(quality)],
      { timeout: 15000 },
      (err) => {
        if (err) reject(err);
        else resolve(dstPath);
      }
    );
  });
}

export interface GenerateThumbnailOptions {
  fallbackPythonScript?: string;
}

/**
 * Generates a downscaled, EXIF-oriented progressive JPEG thumbnail atomically.
 * Prefers in-process `sharp` and falls back to an optional Python script only
 * if `sharp` cannot be loaded.
 */
export async function generateThumbnail(
  srcPath: string,
  dstPath: string,
  width = 640,
  quality = 84,
  options: GenerateThumbnailOptions = {}
): Promise<string> {
  fs.mkdirSync(path.dirname(dstPath), { recursive: true });
  const tmpPath = `${dstPath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;

  const sharp = loadSharp();
  if (sharp) {
    try {
      await sharp(srcPath)
        .rotate()
        .flatten({ background: '#ffffff' })
        .resize({ width, withoutEnlargement: true })
        .jpeg({ quality, progressive: true, mozjpeg: true })
        .toFile(tmpPath);
      fs.renameSync(tmpPath, dstPath);
      return dstPath;
    } catch (err) {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // ignore cleanup errors
      }
      throw err;
    }
  }

  if (options.fallbackPythonScript && fs.existsSync(options.fallbackPythonScript)) {
    return runPythonFallback(srcPath, dstPath, width, quality, options.fallbackPythonScript);
  }

  throw new Error('sharp is unavailable and no fallbackPythonScript was provided');
}

/** Builds a weak ETag from file byte size and rounded mtimeMs. */
export function computeWeakEtag(size: number, mtimeMs: number): string {
  return `W/"${size}-${Math.round(mtimeMs)}"`;
}

function normalizeEtagValue(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith('W/') || trimmed.startsWith('w/')
    ? trimmed.slice(2).trim()
    : trimmed;
}

/** Matches an HTTP `If-None-Match` header against a weak or strong ETag. */
export function matchesIfNoneMatch(
  ifNoneMatchHeader: string | string[] | undefined,
  etag: string
): boolean {
  if (!ifNoneMatchHeader) return false;
  const raw = Array.isArray(ifNoneMatchHeader)
    ? ifNoneMatchHeader.join(',')
    : ifNoneMatchHeader;
  const target = normalizeEtagValue(etag);
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token === '*') return true;
    if (normalizeEtagValue(token) === target) return true;
  }
  return false;
}

/**
 * Returns cache headers for `/api/thumb` responses.
 * Versioned thumbnails are immutable for 1 year; fallbacks remain briefly
 * cacheable so scrolling never causes `no-cache` HTTP thrashing.
 */
export function thumbCacheControl(
  hasVersionParam: boolean,
  isFallback: boolean
): string {
  if (isFallback) {
    return hasVersionParam ? 'public, max-age=300' : 'public, max-age=60';
  }
  return hasVersionParam
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=86400';
}

function isInsideDir(targetPath: string, dirPath: string): boolean {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedDir = path.resolve(dirPath);
  return resolvedTarget === resolvedDir || resolvedTarget.startsWith(resolvedDir + path.sep);
}

export type ConnectMiddleware = (
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void
) => void;

export interface ThumbMiddlewareOptions {
  /** Map of URL prefixes to absolute root directories, e.g. `{ '/renders/': '/repo/renders' }`. */
  mounts: Record<string, string>;
  /** Durable cache directory for generated JPEG thumbnails. */
  cacheDir: string;
  /** Maximum concurrent thumbnail generations (default: 8). */
  maxConcurrent?: number;
  /** JPEG output quality (default: 84). */
  quality?: number;
  /** Optional Python fallback script if `sharp` is unavailable. */
  fallbackPythonScript?: string;
}

function streamFileWithEtag(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  contentType: string,
  cacheControl: string
): void {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    res.statusCode = 404;
    res.end('Not found');
    return;
  }
  const etag = computeWeakEtag(stat.size, stat.mtimeMs);
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', stat.mtime.toUTCString());
  res.setHeader('Cache-Control', cacheControl);
  if (matchesIfNoneMatch(req.headers?.['if-none-match'], etag)) {
    res.statusCode = 304;
    res.end();
    return;
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', String(stat.size));
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.end('Failed to read image');
    } else {
      res.destroy();
    }
  });
  res.on('close', () => {
    if (!stream.destroyed) stream.destroy();
  });
  stream.pipe(res);
}

/**
 * Creates a Connect/Vite middleware serving `/api/thumb?path=...&w=...&v=...`
 * using in-process `sharp` with `ETag`, `304 Not Modified`, and immutable caching.
 */
export function createThumbMiddleware(options: ThumbMiddlewareOptions): ConnectMiddleware {
  const {
    mounts,
    cacheDir,
    maxConcurrent = 8,
    quality = 84,
    fallbackPythonScript,
  } = options;
  const normalizedMounts = Object.entries(mounts).map(([prefix, dir]) => ({
    prefix: prefix.endsWith('/') ? prefix : `${prefix}/`,
    rootDir: path.resolve(dir),
  }));

  const inFlight = new Map<string, Promise<string>>();
  let activeCount = 0;
  const waitQueue: Array<() => void> = [];

  const runWithLimit = (task: () => Promise<string>): Promise<string> =>
    new Promise((resolve, reject) => {
      const start = () => {
        activeCount += 1;
        task()
          .then(resolve, reject)
          .finally(() => {
            activeCount -= 1;
            const next = waitQueue.shift();
            if (next) next();
          });
      };
      if (activeCount < maxConcurrent) start();
      else waitQueue.push(start);
    });

  return (req, res, next) => {
    if (!req.url || (req.method !== 'GET' && req.method !== 'HEAD')) {
      next();
      return;
    }
    const pathname = req.url.split('?')[0];
    if (pathname !== '/api/thumb') {
      next();
      return;
    }

    const parsedUrl = new URL(req.url, 'http://localhost');
    const rawPath = parsedUrl.searchParams.get('path') || '';
    const rawWidth = parsedUrl.searchParams.get('w');
    const hasVersionParam = Boolean(parsedUrl.searchParams.get('v'));
    const width = snapThumbWidth(rawWidth, 640);

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      res.statusCode = 400;
      res.end('Bad path');
      return;
    }
    const normUrlPath = decodedPath.replace(/\\/g, '/');

    const match = normalizedMounts.find((m) => normUrlPath.startsWith(m.prefix));
    if (!match) {
      res.statusCode = 403;
      res.end('Forbidden path');
      return;
    }

    const relSub = normUrlPath.slice(match.prefix.length);
    const srcPath = path.resolve(match.rootDir, relSub);
    if (!isInsideDir(srcPath, match.rootDir)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(srcPath);
      if (!stat.isFile()) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
    } catch {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }

    const ext = path.extname(srcPath).toLowerCase();
    const origMime = DEFAULT_MIME_TYPES[ext] || 'application/octet-stream';
    if (!THUMB_IMAGE_EXTS.has(ext)) {
      streamFileWithEtag(req, res, srcPath, origMime, thumbCacheControl(hasVersionParam, true));
      return;
    }

    const cacheName = thumbCacheFilename(normUrlPath, width, Math.round(stat.mtimeMs), stat.size);
    const cachePath = path.join(cacheDir, cacheName);
    if (fs.existsSync(cachePath)) {
      streamFileWithEtag(
        req,
        res,
        cachePath,
        'image/jpeg',
        thumbCacheControl(hasVersionParam, false)
      );
      return;
    }

    let job = inFlight.get(cacheName);
    if (!job) {
      job = runWithLimit(() =>
        generateThumbnail(srcPath, cachePath, width, quality, { fallbackPythonScript })
      ).finally(() => {
        inFlight.delete(cacheName);
      });
      inFlight.set(cacheName, job);
    }

    job.then(
      (outPath) => {
        if (fs.existsSync(outPath)) {
          streamFileWithEtag(
            req,
            res,
            outPath,
            'image/jpeg',
            thumbCacheControl(hasVersionParam, false)
          );
        } else {
          streamFileWithEtag(
            req,
            res,
            srcPath,
            origMime,
            thumbCacheControl(hasVersionParam, true)
          );
        }
      },
      () => {
        streamFileWithEtag(
          req,
          res,
          srcPath,
          origMime,
          thumbCacheControl(hasVersionParam, true)
        );
      }
    );
  };
}

export interface StaticAssetMiddlewareOptions {
  rootDir: string;
  cacheImmutableOnVersion?: boolean;
  mimeTypes?: Record<string, string>;
  injectHtml?: (ctx: { relPath: string; rawHtml: string; stat: fs.Stats }) => string | null;
}

/**
 * Creates a traversal-safe static asset middleware with `ETag`, `Last-Modified`,
 * `304 Not Modified`, immutable caching for `?v=` raster images, and `no-store` for HTML.
 */
export function createStaticAssetMiddleware(
  options: StaticAssetMiddlewareOptions
): ConnectMiddleware {
  const rootDir = path.resolve(options.rootDir);
  const cacheImmutableOnVersion = options.cacheImmutableOnVersion !== false;
  const mimeTypes = { ...DEFAULT_MIME_TYPES, ...(options.mimeTypes ?? {}) };

  return (req, res, next) => {
    if (!req.url || (req.method !== 'GET' && req.method !== 'HEAD')) {
      next();
      return;
    }
    const rawPath = req.url.split('?')[0].split('#')[0];
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawPath);
    } catch {
      res.statusCode = 400;
      res.end('Bad request');
      return;
    }
    const rel = decoded.replace(/^\/+/, '');
    const candidate = path.resolve(rootDir, rel);
    if (!isInsideDir(candidate, rootDir)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }
    let target = candidate;
    if (!fs.existsSync(target) && path.extname(target) === '') {
      const htmlFallback = `${target}.html`;
      if (fs.existsSync(htmlFallback) && fs.statSync(htmlFallback).isFile()) {
        target = htmlFallback;
      }
    }
    let stat: fs.Stats;
    try {
      stat = fs.statSync(target);
      if (stat.isDirectory()) {
        target = path.join(target, 'index.html');
        stat = fs.statSync(target);
      }
      if (!stat.isFile()) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
    } catch {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }

    const ext = path.extname(target).toLowerCase();
    const contentType = mimeTypes[ext] || 'application/octet-stream';
    const isHtml = ext === '.html' || ext === '.htm';
    if (isHtml && options.injectHtml) {
      try {
        const rawHtml = fs.readFileSync(target, 'utf8');
        const relPath = path.relative(rootDir, target).replace(/\\/g, '/');
        const injected = options.injectHtml({ relPath, rawHtml, stat });
        if (injected !== null) {
          res.statusCode = 200;
          res.setHeader('Content-Type', contentType);
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Last-Modified', stat.mtime.toUTCString());
          res.setHeader('Content-Length', String(Buffer.byteLength(injected, 'utf8')));
          if (req.method === 'HEAD') res.end();
          else res.end(injected);
          return;
        }
      } catch {
        // Fallback to raw stream
      }
    }

    if (isHtml) {
      streamFileWithEtag(req, res, target, contentType, 'no-store');
      return;
    }

    const hasVersion = req.url.includes('?v=') || req.url.includes('&v=');
    const cacheControl =
      THUMB_IMAGE_EXTS.has(ext) && cacheImmutableOnVersion && hasVersion
        ? 'public, max-age=31536000, immutable'
        : THUMB_IMAGE_EXTS.has(ext)
          ? 'public, max-age=60'
          : 'public, max-age=60';
    streamFileWithEtag(req, res, target, contentType, cacheControl);
  };
}

/**
 * Vite plugin wiring `createThumbMiddleware` on both dev and preview servers.
 * Drop into `vite.plugins` in any consumer's `astro.config.mjs`.
 */
export function createLabJournalMediaPlugin(options: ThumbMiddlewareOptions) {
  const middleware = createThumbMiddleware(options);
  return {
    name: 'lab-journal-media-thumbs',
    configureServer(server: { middlewares: { use: (fn: ConnectMiddleware) => void } }) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server: { middlewares: { use: (fn: ConnectMiddleware) => void } }) {
      server.middlewares.use(middleware);
    },
  };
}
