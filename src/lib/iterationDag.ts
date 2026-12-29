/**
 * Pure DAG layout, diff, and HTML rendering helpers for `lab-journal.iteration/v1`.
 *
 * Works identically inside Astro components (`IterationDagExplorer.astro`) and
 * plain Node/ESM portals (e.g. `potato-music-lab`'s dev-only `/experiments/`).
 */

export const ITERATION_SCHEMA = 'lab-journal.iteration/v1' as const;
export const ITERATION_INDEX_SCHEMA = 'lab-journal.iteration-index/v1' as const;

export type IterationStatus =
  | 'passed'
  | 'iterated'
  | 'converged'
  | 'blocked'
  | 'superseded'
  | 'owner_pinned';

export interface IterationClipRef {
  path: string;
  sha256: string;
  role: string;
}

export interface IterationObservation {
  anchor: string;
  note: string;
}

export interface IterationDefect {
  severity: string;
  anchor: string;
  description: string;
}

export interface IterationMetric {
  label: string;
  value: string;
  reference?: string;
  delta?: string;
  note?: string;
}

export interface IterationAudioClip {
  id: string;
  label: string;
  src: string;
  gain_mode?: string;
  metric?: string;
}

export interface IterationAudioDeck {
  title: string;
  description?: string;
  gain_note?: string;
  clips: IterationAudioClip[];
}

export interface IterationRecord {
  schema: typeof ITERATION_SCHEMA;
  id: string;
  chain_id: string;
  parent_id: string | null;
  fork_label?: string | null;
  created_at: string;
  status: IterationStatus;
  summary: string;
  workflow?: string | null;
  tillr_item_id?: string | null;
  commit?: string | null;
  hypothesis?: string | null;
  what_changed?: string | null;
  preflight?: {
    overall?: string;
    deck_card?: string | null;
    metrics?: IterationMetric[];
  } | null;
  judge?: {
    verdict?: string;
    media_proof?: {
      verified?: boolean;
      method?: string;
      clips?: IterationClipRef[];
    };
    literal_observations?: IterationObservation[];
    defects?: IterationDefect[];
    next_hypothesis?: string | null;
    owner_ready?: boolean;
  } | null;
  metrics?: IterationMetric[];
  audio_decks?: IterationAudioDeck[];
  tags?: string[];
}

export interface DagNodeLayout {
  node: IterationRecord;
  depth: number;
  lane: number;
  x: number;
  y: number;
  isFork: boolean;
  children: string[];
  ancestry: string[];
}

export interface DagEdgeLayout {
  from: string;
  to: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isForkBranch: boolean;
}

export interface DagLayout {
  chainId: string;
  nodes: DagNodeLayout[];
  edges: DagEdgeLayout[];
  forkPoints: string[];
  width: number;
  height: number;
}

export interface IterationMetricDelta {
  label: string;
  before: string | null;
  after: string | null;
  changed: boolean;
}

export interface IterationDiff {
  fromId: string;
  toId: string;
  statusBefore: IterationStatus;
  statusAfter: IterationStatus;
  verdictBefore: string | null;
  verdictAfter: string | null;
  defectCountBefore: number;
  defectCountAfter: number;
  defectDelta: number;
  metrics: IterationMetricDelta[];
  clipsBefore: IterationAudioClip[];
  clipsAfter: IterationAudioClip[];
}

const NODE_W = 196;
const NODE_H = 74;
const COL_GAP = 56;
const ROW_GAP = 28;
const PAD_X = 24;
const PAD_Y = 24;

function escapeHtml(raw: string): string {
  return String(raw).replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return ch;
    }
  });
}

function safeLocalUrl(value: unknown): string {
  return typeof value === 'string' && /^\/[a-zA-Z0-9/._-]*$/.test(value) && !value.includes('..')
    ? value
    : '';
}

function sortNodes(a: IterationRecord, b: IterationRecord): number {
  const ta = Date.parse(a.created_at) || 0;
  const tb = Date.parse(b.created_at) || 0;
  if (ta !== tb) return ta - tb;
  return a.id.localeCompare(b.id);
}

export function layoutIterationDag(records: IterationRecord[], chainId?: string): DagLayout {
  const filtered = (chainId ? records.filter((r) => r.chain_id === chainId) : [...records]).sort(sortNodes);
  const resolvedChainId = chainId ?? filtered[0]?.chain_id ?? 'default';
  if (filtered.length === 0) {
    return { chainId: resolvedChainId, nodes: [], edges: [], forkPoints: [], width: 0, height: 0 };
  }

  const byId = new Map<string, IterationRecord>();
  const childrenMap = new Map<string, IterationRecord[]>();
  for (const r of filtered) {
    byId.set(r.id, r);
    childrenMap.set(r.id, []);
  }
  for (const r of filtered) {
    if (r.parent_id && byId.has(r.parent_id) && r.parent_id !== r.id) {
      childrenMap.get(r.parent_id)!.push(r);
    }
  }
  for (const list of childrenMap.values()) list.sort(sortNodes);

  const roots = filtered.filter((r) => !r.parent_id || !byId.has(r.parent_id) || r.parent_id === r.id);
  const laneMap = new Map<string, number>();
  const depthMap = new Map<string, number>();
  const visited = new Set<string>();
  let nextLane = 0;

  function assign(node: IterationRecord, depth: number, lane: number): void {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    depthMap.set(node.id, depth);
    laneMap.set(node.id, lane);
    const kids = childrenMap.get(node.id) ?? [];
    kids.forEach((kid, idx) => {
      const kidLane = idx === 0 ? lane : ++nextLane;
      assign(kid, depth + 1, kidLane);
    });
  }

  roots.forEach((root, idx) => {
    const rootLane = idx === 0 ? 0 : ++nextLane;
    assign(root, 0, rootLane);
  });
  for (const r of filtered) {
    if (!visited.has(r.id)) {
      assign(r, 0, ++nextLane);
    }
  }

  function ancestryOf(id: string): string[] {
    const path: string[] = [];
    const seen = new Set<string>();
    let cur: string | null = id;
    while (cur && byId.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      path.push(cur);
      cur = byId.get(cur)!.parent_id ?? null;
    }
    path.reverse();
    return path;
  }

  const nodeLayouts: DagNodeLayout[] = [];
  const layoutById = new Map<string, DagNodeLayout>();
  let maxDepth = 0;
  let maxLane = 0;

  for (const r of filtered) {
    const depth = depthMap.get(r.id) ?? 0;
    const lane = laneMap.get(r.id) ?? 0;
    if (depth > maxDepth) maxDepth = depth;
    if (lane > maxLane) maxLane = lane;
    const kids = (childrenMap.get(r.id) ?? []).map((k) => k.id);
    const item: DagNodeLayout = {
      node: r,
      depth,
      lane,
      x: PAD_X + depth * (NODE_W + COL_GAP),
      y: PAD_Y + lane * (NODE_H + ROW_GAP),
      isFork: kids.length > 1,
      children: kids,
      ancestry: ancestryOf(r.id),
    };
    nodeLayouts.push(item);
    layoutById.set(r.id, item);
  }

  const edges: DagEdgeLayout[] = [];
  const forkPoints: string[] = [];
  for (const item of nodeLayouts) {
    if (item.isFork) forkPoints.push(item.node.id);
    for (const cid of item.children) {
      const child = layoutById.get(cid);
      if (!child) continue;
      edges.push({
        from: item.node.id,
        to: cid,
        x1: item.x + NODE_W,
        y1: item.y + NODE_H / 2,
        x2: child.x,
        y2: child.y + NODE_H / 2,
        isForkBranch: item.isFork && child.lane !== item.lane,
      });
    }
  }

  return {
    chainId: resolvedChainId,
    nodes: nodeLayouts,
    edges,
    forkPoints,
    width: PAD_X * 2 + (maxDepth + 1) * NODE_W + maxDepth * COL_GAP,
    height: PAD_Y * 2 + (maxLane + 1) * NODE_H + maxLane * ROW_GAP,
  };
}

export function diffIterations(fromNode: IterationRecord, toNode: IterationRecord): IterationDiff {
  const fromMetrics = new Map<string, string>();
  const toMetrics = new Map<string, string>();
  for (const m of fromNode.metrics ?? []) fromMetrics.set(m.label, m.value);
  for (const m of toNode.metrics ?? []) toMetrics.set(m.label, m.value);
  const labels = [...new Set([...fromMetrics.keys(), ...toMetrics.keys()])].sort();
  const metrics: IterationMetricDelta[] = labels.map((label) => {
    const before = fromMetrics.get(label) ?? null;
    const after = toMetrics.get(label) ?? null;
    return { label, before, after, changed: before !== after };
  });

  const dBefore = fromNode.judge?.defects?.length ?? 0;
  const dAfter = toNode.judge?.defects?.length ?? 0;

  return {
    fromId: fromNode.id,
    toId: toNode.id,
    statusBefore: fromNode.status,
    statusAfter: toNode.status,
    verdictBefore: fromNode.judge?.verdict ?? null,
    verdictAfter: toNode.judge?.verdict ?? null,
    defectCountBefore: dBefore,
    defectCountAfter: dAfter,
    defectDelta: dAfter - dBefore,
    metrics,
    clipsBefore: (fromNode.audio_decks ?? []).flatMap((d) => d.clips),
    clipsAfter: (toNode.audio_decks ?? []).flatMap((d) => d.clips),
  };
}

function statusBadgeTone(status: IterationStatus): string {
  switch (status) {
    case 'passed':
    case 'converged':
    case 'owner_pinned':
      return 'lj-iter-pill--good';
    case 'blocked':
      return 'lj-iter-pill--bad';
    case 'superseded':
      return 'lj-iter-pill--muted';
    default:
      return 'lj-iter-pill--warn';
  }
}

export function renderIterationDagHtml(records: IterationRecord[], chainId?: string): string {
  const layout = layoutIterationDag(records, chainId);
  if (layout.nodes.length === 0) return '';

  const svgPaths = layout.edges
    .map((e) => {
      const mx = Math.round((e.x1 + e.x2) / 2);
      const cls = e.isForkBranch ? 'lj-dag-edge lj-dag-edge--fork' : 'lj-dag-edge';
      return `<path class="${cls}" d="M ${e.x1} ${e.y1} C ${mx} ${e.y1}, ${mx} ${e.y2}, ${e.x2} ${e.y2}" fill="none" />`;
    })
    .join('');

  const svgNodes = layout.nodes
    .map((item) => {
      const n = item.node;
      const verified = Boolean(n.judge?.media_proof?.verified);
      const badge = verified ? 'ears verified' : n.judge?.verdict ?? n.status;
      const forkTag = n.fork_label ? ` [${n.fork_label}]` : '';
      const cls = `lj-dag-node lj-dag-node--${n.status}`;
      return `<g class="${cls}" data-dag-node-id="${escapeHtml(n.id)}" transform="translate(${item.x}, ${item.y})" role="button" tabindex="0" aria-label="${escapeHtml(n.id)}">
        <rect width="${NODE_W}" height="${NODE_H}" rx="10" ry="10"></rect>
        <text x="12" y="23" class="lj-dag-node-title">${escapeHtml(n.id + forkTag)}</text>
        <text x="12" y="42" class="lj-dag-node-meta">${escapeHtml(n.status)} · ${escapeHtml(badge)}</text>
        <text x="12" y="60" class="lj-dag-node-sub">${escapeHtml((n.judge?.defects?.length ?? 0) + ' defect(s)')}</text>
      </g>`;
    })
    .join('');

  const cardsHtml = layout.nodes
    .map((item) => {
      const n = item.node;
      const mp = n.judge?.media_proof;
      const obs = (n.judge?.literal_observations ?? [])
        .map((o) => `<li><strong>${escapeHtml(o.anchor)}</strong>: ${escapeHtml(o.note)}</li>`)
        .join('');
      const defs = (n.judge?.defects ?? [])
        .map((d) => `<li><span class="lj-iter-sev">${escapeHtml(d.severity)}</span> <strong>${escapeHtml(d.anchor)}</strong>: ${escapeHtml(d.description)}</li>`)
        .join('');
      const decks = (n.audio_decks ?? [])
        .map((deck) => {
          const firstSrc = safeLocalUrl(deck.clips[0]?.src);
          const btns = deck.clips
            .map(
              (c, i) =>
                `<button type="button" class="lj-audio-clip" data-ab-clip="${escapeHtml(c.id)}" data-ab-label="${escapeHtml(c.label)}" data-ab-src="${escapeHtml(safeLocalUrl(c.src))}" data-ab-gain-mode="${escapeHtml(c.gain_mode || 'raw-dynamics')}" aria-pressed="${i === 0 ? 'true' : 'false'}"><span class="lj-audio-key">${i + 1}</span><span class="lj-audio-clip-label">${escapeHtml(c.label)}</span></button>`
            )
            .join('');
          return `<div class="lj-audio-ab" data-audio-ab data-audio-playing="false" aria-label="${escapeHtml(deck.title)}"><div class="lj-audio-head"><h5>${escapeHtml(deck.title)}</h5></div><div class="lj-audio-transport" role="group" aria-label="Shared transport"><button type="button" class="lj-audio-btn lj-audio-play" data-ab-play aria-pressed="false" aria-label="Play audio"><span data-ab-play-label>Play</span></button><input type="range" class="lj-audio-scrub" data-ab-scrub min="0" max="1" step="0.01" value="0" aria-label="Playhead position"><span class="lj-audio-time tabular mono" data-ab-time>0:00 / 0:00</span></div><div class="lj-audio-clips">${btns}</div><audio data-ab-audio preload="metadata" src="${escapeHtml(firstSrc)}"></audio></div>`;
        })
        .join('');

      return `<article class="lj-iter-card" id="iter-${escapeHtml(n.id)}" data-iter-card="${escapeHtml(n.id)}">
        <header class="lj-iter-card-head">
          <div>
            <h4>${escapeHtml(n.id)}${n.fork_label ? ` <span class="lj-iter-fork-tag">${escapeHtml(n.fork_label)}</span>` : ''}</h4>
            <p class="lj-iter-summary">${escapeHtml(n.summary)}</p>
          </div>
          <div class="lj-iter-badges">
            <span class="lj-iter-pill ${statusBadgeTone(n.status)}">${escapeHtml(n.status)}</span>
            ${mp?.verified ? '<span class="lj-iter-pill lj-iter-pill--good">ears verified</span>' : ''}
            ${n.preflight?.overall ? `<span class="lj-iter-pill">${escapeHtml('preflight: ' + n.preflight.overall)}</span>` : ''}
          </div>
        </header>
        ${n.hypothesis ? `<p class="lj-iter-hyp"><strong>Hypothesis:</strong> ${escapeHtml(n.hypothesis)}</p>` : ''}
        ${obs ? `<div class="lj-iter-section"><h5>Model-ears observations</h5><ul>${obs}</ul></div>` : ''}
        ${defs ? `<div class="lj-iter-section"><h5>Defects</h5><ul>${defs}</ul></div>` : ''}
        ${n.judge?.next_hypothesis ? `<p class="lj-iter-next"><strong>Next hypothesis:</strong> ${escapeHtml(n.judge.next_hypothesis)}</p>` : ''}
        ${decks ? `<div class="lj-iter-decks">${decks}</div>` : ''}
      </article>`;
    })
    .join('');

  return `<section class="lj-iter-dag" data-iter-dag="${escapeHtml(layout.chainId)}" aria-label="Iteration lineage for ${escapeHtml(layout.chainId)}">
    <div class="lj-iter-dag-head">
      <h3>Chain: ${escapeHtml(layout.chainId)}</h3>
      <span class="lj-iter-dag-meta">${layout.nodes.length} iteration(s) · ${layout.forkPoints.length} fork point(s)</span>
    </div>
    <div class="lj-dag-canvas-wrap">
      <svg class="lj-dag-svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" role="img" aria-label="Iteration DAG">
        ${svgPaths}
        ${svgNodes}
      </svg>
    </div>
    <div class="lj-iter-cards">${cardsHtml}</div>
  </section>`;
}
