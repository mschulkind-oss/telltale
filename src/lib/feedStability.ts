/**
 * Pure, browser-safe anti-jank primitives for `/feed`:
 * - Diffing live snapshots without tearing down or recreating existing tiles
 * - Strict DOM node & `<img>` reuse across live prepends and filter toggles
 * - Atomic offscreen `new Image()` + `decode()` swaps with monotonic token guards
 * - Scroll-anchor pinning (`0 px` jump) when prepending cards above the fold
 * - Trailing-edge burst coalescing for rapid SSE render drops
 */

export const DEFAULT_BURST_DEBOUNCE_MS = 350;
export const DEFAULT_BURST_MAX_WAIT_MS = 1500;
export const DEFAULT_SCROLL_ANCHOR_THRESHOLD_PX = 40;

/** Structural subset of `FeedItem` kept decoupled from Node-only `feed.ts`. */
export interface FeedTileItem {
  id: string;
  src: string;
  mtimeMs: number;
  stream: string;
  label: string;
  sourceDir: string;
  reportUrl: string | null;
  reportTitle: string | null;
}

export interface FeedDiffResult<T extends FeedTileItem = FeedTileItem> {
  /** Genuinely new items sorted newest-first (`mtimeMs` desc, `id` asc). */
  brandNew: T[];
  /** Existing items whose `mtimeMs` increased (require atomic decode swap). */
  imageUpdated: T[];
  /** Existing items whose metadata changed while image bytes/mtime stayed identical. */
  metaUpdated: T[];
  /** Count of existing items completely unchanged (zero DOM work). */
  unchangedCount: number;
}

/**
 * Pure diff of an incoming `/api/feed` payload against the currently known map.
 * Deduplicates incoming IDs (keeping the newest `mtimeMs`) and never regresses
 * an item to an older `mtimeMs`.
 */
export function diffFeedItems<T extends FeedTileItem>(
  existingById: ReadonlyMap<string, T>,
  incomingItems: readonly T[]
): FeedDiffResult<T> {
  const deduped = new Map<string, T>();
  for (const item of incomingItems) {
    if (!item || !item.id) continue;
    const prev = deduped.get(item.id);
    if (!prev || item.mtimeMs > prev.mtimeMs) {
      deduped.set(item.id, item);
    }
  }

  const brandNew: T[] = [];
  const imageUpdated: T[] = [];
  const metaUpdated: T[] = [];
  let unchangedCount = 0;

  for (const incoming of deduped.values()) {
    const existing = existingById.get(incoming.id);
    if (!existing) {
      brandNew.push(incoming);
      continue;
    }
    if (incoming.mtimeMs > existing.mtimeMs || incoming.src !== existing.src) {
      imageUpdated.push(incoming);
      continue;
    }
    if (incoming.mtimeMs < existing.mtimeMs) {
      unchangedCount += 1;
      continue;
    }
    if (
      incoming.label !== existing.label ||
      incoming.sourceDir !== existing.sourceDir ||
      incoming.stream !== existing.stream ||
      incoming.reportUrl !== existing.reportUrl ||
      incoming.reportTitle !== existing.reportTitle
    ) {
      metaUpdated.push(incoming);
    } else {
      unchangedCount += 1;
    }
  }

  brandNew.sort((a, b) => b.mtimeMs - a.mtimeMs || a.id.localeCompare(b.id));
  imageUpdated.sort((a, b) => b.mtimeMs - a.mtimeMs || a.id.localeCompare(b.id));

  return { brandNew, imageUpdated, metaUpdated, unchangedCount };
}

// ---------------------------------------------------------------------------
// Atomic offscreen `new Image()` + `decode()` swapper with monotonic token guard
// ---------------------------------------------------------------------------

export interface SwappableImageElement {
  src: string;
  alt: string;
  getAttribute(name: string): string | null;
  dataset: Record<string, string | undefined>;
}

export interface PreloadImageLike {
  src: string;
  decoding?: string;
  onload?: ((ev?: unknown) => void) | null;
  onerror?: ((ev?: unknown) => void) | null;
  decode?: () => Promise<void>;
}

export interface AtomicSwapOptions {
  createImage?: () => PreloadImageLike;
  onSwap?: (target: SwappableImageElement, src: string, token: number) => void;
  onStaleDrop?: (target: SwappableImageElement, src: string, token: number) => void;
  onError?: (target: SwappableImageElement, src: string, err: unknown) => void;
}

export type SwapOutcome = 'noop' | 'deduped' | 'swapped' | 'stale' | 'error';

interface SwapSlotState {
  token: number;
  pendingSrc: string | null;
  pendingAlt: string | null;
}

export interface AtomicImageSwapper {
  swap(target: SwappableImageElement, nextSrc: string, nextAlt: string): Promise<SwapOutcome>;
  cancel(target: SwappableImageElement): number;
  getToken(target: SwappableImageElement): number;
}

function defaultCreateImage(): PreloadImageLike {
  return new Image();
}

async function preloadAndDecode(
  createImage: () => PreloadImageLike,
  src: string
): Promise<void> {
  const preloader = createImage();
  preloader.decoding = 'async';

  if (typeof preloader.decode === 'function') {
    preloader.src = src;
    await preloader.decode();
    return;
  }

  await new Promise<void>((resolve, reject) => {
    preloader.onload = () => resolve();
    preloader.onerror = (ev) => reject(ev ?? new Error(`Failed to preload image: ${src}`));
    preloader.src = src;
  });
}

/**
 * Creates a per-`<img>` atomic swap controller:
 * - Preloads offscreen via `new Image()` and awaits `decode()` before touching `target.src`
 * - Guards every swap with a strictly monotonic per-element token so slow out-of-order
 *   decodes never overwrite a newer image
 * - Deduplicates identical in-flight URLs and preserves the currently rendered bitmap
 *   if a mid-write/corrupt image fails to decode
 */
export function createAtomicImageSwapper(options: AtomicSwapOptions = {}): AtomicImageSwapper {
  const createImage = options.createImage ?? defaultCreateImage;
  const slots = new WeakMap<SwappableImageElement, SwapSlotState>();

  function getSlot(target: SwappableImageElement): SwapSlotState {
    let slot = slots.get(target);
    if (!slot) {
      const existingToken = Number(target.dataset.swapToken || '0');
      slot = {
        token: Number.isFinite(existingToken) && existingToken > 0 ? existingToken : 0,
        pendingSrc: null,
        pendingAlt: null,
      };
      slots.set(target, slot);
    }
    return slot;
  }

  function cancel(target: SwappableImageElement): number {
    const slot = getSlot(target);
    slot.token += 1;
    slot.pendingSrc = null;
    slot.pendingAlt = null;
    target.dataset.swapToken = String(slot.token);
    return slot.token;
  }

  function getToken(target: SwappableImageElement): number {
    return getSlot(target).token;
  }

  async function swap(
    target: SwappableImageElement,
    nextSrc: string,
    nextAlt: string
  ): Promise<SwapOutcome> {
    const slot = getSlot(target);
    const currentSrc = target.getAttribute('src') ?? target.src ?? '';

    if (currentSrc === nextSrc) {
      // Cancel any older pending swap so it cannot later clobber the current image.
      if (slot.pendingSrc !== null) {
        slot.token += 1;
        slot.pendingSrc = null;
        slot.pendingAlt = null;
        target.dataset.swapToken = String(slot.token);
      }
      target.alt = nextAlt;
      return 'noop';
    }

    if (slot.pendingSrc === nextSrc) {
      slot.pendingAlt = nextAlt;
      return 'deduped';
    }

    const myToken = slot.token + 1;
    slot.token = myToken;
    slot.pendingSrc = nextSrc;
    slot.pendingAlt = nextAlt;
    target.dataset.swapToken = String(myToken);

    try {
      await preloadAndDecode(createImage, nextSrc);
    } catch (err) {
      if (slot.token === myToken) {
        slot.pendingSrc = null;
        slot.pendingAlt = null;
      }
      options.onError?.(target, nextSrc, err);
      return 'error';
    }

    if (slot.token !== myToken) {
      options.onStaleDrop?.(target, nextSrc, myToken);
      return 'stale';
    }

    const finalAlt = slot.pendingAlt ?? nextAlt;
    slot.pendingSrc = null;
    slot.pendingAlt = null;
    target.src = nextSrc;
    target.alt = finalAlt;
    options.onSwap?.(target, nextSrc, myToken);
    return 'swapped';
  }

  return { swap, cancel, getToken };
}

// ---------------------------------------------------------------------------
// Scroll-anchor pinning (`0 px` jump when prepending above the fold)
// ---------------------------------------------------------------------------

export interface RectLike {
  top: number;
  bottom: number;
  height?: number;
}

export interface AnchorableElement {
  getBoundingClientRect(): RectLike;
}

export interface AnchorContainerLike<T extends AnchorableElement = AnchorableElement> {
  children: ArrayLike<T>;
}

export interface ViewportScrollLike {
  scrollY: number;
  scrollBy(x: number, y: number): void;
  innerHeight?: number;
}

export interface ScrollAnchorOptions {
  /** Minimum `scrollY` before scroll-anchor pinning engages (default: `40`). */
  thresholdPx?: number;
  /** Viewport Y offset below sticky headers considered visible (default: `0`). */
  visibleTopOffsetPx?: number;
}

export interface ScrollAnchorResult<T extends AnchorableElement = AnchorableElement> {
  anchored: boolean;
  anchor: T | null;
  beforeTop: number | null;
  afterTop: number | null;
  deltaY: number;
}

/**
 * Finds the first visible child tile in `container` whose bottom edge is below
 * `visibleTopOffsetPx`. That tile serves as the visual anchor across DOM prepends.
 */
export function findFirstVisibleAnchor<T extends AnchorableElement>(
  container: AnchorContainerLike<T>,
  visibleTopOffsetPx = 0
): { anchor: T; top: number } | null {
  const len = container.children.length;
  for (let i = 0; i < len; i += 1) {
    const child = container.children[i];
    if (!child) continue;
    const rect = child.getBoundingClientRect();
    const height = rect.height ?? rect.bottom - rect.top;
    if (height <= 0) continue;
    if (rect.bottom > visibleTopOffsetPx) {
      return { anchor: child, top: rect.top };
    }
  }
  return null;
}

/**
 * Executes `mutate()` while keeping the user's viewport locked onto the exact
 * anchor card whenever `viewport.scrollY > thresholdPx` (default 40 px).
 * Measures `beforeTop`, runs `mutate()`, measures `afterTop`, and applies
 * `viewport.scrollBy(0, afterTop - beforeTop)` synchronously (`0 px` jump).
 */
export function preserveScrollAnchor<T extends AnchorableElement>(
  container: AnchorContainerLike<T>,
  viewport: ViewportScrollLike,
  mutate: () => void,
  options: ScrollAnchorOptions = {}
): ScrollAnchorResult<T> {
  const thresholdPx = options.thresholdPx ?? DEFAULT_SCROLL_ANCHOR_THRESHOLD_PX;
  const visibleTopOffsetPx = options.visibleTopOffsetPx ?? 0;

  const shouldAnchor = viewport.scrollY > thresholdPx;
  const found = shouldAnchor ? findFirstVisibleAnchor(container, visibleTopOffsetPx) : null;

  mutate();

  if (!found) {
    return {
      anchored: false,
      anchor: null,
      beforeTop: null,
      afterTop: null,
      deltaY: 0,
    };
  }

  const afterTop = found.anchor.getBoundingClientRect().top;
  const deltaY = afterTop - found.top;

  if (Math.abs(deltaY) > 0.01) {
    viewport.scrollBy(0, deltaY);
  }

  return {
    anchored: true,
    anchor: found.anchor,
    beforeTop: found.top,
    afterTop,
    deltaY,
  };
}

// ---------------------------------------------------------------------------
// Strict DOM node & `<img>` reuse reconcilers (zero teardown / zero innerHTML)
// ---------------------------------------------------------------------------

export interface IdentifiableTileNode extends AnchorableElement {
  dataset: Record<string, string | undefined>;
}

export interface GridMutationLike<T extends IdentifiableTileNode> {
  children: ArrayLike<T>;
  firstChild: T | null;
  insertBefore(node: T, referenceNode: T | null): T;
  removeChild(node: T): T;
  /** Optional batched insertion hook (e.g. `DocumentFragment` in real browsers). */
  insertBatchBeforeFirst?: (nodes: readonly T[]) => void;
}

export interface ReconcileStats {
  keptInPlace: number;
  insertedOrMoved: number;
  removed: number;
}

/**
 * Reconciles `grid` children to match `targetIds` WITHOUT clearing `innerHTML`
 * or calling `replaceChildren()`. Surviving tiles that remain in position are
 * never detached or re-attached, preserving their `<img>` decode state and focus.
 */
export function reconcileGridChildren<T extends IdentifiableTileNode>(
  grid: GridMutationLike<T>,
  targetIds: readonly string[],
  resolveTile: (id: string) => T | null
): ReconcileStats {
  const targetSet = new Set(targetIds);
  const toRemove: T[] = [];

  for (let i = 0; i < grid.children.length; i += 1) {
    const child = grid.children[i];
    const id = child?.dataset.id;
    if (!id || !targetSet.has(id)) {
      if (child) toRemove.push(child);
    }
  }

  for (const node of toRemove) {
    grid.removeChild(node);
  }

  let keptInPlace = 0;
  let insertedOrMoved = 0;
  let cursor = 0;

  for (const id of targetIds) {
    const desired = resolveTile(id);
    if (!desired) continue;
    const current = grid.children[cursor] ?? null;
    if (current === desired) {
      keptInPlace += 1;
    } else {
      grid.insertBefore(desired, current);
      insertedOrMoved += 1;
    }
    cursor += 1;
  }

  return {
    keptInPlace,
    insertedOrMoved,
    removed: toRemove.length,
  };
}

export interface LivePrependResult<T extends IdentifiableTileNode> {
  prepended: T[];
  anchorResult: ScrollAnchorResult<T>;
}

/**
 * Prepends ONLY genuinely new tiles to the top of `grid` in a single batched
 * insertion while pinning the scroll anchor when scrolled down. Never touches,
 * removes, or recreates any existing tile already present in `tileMap` or `grid`.
 */
export function prependNewTilesAnchored<
  Item extends FeedTileItem,
  NodeType extends IdentifiableTileNode,
>(params: {
  grid: GridMutationLike<NodeType>;
  viewport: ViewportScrollLike;
  newItems: readonly Item[];
  tileMap: Map<string, NodeType>;
  createTile: (item: Item) => NodeType;
  matchesFilter: (item: Item) => boolean;
  anchorOptions?: ScrollAnchorOptions;
}): LivePrependResult<NodeType> {
  const { grid, viewport, newItems, tileMap, createTile, matchesFilter, anchorOptions } = params;

  const toPrepend: NodeType[] = [];
  for (const item of newItems) {
    if (!matchesFilter(item)) continue;
    if (tileMap.has(item.id)) continue;
    const tile = createTile(item);
    tileMap.set(item.id, tile);
    toPrepend.push(tile);
  }

  if (toPrepend.length === 0) {
    return {
      prepended: [],
      anchorResult: {
        anchored: false,
        anchor: null,
        beforeTop: null,
        afterTop: null,
        deltaY: 0,
      },
    };
  }

  const anchorResult = preserveScrollAnchor(
    grid,
    viewport,
    () => {
      if (grid.insertBatchBeforeFirst) {
        grid.insertBatchBeforeFirst(toPrepend);
        return;
      }
      const refFirst = grid.firstChild;
      for (const tile of toPrepend) {
        grid.insertBefore(tile, refFirst);
      }
    },
    anchorOptions
  );

  return { prepended: toPrepend, anchorResult };
}

// ---------------------------------------------------------------------------
// Burst coalescing (`~350 ms` trailing debounce + in-flight single-trailing queue)
// ---------------------------------------------------------------------------

export interface CoalescerTimers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  now?: () => number;
}

export interface BurstCoalescerOptions<T> {
  debounceMs?: number;
  maxWaitMs?: number;
  merge?: (prev: T, next: T) => T;
  onFlush: (payload: T) => void | Promise<void>;
  timers?: CoalescerTimers;
}

export interface BurstCoalescer<T = void> {
  trigger(payload: T): void;
  flushNow(): Promise<void>;
  cancel(): void;
  dispose(): void;
  isPending(): boolean;
  getFlushCount(): number;
}

/**
 * Collapses rapid SSE drop bursts (`~350 ms` debounce window) into a single
 * batched update. If new triggers arrive while an async `onFlush` is in flight,
 * they are merged and scheduled once after the in-flight run completes.
 */
export function createBurstCoalescer<T = void>(
  options: BurstCoalescerOptions<T>
): BurstCoalescer<T> {
  const debounceMs = options.debounceMs ?? DEFAULT_BURST_DEBOUNCE_MS;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_BURST_MAX_WAIT_MS;
  const merge = options.merge ?? ((_prev: T, next: T) => next);
  const setTimer = options.timers?.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearTimer = options.timers?.clearTimeout ?? ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
  const now = options.timers?.now ?? (() => Date.now());

  let timerHandle: unknown = null;
  let hasPendingPayload = false;
  let pendingPayload: T | undefined;
  let burstStartedAt: number | null = null;
  let inFlight = false;
  let disposed = false;
  let flushCount = 0;

  function clearActiveTimer() {
    if (timerHandle !== null) {
      clearTimer(timerHandle);
      timerHandle = null;
    }
  }

  function armTimer() {
    if (disposed || !hasPendingPayload || inFlight) return;
    clearActiveTimer();

    const currentTime = now();
    if (burstStartedAt === null) {
      burstStartedAt = currentTime;
    }

    let delay = debounceMs;
    if (maxWaitMs > 0) {
      const elapsed = currentTime - burstStartedAt;
      const remaining = Math.max(0, maxWaitMs - elapsed);
      delay = Math.min(delay, remaining);
    }

    timerHandle = setTimer(() => {
      timerHandle = null;
      void executeFlush();
    }, delay);
  }

  async function executeFlush(): Promise<void> {
    if (disposed || inFlight || !hasPendingPayload) return;
    clearActiveTimer();

    const payload = pendingPayload as T;
    hasPendingPayload = false;
    pendingPayload = undefined;
    burstStartedAt = null;
    inFlight = true;
    flushCount += 1;

    try {
      await options.onFlush(payload);
    } finally {
      inFlight = false;
      if (!disposed && hasPendingPayload) {
        armTimer();
      }
    }
  }

  function trigger(payload: T) {
    if (disposed) return;
    if (hasPendingPayload) {
      pendingPayload = merge(pendingPayload as T, payload);
    } else {
      hasPendingPayload = true;
      pendingPayload = payload;
    }
    if (!inFlight) {
      armTimer();
    }
  }

  async function flushNow(): Promise<void> {
    clearActiveTimer();
    await executeFlush();
  }

  function cancel() {
    clearActiveTimer();
    hasPendingPayload = false;
    pendingPayload = undefined;
    burstStartedAt = null;
  }

  function dispose() {
    disposed = true;
    cancel();
  }

  function isPending(): boolean {
    return timerHandle !== null || hasPendingPayload || inFlight;
  }

  function getFlushCount(): number {
    return flushCount;
  }

  return {
    trigger,
    flushNow,
    cancel,
    dispose,
    isPending,
    getFlushCount,
  };
}
