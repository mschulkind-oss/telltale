export type ReadStatus = 'unread' | 'opened' | 'read';

export interface ReadEntry {
  openedAt?: number;
  readAt?: number;
}

export type ReadStateMap = Record<string, ReadEntry>;

export const DEFAULT_READ_STORAGE_KEY = 'lab-journal-viewed-v1';
export const READ_STATE_EVENT = 'lab-journal:read-state-change';

/**
 * Normalize a report or doc URL to its canonical storage key:
 * - Strips origin, query string, and hash
 * - Strips trailing `.html` / `.htm`
 * - Strips trailing slash (except root `/`)
 * - Ensures leading `/`
 */
export function canonicalizeReportUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  let s = raw.trim();
  if (!s) return '';
  try {
    if (/^https?:\/\//i.test(s)) {
      s = new URL(s).pathname;
    }
  } catch {
    // keep raw string
  }
  s = s.split('?')[0].split('#')[0].trim();
  if (!s) return '';
  if (!s.startsWith('/')) s = `/${s}`;
  s = s.replace(/\/{2,}/g, '/');
  s = s.replace(/\.html?$/i, '');
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s;
}

export function parseReadStateRaw(raw: string | null, now = Date.now()): ReadStateMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    const out: ReadStateMap = {};
    if (Array.isArray(parsed)) {
      for (const id of parsed) {
        if (typeof id === 'string' && id) {
          out[id] = { openedAt: now, readAt: now };
        }
      }
      return out;
    }
    if (parsed && typeof parsed === 'object') {
      for (const [key, val] of Object.entries(parsed)) {
        if (!key) continue;
        if (typeof val === 'number' && Number.isFinite(val)) {
          out[key] = { openedAt: val, readAt: val };
        } else if (val === true) {
          out[key] = { openedAt: now, readAt: now };
        } else if (val && typeof val === 'object') {
          const rec = val as Record<string, unknown>;
          const entry: ReadEntry = {};
          if (typeof rec.openedAt === 'number' && Number.isFinite(rec.openedAt)) {
            entry.openedAt = rec.openedAt;
          }
          if (typeof rec.readAt === 'number' && Number.isFinite(rec.readAt)) {
            entry.readAt = rec.readAt;
          }
          if (entry.openedAt || entry.readAt) {
            out[key] = entry;
          }
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadReadState(storageKey = DEFAULT_READ_STORAGE_KEY): ReadStateMap {
  if (typeof window === 'undefined') return {};
  try {
    return parseReadStateRaw(window.localStorage.getItem(storageKey));
  } catch {
    return {};
  }
}

export function saveReadState(map: ReadStateMap, storageKey = DEFAULT_READ_STORAGE_KEY): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent(READ_STATE_EVENT, { detail: { storageKey } }));
  } catch {
    // ignore storage quota or privacy-mode errors
  }
}

export function normalizeKeys(keys: ReadonlyArray<string | null | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    if (!k) continue;
    const trimmed = k.trim();
    if (!trimmed) continue;
    const normalized =
      trimmed.startsWith('/') || trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? canonicalizeReportUrl(trimmed)
        : trimmed;
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

export function getReadStatus(
  map: ReadStateMap,
  keys: ReadonlyArray<string | null | undefined>
): ReadStatus {
  const normalized = normalizeKeys(keys);
  let opened = false;
  for (const key of normalized) {
    const entry = map[key];
    if (!entry) continue;
    if (entry.readAt) return 'read';
    if (entry.openedAt) opened = true;
  }
  return opened ? 'opened' : 'unread';
}

export function markKeysOpened(
  map: ReadStateMap,
  keys: ReadonlyArray<string | null | undefined>,
  now = Date.now()
): boolean {
  const normalized = normalizeKeys(keys);
  let changed = false;
  for (const key of normalized) {
    const existing = map[key];
    if (existing?.openedAt) continue;
    map[key] = { ...existing, openedAt: now };
    changed = true;
  }
  return changed;
}

export function markKeysRead(
  map: ReadStateMap,
  keys: ReadonlyArray<string | null | undefined>,
  read: boolean,
  now = Date.now(),
  preserveOpenedOnUndo = false
): boolean {
  const normalized = normalizeKeys(keys);
  let changed = false;
  for (const key of normalized) {
    const existing = map[key];
    if (read) {
      if (existing?.readAt) continue;
      map[key] = {
        openedAt: existing?.openedAt ?? now,
        readAt: now,
      };
      changed = true;
    } else {
      if (!existing) continue;
      if (preserveOpenedOnUndo && existing.openedAt) {
        if (existing.readAt) {
          map[key] = { openedAt: existing.openedAt };
          changed = true;
        }
      } else {
        delete map[key];
        changed = true;
      }
    }
  }
  return changed;
}

export function readStateTitle(status: ReadStatus): string {
  if (status === 'read') return 'Read — click to mark unread';
  if (status === 'opened') return 'Opened (not yet read) — click to mark as read';
  return 'Unread — click to mark as read';
}
