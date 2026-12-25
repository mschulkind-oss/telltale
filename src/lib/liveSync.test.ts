import assert from 'node:assert/strict';
import test from 'node:test';

import { createLiveSync } from './liveSync.ts';

test('handleVersion defaults to zero auto-reload and emits version-change', () => {
  let reloads = 0;
  const events: Array<{ name: string; detail: unknown }> = [];
  const sync = createLiveSync({
    onReload: () => {
      reloads += 1;
    },
    getOpenDialog: () => null,
    onEvent: (name, detail) => events.push({ name, detail }),
  });

  assert.equal(sync.handleVersion('v1', false), false);
  assert.equal(sync.state.version, 'v1');
  assert.equal(reloads, 0);

  assert.equal(sync.handleVersion('v1', false), false);
  assert.equal(reloads, 0);

  assert.equal(sync.handleVersion('v2', false), true);
  assert.equal(sync.state.version, 'v2');
  assert.equal(reloads, 0);
  assert.deepEqual(events, [{ name: 'lab-journal:version-change', detail: { version: 'v2' } }]);

  sync.stop();
});

test('handleVersion with autoReload: true reloads when version changes', () => {
  let reloads = 0;
  const sync = createLiveSync({
    autoReload: true,
    onReload: () => {
      reloads += 1;
    },
    getOpenDialog: () => null,
  });

  assert.equal(sync.handleVersion('v1', false), false);
  assert.equal(sync.state.version, 'v1');
  assert.equal(reloads, 0);

  assert.equal(sync.handleVersion('v2', false), true);
  assert.equal(reloads, 1);

  sync.stop();
});

test('handleVersion defers reload while a modal dialog is open and reloads on close', () => {
  let reloads = 0;
  const closeListeners: Array<() => void> = [];
  const fakeDialog = {
    addEventListener(type: string, cb: () => void) {
      if (type === 'close') closeListeners.push(cb);
    },
  } as unknown as HTMLDialogElement;

  const sync = createLiveSync({
    autoReload: true,
    onReload: () => {
      reloads += 1;
    },
    getOpenDialog: () => fakeDialog,
  });

  sync.handleVersion('v1', false);
  assert.equal(sync.handleVersion('v2', false), true);
  assert.equal(reloads, 0, 'reload must wait until dialog closes');
  assert.equal(closeListeners.length, 1);

  closeListeners[0]();
  assert.equal(reloads, 1, 'reload fires once dialog closes');

  sync.stop();
});

test('checkVersion transitions cleanly to snapshot mode on 404 static response', async () => {
  const originalFetch = globalThis.fetch;
  const events: Array<{ name: string; detail: unknown }> = [];

  globalThis.fetch = (async () =>
    ({
      status: 404,
      ok: false,
      json: async () => ({}),
    }) as Response) as typeof fetch;

  try {
    const sync = createLiveSync({
      onEvent: (name, detail) => events.push({ name, detail }),
    });
    await sync.checkVersion(true);
    assert.equal(sync.state.state, 'snapshot');
    assert.equal(events.length, 1);
    assert.equal(events[0].name, 'lab-journal:sse-error');
    assert.deepEqual(events[0].detail, { reason: 'static' });
    sync.stop();
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('autoReload: false tracks version changes and emits events without reloading', () => {
  let reloads = 0;
  const events: Array<{ name: string; detail: unknown }> = [];
  const sync = createLiveSync({
    autoReload: false,
    onReload: () => {
      reloads += 1;
    },
    onEvent: (name, detail) => events.push({ name, detail }),
  });

  assert.equal(sync.handleVersion('v1', false), false);
  assert.equal(sync.handleVersion('v2', false), true);
  assert.equal(reloads, 0);
  assert.equal(sync.state.version, 'v2');
  assert.deepEqual(events, [{ name: 'lab-journal:version-change', detail: { version: 'v2' } }]);

  sync.stop();
});
