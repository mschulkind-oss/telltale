import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { thumbCacheControl } from './thumbServer.ts';

const SRC_ROOT = path.resolve(import.meta.dirname, '..');

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

test('zero backdrop-filter remains anywhere in lab-journal src/', () => {
  const offenders: string[] = [];
  for (const file of walkFiles(SRC_ROOT)) {
    if (file.endsWith('.test.ts')) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes('backdrop-filter')) {
      offenders.push(path.relative(SRC_ROOT, file));
    }
  }
  assert.deepEqual(offenders, [], `found backdrop-filter in: ${offenders.join(', ')}`);
});

test('StudioLightLayout defaults disableAutoReload to true', () => {
  const layout = fs.readFileSync(
    path.join(SRC_ROOT, 'layouts', 'StudioLightLayout.astro'),
    'utf8'
  );
  assert.match(layout, /disableAutoReload\s*=\s*true/);
});

test('LiveImageFeed uses shared toThumbUrl and feedStability anti-jank primitives with zero innerHTML teardown', () => {
  const feed = fs.readFileSync(
    path.join(SRC_ROOT, 'components', 'LiveImageFeed.astro'),
    'utf8'
  );
  assert.match(feed, /from ['"]\.\.\/lib\/thumbs['"]/);
  assert.match(feed, /toThumbUrl\(/);
  assert.match(feed, /from ['"]\.\.\/lib\/feedStability['"]/);
  assert.match(feed, /createAtomicImageSwapper(?:<[^>]+>)?\(/);
  assert.match(feed, /prependNewTilesAnchored(?:<[^>]+>)?\(/);
  assert.match(feed, /reconcileGridChildren(?:<[^>]+>)?\(/);
  assert.match(feed, /createBurstCoalescer(?:<[^>]+>)?\(/);
  assert.ok(!feed.includes('.replaceChildren('), 'must not use replaceChildren teardown');
  assert.ok(!feed.includes('.innerHTML'), 'must not use innerHTML teardown');
  assert.match(feed, /overflow-anchor:\s*none/);
  assert.match(feed, /contain:\s*layout paint/);
});

test('thumbs.ts stays browser-safe with zero Node-only imports', () => {
  const thumbs = fs.readFileSync(path.join(SRC_ROOT, 'lib', 'thumbs.ts'), 'utf8');
  assert.ok(!thumbs.includes('node:'), 'thumbs.ts must stay browser-safe');
});

test('thumbCacheControl never emits no-cache', () => {
  for (const hasVer of [true, false]) {
    for (const isFallback of [true, false]) {
      assert.ok(!thumbCacheControl(hasVer, isFallback).includes('no-cache'));
    }
  }
});

test('zero :hover transform motion remains anywhere in lab-journal src/', () => {
  const offenders: string[] = [];
  for (const file of walkFiles(SRC_ROOT)) {
    if (!file.endsWith('.css') && !file.endsWith('.astro')) continue;
    const raw = fs.readFileSync(file, 'utf8');
    const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = ruleRe.exec(stripped)) !== null) {
      const selector = m[1];
      const body = m[2];
      if (!selector.includes(':hover')) continue;
      if (/(?<![a-z-])transform\s*:\s*(?!none\b)/i.test(body)) {
        offenders.push(`${path.relative(SRC_ROOT, file)}: ${selector.trim().replace(/\s+/g, ' ')}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `found :hover transform motion in: ${offenders.join('; ')}`);
});
