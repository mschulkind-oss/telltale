import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computeWeakEtag,
  createThumbMiddleware,
  matchesIfNoneMatch,
  thumbCacheControl,
  thumbCacheFilename,
} from './thumbServer.ts';
import { snapThumbWidth, toThumbUrl } from './thumbs.ts';

test('snapThumbWidth snaps to nearest allowed bucket', () => {
  assert.equal(snapThumbWidth(undefined), 640);
  assert.equal(snapThumbWidth(null), 640);
  assert.equal(snapThumbWidth('bad'), 640);
  assert.equal(snapThumbWidth(100), 320);
  assert.equal(snapThumbWidth(500), 640);
  assert.equal(snapThumbWidth(640), 640);
  assert.equal(snapThumbWidth(900), 960);
  assert.equal(snapThumbWidth(2000), 1280);
});

test('toThumbUrl rewrites local raster URLs and honors custom prefixes', () => {
  assert.equal(
    toThumbUrl('/renders/room/hero.png', 640, 12345),
    '/api/thumb?path=%2Frenders%2Froom%2Fhero.png&w=640&v=12345'
  );
  assert.equal(
    toThumbUrl('/assets/refs/cat.png?v=99', 500),
    '/api/thumb?path=%2Fassets%2Frefs%2Fcat.png&w=640&v=99'
  );
  assert.equal(
    toThumbUrl('/media/shot.webp', 960, 7, ['/media/']),
    '/api/thumb?path=%2Fmedia%2Fshot.webp&w=960&v=7'
  );
  assert.equal(toThumbUrl('/renders/foo/diagram.svg', 640), '/renders/foo/diagram.svg');
  assert.equal(toThumbUrl('https://example.com/a.png', 640), 'https://example.com/a.png');
  assert.equal(
    toThumbUrl('/api/thumb?path=%2Frenders%2Fa.png&w=640', 320),
    '/api/thumb?path=%2Frenders%2Fa.png&w=640'
  );
});

test('thumbCacheFilename changes when path, width, mtime, or size changes', () => {
  const base = thumbCacheFilename('/renders/a.png', 640, 1000, 5000);
  assert.match(base, /^[0-9a-f]{24}_640\.jpg$/);
  assert.notEqual(base, thumbCacheFilename('/renders/b.png', 640, 1000, 5000));
  assert.notEqual(base, thumbCacheFilename('/renders/a.png', 320, 1000, 5000));
  assert.notEqual(base, thumbCacheFilename('/renders/a.png', 640, 1001, 5000));
  assert.notEqual(base, thumbCacheFilename('/renders/a.png', 640, 1000, 5001));
});

test('thumbCacheControl uses immutable caching for versioned thumbs and never returns no-cache', () => {
  assert.equal(thumbCacheControl(true, false), 'public, max-age=31536000, immutable');
  assert.equal(thumbCacheControl(false, false), 'public, max-age=86400');
  assert.equal(thumbCacheControl(true, true), 'public, max-age=300');
  assert.equal(thumbCacheControl(false, true), 'public, max-age=60');
  for (const hasVer of [true, false]) {
    for (const isFallback of [true, false]) {
      assert.ok(!thumbCacheControl(hasVer, isFallback).includes('no-cache'));
    }
  }
});

test('computeWeakEtag and matchesIfNoneMatch handle exact, list, wildcard, and non-matching headers', () => {
  const etag = computeWeakEtag(4096, 1798234480123.4);
  assert.equal(etag, 'W/"4096-1798234480123"');
  assert.equal(matchesIfNoneMatch(undefined, etag), false);
  assert.equal(matchesIfNoneMatch('*', etag), true);
  assert.equal(matchesIfNoneMatch(etag, etag), true);
  assert.equal(matchesIfNoneMatch('"4096-1798234480123"', etag), true);
  assert.equal(matchesIfNoneMatch(`"other", ${etag}`, etag), true);
  assert.equal(matchesIfNoneMatch('W/"9999-1"', etag), false);
});

test('createThumbMiddleware serves ETag, immutable Cache-Control, and 304 Not Modified', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lj-thumb-test-'));
  const rendersDir = path.join(tmpRoot, 'renders');
  const cacheDir = path.join(tmpRoot, 'thumbs');
  fs.mkdirSync(rendersDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  const svgPath = path.join(rendersDir, 'sample.svg');
  fs.writeFileSync(svgPath, '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');

  try {
    const mw = createThumbMiddleware({
      mounts: { '/renders/': rendersDir },
      cacheDir,
    });

    const invoke = (url: string, headers: Record<string, string> = {}) =>
      new Promise<{ statusCode: number; headers: Record<string, string>; body: string }>(
        (resolve) => {
          const outHeaders: Record<string, string> = {};
          const chunks: Buffer[] = [];
          const req = { method: 'GET', url, headers } as unknown as IncomingMessage;
          const res = {
            statusCode: 200,
            headersSent: false,
            setHeader(k: string, v: string | number) {
              outHeaders[k.toLowerCase()] = String(v);
            },
            write(chunk: Buffer | string) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
              return true;
            },
            on() {
              return this;
            },
            once() {
              return this;
            },
            emit() {
              return false;
            },
            removeListener() {
              return this;
            },
            end(chunk?: Buffer | string) {
              if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
              this.headersSent = true;
              resolve({
                statusCode: this.statusCode,
                headers: outHeaders,
                body: Buffer.concat(chunks).toString('utf8'),
              });
            },
          } as unknown as ServerResponse;
          mw(req, res, () => resolve({ statusCode: 404, headers: {}, body: 'next' }));
        }
      );

    const first = await invoke('/api/thumb?path=%2Frenders%2Fsample.svg&w=640&v=1');
    assert.equal(first.statusCode, 200);
    assert.ok(first.headers['etag'], 'expected ETag header');
    assert.ok(
      !first.headers['cache-control']?.includes('no-cache'),
      'must never emit no-cache'
    );

    const second = await invoke('/api/thumb?path=%2Frenders%2Fsample.svg&w=640&v=1', {
      'if-none-match': first.headers['etag'],
    });
    assert.equal(second.statusCode, 304);
    assert.equal(second.body, '');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
