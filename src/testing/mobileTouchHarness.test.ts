import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { MobileTouchHarness } from './mobileTouchHarness.ts';

const TEST_PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Mobile Touch Harness Test</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      font-family: system-ui, sans-serif;
      background: #fff;
      color: #111;
    }
    button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 48px;
      min-height: 48px;
      padding: 12px 16px;
      font-size: 16px;
      margin-bottom: 16px;
    }
    #small-btn {
      width: 24px;
      height: 24px;
      min-width: 0;
      min-height: 0;
      padding: 0;
      font-size: 10px;
    }
    .zone {
      width: 100%;
      height: 160px;
      border: 2px solid #222;
      margin-bottom: 16px;
      touch-action: none;
      display: flex;
      align-items: center;
      justify-content: center;
      user-select: none;
    }
    .spacer {
      height: 1200px;
      background: linear-gradient(180deg, #f3f4f6 0%, #dbeafe 100%);
      padding: 16px;
    }
  </style>
</head>
<body>
  <button id="tap-btn" class="good-target" type="button">Tap Me</button>
  <button id="small-btn" class="bad-target" type="button">x</button>
  <div id="swipe-box" class="zone">Swipe Zone</div>
  <div id="pinch-box" class="zone">Pinch Zone</div>
  <div class="spacer">Scrollable Content</div>

  <script>
    window.__events = {
      counts: { touchstart: 0, touchmove: 0, touchend: 0 },
      tapBtnTaps: 0,
      tapPoints: [],
      swipeDeltaX: 0,
      swipeStartX: null,
      pinchStartDist: null,
      pinchEndDist: null,
    };

    const dist = (t0, t1) => Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

    document.addEventListener('touchstart', (e) => {
      window.__events.counts.touchstart += 1;
      if (e.touches.length === 1) {
        window.__events.tapPoints.push({ x: e.touches[0].clientX, y: e.touches[0].clientY });
      }
    }, { passive: true });

    document.addEventListener('touchmove', () => {
      window.__events.counts.touchmove += 1;
    }, { passive: true });

    document.addEventListener('touchend', () => {
      window.__events.counts.touchend += 1;
    }, { passive: true });

    document.getElementById('tap-btn').addEventListener('touchend', () => {
      window.__events.tapBtnTaps += 1;
    });

    const swipeBox = document.getElementById('swipe-box');
    swipeBox.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        window.__events.swipeStartX = e.touches[0].clientX;
      }
    });
    swipeBox.addEventListener('touchmove', (e) => {
      if (e.touches.length === 1 && window.__events.swipeStartX !== null) {
        window.__events.swipeDeltaX = e.touches[0].clientX - window.__events.swipeStartX;
      }
    });

    const pinchBox = document.getElementById('pinch-box');
    pinchBox.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        window.__events.pinchStartDist = dist(e.touches[0], e.touches[1]);
      }
    });
    pinchBox.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2) {
        window.__events.pinchEndDist = dist(e.touches[0], e.touches[1]);
      }
    });
  </script>
</body>
</html>`;

describe('MobileTouchHarness (real headless Chromium CDP)', () => {
  let server: http.Server;
  let baseUrl: string;
  let harness: MobileTouchHarness;

  before(async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(TEST_PAGE_HTML);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}/`;

    harness = await MobileTouchHarness.launch({ device: 'iphone14' });
    await harness.navigate(baseUrl);
  });

  after(async () => {
    await harness?.close();
    await new Promise<void>((resolve, reject) => {
      server?.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('emulates iPhone 14 viewport, DPR, UA, and touch capability', async () => {
    const info = await harness.evaluate<{
      innerWidth: number;
      innerHeight: number;
      dpr: number;
      ua: string;
      maxTouchPoints: number;
      hasTouch: boolean;
    }>(`({
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      dpr: window.devicePixelRatio,
      ua: navigator.userAgent,
      maxTouchPoints: navigator.maxTouchPoints,
      hasTouch: 'ontouchstart' in window,
    })`);

    assert.equal(info.innerWidth, 390);
    assert.equal(info.innerHeight, 844);
    assert.equal(info.dpr, 3);
    assert.match(info.ua, /iPhone/);
    assert.ok(info.maxTouchPoints >= 5);
    assert.equal(info.hasTouch, true);
  });

  it('handles touchTap, touchTapSelector, and touchDoubleTap', async () => {
    await harness.touchTap(360, 20);
    await harness.touchTapSelector('#tap-btn');
    await harness.touchDoubleTap(360, 20);

    const state = await harness.evaluate<{
      touchstart: number;
      touchend: number;
      tapBtnTaps: number;
    }>(`({
      touchstart: window.__events.counts.touchstart,
      touchend: window.__events.counts.touchend,
      tapBtnTaps: window.__events.tapBtnTaps,
    })`);

    assert.ok(state.touchstart >= 4, `expected >= 4 touchstart events, got ${state.touchstart}`);
    assert.ok(state.touchend >= 4, `expected >= 4 touchend events, got ${state.touchend}`);
    assert.equal(state.tapBtnTaps, 1);
  });

  it('handles touchSwipe across swipe box', async () => {
    const box = await harness.evaluate<{ x: number; y: number; width: number }>(`(() => {
      const r = document.getElementById('swipe-box').getBoundingClientRect();
      return { x: r.left, y: r.top + r.height / 2, width: r.width };
    })()`);

    await harness.touchSwipe(box.x + 30, box.y, box.x + box.width - 30, box.y, 8);

    const deltaX = await harness.evaluate<number>('window.__events.swipeDeltaX');
    assert.ok(deltaX > 150, `expected horizontal swipe deltaX > 150, got ${deltaX}`);
  });

  it('handles multi-touch touchPinch on pinch box', async () => {
    const box = await harness.evaluate<{ cx: number; cy: number }>(`(() => {
      const r = document.getElementById('pinch-box').getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);

    await harness.touchPinch(box.cx, box.cy, 60, 200, 8);

    const pinch = await harness.evaluate<{ start: number | null; end: number | null }>(`({
      start: window.__events.pinchStartDist,
      end: window.__events.pinchEndDist,
    })`);

    assert.ok(pinch.start !== null && Math.abs(pinch.start - 60) < 5, `unexpected startDist: ${pinch.start}`);
    assert.ok(pinch.end !== null && Math.abs(pinch.end - 200) < 5, `unexpected endDist: ${pinch.end}`);
  });

  it('scrolls the page with scrollByTouch', async () => {
    const beforeY = await harness.evaluate<number>('window.scrollY');
    await harness.scrollByTouch(400);
    const afterY = await harness.evaluate<number>('window.scrollY');
    assert.ok(afterY > beforeY + 100, `expected scrollY to increase from ${beforeY}, got ${afterY}`);
  });

  it('passes overflow, valid touch targets, and console-error assertions', async () => {
    const overflow = await harness.assertNoHorizontalOverflow();
    assert.ok(overflow.scrollWidth <= overflow.innerWidth + 1);

    const checked = await harness.assertTouchTargets('.good-target', 44);
    assert.equal(checked, 1);

    await assert.rejects(
      () => harness.assertTouchTargets('.bad-target', 44),
      /undersized/i,
    );

    harness.assertNoConsoleErrors();
  });
});
