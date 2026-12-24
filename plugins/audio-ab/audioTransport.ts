/**
 * Pure, zero-dependency shared-timeline A/B audio transport state and
 * listening-inbox helpers for lab-journal plugins.
 *
 * Guarantees:
 * - Switching clips preserves the exact playhead position and playing state.
 * - Every clip explicitly discloses its gain semantics (`matched-body`,
 *   `raw-dynamics`, or `custom`).
 * - Live-sync reload/update checks defer while audio is actively playing.
 */

export type GainMode = 'matched-body' | 'raw-dynamics' | 'custom';

export type QueueStatus = 'ready-for-owner' | 'awaiting-feedback' | 'working';

export interface AudioClip {
  id: string;
  label: string;
  src: string;
  gainMode: GainMode;
  gainNote?: string;
  peakDbfs?: number;
  notes?: string;
}

export interface TransportState {
  clips: AudioClip[];
  activeClipId: string;
  playing: boolean;
  currentTime: number;
  duration: number;
  loop: boolean;
}

export interface QueueItem {
  id: string;
  title: string;
  status: QueueStatus | 'answered' | 'archived' | string;
  href?: string;
  nextAction?: string;
}

export interface KeyHandleOptions {
  inEditableTarget?: boolean;
}

export interface KeyHandleResult {
  state: TransportState;
  handled: boolean;
}

const VALID_GAIN_MODES = new Set<GainMode>(['matched-body', 'raw-dynamics', 'custom']);
const OPEN_QUEUE_ORDER: readonly QueueStatus[] = [
  'ready-for-owner',
  'awaiting-feedback',
  'working',
];

function clampTime(timeSec: number, duration: number): number {
  const safe = Number.isFinite(timeSec) ? timeSec : 0;
  if (duration > 0 && Number.isFinite(duration)) {
    return Math.min(Math.max(safe, 0), duration);
  }
  return Math.max(safe, 0);
}

/**
 * Create initial shared-timeline transport state from a non-empty clip list.
 */
export function createTransportState(clips: readonly AudioClip[], duration = 0): TransportState {
  if (!Array.isArray(clips) || clips.length === 0) {
    throw new Error('AudioABPlayer requires at least one clip');
  }
  const seen = new Set<string>();
  const normalized: AudioClip[] = [];
  for (const clip of clips) {
    if (!clip || typeof clip.id !== 'string' || !clip.id.trim()) {
      throw new Error('Audio clip requires a non-empty id');
    }
    if (seen.has(clip.id)) {
      throw new Error(`Duplicate audio clip id: ${clip.id}`);
    }
    if (!VALID_GAIN_MODES.has(clip.gainMode)) {
      throw new Error(`Invalid gainMode for clip ${clip.id}: ${String(clip.gainMode)}`);
    }
    seen.add(clip.id);
    normalized.push({ ...clip });
  }
  return {
    clips: normalized,
    activeClipId: normalized[0].id,
    playing: false,
    currentTime: 0,
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    loop: false,
  };
}

/**
 * Switch the active clip while preserving exact playhead position and playing state.
 * Unknown clip IDs leave state unchanged.
 */
export function switchClip(state: TransportState, clipId: string): TransportState {
  if (clipId === state.activeClipId) return state;
  if (!state.clips.some((c) => c.id === clipId)) return state;
  return {
    ...state,
    activeClipId: clipId,
  };
}

export function togglePlay(state: TransportState): TransportState {
  return { ...state, playing: !state.playing };
}

export function seekTo(state: TransportState, timeSec: number): TransportState {
  const nextTime = clampTime(timeSec, state.duration);
  if (nextTime === state.currentTime) return state;
  return { ...state, currentTime: nextTime };
}

export function seekBy(state: TransportState, deltaSec: number): TransportState {
  return seekTo(state, state.currentTime + deltaSec);
}

export function toggleLoop(state: TransportState): TransportState {
  return { ...state, loop: !state.loop };
}

/**
 * Handle shared-transport keyboard shortcuts:
 * - `Space`: toggle play/pause
 * - `1`..`9`: switch clip by 1-based index
 * - `ArrowLeft` / `ArrowRight`: seek -5s / +5s
 * - `l` / `L`: toggle loop
 *
 * Returns `{ state, handled: false }` when focus is inside an editable target.
 */
export function handleTransportKey(
  state: TransportState,
  key: string,
  opts: KeyHandleOptions = {}
): KeyHandleResult {
  if (opts.inEditableTarget) {
    return { state, handled: false };
  }
  if (key === ' ' || key === 'Space' || key === 'Spacebar') {
    return { state: togglePlay(state), handled: true };
  }
  if (/^[1-9]$/.test(key)) {
    const idx = Number.parseInt(key, 10) - 1;
    const clip = state.clips[idx];
    if (!clip) return { state, handled: false };
    return { state: switchClip(state, clip.id), handled: true };
  }
  if (key === 'ArrowLeft') {
    return { state: seekBy(state, -5), handled: true };
  }
  if (key === 'ArrowRight') {
    return { state: seekBy(state, 5), handled: true };
  }
  if (key === 'l' || key === 'L') {
    return { state: toggleLoop(state), handled: true };
  }
  return { state, handled: false };
}

/**
 * Return true when live-sync should defer reloading so playback is never interrupted.
 */
export function shouldDeferLiveSync(state: TransportState): boolean {
  return state.playing;
}

/**
 * Filter listening queue items to open inbox statuses only and order them:
 * `ready-for-owner` -> `awaiting-feedback` -> `working` (stable within status).
 */
export function sortListeningInbox<T extends QueueItem>(items: readonly T[]): T[] {
  const rank = new Map<string, number>(OPEN_QUEUE_ORDER.map((status, i) => [status, i]));
  return items
    .filter((item) => rank.has(item.status))
    .map((item, idx) => ({ item, idx, order: rank.get(item.status) ?? 99 }))
    .sort((a, b) => a.order - b.order || a.idx - b.idx)
    .map((entry) => entry.item);
}
