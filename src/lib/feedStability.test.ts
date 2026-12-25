import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_BURST_DEBOUNCE_MS,
  DEFAULT_SCROLL_ANCHOR_THRESHOLD_PX,
  createAtomicImageSwapper,
  createBurstCoalescer,
  diffFeedItems,
  prependNewTilesAnchored,
  preserveScrollAnchor,
  reconcileGridChildren,
  type FeedTileItem,
  type GridMutationLike,
  type IdentifiableTileNode,
  type PreloadImageLike,
  type SwappableImageElement,
  type ViewportScrollLike,
} from './feedStability.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FEED_ASTRO_PATH = path.resolve(__dirname, '../components/LiveImageFeed.astro');

// ---------------------------------------------------------------------------
// Minimal deterministic DOM & timer test doubles (zero external dependencies)
// ---------------------------------------------------------------------------

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class MockImg implements SwappableImageElement {
  private _src: string;
  alt: string;
  dataset: Record<string, string | undefined> = {};
  srcWrites: string[] = [];

  constructor(src: string, alt: string) {
    this._src = src;
    this.alt = alt;
  }

  get src(): string {
    return this._src;
  }

  set src(val: string) {
    this._src = val;
    this.srcWrites.push(val);
  }

  getAttribute(name: string): string | null {
    if (name === 'src') return this._src;
    if (name === 'alt') return this.alt;
    return null;
  }
}

interface MockTile extends IdentifiableTileNode {
  id: string;
  img: MockImg;
  detachCount: number;
  insertCount: number;
}

/**
 * Multi-column CSS Grid geometry & DOM simulator:
 * computes live `getBoundingClientRect()` from each tile's current index,
 * column count, row stride, and `viewport.scrollY`.
 */
class MockGrid implements GridMutationLike<MockTile> {
  private nodes: MockTile[] = [];
  readonly columns: number;
  readonly cardHeight: number;
  readonly rowGap: number;
  readonly gridTopOffset: number;
  readonly viewport: MockViewport;
  batchInsertCount = 0;

  constructor(opts: {
    viewport: MockViewport;
    columns?: number;
    cardHeight?: number;
    rowGap?: number;
    gridTopOffset?: number;
  }) {
    this.viewport = opts.viewport;
    this.columns = opts.columns ?? 3;
    this.cardHeight = opts.cardHeight ?? 200;
    this.rowGap = opts.rowGap ?? 10;
    this.gridTopOffset = opts.gridTopOffset ?? 100;
  }

  get children(): ArrayLike<MockTile> {
    return this.nodes;
  }

  get firstChild(): MockTile | null {
    return this.nodes[0] ?? null;
  }

  get ids(): string[] {
    return this.nodes.map((n) => n.id);
  }

  createTile(item: FeedTileItem): MockTile {
    const img = new MockImg(`${item.src}?v=${item.mtimeMs}`, item.label);
    const tile: MockTile = {
      id: item.id,
      img,
      dataset: { id: item.id, mtime: String(item.mtimeMs), stream: item.stream },
      detachCount: 0,
      insertCount: 0,
      getBoundingClientRect: () => {
        const idx = this.nodes.indexOf(tile);
        if (idx < 0) return { top: 0, bottom: 0, height: 0 };
        const row = Math.floor(idx / this.columns);
        const docTop = this.gridTopOffset + row * (this.cardHeight + this.rowGap);
        const top = docTop - this.viewport.scrollY;
        return { top, bottom: top + this.cardHeight, height: this.cardHeight };
      },
    };
    return tile;
  }

  insertBefore(node: MockTile, referenceNode: MockTile | null): MockTile {
    const existingIdx = this.nodes.indexOf(node);
    if (existingIdx >= 0) {
      this.nodes.splice(existingIdx, 1);
      node.detachCount += 1;
    }
    node.insertCount += 1;
    if (!referenceNode) {
      this.nodes.push(node);
      return node;
    }
    const refIdx = this.nodes.indexOf(referenceNode);
    if (refIdx < 0) {
      this.nodes.push(node);
    } else {
      this.nodes.splice(refIdx, 0, node);
    }
    return node;
  }

  insertBatchBeforeFirst(nodes: readonly MockTile[]): void {
    this.batchInsertCount += 1;
    const ref = this.firstChild;
    for (const node of nodes) {
      this.insertBefore(node, ref);
    }
  }

  removeChild(node: MockTile): MockTile {
    const idx = this.nodes.indexOf(node);
    if (idx >= 0) {
      this.nodes.splice(idx, 1);
      node.detachCount += 1;
    }
    return node;
  }
}

class MockViewport implements ViewportScrollLike {
  scrollY: number;
  innerHeight: number;
  scrollByCalls: Array<{ x: number; y: number }> = [];

  constructor(scrollY = 0, innerHeight = 900) {
    this.scrollY = scrollY;
    this.innerHeight = innerHeight;
  }

  scrollBy(x: number, y: number): void {
    this.scrollByCalls.push({ x, y });
    this.scrollY += y;
  }
}

class FakeClock {
  nowMs = 0;
  private nextId = 1;
  private tasks = new Map<number, { runAt: number; fn: () => void }>();

  timers = {
    setTimeout: (fn: () => void, ms: number): number => {
      const id = this.nextId++;
      this.tasks.set(id, { runAt: this.nowMs + Math.max(0, ms), fn });
      return id;
    },
    clearTimeout: (handle: unknown): void => {
      this.tasks.delete(handle as number);
    },
    now: () => this.nowMs,
  };

  advance(ms: number): void {
    const target = this.nowMs + ms;
    while (true) {
      let nextEntry: [number, { runAt: number; fn: () => void }] | null = null;
      for (const entry of this.tasks.entries()) {
        if (entry[1].runAt <= target) {
          if (!nextEntry || entry[1].runAt < nextEntry[1].runAt) {
            nextEntry = entry;
          }
        }
      }
      if (!nextEntry) break;
      const [id, task] = nextEntry;
      this.tasks.delete(id);
      this.nowMs = task.runAt;
      task.fn();
    }
    this.nowMs = target;
  }
}

function makeItem(
  id: string,
  mtimeMs: number,
  overrides: Partial<FeedTileItem> = {}
): FeedTileItem {
  return {
    id,
    src: `/renders/${id}`,
    mtimeMs,
    stream: 'real-house',
    label: id.replace(/\.png$/, ''),
    sourceDir: id.includes('/') ? id.split('/')[0] : '',
    reportUrl: null,
    reportTitle: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Strict DOM node & <img> identity preservation
// ---------------------------------------------------------------------------

test('DOM node and <img> identity stay strictly identical across repeated live prepends and updates', async () => {
  const viewport = new MockViewport(0);
  const grid = new MockGrid({ viewport, columns: 3 });
  const itemsById = new Map<string, FeedTileItem>();
  const tileMap = new Map<string, MockTile>();

  const initial = [
    makeItem('house/plate_03.png', 3000),
    makeItem('house/plate_02.png', 2000),
    makeItem('house/plate_01.png', 1000),
  ];

  for (const item of initial) {
    itemsById.set(item.id, item);
    const tile = grid.createTile(item);
    tileMap.set(item.id, tile);
    grid.insertBefore(tile, null);
  }

  const origTile3 = tileMap.get('house/plate_03.png')!;
  const origTile2 = tileMap.get('house/plate_02.png')!;
  const origTile1 = tileMap.get('house/plate_01.png')!;
  const origImg3 = origTile3.img;
  const origImg2 = origTile2.img;
  const origImg1 = origTile1.img;

  const decodeQueue: Array<{ src: string; deferred: Deferred<void> }> = [];
  const swapper = createAtomicImageSwapper({
    createImage: () => {
      const deferred = createDeferred<void>();
      const rec: PreloadImageLike = {
        src: '',
        decode: () => {
          decodeQueue.push({ src: rec.src, deferred });
          return deferred.promise;
        },
      };
      return rec;
    },
  });

  // Burst 1: 2 genuinely new items + plate_02 overwritten + plate_01 report metadata added
  const burst1 = [
    makeItem('house/plate_05.png', 5000),
    makeItem('house/plate_04.png', 4000),
    makeItem('house/plate_03.png', 3000),
    makeItem('house/plate_02.png', 4500),
    makeItem('house/plate_01.png', 1000, { reportUrl: '/renders/house-report', reportTitle: 'House' }),
  ];

  const diff1 = diffFeedItems(itemsById, burst1);
  assert.deepEqual(
    diff1.brandNew.map((i) => i.id),
    ['house/plate_05.png', 'house/plate_04.png']
  );
  assert.deepEqual(
    diff1.imageUpdated.map((i) => i.id),
    ['house/plate_02.png']
  );
  assert.deepEqual(
    diff1.metaUpdated.map((i) => i.id),
    ['house/plate_01.png']
  );
  assert.equal(diff1.unchangedCount, 1);

  for (const updated of diff1.imageUpdated) {
    itemsById.set(updated.id, updated);
    const t = tileMap.get(updated.id)!;
    void swapper.swap(t.img, `${updated.src}?v=${updated.mtimeMs}`, updated.label);
  }
  for (const meta of diff1.metaUpdated) {
    itemsById.set(meta.id, meta);
  }
  for (const item of diff1.brandNew) {
    itemsById.set(item.id, item);
  }

  prependNewTilesAnchored({
    grid,
    viewport,
    newItems: diff1.brandNew,
    tileMap,
    createTile: (item) => grid.createTile(item),
    matchesFilter: () => true,
  });

  // Burst 2: 1 more new item + repeated snapshot of all existing items
  const burst2 = [
    makeItem('house/plate_06.png', 6000),
    ...Array.from(itemsById.values()),
  ];
  const diff2 = diffFeedItems(itemsById, burst2);
  assert.deepEqual(
    diff2.brandNew.map((i) => i.id),
    ['house/plate_06.png']
  );
  assert.equal(diff2.imageUpdated.length, 0);
  assert.equal(diff2.metaUpdated.length, 0);

  for (const item of diff2.brandNew) {
    itemsById.set(item.id, item);
  }
  prependNewTilesAnchored({
    grid,
    viewport,
    newItems: diff2.brandNew,
    tileMap,
    createTile: (item) => grid.createTile(item),
    matchesFilter: () => true,
  });

  assert.deepEqual(grid.ids, [
    'house/plate_06.png',
    'house/plate_05.png',
    'house/plate_04.png',
    'house/plate_03.png',
    'house/plate_02.png',
    'house/plate_01.png',
  ]);

  // Every original tile & <img> node is strictly identical and was NEVER detached!
  assert.strictEqual(grid.children[3], origTile3);
  assert.strictEqual(grid.children[4], origTile2);
  assert.strictEqual(grid.children[5], origTile1);
  assert.strictEqual(grid.children[3].img, origImg3);
  assert.strictEqual(grid.children[4].img, origImg2);
  assert.strictEqual(grid.children[5].img, origImg1);
  assert.equal(origTile3.detachCount, 0);
  assert.equal(origTile2.detachCount, 0);
  assert.equal(origTile1.detachCount, 0);

  // Unchanged and metadata-only tiles NEVER had their <img src> written!
  assert.deepEqual(origImg3.srcWrites, []);
  assert.deepEqual(origImg1.srcWrites, []);

  // plate_02's <img> STILL shows old bitmap until offscreen decode resolves!
  assert.equal(origImg2.src, '/renders/house/plate_02.png?v=2000');
  assert.equal(decodeQueue.length, 1);
  decodeQueue[0].deferred.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(origImg2.src, '/renders/house/plate_02.png?v=4500');
  assert.deepEqual(origImg2.srcWrites, ['/renders/house/plate_02.png?v=4500']);
});

test('reconcileGridChildren keeps surviving tiles attached in place on filter toggles', () => {
  const viewport = new MockViewport(0);
  const grid = new MockGrid({ viewport, columns: 3 });
  const tileMap = new Map<string, MockTile>();

  const items = [
    makeItem('a.png', 4000, { stream: 'real-house' }),
    makeItem('b.png', 3000, { stream: 'noses' }),
    makeItem('c.png', 2000, { stream: 'real-house' }),
    makeItem('d.png', 1000, { stream: 'noses' }),
  ];

  for (const item of items) {
    const tile = grid.createTile(item);
    tileMap.set(item.id, tile);
    grid.insertBefore(tile, null);
  }

  const tileA = tileMap.get('a.png')!;
  const tileC = tileMap.get('c.png')!;

  // Filter down to real-house: only b.png and d.png removed; a.png and c.png NEVER detached!
  const stats1 = reconcileGridChildren(grid, ['a.png', 'c.png'], (id) => tileMap.get(id) ?? null);
  assert.deepEqual(grid.ids, ['a.png', 'c.png']);
  assert.equal(stats1.removed, 2);
  assert.equal(stats1.keptInPlace, 2);
  assert.equal(stats1.insertedOrMoved, 0);
  assert.equal(tileA.detachCount, 0);
  assert.equal(tileC.detachCount, 0);
  assert.strictEqual(grid.children[0], tileA);
  assert.strictEqual(grid.children[1], tileC);

  // Re-applying identical filter performs ZERO DOM mutations
  const stats2 = reconcileGridChildren(grid, ['a.png', 'c.png'], (id) => tileMap.get(id) ?? null);
  assert.equal(stats2.removed, 0);
  assert.equal(stats2.insertedOrMoved, 0);
  assert.equal(stats2.keptInPlace, 2);
});

// ---------------------------------------------------------------------------
// 2. Atomic offscreen decode swap & monotonic token guard
// ---------------------------------------------------------------------------

test('atomic decode swap guards against out-of-order slow image loads, dedupes in-flight, and preserves bitmap on decode failure', async () => {
  const img = new MockImg('/renders/hero.png?v=100', 'Hero v1');
  const pendingDecodes = new Map<string, Deferred<void>>();
  let preloadCreations = 0;

  const swapper = createAtomicImageSwapper({
    createImage: () => {
      preloadCreations += 1;
      const preloader: PreloadImageLike = {
        src: '',
        decode: () => {
          const d = createDeferred<void>();
          pendingDecodes.set(preloader.src, d);
          return d.promise;
        },
      };
      return preloader;
    },
  });

  // Start slow decode for v=200
  const slowSwap = swapper.swap(img, '/renders/hero.png?v=200', 'Hero v2');
  assert.equal(img.src, '/renders/hero.png?v=100', 'must not touch img.src before decode resolves');
  assert.equal(preloadCreations, 1);

  // Duplicate request for exact same in-flight v=200 is deduped (zero extra Image allocation)
  const dupOutcome = await swapper.swap(img, '/renders/hero.png?v=200', 'Hero v2 updated');
  assert.equal(dupOutcome, 'deduped');
  assert.equal(preloadCreations, 1);

  // Newer v=300 arrives before v=200 finishes decoding
  const fastSwap = swapper.swap(img, '/renders/hero.png?v=300', 'Hero v3');
  assert.equal(preloadCreations, 2);
  assert.equal(swapper.getToken(img), 2);

  // Fast v=300 finishes decoding FIRST
  pendingDecodes.get('/renders/hero.png?v=300')!.resolve();
  assert.equal(await fastSwap, 'swapped');
  assert.equal(img.src, '/renders/hero.png?v=300');
  assert.equal(img.alt, 'Hero v3');

  // Now slow v=200 finishes decoding LATE -> MUST be dropped and NEVER clobber v=300!
  pendingDecodes.get('/renders/hero.png?v=200')!.resolve();
  assert.equal(await slowSwap, 'stale');
  assert.equal(img.src, '/renders/hero.png?v=300');
  assert.equal(img.alt, 'Hero v3');
  assert.deepEqual(img.srcWrites, ['/renders/hero.png?v=300']);

  // Corrupt / mid-write v=400 rejects during decode() -> keeps v=300 visible with zero flash
  const corruptSwap = swapper.swap(img, '/renders/hero.png?v=400', 'Hero v4');
  pendingDecodes.get('/renders/hero.png?v=400')!.reject(new Error('truncated PNG'));
  assert.equal(await corruptSwap, 'error');
  assert.equal(img.src, '/renders/hero.png?v=300');

  // Cancel guard (e.g. lightbox stepping to another image) drops any in-flight decode
  const cancelledSwap = swapper.swap(img, '/renders/hero.png?v=500', 'Hero v5');
  swapper.cancel(img);
  img.src = '/renders/other.png?v=1';
  pendingDecodes.get('/renders/hero.png?v=500')!.resolve();
  assert.equal(await cancelledSwap, 'stale');
  assert.equal(img.src, '/renders/other.png?v=1');

  // No-op when requesting already-displayed src
  const noopOutcome = await swapper.swap(img, '/renders/other.png?v=1', 'Other');
  assert.equal(noopOutcome, 'noop');
  assert.equal(img.alt, 'Other');
});

test('atomic swap falls back cleanly to onload when decode() is unavailable', async () => {
  const img = new MockImg('/renders/a.png?v=1', 'A1');
  let capturedPreloader: PreloadImageLike | null = null;

  const swapper = createAtomicImageSwapper({
    createImage: () => {
      const p: PreloadImageLike = { src: '' };
      capturedPreloader = p;
      return p;
    },
  });

  const pending = swapper.swap(img, '/renders/a.png?v=2', 'A2');
  assert.equal(img.src, '/renders/a.png?v=1');
  assert.ok(capturedPreloader?.onload);
  capturedPreloader!.onload!();
  assert.equal(await pending, 'swapped');
  assert.equal(img.src, '/renders/a.png?v=2');
});

// ---------------------------------------------------------------------------
// 3. Burst coalescing (~350 ms debounce window)
// ---------------------------------------------------------------------------

test('burst coalescer collapses rapid SSE drops into 1 batched update and queues trailing drops during flight', async () => {
  const clock = new FakeClock();
  const flushedPayloads: boolean[] = [];
  let inFlightDeferred: Deferred<void> | null = null;

  const coalescer = createBurstCoalescer<boolean>({
    debounceMs: DEFAULT_BURST_DEBOUNCE_MS,
    maxWaitMs: 1500,
    merge: (prev, next) => prev || next,
    timers: clock.timers,
    onFlush: async (allowNewBadge) => {
      flushedPayloads.push(allowNewBadge);
      if (inFlightDeferred) {
        await inFlightDeferred.promise;
      }
    },
  });

  assert.equal(DEFAULT_BURST_DEBOUNCE_MS, 350);

  // Rapid burst: 10 SSE drops arriving every 40ms over 360ms
  coalescer.trigger(false);
  for (let i = 0; i < 9; i += 1) {
    clock.advance(40);
    coalescer.trigger(true);
  }

  // Not yet flushed 349ms after last drop
  clock.advance(349);
  assert.equal(coalescer.getFlushCount(), 0);

  // Arm an in-flight async fetch before the 350ms boundary fires
  inFlightDeferred = createDeferred<void>();
  clock.advance(1);
  assert.equal(coalescer.getFlushCount(), 1);
  assert.deepEqual(flushedPayloads, [true]);

  // While fetch #1 is still in flight, 5 more SSE drops hit!
  for (let i = 0; i < 5; i += 1) {
    clock.advance(50);
    coalescer.trigger(true);
  }
  // Must NOT overlap a second concurrent fetch while #1 is in flight
  assert.equal(coalescer.getFlushCount(), 1);

  // Complete fetch #1 -> queued trailing burst arms ONE debounced follow-up
  const firstDone = inFlightDeferred;
  inFlightDeferred = null;
  firstDone.resolve();
  await Promise.resolve();
  await Promise.resolve();

  clock.advance(349);
  assert.equal(coalescer.getFlushCount(), 1);
  clock.advance(1);
  assert.equal(coalescer.getFlushCount(), 2);
  assert.deepEqual(flushedPayloads, [true, true]);

  // Dispose prevents any subsequent scheduled runs
  coalescer.trigger(true);
  coalescer.dispose();
  clock.advance(1000);
  assert.equal(coalescer.getFlushCount(), 2);
});

// ---------------------------------------------------------------------------
// 4. Scroll-anchor compensation (0 px jump when scrolled down)
// ---------------------------------------------------------------------------

for (const prependCount of [1, 3, 10]) {
  test(`scroll-anchor compensation keeps 0 px viewport jump when scrolled down and prepending ${prependCount} card(s)`, () => {
    const viewport = new MockViewport(640, 900);
    const grid = new MockGrid({
      viewport,
      columns: 3,
      cardHeight: 200,
      rowGap: 10,
      gridTopOffset: 100,
    });
    const tileMap = new Map<string, MockTile>();

    // Seed 24 existing tiles (8 rows of 3)
    for (let i = 0; i < 24; i += 1) {
      const item = makeItem(`existing/card_${String(i).padStart(2, '0')}.png`, 10_000 - i * 10);
      const tile = grid.createTile(item);
      tileMap.set(item.id, tile);
      grid.insertBefore(tile, null);
    }

    // Identify first visible anchor below a 96px sticky header before prepend
    const stickyOffset = 96;
    const expectedAnchor = Array.from({ length: grid.children.length }, (_, idx) => grid.children[idx]).find(
      (t) => t.getBoundingClientRect().bottom > stickyOffset
    )!;
    const beforeTop = expectedAnchor.getBoundingClientRect().top;

    const newBatch: FeedTileItem[] = [];
    for (let i = 0; i < prependCount; i += 1) {
      newBatch.push(makeItem(`new/drop_${prependCount}_${i}.png`, 20_000 - i));
    }

    const { prepended, anchorResult } = prependNewTilesAnchored({
      grid,
      viewport,
      newItems: newBatch,
      tileMap,
      createTile: (item) => grid.createTile(item),
      matchesFilter: () => true,
      anchorOptions: {
        thresholdPx: DEFAULT_SCROLL_ANCHOR_THRESHOLD_PX,
        visibleTopOffsetPx: stickyOffset,
      },
    });

    assert.equal(prepended.length, prependCount);
    assert.equal(anchorResult.anchored, true);
    assert.strictEqual(anchorResult.anchor, expectedAnchor);
    assert.equal(grid.batchInsertCount, 1, 'all prepended cards must insert in 1 batched operation');

    // Verify 0 px net jump on the exact anchor card!
    const finalTop = expectedAnchor.getBoundingClientRect().top;
    assert.equal(
      finalTop,
      beforeTop,
      `expected 0 px jump for ${prependCount} prepended card(s), got ${finalTop - beforeTop} px`
    );
  });
}

test('scroll-anchor does NOT jump scroll when user is at top of feed (scrollY <= 40)', () => {
  for (const topScrollY of [0, 20, 40]) {
    const viewport = new MockViewport(topScrollY, 900);
    const grid = new MockGrid({ viewport, columns: 3 });
    const tileMap = new Map<string, MockTile>();

    for (let i = 0; i < 9; i += 1) {
      const item = makeItem(`top/card_${i}.png`, 1000 - i);
      const tile = grid.createTile(item);
      tileMap.set(item.id, tile);
      grid.insertBefore(tile, null);
    }

    const { anchorResult } = prependNewTilesAnchored({
      grid,
      viewport,
      newItems: [
        makeItem('top/new_1.png', 2003),
        makeItem('top/new_2.png', 2002),
        makeItem('top/new_3.png', 2001),
      ],
      tileMap,
      createTile: (item) => grid.createTile(item),
      matchesFilter: () => true,
    });

    assert.equal(anchorResult.anchored, false);
    assert.equal(viewport.scrollY, topScrollY);
    assert.equal(viewport.scrollByCalls.length, 0);
  }
});

test('preserveScrollAnchor pins anchor card across arbitrary layout changes like density switch', () => {
  const viewport = new MockViewport(520, 900);
  let cardTopShift = 0;
  const fakeTile = {
    getBoundingClientRect: () => ({
      top: 140 + cardTopShift - (viewport.scrollY - 520),
      bottom: 340 + cardTopShift - (viewport.scrollY - 520),
      height: 200,
    }),
  };

  const result = preserveScrollAnchor(
    { children: [fakeTile] },
    viewport,
    () => {
      // Simulate switching from Grid to Large shifting the card down by 320px
      cardTopShift = 320;
    },
    { thresholdPx: 40 }
  );

  assert.equal(result.anchored, true);
  assert.equal(result.deltaY, 320);
  assert.equal(viewport.scrollY, 840);
  assert.equal(fakeTile.getBoundingClientRect().top, 140);
});

// ---------------------------------------------------------------------------
// 5. Static anti-jank invariants on LiveImageFeed.astro
// ---------------------------------------------------------------------------

test('LiveImageFeed.astro upholds all anti-jank static invariants', () => {
  const source = fs.readFileSync(FEED_ASTRO_PATH, 'utf8');

  // Zero location.reload calls
  assert.doesNotMatch(source, /\blocation\.reload\s*\(/);

  // Zero full-grid teardown (no innerHTML clearing, no replaceChildren teardown)
  assert.doesNotMatch(source, /\.innerHTML\s*=/);
  assert.doesNotMatch(source, /\.outerHTML\s*=/);
  assert.doesNotMatch(source, /gridEl\.replaceChildren\s*\(/);

  // Wired to feedStability helpers and browser-safe thumbs helper
  assert.match(source, /from ['"]\.\.\/lib\/feedStability['"]/);
  assert.match(source, /from ['"]\.\.\/lib\/thumbs['"]/);
  assert.match(source, /createAtomicImageSwapper(?:<[^>]+>)?\s*\(/);
  assert.match(source, /createBurstCoalescer(?:<[^>]+>)?\s*\(/);
  assert.match(source, /prependNewTilesAnchored(?:<[^>]+>)?\s*\(/);
  assert.match(source, /reconcileGridChildren(?:<[^>]+>)?\s*\(/);
  assert.match(source, /preserveScrollAnchor(?:<[^>]+>)?\s*\(/);

  // CLS & paint/layout containment invariants
  assert.match(source, /aspect-ratio:\s*16\s*\/\s*10/);
  assert.match(source, /contain:\s*layout\s+paint/);
  assert.match(source, /overflow-anchor:\s*none/);
  assert.match(source, /decoding="async"/);
  assert.match(source, /img\.decoding\s*=\s*['"]async['"]/);
});
