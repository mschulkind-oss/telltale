import fs from 'node:fs';
import path from 'node:path';

export const ASSET_SCHEMA = 'lab-journal.asset/v1' as const;
export const ASSET_INDEX_SCHEMA = 'lab-journal.asset-index/v1' as const;
export const SUMMARY_MAX_CHARS = 220;
export const HEALTH_VALUES = ['ok', 'warning', 'failed', 'stale', 'blocked'] as const;
export const DEFAULT_FINISHED_STAGES = [
  'rendered',
  'judged',
  'published',
  'printed',
  'fit_verified',
  'bench_verified',
] as const;

export type AssetHealth = (typeof HEALTH_VALUES)[number];

const HEALTH_SET: ReadonlySet<string> = new Set(HEALTH_VALUES);
const SLUG_RE = /^[a-z0-9][a-z0-9._-]*$/;

export interface AssetVisualSlot {
  path: string;
  label: string;
  compare_with?: string;
  [key: string]: unknown;
}

export interface AssetDeliverable {
  path: string;
  label: string;
  kind?: string;
  [key: string]: unknown;
}

export interface AssetChecks {
  errors: number;
  warnings: number;
  report_path?: string;
  [key: string]: unknown;
}

export interface AssetRecord {
  schema: typeof ASSET_SCHEMA;
  id: string;
  stream: string;
  stage: string;
  health: AssetHealth;
  summary: string;
  updated_at: string;
  next?: string;
  version?: string;
  visuals?: Record<string, AssetVisualSlot>;
  deliverables?: Record<string, AssetDeliverable>;
  checks?: AssetChecks;
  tags?: string[];
  [key: string]: unknown;
}

export interface AssetErrorEntry {
  kind: 'parse_error' | 'validation_error' | 'duplicate_id';
  file: string;
  id?: string;
  message: string;
}

export interface AssetIndexEntry {
  id: string;
  file: string;
  stream: string;
  stage: string;
  stage_bucket: string;
  health: AssetHealth;
  summary: string;
  updated_at: string;
  next?: string;
  version?: string;
  visuals?: Record<string, AssetVisualSlot>;
  deliverables?: Record<string, AssetDeliverable>;
  checks?: AssetChecks;
  tags?: string[];
  error?: string;
}

export interface AssetIndex {
  schema: typeof ASSET_INDEX_SCHEMA;
  generated_at: string;
  count: number;
  max_mtime_ms: number;
  failure_count: number;
  newest_finished_at: string | null;
  stream_counts: Record<string, number>;
  stage_counts: Record<string, number>;
  health_counts: Record<AssetHealth, number>;
  items: AssetIndexEntry[];
  errors: AssetErrorEntry[];
}

export interface FeedItem {
  id: string;
  stream: string;
  stage: string;
  health: 'ok' | 'warning';
  summary: string;
  updated_at: string;
  primary_visual: AssetVisualSlot & { slot: string };
  visual_count: number;
  entry: AssetIndexEntry;
}

export interface FeedViewModel {
  items: FeedItem[];
  failureCount: number;
  errorCount: number;
  totalAssets: number;
}

export interface SteeringStageBucket {
  stage: string;
  count: number;
  healthCounts: Record<AssetHealth, number>;
  items: AssetIndexEntry[];
}

export interface SteeringStreamGroup {
  stream: string;
  count: number;
  attentionCount: number;
  healthCounts: Record<AssetHealth, number>;
  stages: SteeringStageBucket[];
}

export interface SteeringViewModel {
  streams: SteeringStreamGroup[];
  attentionItems: AssetIndexEntry[];
  healthCounts: Record<AssetHealth, number>;
  errors: AssetErrorEntry[];
  totalAssets: number;
}

export interface ContextCardModel {
  id: string;
  stream: string;
  stage: string;
  stage_bucket: string;
  health: AssetHealth;
  summary: string;
  updated_at: string;
  next?: string;
  version?: string;
  visuals: Array<{ slot: string; path: string; label: string; compare_with?: string }>;
  deliverables: Array<{ key: string; path: string; label: string; kind?: string }>;
  checks?: AssetChecks;
  tags: string[];
  error?: string;
}

function emptyHealthCounts(): Record<AssetHealth, number> {
  return { ok: 0, warning: 0, failed: 0, stale: 0, blocked: 0 };
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function isValidRfc3339(v: string): boolean {
  return !Number.isNaN(Date.parse(v));
}

export function validateAsset(raw: unknown, fileHint = '<memory>'): AssetRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Invalid asset record in ${fileHint}: expected object`);
  }
  const r = raw as Record<string, unknown>;
  if (r.schema !== ASSET_SCHEMA) {
    throw new Error(
      `Invalid asset schema in ${fileHint}: expected ${ASSET_SCHEMA}, got ${String(r.schema)}`
    );
  }
  if (!isNonEmptyString(r.id) || !SLUG_RE.test(r.id)) {
    throw new Error(`Invalid asset id in ${fileHint}: expected kebab-case slug, got ${String(r.id)}`);
  }
  if (!isNonEmptyString(r.stream)) {
    throw new Error(`Invalid asset stream in ${fileHint}`);
  }
  if (!isNonEmptyString(r.stage)) {
    throw new Error(`Invalid asset stage in ${fileHint}`);
  }
  if (typeof r.health !== 'string' || !HEALTH_SET.has(r.health)) {
    throw new Error(
      `Invalid asset health in ${fileHint}: expected one of ${HEALTH_VALUES.join('|')}, got ${String(r.health)}`
    );
  }
  if (!isNonEmptyString(r.summary)) {
    throw new Error(`Invalid asset summary in ${fileHint}`);
  }
  if (r.summary.length > SUMMARY_MAX_CHARS) {
    throw new Error(
      `Invalid asset summary in ${fileHint}: length ${r.summary.length} exceeds ${SUMMARY_MAX_CHARS} chars`
    );
  }
  if (!isNonEmptyString(r.updated_at) || !isValidRfc3339(r.updated_at)) {
    throw new Error(`Invalid asset updated_at in ${fileHint}: expected RFC3339 timestamp`);
  }
  if (r.visuals !== undefined) {
    if (!r.visuals || typeof r.visuals !== 'object' || Array.isArray(r.visuals)) {
      throw new Error(`Invalid asset visuals in ${fileHint}: expected object`);
    }
    for (const [slot, val] of Object.entries(r.visuals as Record<string, unknown>)) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) {
        throw new Error(`Invalid asset visual slot "${slot}" in ${fileHint}: expected object`);
      }
      const vobj = val as Record<string, unknown>;
      if (!isNonEmptyString(vobj.path) || !isNonEmptyString(vobj.label)) {
        throw new Error(`Invalid asset visual slot "${slot}" in ${fileHint}: path and label are required`);
      }
    }
  }
  if (r.deliverables !== undefined) {
    if (!r.deliverables || typeof r.deliverables !== 'object' || Array.isArray(r.deliverables)) {
      throw new Error(`Invalid asset deliverables in ${fileHint}: expected object`);
    }
    for (const [key, val] of Object.entries(r.deliverables as Record<string, unknown>)) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) {
        throw new Error(`Invalid asset deliverable "${key}" in ${fileHint}: expected object`);
      }
      const dobj = val as Record<string, unknown>;
      if (!isNonEmptyString(dobj.path) || !isNonEmptyString(dobj.label)) {
        throw new Error(`Invalid asset deliverable "${key}" in ${fileHint}: path and label are required`);
      }
    }
  }
  if (r.checks !== undefined) {
    if (!r.checks || typeof r.checks !== 'object' || Array.isArray(r.checks)) {
      throw new Error(`Invalid asset checks in ${fileHint}: expected object`);
    }
    const c = r.checks as Record<string, unknown>;
    if (typeof c.errors !== 'number' || c.errors < 0 || !Number.isInteger(c.errors)) {
      throw new Error(`Invalid asset checks.errors in ${fileHint}: expected non-negative integer`);
    }
    if (typeof c.warnings !== 'number' || c.warnings < 0 || !Number.isInteger(c.warnings)) {
      throw new Error(`Invalid asset checks.warnings in ${fileHint}: expected non-negative integer`);
    }
  }
  if (r.tags !== undefined && (!Array.isArray(r.tags) || r.tags.some((t) => typeof t !== 'string'))) {
    throw new Error(`Invalid asset tags in ${fileHint}: expected string[]`);
  }
  return r as unknown as AssetRecord;
}

export interface BuildIndexOptions {
  knownStages?: readonly string[];
  generatedAt?: string;
  maxMtimeMs?: number;
  writeCache?: boolean;
  finishedStages?: readonly string[];
}

export function buildAssetIndexFromRecords(
  inputs: Array<{ file: string; record: AssetRecord }>,
  errorsInput: AssetErrorEntry[] = [],
  options: BuildIndexOptions = {}
): AssetIndex {
  const knownStages = options.knownStages ? new Set(options.knownStages) : null;
  const finishedStages = new Set(options.finishedStages ?? DEFAULT_FINISHED_STAGES);
  const errors: AssetErrorEntry[] = [...errorsInput];

  // Detect duplicate IDs across files and flag ALL conflicting records as failed.
  const idCounts = new Map<string, string[]>();
  for (const { file, record } of inputs) {
    const list = idCounts.get(record.id);
    if (list) list.push(file);
    else idCounts.set(record.id, [file]);
  }
  const duplicateIds = new Set<string>();
  for (const [id, files] of idCounts) {
    if (files.length > 1) {
      duplicateIds.add(id);
      for (const file of files) {
        errors.push({
          kind: 'duplicate_id',
          id,
          file,
          message: `Duplicate asset id "${id}" appears in ${files.length} files: ${files.join(', ')}`,
        });
      }
    }
  }

  const items: AssetIndexEntry[] = [];
  for (const { file, record } of inputs) {
    const isDup = duplicateIds.has(record.id);
    const unknownStage = knownStages !== null && !knownStages.has(record.stage);
    let health: AssetHealth = record.health;
    let stageBucket = record.stage;
    let errorMsg: string | undefined;

    if (isDup) {
      health = 'failed';
      errorMsg = `Duplicate id "${record.id}"`;
    } else if (unknownStage) {
      stageBucket = 'unknown';
      if (health === 'ok') health = 'warning';
      errorMsg = `Unknown stage "${record.stage}"`;
    }

    const entry: AssetIndexEntry = {
      id: record.id,
      file,
      stream: record.stream,
      stage: record.stage,
      stage_bucket: stageBucket,
      health,
      summary: record.summary,
      updated_at: record.updated_at,
    };
    if (record.next !== undefined) entry.next = record.next;
    if (record.version !== undefined) entry.version = record.version;
    if (record.visuals !== undefined) entry.visuals = record.visuals;
    if (record.deliverables !== undefined) entry.deliverables = record.deliverables;
    if (record.checks !== undefined) entry.checks = record.checks;
    if (record.tags !== undefined) entry.tags = record.tags;
    if (errorMsg !== undefined) entry.error = errorMsg;
    items.push(entry);
  }

  // Surface parse/validation errors as explicit failed rows in Steering mode.
  for (const err of errorsInput) {
    const safeId = `error-${err.file.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'unknown'}`;
    items.push({
      id: safeId,
      file: err.file,
      stream: '_errors',
      stage: 'invalid',
      stage_bucket: 'unknown',
      health: 'failed',
      summary: err.message.slice(0, SUMMARY_MAX_CHARS),
      updated_at: options.generatedAt ?? new Date(0).toISOString(),
      error: err.message,
    });
  }

  // Deterministic ordering: newest updated_at first, then id, then file.
  items.sort((a, b) => {
    const td = b.updated_at.localeCompare(a.updated_at);
    if (td !== 0) return td;
    const idd = a.id.localeCompare(b.id);
    if (idd !== 0) return idd;
    return a.file.localeCompare(b.file);
  });

  const streamCounts: Record<string, number> = {};
  const stageCounts: Record<string, number> = {};
  const healthCounts = emptyHealthCounts();
  let newestFinished: string | null = null;
  let failureCount = 0;

  for (const it of items) {
    streamCounts[it.stream] = (streamCounts[it.stream] ?? 0) + 1;
    stageCounts[it.stage_bucket] = (stageCounts[it.stage_bucket] ?? 0) + 1;
    healthCounts[it.health] = (healthCounts[it.health] ?? 0) + 1;
    if (it.health === 'failed') failureCount += 1;
    if (
      finishedStages.has(it.stage) &&
      (it.health === 'ok' || it.health === 'warning') &&
      it.visuals &&
      Object.keys(it.visuals).length > 0
    ) {
      if (newestFinished === null || it.updated_at > newestFinished) {
        newestFinished = it.updated_at;
      }
    }
  }

  return {
    schema: ASSET_INDEX_SCHEMA,
    generated_at: options.generatedAt ?? new Date().toISOString(),
    count: items.length,
    max_mtime_ms: options.maxMtimeMs ?? 0,
    failure_count: failureCount,
    newest_finished_at: newestFinished,
    stream_counts: streamCounts,
    stage_counts: stageCounts,
    health_counts: healthCounts,
    items,
    errors,
  };
}

function collectJsonFiles(rootDir: string, curDir: string, out: Array<{ rel: string; abs: string }>): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(curDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (ent.name.startsWith('.') || ent.name.includes('.tmp')) continue;
    const abs = path.join(curDir, ent.name);
    if (ent.isDirectory()) {
      collectJsonFiles(rootDir, abs, out);
    } else if (ent.isFile() && ent.name.endsWith('.json')) {
      const rel = path.relative(rootDir, abs).replace(/\\/g, '/');
      if (rel === 'index.json') continue;
      out.push({ rel, abs });
    }
  }
}

function writeFileAtomic(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  const tmpPath = path.join(dir, `.${path.basename(targetPath)}.tmp.${process.pid}.${Date.now()}`);
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

export function buildAssetIndex(dir: string, options: BuildIndexOptions = {}): AssetIndex {
  const files: Array<{ rel: string; abs: string }> = [];
  if (fs.existsSync(dir)) {
    collectJsonFiles(dir, dir, files);
  }
  files.sort((a, b) => a.rel.localeCompare(b.rel));

  const validRecords: Array<{ file: string; record: AssetRecord }> = [];
  const errors: AssetErrorEntry[] = [];
  let maxMtimeMs = 0;

  for (const f of files) {
    let rawText: string;
    try {
      const st = fs.statSync(f.abs);
      if (st.mtimeMs > maxMtimeMs) maxMtimeMs = st.mtimeMs;
      rawText = fs.readFileSync(f.abs, 'utf8');
    } catch (err) {
      errors.push({
        kind: 'parse_error',
        file: f.rel,
        message: `Unreadable asset file ${f.rel}: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      errors.push({
        kind: 'parse_error',
        file: f.rel,
        message: `Corrupt JSON in ${f.rel}: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    try {
      const record = validateAsset(parsed, f.rel);
      validRecords.push({ file: f.rel, record });
    } catch (err) {
      errors.push({
        kind: 'validation_error',
        file: f.rel,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const index = buildAssetIndexFromRecords(validRecords, errors, {
    ...options,
    maxMtimeMs: options.maxMtimeMs ?? maxMtimeMs,
  });

  if (options.writeCache !== false && fs.existsSync(dir)) {
    writeFileAtomic(path.join(dir, 'index.json'), JSON.stringify(index));
  }
  return index;
}

export function loadAssetIndex(
  dir: string,
  options: { autoRebuild?: boolean; knownStages?: readonly string[] } = {}
): AssetIndex {
  const indexPath = path.join(dir, 'index.json');
  if (fs.existsSync(indexPath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as AssetIndex;
      if (cached && cached.schema === ASSET_INDEX_SCHEMA && Array.isArray(cached.items)) {
        if (!options.autoRebuild) return cached;
        const files: Array<{ rel: string; abs: string }> = [];
        collectJsonFiles(dir, dir, files);
        let maxMtimeMs = 0;
        for (const f of files) {
          try {
            const st = fs.statSync(f.abs);
            if (st.mtimeMs > maxMtimeMs) maxMtimeMs = st.mtimeMs;
          } catch {
            // Unreadable files are recorded during rebuild just like buildAssetIndex.
          }
        }
        if (
          files.length === cached.count &&
          typeof cached.max_mtime_ms === 'number' &&
          Number.isFinite(cached.max_mtime_ms) &&
          Math.abs(maxMtimeMs - cached.max_mtime_ms) < 0.001
        ) {
          return cached;
        }
      }
    } catch {
      // Fall through to rebuild.
    }
  }
  return buildAssetIndex(dir, { knownStages: options.knownStages, writeCache: true });
}

export function selectFeedView(
  index: AssetIndex,
  options: { finishedStages?: readonly string[]; limit?: number } = {}
): FeedViewModel {
  const finished = new Set(options.finishedStages ?? DEFAULT_FINISHED_STAGES);
  const feedItems: FeedItem[] = [];

  for (const entry of index.items) {
    if (!finished.has(entry.stage)) continue;
    if (entry.health !== 'ok' && entry.health !== 'warning') continue;
    const visuals = entry.visuals;
    if (!visuals) continue;
    const slots = Object.keys(visuals);
    if (slots.length === 0) continue;
    const primarySlot = slots[0];
    const primary = visuals[primarySlot];
    if (!primary || !primary.path) continue;
    feedItems.push({
      id: entry.id,
      stream: entry.stream,
      stage: entry.stage,
      health: entry.health,
      summary: entry.summary,
      updated_at: entry.updated_at,
      primary_visual: { slot: primarySlot, ...primary },
      visual_count: slots.length,
      entry,
    });
  }

  feedItems.sort((a, b) => {
    const td = b.updated_at.localeCompare(a.updated_at);
    return td !== 0 ? td : a.id.localeCompare(b.id);
  });

  const limited =
    typeof options.limit === 'number' && options.limit >= 0
      ? feedItems.slice(0, options.limit)
      : feedItems;

  return {
    items: limited,
    failureCount: index.failure_count,
    errorCount: index.errors.length,
    totalAssets: index.count,
  };
}

export function selectSteeringView(
  index: AssetIndex,
  options: { stageOrder?: readonly string[] } = {}
): SteeringViewModel {
  const stageRank = new Map<string, number>();
  if (options.stageOrder) {
    options.stageOrder.forEach((s, i) => stageRank.set(s, i));
  }

  const streamMap = new Map<string, Map<string, AssetIndexEntry[]>>();
  const attentionItems: AssetIndexEntry[] = [];
  const healthCounts = emptyHealthCounts();

  for (const entry of index.items) {
    healthCounts[entry.health] = (healthCounts[entry.health] ?? 0) + 1;
    if (entry.health !== 'ok') attentionItems.push(entry);
    let stageMap = streamMap.get(entry.stream);
    if (!stageMap) {
      stageMap = new Map<string, AssetIndexEntry[]>();
      streamMap.set(entry.stream, stageMap);
    }
    const list = stageMap.get(entry.stage_bucket);
    if (list) list.push(entry);
    else stageMap.set(entry.stage_bucket, [entry]);
  }

  const streams: SteeringStreamGroup[] = [];
  for (const [stream, stageMap] of [...streamMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const sHealth = emptyHealthCounts();
    let count = 0;
    let attentionCount = 0;
    const stages: SteeringStageBucket[] = [];

    const sortedStageNames = [...stageMap.keys()].sort((a, b) => {
      const ra = stageRank.has(a) ? stageRank.get(a)! : 999;
      const rb = stageRank.has(b) ? stageRank.get(b)! : 999;
      return ra !== rb ? ra - rb : a.localeCompare(b);
    });

    for (const stageName of sortedStageNames) {
      const list = stageMap.get(stageName)!;
      const bHealth = emptyHealthCounts();
      for (const it of list) {
        bHealth[it.health] = (bHealth[it.health] ?? 0) + 1;
        sHealth[it.health] = (sHealth[it.health] ?? 0) + 1;
        count += 1;
        if (it.health !== 'ok') attentionCount += 1;
      }
      stages.push({
        stage: stageName,
        count: list.length,
        healthCounts: bHealth,
        items: list,
      });
    }

    streams.push({
      stream,
      count,
      attentionCount,
      healthCounts: sHealth,
      stages,
    });
  }

  // Sort attention items by severity: failed -> blocked -> stale -> warning, then newest first.
  const severity: Record<AssetHealth, number> = {
    failed: 0,
    blocked: 1,
    stale: 2,
    warning: 3,
    ok: 4,
  };
  attentionItems.sort((a, b) => {
    const sd = severity[a.health] - severity[b.health];
    if (sd !== 0) return sd;
    const td = b.updated_at.localeCompare(a.updated_at);
    return td !== 0 ? td : a.id.localeCompare(b.id);
  });

  return {
    streams,
    attentionItems,
    healthCounts,
    errors: index.errors,
    totalAssets: index.count,
  };
}

export function toContextCard(entry: AssetIndexEntry | AssetRecord): ContextCardModel {
  const visuals = Object.entries(entry.visuals ?? {}).map(([slot, v]) => ({
    slot,
    path: v.path,
    label: v.label,
    ...(v.compare_with ? { compare_with: v.compare_with } : {}),
  }));
  const deliverables = Object.entries(entry.deliverables ?? {}).map(([key, d]) => ({
    key,
    path: d.path,
    label: d.label,
    ...(d.kind ? { kind: d.kind } : {}),
  }));
  return {
    id: entry.id,
    stream: entry.stream,
    stage: entry.stage,
    stage_bucket: 'stage_bucket' in entry ? entry.stage_bucket : entry.stage,
    health: entry.health,
    summary: entry.summary,
    updated_at: entry.updated_at,
    ...(entry.next ? { next: entry.next } : {}),
    ...(entry.version ? { version: entry.version } : {}),
    visuals,
    deliverables,
    ...(entry.checks ? { checks: entry.checks } : {}),
    tags: entry.tags ?? [],
    ...('error' in entry && entry.error ? { error: entry.error } : {}),
  };
}
