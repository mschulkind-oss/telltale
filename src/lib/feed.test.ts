import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  diffFeedSnapshot,
  encodeFeedSrc,
  humanizePlateLabel,
  isFeedItemUnseen,
  normalizeFeedLimit,
  normalizeFeedSince,
  shouldSkipFeedDirName,
  shouldSkipFeedFileName,
  shouldSkipFeedRelPath,
  sliceFeedItems,
  sortFeedItems,
  stepCanonicalLightboxId,
  type FeedItem,
} from './feed.ts';
import { scanAllFeedImages, scanFeedSnapshot } from './feedScanner.ts';

function makeItem(overrides: Partial<FeedItem> & { id: string; mtimeMs: number }): FeedItem {
  return {
    src: `/renders/${overrides.id}`,
    sizeBytes: 12_000,
    stream: 'general',
    label: humanizePlateLabel(overrides.id),
    sourceDir: overrides.id.includes('/') ? overrides.id.split('/').slice(0, -1).join('/') : '',
    reportUrl: null,
    reportTitle: null,
    ...overrides,
  };
}

test('skip filters exclude hidden, underscore, frames, and non-image paths', () => {
  assert.equal(shouldSkipFeedDirName('.git'), true);
  assert.equal(shouldSkipFeedDirName('_thumbs'), true);
  assert.equal(shouldSkipFeedDirName('frames-walk'), true);
  assert.equal(shouldSkipFeedDirName('demo_frames'), true);
  assert.equal(shouldSkipFeedDirName('hero-study'), false);

  assert.equal(shouldSkipFeedFileName('.hidden.png'), true);
  assert.equal(shouldSkipFeedFileName('_tmp.png'), true);
  assert.equal(shouldSkipFeedFileName('notes.txt'), true);
  assert.equal(shouldSkipFeedFileName('plate.PNG'), false);
  assert.equal(shouldSkipFeedFileName('shot.webp'), false);

  assert.equal(shouldSkipFeedRelPath('frames-demo/0001.png'), true);
  assert.equal(shouldSkipFeedRelPath('study/r1_pair.png'), false);
});

test('humanizePlateLabel strips ordering prefixes and preserves acronyms and round codes', () => {
  assert.equal(
    humanizePlateLabel('study/01_colored_region_map_before_after.png'),
    'Colored Region Map Before After'
  );
  assert.equal(humanizePlateLabel('r2_gpu_hdr_v2.1_xray.png'), 'R2 GPU HDR v2.1 X-Ray');
  assert.equal(
    humanizePlateLabel('custom_lufs_plot.png', new Set(['lufs'])),
    'Custom LUFS Plot'
  );
});

test('encodeFeedSrc encodes path segments and respects custom urlPrefix', () => {
  assert.equal(encodeFeedSrc('my dir/shot #1.png'), '/renders/my%20dir/shot%20%231.png');
  assert.equal(encodeFeedSrc('/a/b.webp', '/media/'), '/media/a/b.webp');
});

test('normalizeFeedLimit, normalizeFeedSince, sortFeedItems, and sliceFeedItems work deterministically', () => {
  assert.equal(normalizeFeedLimit(null), 500);
  assert.equal(normalizeFeedLimit('99999'), 2000);
  assert.equal(normalizeFeedLimit('-5'), 500);
  assert.equal(normalizeFeedSince('1700000000000'), 1700000000000);
  assert.equal(normalizeFeedSince('invalid'), null);

  const items = sortFeedItems([
    makeItem({ id: 'b.png', mtimeMs: 1000 }),
    makeItem({ id: 'a.png', mtimeMs: 1000 }),
    makeItem({ id: 'c.png', mtimeMs: 2000 }),
  ]);
  assert.deepEqual(
    items.map((i) => i.id),
    ['c.png', 'a.png', 'b.png']
  );

  const sliced = sliceFeedItems(items, { limit: 2, since: 1000 }, true);
  assert.equal(sliced.total, 1);
  assert.equal(sliced.totalIndexed, 3);
  assert.deepEqual(
    sliced.items.map((i) => i.id),
    ['c.png']
  );
});

test('diffFeedSnapshot separates brand-new arrivals from overwritten existing items', () => {
  const current = new Map<string, FeedItem>([
    ['a.png', makeItem({ id: 'a.png', mtimeMs: 1000 })],
    ['b.png', makeItem({ id: 'b.png', mtimeMs: 2000 })],
  ]);

  const incoming: FeedItem[] = [
    makeItem({ id: 'a.png', mtimeMs: 1000 }), // unchanged
    makeItem({ id: 'b.png', mtimeMs: 3500 }), // overwritten -> atomic swap
    makeItem({ id: 'c.png', mtimeMs: 4000 }), // brand new -> prepend
    makeItem({ id: 'd.png', mtimeMs: 5000 }), // brand new -> prepend first
  ];

  const diff = diffFeedSnapshot(current, incoming);
  assert.deepEqual(
    diff.brandNew.map((i) => i.id),
    ['d.png', 'c.png']
  );
  assert.deepEqual(
    diff.updated.map((i) => i.id),
    ['b.png']
  );
});

test('isFeedItemUnseen marks unseen by default and resurfaces overwritten items past graceMs', () => {
  const item = makeItem({ id: 'plate.png', mtimeMs: 10_000 });
  assert.equal(isFeedItemUnseen(item, {}), true);
  assert.equal(isFeedItemUnseen(item, { 'plate.png': 10_000 }), false);
  assert.equal(isFeedItemUnseen(makeItem({ id: 'plate.png', mtimeMs: 10_500 }), { 'plate.png': 10_000 }), false);
  assert.equal(isFeedItemUnseen(makeItem({ id: 'plate.png', mtimeMs: 11_500 }), { 'plate.png': 10_000 }), true);
});

test('stepCanonicalLightboxId stays anchored by canonical id across prepends and filter removal', () => {
  const ordered = ['new1.png', 'a.png', 'b.png', 'c.png'];
  const filtered = ['new1.png', 'a.png', 'b.png', 'c.png'];

  // Normal forward/backward stepping anchored on 'a.png' even after 'new1.png' prepended
  assert.equal(stepCanonicalLightboxId('a.png', filtered, ordered, 1), 'b.png');
  assert.equal(stepCanonicalLightboxId('a.png', filtered, ordered, -1), 'new1.png');

  // Active item 'a.png' leaves filteredIds (e.g. marked seen while Unseen filter is active)
  const filteredWithoutA = ['new1.png', 'b.png', 'c.png'];
  assert.equal(stepCanonicalLightboxId('a.png', filteredWithoutA, ordered, 1), 'b.png');
  assert.equal(stepCanonicalLightboxId('a.png', filteredWithoutA, ordered, -1), 'new1.png');
});

test('scanAllFeedImages and scanFeedSnapshot index mediaRoot, skip noise, and resolve reports', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-journal-feed-'));
  try {
    const bigBytes = Buffer.alloc(6000, 0x41);
    const tinyBytes = Buffer.alloc(100, 0x42);

    fs.mkdirSync(path.join(tmpDir, 'study-a'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'study-b'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'frames-walk'), { recursive: true });

    const p1 = path.join(tmpDir, 'study-a', '01_front_view.png');
    const p2 = path.join(tmpDir, 'study-b', 'r1_pair.png');
    const tiny = path.join(tmpDir, 'study-a', 'tiny.png');
    const skipped = path.join(tmpDir, 'frames-walk', 'frame_0001.png');

    fs.writeFileSync(p1, bigBytes);
    fs.writeFileSync(p2, bigBytes);
    fs.writeFileSync(tiny, tinyBytes);
    fs.writeFileSync(skipped, bigBytes);

    // Local index.html in study-a and top-level study-b-report.html
    fs.writeFileSync(
      path.join(tmpDir, 'study-a', 'index.html'),
      '<html><head><title>Study A Report</title></head></html>'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'study-b-report.html'),
      '<html><head><title>Study B Convergence</title></head></html>'
    );

    // Ensure deterministic mtime order: p2 newer than p1
    fs.utimesSync(p1, new Date(1_700_000_000_000), new Date(1_700_000_000_000));
    fs.utimesSync(p2, new Date(1_700_000_100_000), new Date(1_700_000_100_000));

    const all = scanAllFeedImages({
      mediaRoot: tmpDir,
      urlPrefix: '/media',
      classifyStream: (rel) => (rel.startsWith('study-b/') ? 'convergence' : 'studies'),
    });

    assert.equal(all.length, 2);
    assert.equal(all[0].id, 'study-b/r1_pair.png');
    assert.equal(all[0].src, '/media/study-b/r1_pair.png');
    assert.equal(all[0].stream, 'convergence');
    assert.equal(all[0].reportUrl, '/media/study-b-report');
    assert.equal(all[0].reportTitle, 'Study B Convergence');

    assert.equal(all[1].id, 'study-a/01_front_view.png');
    assert.equal(all[1].label, 'Front View');
    assert.equal(all[1].stream, 'studies');
    assert.equal(all[1].reportUrl, '/media/study-a/index');
    assert.equal(all[1].reportTitle, 'Study A Report');

    const snap = scanFeedSnapshot({ mediaRoot: tmpDir, limit: 1 }, true);
    assert.equal(snap.live, true);
    assert.equal(snap.total, 2);
    assert.equal(snap.items.length, 1);
    assert.equal(snap.items[0].id, 'study-b/r1_pair.png');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
