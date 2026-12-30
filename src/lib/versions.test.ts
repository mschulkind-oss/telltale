import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  VERSION_INDEX_SCHEMA,
  VERSION_SCHEMA,
  buildVersionIndex,
  diffVersions,
  loadVersionIndex,
  loadVersions,
  orderVersions,
  resolveVersionSpan,
  type VersionRecord,
} from './versions.ts';

function cpuSeconds(fn: () => void): number {
  const start = process.cpuUsage();
  fn();
  const delta = process.cpuUsage(start);
  return (delta.user + delta.system) / 1_000_000;
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeSampleChain(count: number, paramsPerVer = 20, itemsPerVer = 20, slotsPerVer = 12): VersionRecord[] {
  const out: VersionRecord[] = [];
  for (let i = 0; i < count; i++) {
    const id = `v${String(i).padStart(4, '0')}`;
    const parameters: Record<string, unknown> = {};
    for (let p = 0; p < paramsPerVer; p++) {
      parameters[`param_${p}`] = p === i % paramsPerVer ? i * 10 : p;
    }
    const items: Record<string, Record<string, unknown>> = {};
    for (let k = 0; k < itemsPerVer; k++) {
      const changed = k === i % itemsPerVer;
      items[`item_${k}`] = {
        revision: changed ? `r${i}` : 'r0',
        filament: 'PETG',
        notes: changed ? `updated at ${id}` : 'unchanged',
      };
    }
    const renders: Record<string, string> = {};
    for (let r = 0; r < slotsPerVer; r++) {
      const verTag = r === i % slotsPerVer ? id : 'v0000';
      renders[`slot_${r}`] = `media/${verTag}/slot_${r}.png`;
    }
    out.push({
      schema: VERSION_SCHEMA,
      id,
      label: id,
      status: i === count - 1 ? 'active' : 'locked',
      kind: 'snapshot',
      predecessor: i === 0 ? null : `v${String(i - 1).padStart(4, '0')}`,
      created_at: new Date(Date.UTC(2026, 11, 1, 0, i, 0)).toISOString(),
      source: { commit: `sha${String(i).padStart(4, '0')}` },
      commits: [`commit-${i}`],
      highlights: [`highlight-${i}`],
      parameters,
      items,
      renders,
    });
  }
  return out;
}

describe('versions flat-file store', () => {
  it('orders versions along predecessor chain regardless of input order', () => {
    const chain = makeSampleChain(5, 2, 2, 2);
    const shuffled = [chain[4], chain[1], chain[3], chain[0], chain[2]];
    const ordered = orderVersions(shuffled);
    assert.deepEqual(
      ordered.map((v) => v.id),
      ['v0000', 'v0001', 'v0002', 'v0003', 'v0004']
    );
  });

  it('auto-rebuilds index.json when missing or stale', () => {
    const dir = makeTempDir('lj-ver-');
    try {
      const chain = makeSampleChain(3, 3, 2, 2);
      for (const v of chain) {
        fs.writeFileSync(path.join(dir, `${v.id}.json`), JSON.stringify(v));
      }
      const idx1 = loadVersionIndex(dir);
      assert.equal(idx1.schema, VERSION_INDEX_SCHEMA);
      assert.equal(idx1.count, 3);
      assert.equal(idx1.latest_id, 'v0002');
      assert.equal(idx1.latest_locked_id, 'v0001');
      assert.ok(fs.existsSync(path.join(dir, 'index.json')));

      // Add a 4th version and verify auto-rebuild detects it.
      const v4: VersionRecord = {
        schema: VERSION_SCHEMA,
        id: 'v0003',
        status: 'active',
        predecessor: 'v0002',
        created_at: new Date(Date.UTC(2026, 11, 2)).toISOString(),
        parameters: { extra: 42 },
        renders: { kitchen: 'media/v0003/kitchen.png' },
      };
      fs.writeFileSync(path.join(dir, 'v0003.json'), JSON.stringify(v4));
      const idx2 = loadVersionIndex(dir);
      assert.equal(idx2.count, 4);
      assert.equal(idx2.latest_id, 'v0003');
      assert.equal(loadVersions(dir).length, 4);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('computes single-step and multi-step diffs with paired render slots', () => {
    const chain = makeSampleChain(6, 4, 4, 4);
    // Add a removed and an added render slot to verify both branches.
    chain[0].renders!.legacy_view = 'media/v0000/legacy.png';
    chain[5].renders!.new_angle = 'media/v0005/new.png';

    const span = resolveVersionSpan(chain, 'v0000', 'v0005');
    assert.equal(span.stepCount, 5);
    assert.equal(span.direction, 'forward');
    assert.deepEqual(span.intermediateIds, ['v0000', 'v0001', 'v0002', 'v0003', 'v0004', 'v0005']);
    assert.equal(span.highlights.length, 5);
    assert.ok(span.commits.includes('sha0005'));
    assert.ok(span.commits.includes('commit-1'));

    const d = diffVersions(chain[0], chain[5], span);
    assert.equal(d.span?.stepCount, 5);
    assert.equal(d.renders.added.length, 1);
    assert.equal(d.renders.added[0].slot, 'new_angle');
    assert.equal(d.renders.removed.length, 1);
    assert.equal(d.renders.removed[0].slot, 'legacy_view');
    assert.equal(d.renders.paired.length, 4);
    assert.ok(d.renders.paired.some((p) => p.changed));
    assert.ok(d.parameters.changed.length > 0);
    assert.ok(d.items.changed.length > 0);
  });

  it('meets CPU-second performance budgets on 500 synthetic flat JSON versions', () => {
    const dir = makeTempDir('lj-ver-perf-');
    try {
      const chain = makeSampleChain(500, 20, 20, 12);
      for (const v of chain) {
        fs.writeFileSync(path.join(dir, `${v.id}.json`), JSON.stringify(v));
      }

      const buildCpu = cpuSeconds(() => {
        const idx = buildVersionIndex(dir);
        assert.equal(idx.count, 500);
      });
      assert.ok(
        buildCpu <= 1.0,
        `buildVersionIndex(500) exceeded CPU budget: ${buildCpu.toFixed(4)}s > 1.0s`
      );

      const loadCpu = cpuSeconds(() => {
        const idx = loadVersionIndex(dir);
        assert.equal(idx.count, 500);
      });
      assert.ok(
        loadCpu <= 0.05,
        `loadVersionIndex(500 cached) exceeded CPU budget: ${loadCpu.toFixed(4)}s > 0.05s`
      );

      const diffCpu = cpuSeconds(() => {
        const span = resolveVersionSpan(chain, 'v0400', 'v0450');
        const d = diffVersions(chain[400], chain[450], span);
        assert.equal(d.span?.stepCount, 50);
      });
      assert.ok(
        diffCpu <= 0.05,
        `diffVersions(50-step) exceeded CPU budget: ${diffCpu.toFixed(4)}s > 0.05s`
      );
      console.log(
        `[perf-cpu] 500 versions: build=${buildCpu.toFixed(4)}s cached_load=${loadCpu.toFixed(4)}s 50step_diff=${diffCpu.toFixed(4)}s`
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('VersionExplorer live updates', () => {
  it('supports liveIndexUrl with SSE, no-store polling, and cache-busting media URLs', () => {
    const compPath = path.resolve(
      path.dirname(new URL(import.meta.url).pathname),
      '../components/VersionExplorer.astro'
    );
    const src = fs.readFileSync(compPath, 'utf8');
    assert.match(src, /liveIndexUrl\?:/);
    assert.match(src, /eventsUrl\?:/);
    assert.match(src, /EventSource/);
    assert.match(src, /cache:\s*['"]no-store['"]/);
    assert.match(src, /bustUrl/);
    assert.match(src, /lj-ve-live/);
  });

  it('guards empty and missing version states without throwing', () => {
    const compPath = path.resolve(
      path.dirname(new URL(import.meta.url).pathname),
      '../components/VersionExplorer.astro'
    );
    const src = fs.readFileSync(compPath, 'utf8');
    assert.match(src, /if \(!v \|\| order\.length === 0\)/);
    assert.match(src, /normalizeOrder/);
    assert.match(src, /v\.status \|\| 'unknown'/);
    assert.match(src, /curSel\.disabled = true/);
    assert.match(src, /cmpSel\.disabled = true/);
    assert.match(src, /tabState\.disabled = true/);
    assert.match(src, /tabDiff\.disabled = true/);
  });

  it('reuses shared LightboxGallery, supports basePath routing, and avoids nested <main>', () => {
    const compPath = path.resolve(
      path.dirname(new URL(import.meta.url).pathname),
      '../components/VersionExplorer.astro'
    );
    const src = fs.readFileSync(compPath, 'utf8');
    assert.ok(!src.includes('<main'), 'VersionExplorer must not render a nested <main> landmark');
    assert.ok(!src.includes('lj-ve-lightbox'), 'VersionExplorer must not carry a forked lightbox modal');
    assert.match(src, /import LightboxGallery from ['"]\.\/LightboxGallery\.astro['"]/);
    assert.match(src, /basePath\?:/);
    assert.match(src, /data-lb-trigger/);
  });
});
