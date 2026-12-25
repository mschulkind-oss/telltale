/**
 * Single-EventSource live-sync controller for Astro Studio Light portals.
 *
 * Coordinates:
 * - One shared `EventSource('/api/events')` per tab with exponential retry backoff
 * - A 10-second visible `/api/version` poll (cleanly stops in static snapshot builds)
 * - Cross-tab version sync via `BroadcastChannel`
 * - Automatic reload deferral while a modal `<dialog open>` is active
 */

export type LiveConnectionState = 'connecting' | 'live' | 'snapshot';

export interface LiveSyncState {
  state: LiveConnectionState;
  version: string | null;
}

export interface LiveSyncOptions {
  eventsUrl?: string;
  versionUrl?: string;
  channelName?: string;
  pollIntervalMs?: number;
  initialReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  minCheckGapMs?: number;
  /** When false, tracks version & emits SSE events without calling `window.location.reload()`. */
  autoReload?: boolean;
  onReload?: () => void;
  getOpenDialog?: () => HTMLDialogElement | null;
  onEvent?: (name: string, detail?: unknown) => void;
}

export interface LiveSyncController {
  readonly state: LiveSyncState;
  start(): void;
  stop(): void;
  checkVersion(force?: boolean): Promise<void>;
  handleVersion(nextVersion: unknown, broadcast?: boolean): boolean;
}

export function createLiveSync(options: LiveSyncOptions = {}): LiveSyncController {
  const eventsUrl = options.eventsUrl ?? '/api/events';
  const versionUrl = options.versionUrl ?? '/api/version';
  const channelName = options.channelName ?? 'lab-journal-live-sync';
  const pollIntervalMs = options.pollIntervalMs ?? 10_000;
  const initialReconnectDelayMs = options.initialReconnectDelayMs ?? 1500;
  const maxReconnectDelayMs = options.maxReconnectDelayMs ?? 15_000;
  const minCheckGapMs = options.minCheckGapMs ?? 1500;
  const autoReload = options.autoReload !== false;

  const liveState: LiveSyncState = { state: 'connecting', version: null };

  let initialVersion: string | null = null;
  let pendingReload = false;
  let reloading = false;
  let lastCheckTs = 0;
  let es: EventSource | null = null;
  let closeListenerAttached = false;
  let stopped = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectDelayMs = initialReconnectDelayMs;
  let connectedOnce = false;
  let versionConfirmedLive = false;
  let versionConfirmedStatic = false;
  let bc: BroadcastChannel | null = null;
  let started = false;

  const emit = (name: string, detail?: unknown): void => {
    options.onEvent?.(name, detail);
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent(name, { detail }));
      } catch {
        // ignore dispatch errors
      }
    }
  };

  const getOpenDialog = (): HTMLDialogElement | null => {
    if (options.getOpenDialog) return options.getOpenDialog();
    if (typeof document === 'undefined') return null;
    return document.querySelector<HTMLDialogElement>('dialog[open]');
  };

  const closeEventSource = (): void => {
    if (!es) return;
    try {
      es.close();
    } catch {
      // ignore
    }
    es = null;
  };

  const doReload = (): void => {
    if (reloading) return;
    reloading = true;
    closeEventSource();
    if (options.onReload) {
      options.onReload();
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  const stopAll = (asStatic = false): void => {
    stopped = true;
    if (asStatic) {
      liveState.state = 'snapshot';
    }
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    closeEventSource();
    if (bc) {
      try {
        bc.close();
      } catch {
        // ignore
      }
      bc = null;
    }
  };

  const handleVersion = (nextVersion: unknown, broadcast = true): boolean => {
    if (typeof nextVersion !== 'string' || !nextVersion) return false;
    liveState.version = nextVersion;
    if (!initialVersion) {
      initialVersion = nextVersion;
      return false;
    }
    if (nextVersion === initialVersion) return false;

    if (broadcast && bc) {
      try {
        bc.postMessage({ type: 'version', version: nextVersion });
      } catch {
        // ignore
      }
    }

    if (!autoReload) {
      initialVersion = nextVersion;
      emit('lab-journal:version-change', { version: nextVersion });
      return true;
    }

    const openDlg = getOpenDialog();
    if (openDlg) {
      pendingReload = true;
      if (!closeListenerAttached) {
        closeListenerAttached = true;
        openDlg.addEventListener(
          'close',
          () => {
            closeListenerAttached = false;
            if (pendingReload) doReload();
          },
          { once: true }
        );
      }
      return true;
    }

    doReload();
    return true;
  };

  const scheduleReconnect = (): void => {
    if (stopped || reloading || reconnectTimer !== null) return;
    const delay = reconnectDelayMs;
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, maxReconnectDelayMs);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!stopped && !reloading && !es) {
        connectEventSource();
      }
    }, delay);
  };

  const parseEventPayload = (ev: Event): Record<string, unknown> => {
    try {
      const raw = (ev as MessageEvent).data;
      if (typeof raw === 'string' && raw) {
        return JSON.parse(raw) as Record<string, unknown>;
      }
    } catch {
      // ignore malformed payload
    }
    return {};
  };

  const connectEventSource = (): void => {
    if (stopped || reloading || es) return;
    if (typeof EventSource === 'undefined') {
      liveState.state = 'snapshot';
      emit('lab-journal:sse-error', { reason: 'unsupported' });
      return;
    }

    let source: EventSource;
    try {
      source = new EventSource(eventsUrl);
    } catch {
      liveState.state = 'snapshot';
      emit('lab-journal:sse-error', { reason: 'open-failed' });
      return;
    }
    es = source;

    source.addEventListener('connected', (ev) => {
      connectedOnce = true;
      versionConfirmedLive = true;
      reconnectDelayMs = initialReconnectDelayMs;
      liveState.state = 'live';
      const payload = parseEventPayload(ev);
      handleVersion(payload.version);
      emit('lab-journal:sse-connected', payload);
    });

    source.addEventListener('update', (ev) => {
      connectedOnce = true;
      reconnectDelayMs = initialReconnectDelayMs;
      liveState.state = 'live';
      const payload = parseEventPayload(ev);
      if (payload.version) {
        handleVersion(payload.version);
      }
      emit('lab-journal:sse-update', payload);
    });

    source.addEventListener('reload', (ev) => {
      connectedOnce = true;
      reconnectDelayMs = initialReconnectDelayMs;
      liveState.state = 'live';
      const payload = parseEventPayload(ev);
      emit('lab-journal:sse-reload', payload);
      if (payload.version) {
        handleVersion(payload.version);
      } else {
        void checkVersion(true);
      }
    });

    source.onerror = () => {
      if (es === source) {
        closeEventSource();
      }
      if (!connectedOnce && versionConfirmedStatic) {
        stopAll(true);
        emit('lab-journal:sse-error', { reason: 'static' });
        return;
      }
      if (!connectedOnce && !versionConfirmedLive) {
        liveState.state = 'snapshot';
        emit('lab-journal:sse-error', { reason: 'unavailable' });
      }
      if (!stopped && !reloading) {
        scheduleReconnect();
      }
    };
  };

  const checkVersion = async (force = false): Promise<void> => {
    if (stopped || reloading || typeof fetch === 'undefined') return;
    const now = Date.now();
    if (!force && now - lastCheckTs < minCheckGapMs) return;
    lastCheckTs = now;

    try {
      const res = await fetch(versionUrl, { cache: 'no-store' });
      if (res.status === 404) {
        versionConfirmedStatic = true;
        if (!connectedOnce) {
          stopAll(true);
          emit('lab-journal:sse-error', { reason: 'static' });
        }
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as { live?: unknown; version?: unknown } | null;
      if (!data || data.live !== true) {
        versionConfirmedStatic = true;
        if (!connectedOnce) {
          stopAll(true);
          emit('lab-journal:sse-error', { reason: 'static' });
        }
        return;
      }
      versionConfirmedLive = true;
      versionConfirmedStatic = false;
      handleVersion(data.version);
      if (!es && !reconnectTimer) {
        connectEventSource();
      }
    } catch {
      // Transient dev reload or offline — keep retrying on next poll/focus
    }
  };

  const onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && !document.hidden) {
      void checkVersion();
      if (!stopped && !reloading && !es && !reconnectTimer) {
        connectEventSource();
      }
    }
  };

  const onFocus = (): void => {
    void checkVersion();
  };

  const onUnload = (): void => {
    closeEventSource();
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const start = (): void => {
    if (started) return;
    started = true;
    stopped = false;

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel(channelName);
        bc.addEventListener('message', (ev) => {
          const data = ev.data as { type?: unknown; version?: unknown } | null;
          if (data && data.type === 'version' && typeof data.version === 'string') {
            handleVersion(data.version, false);
          }
        });
      }
    } catch {
      bc = null;
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onFocus);
      window.addEventListener('pagehide', onUnload);
      window.addEventListener('beforeunload', onUnload);
    }

    pollTimer = setInterval(() => {
      const hidden = typeof document !== 'undefined' && document.hidden;
      if (!hidden && !stopped && !reloading) {
        void checkVersion();
      }
    }, pollIntervalMs);

    void checkVersion(true);
    connectEventSource();
  };

  const stop = (): void => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
    }
    stopAll(false);
    started = false;
  };

  return {
    state: liveState,
    start,
    stop,
    checkVersion,
    handleVersion,
  };
}
