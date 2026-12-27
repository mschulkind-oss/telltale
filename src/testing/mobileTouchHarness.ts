import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface DevicePreset {
  name: string;
  width: number;
  height: number;
  deviceScaleFactor: number;
  mobile: boolean;
  userAgent: string;
  maxTouchPoints?: number;
}

export const DEVICE_PRESETS = {
  iphone14: {
    name: 'iPhone 14',
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    maxTouchPoints: 5,
  },
  pixel7: {
    name: 'Pixel 7',
    width: 412,
    height: 915,
    deviceScaleFactor: 2.625,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    maxTouchPoints: 5,
  },
  ipad: {
    name: 'iPad',
    width: 768,
    height: 1024,
    deviceScaleFactor: 2,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    maxTouchPoints: 5,
  },
} as const satisfies Record<string, DevicePreset>;

export type DevicePresetName = keyof typeof DEVICE_PRESETS;

export interface MobileTouchHarnessOptions {
  device?: DevicePresetName | DevicePreset;
  chromePath?: string;
  headless?: boolean;
  extraArgs?: string[];
  startupTimeoutMs?: number;
  commandTimeoutMs?: number;
}

export interface TouchTargetOffender {
  tag: string;
  id: string;
  className: string;
  text: string;
  width: number;
  height: number;
  minPx: number;
}

export interface ConsoleErrorRecord {
  source: 'console' | 'exception' | 'log';
  message: string;
}

interface CdpTouchPoint {
  x: number;
  y: number;
  id: number;
  radiusX?: number;
  radiusY?: number;
  force?: number;
}

interface CdpResponse {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string; data?: unknown };
}

interface PendingCommand {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_STARTUP_TIMEOUT_MS = 15_000;
const DEFAULT_COMMAND_TIMEOUT_MS = 10_000;
const CANDIDATE_BINARIES = ['/bin/chromium', 'chromium', 'chromium-browser', 'google-chrome'];

function isExecutable(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function findChromiumBinary(explicitPath?: string): string {
  if (explicitPath) {
    if (!isExecutable(explicitPath)) {
      throw new Error(`Configured Chromium binary is not executable: ${explicitPath}`);
    }
    return explicitPath;
  }

  const envBin = process.env.CHROME_BIN;
  if (envBin && isExecutable(envBin)) {
    return envBin;
  }

  const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const candidate of CANDIDATE_BINARIES) {
    if (path.isAbsolute(candidate)) {
      if (isExecutable(candidate)) return candidate;
      continue;
    }
    for (const dir of pathDirs) {
      const fullPath = path.join(dir, candidate);
      if (isExecutable(fullPath)) return fullPath;
    }
  }

  throw new Error(
    `No Chromium binary found. Set CHROME_BIN or install one of: ${CANDIDATE_BINARIES.join(', ')}`,
  );
}

function createProfileDir(): string {
  const baseDir = process.env.YOLO_DURABLE_DIR
    ? path.join(process.env.YOLO_DURABLE_DIR, 'cdp-profiles')
    : os.tmpdir();
  fs.mkdirSync(baseDir, { recursive: true });
  return fs.mkdtempSync(path.join(baseDir, 'mobile-touch-'));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveDevice(device?: DevicePresetName | DevicePreset): DevicePreset {
  if (!device) return DEVICE_PRESETS.iphone14;
  if (typeof device === 'string') return DEVICE_PRESETS[device];
  return device;
}

async function waitForDevToolsPort(proc: ChildProcess, timeoutMs: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    let settled = false;

    const finish = (err: Error | null, port?: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      proc.stderr?.off('data', onData);
      proc.off('exit', onExit);
      proc.off('error', onError);
      if (err) reject(err);
      else resolve(port!);
    };

    const timer = setTimeout(() => {
      finish(new Error(`Timed out after ${timeoutMs}ms waiting for Chromium DevTools URL. Output:\n${buffer}`));
    }, timeoutMs);

    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const match = buffer.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//);
      if (match) {
        finish(null, Number(match[1]));
      }
    };

    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      finish(
        new Error(
          `Chromium exited before DevTools was ready (code=${String(code)}, signal=${String(signal)}). Output:\n${buffer}`,
        ),
      );
    };

    const onError = (err: Error) => {
      finish(err);
    };

    proc.stderr?.on('data', onData);
    proc.once('exit', onExit);
    proc.once('error', onError);
  });
}

async function getPageWebSocketUrl(port: number, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  const listUrl = `http://127.0.0.1:${port}/json/list`;

  while (Date.now() < deadline) {
    try {
      const res = await fetch(listUrl);
      if (res.ok) {
        const targets = (await res.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
        const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page?.webSocketDebuggerUrl) {
          return page.webSocketDebuggerUrl;
        }
      }
    } catch {
      // DevTools HTTP endpoint may still be starting up.
    }
    await sleep(100);
  }

  throw new Error(`Timed out waiting for a debuggable page target at ${listUrl}`);
}

export class MobileTouchHarness {
  public readonly device: DevicePreset;
  public readonly chromePath: string;
  public readonly profileDir: string;

  private readonly proc: ChildProcess;
  private readonly ws: WebSocket;
  private readonly commandTimeoutMs: number;
  private readonly pending = new Map<number, PendingCommand>();
  private readonly eventListeners = new Map<string, Set<(params: Record<string, unknown>) => void>>();
  private readonly consoleErrors: ConsoleErrorRecord[] = [];
  private nextId = 1;
  private closed = false;

  private constructor(
    device: DevicePreset,
    chromePath: string,
    profileDir: string,
    proc: ChildProcess,
    ws: WebSocket,
    commandTimeoutMs: number,
  ) {
    this.device = device;
    this.chromePath = chromePath;
    this.profileDir = profileDir;
    this.proc = proc;
    this.ws = ws;
    this.commandTimeoutMs = commandTimeoutMs;

    this.ws.addEventListener('message', (event) => {
      const text = typeof event.data === 'string' ? event.data : String(event.data);
      let msg: CdpResponse;
      try {
        msg = JSON.parse(text) as CdpResponse;
      } catch {
        return;
      }

      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(`CDP error (${msg.error.code ?? 'unknown'}): ${msg.error.message ?? 'Unknown error'}`));
        } else {
          entry.resolve(msg.result ?? {});
        }
        return;
      }

      if (msg.method) {
        const listeners = this.eventListeners.get(msg.method);
        if (listeners) {
          for (const listener of listeners) {
            listener(msg.params ?? {});
          }
        }
      }
    });

    this.ws.addEventListener('close', () => {
      for (const [id, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`CDP WebSocket closed before response for command ${id}`));
      }
      this.pending.clear();
    });
  }

  public static async launch(options: MobileTouchHarnessOptions = {}): Promise<MobileTouchHarness> {
    const device = resolveDevice(options.device);
    const chromePath = findChromiumBinary(options.chromePath);
    const startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
    const commandTimeoutMs = options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    const profileDir = createProfileDir();

    const args = [
      ...(options.headless === false ? [] : ['--headless=new']),
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-crash-reporter',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      ...(options.extraArgs ?? []),
      'about:blank',
    ];

    const proc = spawn(chromePath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
    });

    let ws: WebSocket | undefined;
    try {
      const port = await waitForDevToolsPort(proc, startupTimeoutMs);
      const wsUrl = await getPageWebSocketUrl(port, startupTimeoutMs);
      ws = await new Promise<WebSocket>((resolve, reject) => {
        const socket = new WebSocket(wsUrl);
        const timer = setTimeout(() => {
          socket.close();
          reject(new Error(`Timed out connecting to CDP WebSocket: ${wsUrl}`));
        }, startupTimeoutMs);

        socket.addEventListener('open', () => {
          clearTimeout(timer);
          resolve(socket);
        }, { once: true });

        socket.addEventListener('error', () => {
          clearTimeout(timer);
          reject(new Error(`Failed to connect to CDP WebSocket: ${wsUrl}`));
        }, { once: true });
      });

      const harness = new MobileTouchHarness(device, chromePath, profileDir, proc, ws, commandTimeoutMs);
      await harness.initialize();
      return harness;
    } catch (err) {
      ws?.close();
      proc.kill('SIGKILL');
      fs.rmSync(profileDir, { recursive: true, force: true });
      throw err;
    }
  }

  private async initialize(): Promise<void> {
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
    await this.send('Log.enable');

    this.on('Runtime.exceptionThrown', (params) => {
      const details = params.exceptionDetails as
        | { text?: string; exception?: { description?: string } }
        | undefined;
      const message = details?.exception?.description ?? details?.text ?? 'Uncaught runtime exception';
      this.consoleErrors.push({ source: 'exception', message });
    });

    this.on('Runtime.consoleAPICalled', (params) => {
      if (params.type !== 'error') return;
      const args = Array.isArray(params.args) ? params.args : [];
      const message = args
        .map((arg) => {
          const item = arg as { value?: unknown; description?: string };
          if (typeof item.description === 'string') return item.description;
          if (item.value !== undefined) return String(item.value);
          return '';
        })
        .filter(Boolean)
        .join(' ') || 'console.error';
      this.consoleErrors.push({ source: 'console', message });
    });

    this.on('Log.entryAdded', (params) => {
      const entry = params.entry as { level?: string; text?: string; url?: string } | undefined;
      if (entry?.level !== 'error') return;
      const suffix = entry.url ? ` (${entry.url})` : '';
      this.consoleErrors.push({
        source: 'log',
        message: `${entry.text ?? 'Browser error log'}${suffix}`,
      });
    });

    await this.send('Emulation.setDeviceMetricsOverride', {
      width: this.device.width,
      height: this.device.height,
      deviceScaleFactor: this.device.deviceScaleFactor,
      mobile: this.device.mobile,
    });

    await this.send('Emulation.setTouchEmulationEnabled', {
      enabled: true,
      maxTouchPoints: this.device.maxTouchPoints ?? 5,
    });

    await this.send('Emulation.setEmitTouchEventsForMouse', {
      enabled: true,
      configuration: 'mobile',
    });

    await this.send('Network.setUserAgentOverride', {
      userAgent: this.device.userAgent,
    });
  }

  public on(method: string, listener: (params: Record<string, unknown>) => void): () => void {
    let listeners = this.eventListeners.get(method);
    if (!listeners) {
      listeners = new Set();
      this.eventListeners.set(method, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners?.delete(listener);
    };
  }

  public send(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    if (this.closed) {
      return Promise.reject(new Error(`Cannot send CDP command "${method}" after harness is closed`));
    }

    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command "${method}" timed out after ${this.commandTimeoutMs}ms`));
      }, this.commandTimeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  public async navigate(url: string, timeoutMs = 15_000): Promise<void> {
    let loaded = false;
    const offLoad = this.on('Page.loadEventFired', () => {
      loaded = true;
    });

    try {
      const navResult = await this.send('Page.navigate', { url });
      if (typeof navResult.errorText === 'string' && navResult.errorText.length > 0) {
        throw new Error(`Navigation to ${url} failed: ${navResult.errorText}`);
      }

      const deadline = Date.now() + timeoutMs;
      while (!loaded && Date.now() < deadline) {
        await sleep(50);
        try {
          const state = await this.evaluate<string>('document.readyState');
          if (state === 'complete') {
            loaded = true;
            break;
          }
        } catch {
          // Ignore transient execution context switches during navigation.
        }
      }

      if (!loaded) {
        throw new Error(`Timed out after ${timeoutMs}ms waiting for ${url} to finish loading`);
      }
    } finally {
      offLoad();
    }
  }

  public async evaluate<T>(expression: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });

    const exceptionDetails = res.exceptionDetails as
      | { text?: string; exception?: { description?: string } }
      | undefined;
    if (exceptionDetails) {
      throw new Error(
        `Runtime.evaluate failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text ?? 'Unknown error'}`,
      );
    }

    const result = res.result as { value?: T } | undefined;
    return result?.value as T;
  }

  private async dispatchTouch(
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    touchPoints: CdpTouchPoint[],
  ): Promise<void> {
    await this.send('Input.dispatchTouchEvent', {
      type,
      touchPoints,
    });
  }

  public async touchTap(x: number, y: number): Promise<void> {
    const point: CdpTouchPoint = { x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 };
    await this.dispatchTouch('touchStart', [point]);
    await sleep(40);
    await this.dispatchTouch('touchEnd', []);
  }

  public async touchTapSelector(selector: string): Promise<{ x: number; y: number }> {
    const encoded = JSON.stringify(selector);
    const point = await this.evaluate<{ x: number; y: number } | null>(`(() => {
      const el = document.querySelector(${encoded});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);

    if (!point) {
      throw new Error(`touchTapSelector: element not found or not visible for selector "${selector}"`);
    }

    await this.touchTap(point.x, point.y);
    return point;
  }

  public async touchDoubleTap(x: number, y: number, intervalMs = 80): Promise<void> {
    await this.touchTap(x, y);
    await sleep(intervalMs);
    await this.touchTap(x, y);
  }

  public async touchSwipe(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    steps = 10,
  ): Promise<void> {
    const count = Math.max(1, Math.floor(steps));
    await this.dispatchTouch('touchStart', [{ x: x1, y: y1, id: 1, radiusX: 4, radiusY: 4, force: 1 }]);

    for (let i = 1; i <= count; i++) {
      const t = i / count;
      const x = x1 + (x2 - x1) * t;
      const y = y1 + (y2 - y1) * t;
      await this.dispatchTouch('touchMove', [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }]);
      await sleep(16);
    }

    await this.dispatchTouch('touchEnd', []);
  }

  public async touchPinch(
    cx: number,
    cy: number,
    startDist: number,
    endDist: number,
    steps = 10,
  ): Promise<void> {
    const count = Math.max(1, Math.floor(steps));
    const pointsAt = (dist: number): CdpTouchPoint[] => {
      const half = dist / 2;
      return [
        { x: cx - half, y: cy, id: 1, radiusX: 4, radiusY: 4, force: 1 },
        { x: cx + half, y: cy, id: 2, radiusX: 4, radiusY: 4, force: 1 },
      ];
    };

    await this.dispatchTouch('touchStart', pointsAt(startDist));
    for (let i = 1; i <= count; i++) {
      const t = i / count;
      const dist = startDist + (endDist - startDist) * t;
      await this.dispatchTouch('touchMove', pointsAt(dist));
      await sleep(16);
    }
    await this.dispatchTouch('touchEnd', []);
  }

  public async scrollByTouch(deltaY: number, steps = 10): Promise<void> {
    if (deltaY === 0) return;
    const x = this.device.width / 2;
    const maxStroke = Math.max(120, Math.floor(this.device.height * 0.6));
    let remaining = deltaY;

    while (Math.abs(remaining) > 0.5) {
      const chunk =
        Math.abs(remaining) > maxStroke ? Math.sign(remaining) * maxStroke : remaining;
      if (chunk > 0) {
        const y1 = Math.min(this.device.height - 40, this.device.height * 0.75);
        const y2 = Math.max(40, y1 - chunk);
        await this.touchSwipe(x, y1, x, y2, steps);
      } else {
        const y1 = Math.max(40, this.device.height * 0.25);
        const y2 = Math.min(this.device.height - 40, y1 - chunk);
        await this.touchSwipe(x, y1, x, y2, steps);
      }
      remaining -= chunk;
      await sleep(50);
    }
  }

  public async assertNoHorizontalOverflow(tolerancePx = 1): Promise<{ scrollWidth: number; innerWidth: number }> {
    const metrics = await this.evaluate<{ scrollWidth: number; innerWidth: number }>(
      `({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })`,
    );

    if (metrics.scrollWidth > metrics.innerWidth + tolerancePx) {
      throw new Error(
        `Horizontal overflow detected on ${this.device.name}: scrollWidth=${metrics.scrollWidth}px > innerWidth=${metrics.innerWidth}px (tolerance=${tolerancePx}px)`,
      );
    }

    return metrics;
  }

  public async assertTouchTargets(selector: string, minPx = 44): Promise<number> {
    const encoded = JSON.stringify(selector);
    const result = await this.evaluate<{ checked: number; offenders: TouchTargetOffender[] }>(`(() => {
      const nodes = Array.from(document.querySelectorAll(${encoded}));
      const offenders = [];
      let checked = 0;

      for (const el of nodes) {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;

        checked += 1;
        if (rect.width + 0.5 < ${minPx} || rect.height + 0.5 < ${minPx}) {
          offenders.push({
            tag: el.tagName.toLowerCase(),
            id: el.id || '',
            className: typeof el.className === 'string' ? el.className : '',
            text: (el.textContent || '').trim().slice(0, 40),
            width: Math.round(rect.width * 10) / 10,
            height: Math.round(rect.height * 10) / 10,
            minPx: ${minPx},
          });
        }
      }

      return { checked, offenders };
    })()`);

    if (result.offenders.length > 0) {
      const summary = result.offenders
        .map((o) => {
          const ident = o.id ? `#${o.id}` : o.className ? `.${o.className.split(/\s+/).join('.')}` : o.tag;
          return `${o.tag}${ident} ("${o.text}"): ${o.width}x${o.height}px < ${o.minPx}px`;
        })
        .join('; ');
      throw new Error(
        `Touch target check failed for "${selector}" on ${this.device.name} (${result.offenders.length}/${result.checked} undersized): ${summary}`,
      );
    }

    return result.checked;
  }

  public getConsoleErrors(): ConsoleErrorRecord[] {
    return [...this.consoleErrors];
  }

  public clearConsoleErrors(): void {
    this.consoleErrors.length = 0;
  }

  public assertNoConsoleErrors(): void {
    if (this.consoleErrors.length > 0) {
      const summary = this.consoleErrors.map((e) => `[${e.source}] ${e.message}`).join('; ');
      throw new Error(`Console/runtime errors detected (${this.consoleErrors.length}): ${summary}`);
    }
  }

  public async screenshot(outPath: string): Promise<string> {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    const data = res.data;
    if (typeof data !== 'string') {
      throw new Error('Page.captureScreenshot did not return base64 PNG data');
    }
    const resolved = path.resolve(outPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, Buffer.from(data, 'base64'));
    return resolved;
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    try {
      this.ws.close();
    } catch {
      // Ignore close errors.
    }

    if (this.proc.exitCode === null && !this.proc.killed) {
      await new Promise<void>((resolve) => {
        const killTimer = setTimeout(() => {
          if (this.proc.exitCode === null) {
            this.proc.kill('SIGKILL');
          }
          resolve();
        }, 3_000);

        this.proc.once('exit', () => {
          clearTimeout(killTimer);
          resolve();
        });

        this.proc.kill('SIGTERM');
      });
    }

    fs.rmSync(this.profileDir, { recursive: true, force: true });
  }
}
