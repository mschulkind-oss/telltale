import fs from 'node:fs';
import path from 'node:path';

export const VERSION_SCHEMA = 'lab-journal.version/v1' as const;
export const VERSION_INDEX_SCHEMA = 'lab-journal.version-index/v1' as const;

export type VersionStatus = 'locked' | 'active';
export type VersionKind = 'release' | 'snapshot' | 'experiment';

export interface VersionSource {
  commit?: string;
  branch?: string;
  wave?: string;
  label?: string;
  [key: string]: unknown;
}

export interface VersionItem {
  revision?: string;
  filament?: string;
  deliverable?: string;
  notes?: string;
  status?: string;
  category?: string;
  metrics?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface VersionStepObject {
  title: string;
  notes?: string;
  render?: string;
  [key: string]: unknown;
}

export type VersionStep = string | VersionStepObject;

export interface VersionRecord {
  schema: typeof VERSION_SCHEMA;
  id: string;
  status: VersionStatus;
  created_at: string;
  predecessor?: string | null;
  kind?: VersionKind;
  project?: string;
  label?: string;
  title?: string;
  summary?: string;
  source?: VersionSource;
  highlights?: string[];
  commits?: string[];
  reportHref?: string;
  parameters?: Record<string, unknown>;
  items?: Record<string, VersionItem>;
  renders?: Record<string, string>;
  steps?: VersionStep[];
  [key: string]: unknown;
}

export interface VersionIndexEntry {
  id: string;
  file: string;
  status: VersionStatus;
  kind?: VersionKind;
  label?: string;
  title?: string;
  created_at: string;
  predecessor: string | null;
  source?: VersionSource;
  render_slots: string[];
  param_count: number;
  item_count: number;
  commit_count: number;
  changed_from_predecessor: {
    params: number;
    items: number;
    renders: number;
  };
}

export interface VersionIndex {
  schema: typeof VERSION_INDEX_SCHEMA;
  generated_at: string;
  count: number;
  max_mtime_ms: number;
  latest_id: string | null;
  latest_locked_id: string | null;
  order: string[];
  entries: VersionIndexEntry[];
}

export interface ParamChange {
  key: string;
  before: unknown;
  after: unknown;
}

export interface ItemFieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface ItemChange {
  id: string;
  before: VersionItem;
  after: VersionItem;
  fields: ItemFieldChange[];
}

export interface RenderSlotPair {
  slot: string;
  before: string;
  after: string;
  changed: boolean;
}

export interface VersionSpan {
  fromId: string;
  toId: string;
  direction: 'forward' | 'backward' | 'same';
  stepCount: number;
  intermediateIds: string[];
  commits: string[];
  highlights: string[];
}

export interface VersionDiff {
  fromId: string;
  toId: string;
  parameters: {
    added: ParamChange[];
    removed: ParamChange[];
    changed: ParamChange[];
  };
  items: {
    added: Array<{ id: string; after: VersionItem }>;
    removed: Array<{ id: string; before: VersionItem }>;
    changed: ItemChange[];
    unchanged: string[];
  };
  renders: {
    paired: RenderSlotPair[];
    added: Array<{ slot: string; after: string }>;
    removed: Array<{ slot: string; before: string }>;
  };
  span?: VersionSpan;
}

function stableEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!stableEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const ak = Object.keys(ao);
    const bk = Object.keys(bo);
    if (ak.length !== bk.length) return false;
    for (const k of ak) {
      if (!(k in bo) || !stableEqual(ao[k], bo[k])) return false;
    }
    return true;
  }
  return false;
}

export function validateVersion(raw: unknown, fileHint = '<memory>'): VersionRecord {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Invalid version record in ${fileHint}: expected object`);
  }
  const v = raw as Record<string, unknown>;
  if (v.schema !== VERSION_SCHEMA) {
    throw new Error(
      `Invalid version schema in ${fileHint}: expected ${VERSION_SCHEMA}, got ${String(v.schema)}`
    );
  }
  if (typeof v.id !== 'string' || !v.id.trim()) {
    throw new Error(`Invalid version id in ${fileHint}`);
  }
  if (v.status !== 'locked' && v.status !== 'active') {
    throw new Error(`Invalid version status in ${fileHint}: ${String(v.status)}`);
  }
  if (typeof v.created_at !== 'string' || !v.created_at.trim()) {
    throw new Error(`Invalid version created_at in ${fileHint}`);
  }
  return v as unknown as VersionRecord;
}

export function orderVersions(versions: VersionRecord[]): VersionRecord[] {
  const byId = new Map<string, VersionRecord>();
  for (const v of versions) byId.set(v.id, v);

  // Kahn-style topological order along predecessor -> id edges, tie-broken by created_at then id.
  const children = new Map<string, VersionRecord[]>();
  const indegree = new Map<string, number>();

  for (const v of versions) {
    indegree.set(v.id, 0);
  }
  for (const v of versions) {
    const pred = v.predecessor;
    if (pred && byId.has(pred) && pred !== v.id) {
      const list = children.get(pred) ?? [];
      list.push(v);
      children.set(pred, list);
      indegree.set(v.id, (indegree.get(v.id) ?? 0) + 1);
    }
  }

  const cmp = (a: VersionRecord, b: VersionRecord) => {
    const ta = a.created_at.localeCompare(b.created_at);
    return ta !== 0 ? ta : a.id.localeCompare(b.id);
  };

  const ready: VersionRecord[] = [];
  for (const v of versions) {
    if ((indegree.get(v.id) ?? 0) === 0) ready.push(v);
  }
  ready.sort(cmp);

  const ordered: VersionRecord[] = [];
  const seen = new Set<string>();
  while (ready.length > 0) {
    const cur = ready.shift()!;
    if (seen.has(cur.id)) continue;
    seen.add(cur.id);
    ordered.push(cur);
    const nexts = children.get(cur.id);
    if (nexts) {
      let added = false;
      for (const n of nexts) {
        const d = (indegree.get(n.id) ?? 1) - 1;
        indegree.set(n.id, d);
        if (d === 0 && !seen.has(n.id)) {
          ready.push(n);
          added = true;
        }
      }
      if (added) ready.sort(cmp);
    }
  }

  // Append any cyclic stragglers deterministically.
  if (ordered.length < versions.length) {
    const rest = versions.filter((v) => !seen.has(v.id)).sort(cmp);
    ordered.push(...rest);
  }
  return ordered;
}

function listVersionFiles(dir: string): Array<{ file: string; fullPath: string; mtimeMs: number }> {
  if (!fs.existsSync(dir)) return [];
  const out: Array<{ file: string; fullPath: string; mtimeMs: number }> = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json') || name === 'index.json' || name.startsWith('.')) continue;
    const fullPath = path.join(dir, name);
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) continue;
    out.push({ file: name, fullPath, mtimeMs: stat.mtimeMs });
  }
  out.sort((a, b) => a.file.localeCompare(b.file));
  return out;
}

export function loadVersions(dir: string): VersionRecord[] {
  const files = listVersionFiles(dir);
  const records: VersionRecord[] = [];
  for (const entry of files) {
    const raw = JSON.parse(fs.readFileSync(entry.fullPath, 'utf8'));
    records.push(validateVersion(raw, entry.fullPath));
  }
  return orderVersions(records);
}

export function resolveVersionSpan(
  orderedVersions: VersionRecord[],
  fromId: string,
  toId: string
): VersionSpan {
  const fromIdx = orderedVersions.findIndex((v) => v.id === fromId);
  const toIdx = orderedVersions.findIndex((v) => v.id === toId);
  if (fromIdx === -1) throw new Error(`Unknown from version: ${fromId}`);
  if (toIdx === -1) throw new Error(`Unknown to version: ${toId}`);

  if (fromIdx === toIdx) {
    return {
      fromId,
      toId,
      direction: 'same',
      stepCount: 0,
      intermediateIds: [fromId],
      commits: [],
      highlights: [],
    };
  }

  const forward = toIdx > fromIdx;
  const start = forward ? fromIdx : toIdx;
  const end = forward ? toIdx : fromIdx;
  const slice = orderedVersions.slice(start, end + 1);
  const deltaSlice = forward ? slice.slice(1) : slice.slice(0, -1).reverse();

  const commits: string[] = [];
  const seenCommits = new Set<string>();
  const highlights: string[] = [];
  for (const v of deltaSlice) {
    if (v.source?.commit && !seenCommits.has(v.source.commit)) {
      seenCommits.add(v.source.commit);
      commits.push(v.source.commit);
    }
    for (const c of v.commits ?? []) {
      if (!seenCommits.has(c)) {
        seenCommits.add(c);
        commits.push(c);
      }
    }
    for (const h of v.highlights ?? []) {
      highlights.push(`[${v.label ?? v.id}] ${h}`);
    }
  }

  return {
    fromId,
    toId,
    direction: forward ? 'forward' : 'backward',
    stepCount: end - start,
    intermediateIds: (forward ? slice : [...slice].reverse()).map((v) => v.id),
    commits,
    highlights,
  };
}

export function diffVersions(
  from: VersionRecord,
  to: VersionRecord,
  span?: VersionSpan
): VersionDiff {
  const fp = from.parameters ?? {};
  const tp = to.parameters ?? {};
  const paramKeys = new Set([...Object.keys(fp), ...Object.keys(tp)]);
  const addedParams: ParamChange[] = [];
  const removedParams: ParamChange[] = [];
  const changedParams: ParamChange[] = [];
  for (const key of [...paramKeys].sort()) {
    const inF = key in fp;
    const inT = key in tp;
    if (!inF && inT) addedParams.push({ key, before: undefined, after: tp[key] });
    else if (inF && !inT) removedParams.push({ key, before: fp[key], after: undefined });
    else if (!stableEqual(fp[key], tp[key])) {
      changedParams.push({ key, before: fp[key], after: tp[key] });
    }
  }

  const fi = from.items ?? {};
  const ti = to.items ?? {};
  const itemKeys = new Set([...Object.keys(fi), ...Object.keys(ti)]);
  const addedItems: Array<{ id: string; after: VersionItem }> = [];
  const removedItems: Array<{ id: string; before: VersionItem }> = [];
  const changedItems: ItemChange[] = [];
  const unchangedItems: string[] = [];
  for (const id of [...itemKeys].sort()) {
    const inF = id in fi;
    const inT = id in ti;
    if (!inF && inT) {
      addedItems.push({ id, after: ti[id] });
    } else if (inF && !inT) {
      removedItems.push({ id, before: fi[id] });
    } else {
      const a = fi[id];
      const b = ti[id];
      const fields: ItemFieldChange[] = [];
      const fkeys = new Set([...Object.keys(a), ...Object.keys(b)]);
      for (const fk of [...fkeys].sort()) {
        if (!stableEqual(a[fk], b[fk])) {
          fields.push({ field: fk, before: a[fk], after: b[fk] });
        }
      }
      if (fields.length > 0) changedItems.push({ id, before: a, after: b, fields });
      else unchangedItems.push(id);
    }
  }

  const fr = from.renders ?? {};
  const tr = to.renders ?? {};
  const renderKeys = new Set([...Object.keys(fr), ...Object.keys(tr)]);
  const pairedRenders: RenderSlotPair[] = [];
  const addedRenders: Array<{ slot: string; after: string }> = [];
  const removedRenders: Array<{ slot: string; before: string }> = [];
  for (const slot of [...renderKeys].sort()) {
    const inF = slot in fr;
    const inT = slot in tr;
    if (inF && inT) {
      pairedRenders.push({
        slot,
        before: fr[slot],
        after: tr[slot],
        changed: fr[slot] !== tr[slot],
      });
    } else if (!inF && inT) {
      addedRenders.push({ slot, after: tr[slot] });
    } else {
      removedRenders.push({ slot, before: fr[slot] });
    }
  }

  return {
    fromId: from.id,
    toId: to.id,
    parameters: { added: addedParams, removed: removedParams, changed: changedParams },
    items: { added: addedItems, removed: removedItems, changed: changedItems, unchanged: unchangedItems },
    renders: { paired: pairedRenders, added: addedRenders, removed: removedRenders },
    ...(span ? { span } : {}),
  };
}

export function buildVersionIndex(dir: string): VersionIndex {
  fs.mkdirSync(dir, { recursive: true });
  const files = listVersionFiles(dir);
  const fileById = new Map<string, string>();
  const records: VersionRecord[] = [];
  let maxMtimeMs = 0;

  for (const f of files) {
    if (f.mtimeMs > maxMtimeMs) maxMtimeMs = f.mtimeMs;
    const rec = validateVersion(JSON.parse(fs.readFileSync(f.fullPath, 'utf8')), f.fullPath);
    fileById.set(rec.id, f.file);
    records.push(rec);
  }

  const ordered = orderVersions(records);
  const byId = new Map<string, VersionRecord>();
  for (const v of ordered) byId.set(v.id, v);

  let latestLockedId: string | null = null;
  const entries: VersionIndexEntry[] = ordered.map((v) => {
    if (v.status === 'locked') latestLockedId = v.id;
    const pred = v.predecessor && byId.has(v.predecessor) ? byId.get(v.predecessor)! : null;
    const d = pred ? diffVersions(pred, v) : null;
    return {
      id: v.id,
      file: fileById.get(v.id) ?? `${v.id}.json`,
      status: v.status,
      ...(v.kind ? { kind: v.kind } : {}),
      ...(v.label ? { label: v.label } : {}),
      ...(v.title ? { title: v.title } : {}),
      created_at: v.created_at,
      predecessor: v.predecessor ?? null,
      ...(v.source ? { source: v.source } : {}),
      render_slots: Object.keys(v.renders ?? {}).sort(),
      param_count: Object.keys(v.parameters ?? {}).length,
      item_count: Object.keys(v.items ?? {}).length,
      commit_count: (v.commits ?? []).length + (v.source?.commit ? 1 : 0),
      changed_from_predecessor: d
        ? {
            params: d.parameters.added.length + d.parameters.removed.length + d.parameters.changed.length,
            items: d.items.added.length + d.items.removed.length + d.items.changed.length,
            renders:
              d.renders.added.length +
              d.renders.removed.length +
              d.renders.paired.filter((r) => r.changed).length,
          }
        : { params: 0, items: 0, renders: 0 },
    };
  });

  const index: VersionIndex = {
    schema: VERSION_INDEX_SCHEMA,
    generated_at: new Date().toISOString(),
    count: ordered.length,
    max_mtime_ms: maxMtimeMs,
    latest_id: ordered.length > 0 ? ordered[ordered.length - 1].id : null,
    latest_locked_id: latestLockedId,
    order: ordered.map((v) => v.id),
    entries,
  };

  const target = path.join(dir, 'index.json');
  const tmp = path.join(dir, `.index.json.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(index, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, target);
  return index;
}

export function loadVersionIndex(
  dir: string,
  options: { autoRebuild?: boolean } = {}
): VersionIndex {
  const autoRebuild = options.autoRebuild ?? true;
  const indexPath = path.join(dir, 'index.json');
  if (fs.existsSync(indexPath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as VersionIndex;
      if (cached && cached.schema === VERSION_INDEX_SCHEMA) {
        if (!autoRebuild) return cached;
        const files = listVersionFiles(dir);
        let maxMtimeMs = 0;
        for (const f of files) {
          if (f.mtimeMs > maxMtimeMs) maxMtimeMs = f.mtimeMs;
        }
        if (files.length === cached.count && Math.abs(maxMtimeMs - cached.max_mtime_ms) < 0.001) {
          return cached;
        }
      }
    } catch {
      if (!autoRebuild) throw new Error(`Corrupt version index at ${indexPath}`);
    }
  }
  if (!autoRebuild) {
    throw new Error(`Missing version index at ${indexPath}`);
  }
  return buildVersionIndex(dir);
}
