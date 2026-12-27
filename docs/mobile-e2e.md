# Mobile Touch E2E Testing (CDP Harness)

`MobileTouchHarness` is a zero-extra-dependency mobile touch test harness built on Node 24's built-in `fetch` and `WebSocket` APIs talking directly to headless Chromium over the Chrome DevTools Protocol (CDP).

It lives at:

```text
site/packages/lab-journal/src/testing/mobileTouchHarness.ts
```

## Running the harness self-test

```bash
node --test site/packages/lab-journal/src/testing/mobileTouchHarness.test.ts
```

Chromium is auto-detected from `CHROME_BIN`, `/bin/chromium`, `chromium`, `chromium-browser`, or `google-chrome` on `PATH`.

## Container and sandbox flags

`MobileTouchHarness.launch()` passes container-safe flags automatically:

- `--headless=new`
- `--no-sandbox`
- `--disable-setuid-sandbox`
- `--disable-gpu`
- `--disable-dev-shm-usage`
- `--disable-crash-reporter`
- `--remote-debugging-port=0`
- `--user-data-dir=<temp dir under YOLO_DURABLE_DIR or os.tmpdir()>` (removed on `close()`)

## Usage in a consuming workspace

```ts
import { after, before, it } from 'node:test';
import { MobileTouchHarness } from './path/to/lab-journal/src/testing/mobileTouchHarness.ts';

let harness: MobileTouchHarness;

before(async () => {
  harness = await MobileTouchHarness.launch({ device: 'iphone14' });
  await harness.navigate('http://127.0.0.1:4321/');
});

after(async () => {
  await harness?.close();
});

it('renders cleanly and responds to touch', async () => {
  await harness.assertNoHorizontalOverflow();
  await harness.assertTouchTargets('button, a', 44);
  await harness.touchTapSelector('button.open-lightbox');
  await harness.touchSwipe(320, 420, 80, 420);
  await harness.touchPinch(195, 420, 80, 200);
  await harness.scrollByTouch(300);
  harness.assertNoConsoleErrors();
});
```

## Device presets

| Preset | Viewport | DPR | Mobile | UA |
| :--- | :--- | :--- | :--- | :--- |
| `iphone14` | `390×844` | `3` | `true` | iOS 17 Safari |
| `pixel7` | `412×915` | `2.625` | `true` | Android 14 Chrome |
| `ipad` | `768×1024` | `2` | `true` | iPadOS 17 Safari |

Pass a custom `DevicePreset` object to `launch({ device: { ... } })` if you need another viewport or user agent.

## API summary

- **Lifecycle:** `MobileTouchHarness.launch(options)`, `navigate(url)`, `evaluate<T>(expr)`, `screenshot(outPath)`, `close()`
- **Touch gestures (`Input.dispatchTouchEvent`):** `touchTap(x, y)`, `touchTapSelector(selector)`, `touchDoubleTap(x, y)`, `touchSwipe(x1, y1, x2, y2, steps?)`, `touchPinch(cx, cy, startDist, endDist, steps?)`, `scrollByTouch(deltaY, steps?)`
- **Assertions:** `assertNoHorizontalOverflow(tolerancePx?)`, `assertTouchTargets(selector, minPx?)`, `assertNoConsoleErrors()`, `getConsoleErrors()`, `clearConsoleErrors()`
