import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ASSET_INDEX_SCHEMA,
  ASSET_SCHEMA,
  buildAssetIndex,
  loadAssetIndex,
  selectFeedView,
  selectSteeringView,
  toContextCard,
  validateAsset,
  type AssetHealth,
  type AssetRecord,
} from './assets.ts';

function cpuSeconds(fn: () => void): number {
  const start = process.cpuUsage();
  fn();
  const delta = process.cpuUsage(start);
  return (delta.user + delta.system) / 1_000_000;
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeRecord(i: number, overrides: Partial<AssetRecord> = {}): AssetRecord {
  const healthCycle: AssetHealth[] = ['ok', 'ok', 'warning', 'failed', 'stale', 'blocked'];
  const stageCycle = ['coded', 'rendered', 'judged', 'published'];
  const stage = overrides.stage ?? stageCycle[i % stageCycle.length];
  return {
    schema: ASSET_SCHEMA,
    id: `asset-item-${String(i).padStart(4, '0')}`,
    stream: i % 3 === 0 ? 'real-house/go' : i % 3 === 1 ? 'real-house/python' : 'modules/go',
    stage,
    health: overrides.health ?? healthCycle[i % healthCycle.length],
    summary: `Synthetic asset ${i} for flat-JSON ledger validation and budget verification.`,
    updated_at: new Date(Date.UTC(2026, 11, 20, 0, Math.floor(i / 60), i % 60)).toISOString(),
    next: `just render id=asset-item-${String(i).padStart(4, '0')}`,
    visuals:
      stage !== 'coded'
        ? {
            hero: {
              path: `renders/asset-${i}/hero.png`,
              label: `Asset ${i} Hero`,
            },
          }
        : undefined,
    tags: ['synthetic', `bucket-${i % 10}`],
    ...overrides,
  };
}

describe('assets flat-JSON ledger (lab-journal.asset/v1)', () => {
  it('validates required envelope and optional fields', () => {
    const valid = makeRecord(1, {
      stage: 'rendered',
      health: 'ok',
      deliverables: { glb: { path: 'out/item.glb', label: 'GLB export', kind: 'glb' } },
      checks: { errors: 0, warnings: 1, report_path: 'renders/report.html' },
    });
    const out = validateAsset(valid);
    assert.equal(out.id, 'asset-item-0001');

    assert.throws(() => validateAsset({ ...valid, schema: 'wrong' }), /schema/);
    assert.throws(() => validateAsset({ ...valid, id: 'Bad Space ID' }), /slug/);
    assert.throws(() => validateAsset({ ...valid, health: 'green' }), /health/);
    assert.throws(() => validateAsset({ ...valid, summary: 'x'.repeat(221) }), /220/);
    assert.throws(() => validateAsset({ ...valid, updated_at: 'not-a-date' }), /RFC3339/);
  });

  it('handles zero records with an empty index', () => {
    const dir = makeTempDir('lj-asset-empty-');
    try {
      const idx = buildAssetIndex(dir);
      assert.equal(idx.schema, ASSET_INDEX_SCHEMA);
      assert.equal(idx.count, 0);
      assert.deepEqual(idx.items, []);
      assert.deepEqual(idx.errors, []);
      assert.equal(idx.failure_count, 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('flags corrupt JSON and duplicate IDs as failed without crashing', () => {
    const dir = makeTempDir('lj-asset-err-');
    try {
      fs.writeFileSync(path.join(dir, 'good.json'), JSON.stringify(makeRecord(1, { id: 'good-one', health: 'ok', stage: 'rendered' })));
      fs.writeFileSync(path.join(dir, 'corrupt.json'), '{not valid json');
      fs.writeFileSync(path.join(dir, 'dup-a.json'), JSON.stringify(makeRecord(2, { id: 'dup-id', health: 'ok' })));
      fs.writeFileSync(path.join(dir, 'dup-b.json'), JSON.stringify(makeRecord(3, { id: 'dup-id', health: 'ok' })));
      fs.writeFileSync(path.join(dir, 'unknown-stage.json'), JSON.stringify(makeRecord(4, { id: 'mystery-stage', stage: 'quantum', health: 'ok' })));

      const idx = buildAssetIndex(dir, { knownStages: ['coded', 'rendered', 'judged', 'published'] });
      assert.equal(idx.count, 5);
      const dups = idx.items.filter((x) => x.id === 'dup-id');
      assert.equal(dups.length, 2);
      assert.ok(dups.every((x) => x.health === 'failed'));

      const mystery = idx.items.find((x) => x.id === 'mystery-stage');
      assert.ok(mystery);
      assert.equal(mystery.stage_bucket, 'unknown');
      assert.equal(mystery.health, 'warning');

      const parseErr = idx.items.find((x) => x.stream === '_errors');
      assert.ok(parseErr);
      assert.equal(parseErr.health, 'failed');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('projects Feed (OQ-AL2) and Steering view models accurately', () => {
    const dir = makeTempDir('lj-asset-views-');
    try {
      const records = [
        makeRecord(1, { id: 'ok-old', stage: 'rendered', health: 'ok', updated_at: '2026-12-20T01:00:00Z' }),
        makeRecord(2, { id: 'ok-new', stage: 'published', health: 'ok', updated_at: '2026-12-20T03:00:00Z' }),
        makeRecord(3, { id: 'warn-mid', stage: 'judged', health: 'warning', updated_at: '2026-12-20T02:00:00Z' }),
        makeRecord(4, { id: 'fail-hide', stage: 'rendered', health: 'failed', updated_at: '2026-12-20T04:00:00Z' }),
        makeRecord(5, { id: 'coded-hide', stage: 'coded', health: 'ok', visuals: undefined }),
      ];
      for (const r of records) {
        fs.writeFileSync(path.join(dir, `${r.id}.json`), JSON.stringify(r));
      }
      const idx = buildAssetIndex(dir);
      const feed = selectFeedView(idx);
      assert.deepEqual(
        feed.items.map((x) => x.id),
        ['ok-new', 'warn-mid', 'ok-old']
      );
      assert.equal(feed.failureCount, 1);

      const steering = selectSteeringView(idx, { stageOrder: ['coded', 'rendered', 'judged', 'published'] });
      assert.equal(steering.totalAssets, 5);
      assert.equal(steering.healthCounts.failed, 1);
      assert.equal(steering.attentionItems[0].id, 'fail-hide');

      const card = toContextCard(idx.items.find((x) => x.id === 'ok-new')!);
      assert.equal(card.id, 'ok-new');
      assert.equal(card.visuals.length, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('meets CPU-second performance budgets on 1,000 synthetic Asset Records', () => {
    const dir = makeTempDir('lj-asset-perf-');
    try {
      for (let i = 0; i < 1000; i++) {
        const r = makeRecord(i);
        fs.writeFileSync(path.join(dir, `${r.id}.json`), JSON.stringify(r));
      }
      const rebuildCpu = cpuSeconds(() => {
        const idx = buildAssetIndex(dir);
        assert.equal(idx.count, 1000);
      });
      assert.ok(
        rebuildCpu <= 0.5,
        `buildAssetIndex(1000) exceeded 0.50 CPU-s budget: ${rebuildCpu.toFixed(4)}s`
      );

      const cachedCpu = cpuSeconds(() => {
        const idx = loadAssetIndex(dir);
        assert.equal(idx.count, 1000);
      });
      assert.ok(
        cachedCpu <= 0.05,
        `loadAssetIndex(1000 cached) exceeded 0.05 CPU-s budget: ${cachedCpu.toFixed(4)}s`
      );
      console.log(
        `[perf-cpu] 1000 assets: rebuild=${rebuildCpu.toFixed(4)}s cached_load=${cachedCpu.toFixed(4)}s`
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rebuilds stale cache when loadAssetIndex is called with autoRebuild: true', () => {
    const dir = makeTempDir('lj-asset-stale-');
    try {
      const fileA = path.join(dir, 'a.json');
      const fileB = path.join(dir, 'b.json');
      const baseTime = new Date('2026-12-20T12:00:00Z');
      fs.writeFileSync(fileA, JSON.stringify(makeRecord(1, { id: 'asset-a', summary: 'initial' })));
      fs.utimesSync(fileA, baseTime, baseTime);

      const idx0 = buildAssetIndex(dir, { generatedAt: '2026-12-20T12:00:00.000Z' });
      assert.equal(idx0.count, 1);
      assert.equal(idx0.items[0].summary, 'initial');

      // Fresh cache with autoRebuild: true should be reused without rebuilding.
      const idxCached = loadAssetIndex(dir, { autoRebuild: true });
      assert.equal(idxCached.generated_at, idx0.generated_at);

      // Adding a file (even with an older mtime) triggers rebuild under autoRebuild: true.
      const olderTime = new Date('2026-12-20T11:00:00Z');
      fs.writeFileSync(fileB, JSON.stringify(makeRecord(2, { id: 'asset-b', summary: 'second' })));
      fs.utimesSync(fileB, olderTime, olderTime);

      // Default autoRebuild: false keeps returning the cached index.
      const idxNoRebuild = loadAssetIndex(dir);
      assert.equal(idxNoRebuild.count, 1);

      const idxAdded = loadAssetIndex(dir, { autoRebuild: true });
      assert.equal(idxAdded.count, 2);
      assert.ok(idxAdded.items.some((it) => it.id === 'asset-b'));

      // Modifying a file with a newer mtime triggers rebuild.
      const newerTime = new Date('2026-12-20T12:05:00Z');
      fs.writeFileSync(fileA, JSON.stringify(makeRecord(1, { id: 'asset-a', summary: 'updated' })));
      fs.utimesSync(fileA, newerTime, newerTime);

      const idxModified = loadAssetIndex(dir, { autoRebuild: true });
      assert.equal(idxModified.items.find((it) => it.id === 'asset-a')?.summary, 'updated');

      // Deleting a file triggers rebuild.
      fs.unlinkSync(fileB);
      const idxDeleted = loadAssetIndex(dir, { autoRebuild: true });
      assert.equal(idxDeleted.count, 1);
      assert.equal(idxDeleted.items[0].id, 'asset-a');

      // Corrupt/missing max_mtime_ms in cached index triggers rebuild.
      const rawCache = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
      delete rawCache.max_mtime_ms;
      fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(rawCache));
      const idxNoMtime = loadAssetIndex(dir, { autoRebuild: true });
      assert.equal(idxNoMtime.count, 1);
      assert.ok(typeof idxNoMtime.max_mtime_ms === 'number' && idxNoMtime.max_mtime_ms > 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('FeedView, SteeringView, and ContextCard contracts', () => {
  const compDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../components');

  it('uses SSE + 5s polling, Copy ID, and zero write controls', () => {
    for (const file of ['FeedView.astro', 'SteeringView.astro']) {
      const src = fs.readFileSync(path.join(compDir, file), 'utf8');
      assert.match(src, /liveIndexUrl/);
      assert.match(src, /EventSource/);
      assert.match(src, /cache:\s*['"]no-store['"]/);
      assert.match(src, /5000/);
      assert.match(src, /bustUrl/);
      assert.doesNotMatch(src, /backdrop-filter:\s*blur\(/);
    }
    const cardSrc = fs.readFileSync(path.join(compDir, 'ContextCard.astro'), 'utf8');
    assert.match(cardSrc, /Copy ID/);
    assert.match(cardSrc, /Missing file/);
    assert.doesNotMatch(cardSrc, /method:\s*['"](POST|PUT|PATCH|DELETE)['"]/);
  });
});
