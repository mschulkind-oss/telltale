/**
 * Isomorphic helpers for visual-first live image walls / media feeds.
 *
 * Zero Node-only imports so this module can be shared safely between
 * server-side Astro frontmatter / API routes and browser client scripts.
 */

export const DEFAULT_FEED_IMAGE_EXTS: ReadonlySet<string> = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
]);

export const DEFAULT_FEED_MIN_BYTES = 5 * 1024; // 5 KB
export const DEFAULT_FEED_LIMIT = 500;
export const MAX_FEED_LIMIT = 2000;

export const DEFAULT_SKIP_FEED_DIRS: ReadonlySet<string> = new Set([
  'frames',
  '_thumbs',
  '_panels',
  'micro-thumbs',
  'photo-thumbs',
  'ref_crops',
  'refs',
  '_refs',
  'thumbs',
  'textures',
  'viewer',
  'node_modules',
  '__pycache__',
]);

const DEFAULT_UPPERCASE_WORDS: ReadonlySet<string> = new Set([
  '3d',
  '2d',
  'ai',
  'ao',
  'api',
  'bbox',
  'cad',
  'cpu',
  'cv',
  'e2e',
  'glb',
  'gpu',
  'hdr',
  'hdri',
  'hip',
  'ik',
  'kpi',
  'l1',
  'l2',
  'mep',
  'ne',
  'nw',
  'pbr',
  'rgb',
  'se',
  'spf',
  'sse',
  'sw',
  'ui',
  'usd',
  'uv',
  'ux',
  'vlm',
  'wip',
  'xray',
]);

export interface FeedStreamMeta {
  id: string;
  label: string;
  shortLabel?: string;
  accent?: string;
}

export interface FeedItem {
  /** Canonical POSIX relative path under the media root (e.g. `dir/plate.png`). */
  id: string;
  /** Public URL served by the portal (e.g. `/renders/dir/plate.png`). */
  src: string;
  /** Last modified timestamp in epoch milliseconds. */
  mtimeMs: number;
  /** File size in bytes. */
  sizeBytes: number;
  /** Stream or category identifier. */
  stream: string;
  /** Humanized display title for the media plate. */
  label: string;
  /** Relative directory under the media root (`""` for root-level files). */
  sourceDir: string;
  /** Extensionless canonical URL to the owning HTML report, if matched. */
  reportUrl: string | null;
  /** Human-readable title of the owning report, if matched. */
  reportTitle: string | null;
}

export interface FeedScanResult {
  generatedAt: string;
  live: boolean;
  total: number;
  totalIndexed: number;
  items: FeedItem[];
}

export interface FeedDiffResult {
  /** Brand-new items not previously present, sorted newest-first. */
  brandNew: FeedItem[];
  /** Existing items whose `mtimeMs` increased (candidates for atomic swap). */
  updated: FeedItem[];
}

export function shouldSkipFeedDirName(
  name: string,
  skipDirs: ReadonlySet<string> = DEFAULT_SKIP_FEED_DIRS
): boolean {
  if (!name) return true;
  if (name.startsWith('.') || name.startsWith('_')) return true;
  const lower = name.toLowerCase();
  if (skipDirs.has(lower)) return true;
  if (
    lower.startsWith('frames-') ||
    lower.endsWith('-frames') ||
    lower.startsWith('frames_') ||
    lower.endsWith('_frames')
  ) {
    return true;
  }
  return false;
}

export function shouldSkipFeedFileName(
  name: string,
  imageExts: ReadonlySet<string> = DEFAULT_FEED_IMAGE_EXTS
): boolean {
  if (!name) return true;
  if (name.startsWith('.') || name.startsWith('_')) return true;
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return true;
  const ext = name.slice(dot).toLowerCase();
  return !imageExts.has(ext);
}

export function shouldSkipFeedRelPath(
  relPath: string,
  options: {
    skipDirs?: ReadonlySet<string>;
    imageExts?: ReadonlySet<string>;
  } = {}
): boolean {
  if (!relPath) return true;
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized) return true;
  const parts = normalized.split('/');
  for (let i = 0; i < parts.length - 1; i++) {
    if (shouldSkipFeedDirName(parts[i], options.skipDirs)) return true;
  }
  const base = parts[parts.length - 1] ?? '';
  return shouldSkipFeedFileName(base, options.imageExts);
}

function formatLabelWord(
  word: string,
  extraUppercaseWords?: ReadonlySet<string>
): string {
  const lower = word.toLowerCase();
  if (DEFAULT_UPPERCASE_WORDS.has(lower) || extraUppercaseWords?.has(lower)) {
    return lower === 'xray' ? 'X-Ray' : lower.toUpperCase();
  }
  // Keep round/target codes uppercase: r0..r99, t01..t99
  if (/^[rt]\d+[a-z]?$/i.test(word)) {
    return word.toUpperCase();
  }
  // Keep version tokens clean: v1, v2, v3.1
  if (/^v\d+(?:\.\d+)?$/i.test(word)) {
    return lower;
  }
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Convert a media filename or relative path into a clean human-readable plate title.
 * Example: `01_colored_region_map_before_after.png` -> `Colored Region Map Before After`
 */
export function humanizePlateLabel(
  filePath: string,
  extraUppercaseWords?: ReadonlySet<string>
): string {
  const normalized = filePath.replace(/\\/g, '/');
  const slashIdx = normalized.lastIndexOf('/');
  const fileName = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
  const base = fileName.replace(/\.[^.]+$/, '');
  if (!base) return 'Image';

  const withoutOrderPrefix = base.replace(/^(?:\d{2,}[a-z]|\d+)[_-]+(?=[a-z])/i, '');
  const cleaned = withoutOrderPrefix
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || base;
  }

  return cleaned
    .split(' ')
    .filter(Boolean)
    .map((word) => formatLabelWord(word, extraUppercaseWords))
    .join(' ');
}

export function encodeFeedSrc(relPath: string, urlPrefix = '/renders'): string {
  const cleanPrefix = urlPrefix.replace(/\/+$/, '');
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const encoded = cleanRel
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `${cleanPrefix}/${encoded}`;
}

export function normalizeFeedLimit(raw: number | string | null | undefined): number {
  if (raw === null || raw === undefined || raw === '') return DEFAULT_FEED_LIMIT;
  const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw), 10);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_FEED_LIMIT;
  return Math.max(1, Math.min(MAX_FEED_LIMIT, Math.floor(n)));
}

export function normalizeFeedSince(raw: number | string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.floor(n);
}

/**
 * Sort feed items newest-first, breaking ties deterministically by canonical `id`.
 */
export function sortFeedItems<T extends Pick<FeedItem, 'id' | 'mtimeMs'>>(
  items: readonly T[]
): T[] {
  return [...items].sort((a, b) => b.mtimeMs - a.mtimeMs || a.id.localeCompare(b.id));
}

export function sliceFeedItems(
  allItems: readonly FeedItem[],
  options: { limit?: number | string | null; since?: number | string | null } = {},
  live = true
): FeedScanResult {
  const limit = normalizeFeedLimit(options.limit);
  const since = normalizeFeedSince(options.since);

  const filtered = since !== null ? allItems.filter((item) => item.mtimeMs > since) : allItems;
  const items = filtered.slice(0, limit);

  return {
    generatedAt: new Date().toISOString(),
    live,
    total: filtered.length,
    totalIndexed: allItems.length,
    items,
  };
}

/**
 * Diff an incoming snapshot against the currently indexed map so the UI can:
 * - prepend `brandNew` tiles at the top with zero grid teardown, and
 * - atomically swap `updated` images in place via offscreen `new Image()` preloading.
 */
export function diffFeedSnapshot(
  currentById: ReadonlyMap<string, FeedItem>,
  incomingItems: readonly FeedItem[]
): FeedDiffResult {
  const brandNew: FeedItem[] = [];
  const updated: FeedItem[] = [];

  for (const incoming of incomingItems) {
    const existing = currentById.get(incoming.id);
    if (!existing) {
      brandNew.push(incoming);
    } else if (incoming.mtimeMs > existing.mtimeMs) {
      updated.push(incoming);
    }
  }

  return {
    brandNew: sortFeedItems(brandNew),
    updated: sortFeedItems(updated),
  };
}

/**
 * Determine whether a feed item is unseen given a `seenMap` of `id -> seenAtMs`.
 * If the file is overwritten after the user saw it (beyond `graceMs`), it surfaces as unseen again.
 */
export function isFeedItemUnseen(
  item: Pick<FeedItem, 'id' | 'mtimeMs'>,
  seenMap: Readonly<Record<string, number>>,
  graceMs = 1000
): boolean {
  const seenAt = seenMap[item.id];
  if (!seenAt) return true;
  return item.mtimeMs > seenAt + graceMs;
}

/**
 * Step a canonical-ID anchored lightbox forward or backward (`delta = ±1`).
 *
 * Even if live SSE arrivals prepend items at the top of the grid or the current
 * item leaves `filteredIds` (e.g., it was just marked seen while the Unseen filter
 * is active), navigation resolves deterministically without index drift.
 */
export function stepCanonicalLightboxId(
  activeId: string | null,
  filteredIds: readonly string[],
  orderedIds: readonly string[],
  delta: number
): string | null {
  if (!activeId) return null;
  const navList = filteredIds.length > 0 ? filteredIds : orderedIds;
  if (navList.length === 0) return null;

  const idx = navList.indexOf(activeId);
  if (idx >= 0) {
    const nextIdx = (idx + delta + navList.length) % navList.length;
    return navList[nextIdx] ?? null;
  }

  // Active item was filtered out: find nearest neighbor in orderedIds that remains in navList
  const curOrd = orderedIds.indexOf(activeId);
  let neighborIdx = navList.findIndex((cid) => orderedIds.indexOf(cid) > curOrd);
  if (neighborIdx < 0) {
    neighborIdx = delta > 0 ? 0 : navList.length - 1;
  } else if (delta < 0) {
    neighborIdx = (neighborIdx - 1 + navList.length) % navList.length;
  }
  return navList[neighborIdx] ?? null;
}
