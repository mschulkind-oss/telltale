/**
 * Browser-safe thumbnail URL helpers for Lab Journal portals.
 * Zero Node-only imports so both Astro SSR and client `<script>` blocks can import directly.
 */

export const SNAP_WIDTHS = [320, 640, 960, 1280] as const;
export const DEFAULT_THUMB_PREFIXES = ['/renders/', '/assets/'] as const;

const RASTER_EXT_RE = /\.(png|jpe?g|webp)$/i;

/** Snaps an arbitrary requested pixel width to the nearest supported bucket. */
export function snapThumbWidth(
  raw: number | string | null | undefined,
  fallback = 640
): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  let best: number = SNAP_WIDTHS[SNAP_WIDTHS.length - 1];
  let bestDiff = Infinity;
  for (const w of SNAP_WIDTHS) {
    const diff = Math.abs(w - n);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = w;
    }
  }
  return best;
}

/**
 * Rewrites local raster image paths matching `prefixes` to `/api/thumb?path=...&w=...&v=...`.
 * Leaves external URLs, already-rewritten `/api/thumb` URLs, and non-raster assets untouched.
 */
export function toThumbUrl(
  src: string,
  width = 640,
  version?: number | string,
  prefixes: readonly string[] = DEFAULT_THUMB_PREFIXES
): string {
  if (!src || typeof src !== 'string') return '';
  if (src.startsWith('/api/thumb')) return src;
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) return src;

  const qIdx = src.indexOf('?');
  const hashIdx = src.indexOf('#');
  const cutIdx =
    qIdx >= 0 && hashIdx >= 0 ? Math.min(qIdx, hashIdx) : qIdx >= 0 ? qIdx : hashIdx;
  const cleanPath = cutIdx >= 0 ? src.slice(0, cutIdx) : src;

  const matchesPrefix = prefixes.some((prefix) => cleanPath.startsWith(prefix));
  if (!matchesPrefix) {
    return src;
  }
  if (!RASTER_EXT_RE.test(cleanPath)) {
    return src;
  }

  let ver: string | undefined =
    version !== undefined && version !== null && version !== ''
      ? String(version)
      : undefined;

  if (ver === undefined && qIdx >= 0) {
    const queryStr = hashIdx > qIdx ? src.slice(qIdx + 1, hashIdx) : src.slice(qIdx + 1);
    const params = new URLSearchParams(queryStr);
    const existingV = params.get('v');
    if (existingV) ver = existingV;
  }

  const snapped = snapThumbWidth(width, 640);
  const base = `/api/thumb?path=${encodeURIComponent(cleanPath)}&w=${snapped}`;
  return ver ? `${base}&v=${encodeURIComponent(ver)}` : base;
}
