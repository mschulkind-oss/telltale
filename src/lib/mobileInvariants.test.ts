import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const SRC_ROOT = path.resolve(import.meta.dirname, '..');

function readSrc(...parts: string[]): string {
  return fs.readFileSync(path.join(SRC_ROOT, ...parts), 'utf8');
}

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

test('studio-light.css and StudioLightLayout declare safe-area-inset, 100dvh, and touch-action', () => {
  const css = readSrc('styles', 'studio-light.css');
  const layout = readSrc('layouts', 'StudioLightLayout.astro');

  for (const inset of [
    'safe-area-inset-top',
    'safe-area-inset-right',
    'safe-area-inset-bottom',
    'safe-area-inset-left',
  ]) {
    assert.ok(css.includes(`env(${inset}`), `studio-light.css missing env(${inset})`);
    assert.ok(layout.includes(`env(${inset}`), `StudioLightLayout.astro missing env(${inset})`);
  }

  assert.match(layout, /viewport-fit=cover/);
  assert.match(css, /100dvh/);
  assert.match(layout, /100dvh/);
  assert.match(css, /touch-action:\s*manipulation/);
  assert.match(css, /overscroll-behavior:\s*contain/);
  assert.match(css, /font-size:\s*max\(16px,\s*1rem\)/);
});

test('interactive controls meet >=44px mobile tap targets across shared components', () => {
  const layout = readSrc('layouts', 'StudioLightLayout.astro');
  const feed = readSrc('components', 'LiveImageFeed.astro');
  const lightbox = readSrc('components', 'LightboxGallery.astro');
  const rounds = readSrc('components', 'ConvergenceRoundCards.astro');
  const css = readSrc('styles', 'studio-light.css');

  for (const [name, src] of [
    ['studio-light.css', css],
    ['StudioLightLayout.astro', layout],
    ['LiveImageFeed.astro', feed],
    ['LightboxGallery.astro', lightbox],
    ['ConvergenceRoundCards.astro', rounds],
  ] as const) {
    assert.match(src, /min-height:\s*44px/, `${name} must enforce min-height: 44px on mobile`);
  }
});

test('LiveImageFeed and LightboxGallery implement touch gestures and overscroll-behavior: contain', () => {
  const feed = readSrc('components', 'LiveImageFeed.astro');
  const lightbox = readSrc('components', 'LightboxGallery.astro');

  for (const [name, src] of [
    ['LiveImageFeed.astro', feed],
    ['LightboxGallery.astro', lightbox],
  ] as const) {
    for (const ev of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      assert.match(src, new RegExp(`['"]${ev}['"]`), `${name} missing ${ev} handler`);
    }
    assert.match(src, /overscroll-behavior:\s*contain/, `${name} missing overscroll-behavior: contain`);
    assert.match(src, /100dvh/, `${name} missing 100dvh mobile lightbox height`);
    assert.match(src, /is-lightbox-open/, `${name} missing body scroll lock toggle`);
    assert.match(src, /env\(safe-area-inset-top/, `${name} missing safe-area-inset-top`);
    assert.match(src, /env\(safe-area-inset-bottom/, `${name} missing safe-area-inset-bottom`);
    assert.match(src, /pointerType\s*===\s*'touch'/, `${name} must guard pointer handlers against touch double-fire`);
  }
});

test('LiveImageFeed filter chip strip uses horizontal scroll-snap-type: x proximity', () => {
  const feed = readSrc('components', 'LiveImageFeed.astro');
  assert.match(feed, /scroll-snap-type:\s*x proximity/);
  assert.match(feed, /scroll-snap-align:\s*start/);
  assert.match(feed, /overscroll-behavior-x:\s*contain/);
  assert.match(feed, /mask-image:\s*linear-gradient/);
});

test('zero backdrop-filter: blur( remains anywhere in lab-journal src/', () => {
  const offenders: string[] = [];
  for (const file of walkFiles(SRC_ROOT)) {
    if (file.endsWith('.test.ts')) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes('backdrop-filter: blur(') || text.includes('backdrop-filter')) {
      offenders.push(path.relative(SRC_ROOT, file));
    }
  }
  assert.deepEqual(offenders, [], `found backdrop-filter in: ${offenders.join(', ')}`);
});
