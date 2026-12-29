import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ITERATION_SCHEMA,
  diffIterations,
  layoutIterationDag,
  renderIterationDagHtml,
  type IterationRecord,
} from './iterationDag.ts';

function mkNode(
  id: string,
  parent_id: string | null,
  minute: number,
  extra: Partial<IterationRecord> = {}
): IterationRecord {
  return {
    schema: ITERATION_SCHEMA,
    id,
    chain_id: 'piano-rescue',
    parent_id,
    created_at: new Date(Date.UTC(2026, 11, 29, 10, minute, 0)).toISOString(),
    status: 'iterated',
    summary: `Summary for ${id}`,
    ...extra,
  };
}

describe('iterationDag', () => {
  it('lays out forks onto separate swimlanes with fork-branch edges', () => {
    const nodes = [
      mkNode('iter-0', null, 0, { status: 'passed' }),
      mkNode('iter-1', 'iter-0', 10),
      mkNode('iter-2a', 'iter-1', 20, { fork_label: 'soft-felt' }),
      mkNode('iter-2b', 'iter-1', 25, { fork_label: 'low-duplex' }),
      mkNode('iter-3a', 'iter-2a', 30, { fork_label: 'soft-felt', status: 'converged' }),
    ];

    const layout = layoutIterationDag(nodes, 'piano-rescue');
    assert.deepEqual(layout.forkPoints, ['iter-1']);
    const byId = new Map(layout.nodes.map((n) => [n.node.id, n]));
    assert.equal(byId.get('iter-0')!.lane, 0);
    assert.equal(byId.get('iter-2a')!.lane, 0);
    assert.equal(byId.get('iter-2b')!.lane, 1);
    assert.equal(byId.get('iter-3a')!.depth, 3);
    assert.deepEqual(byId.get('iter-3a')!.ancestry, ['iter-0', 'iter-1', 'iter-2a', 'iter-3a']);
    assert.equal(layout.edges.filter((e) => e.isForkBranch).length, 1);
  });

  it('diffs any two arbitrary iterations including defect delta and metrics', () => {
    const a = mkNode('iter-2', 'iter-1', 20, {
      metrics: [{ label: '3-6 kHz', value: '-7.2 dB' }],
      judge: {
        verdict: 'iterate',
        defects: [
          { severity: 'P1', anchor: '0:01-0:03', description: 'glassy attack' },
          { severity: 'P1', anchor: '0:18-0:27', description: 'light bass' },
        ],
      },
    });
    const b = mkNode('iter-5', 'iter-4', 50, {
      status: 'converged',
      metrics: [{ label: '3-6 kHz', value: '-5.1 dB' }],
      judge: {
        verdict: 'pass',
        defects: [{ severity: 'P2', anchor: '0:18-0:27', description: 'mild bass warmth' }],
      },
    });

    const d = diffIterations(a, b);
    assert.equal(d.fromId, 'iter-2');
    assert.equal(d.toId, 'iter-5');
    assert.equal(d.defectDelta, -1);
    assert.equal(d.metrics[0].changed, true);
    assert.equal(d.verdictAfter, 'pass');
  });

  it('renders plain HTML DAG with fork tags and ears-verified badge', () => {
    const html = renderIterationDagHtml([
      mkNode('iter-0', null, 0, {
        status: 'passed',
        judge: {
          verdict: 'pass',
          media_proof: { verified: true, method: 'transcript_jsonl', clips: [] },
          literal_observations: [{ anchor: '0:02-0:05', note: 'treble veil lifted' }],
          defects: [],
        },
      }),
      mkNode('iter-1a', 'iter-0', 5, { fork_label: 'soft-felt' }),
      mkNode('iter-1b', 'iter-0', 10, { fork_label: 'low-duplex' }),
    ]);

    assert.match(html, /1 fork point\(s\)/);
    assert.match(html, /ears verified/);
    assert.match(html, /soft-felt/);
    assert.match(html, /low-duplex/);
    assert.match(html, /lj-dag-edge--fork/);
  });
});
