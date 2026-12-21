// Tiny Chrome DevTools Protocol driver: no npm packages needed (Node 22+).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { pathToFileURL, fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const APP_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;

export function findBrowser() {
  const c = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
  ].filter(Boolean);
  const f = c.find(p => fs.existsSync(p));
  if (!f) throw new Error('No Chrome or Edge found. Set CHROME_PATH.');
  return f;
}

export function tempDir(name) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bill-tracker-' + name + '-'));
  return d;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export class Browser {
  static async launch(profileDir, port) {
    const exe = findBrowser();
    const proc = spawn(exe, [
      '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
      '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-extensions',
      '--allow-file-access-from-files', 'about:blank'
    ], { stdio: 'ignore' });
    const b = new Browser(proc, port);
    for (let i = 0; i < 100; i++) {
      try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) { b.version = await r.json(); break; } } catch (_) {}
      await sleep(150);
    }
    if (!b.version) { proc.kill(); throw new Error('Browser did not start'); }
    b.ws = await connect(b.version.webSocketDebuggerUrl);
    return b;
  }
  constructor(proc, port) { this.proc = proc; this.port = port; }
  async setDownloads(dir) { await this.ws.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, eventsEnabled: true }); }
  async page() {
    const list = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json();
    const t = list.find(x => x.type === 'page');
    const ws = await connect(t.webSocketDebuggerUrl);
    const p = new Page(ws);
    await ws.send('Page.enable'); await ws.send('Runtime.enable'); await ws.send('DOM.enable');
    return p;
  }
  async close() {
    try { await this.ws.send('Browser.close'); } catch (_) {}
    for (let i = 0; i < 40 && this.proc.exitCode === null; i++) await sleep(100);
    if (this.proc.exitCode === null) this.proc.kill();
    await sleep(400);
  }
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0; const pending = new Map(); const listeners = [];
    ws.onopen = () => resolve(api);
    ws.onerror = e => reject(new Error('WebSocket error ' + (e.message || '')));
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
      else if (m.method) listeners.forEach(l => l(m));
    };
    const api = {
      send(method, params = {}) { return new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); }); },
      on(fn) { listeners.push(fn); },
      close() { ws.close(); }
    };
  });
}

export class Page {
  constructor(ws) { this.ws = ws; this.console = []; ws.on(m => { if (m.method === 'Runtime.exceptionThrown') this.console.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)); if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') this.console.push('console.error ' + m.params.args.map(a => a.value ?? a.description).join(' ')); }); }
  async goto(url) {
    await this.ws.send('Page.navigate', { url });
    await this.waitFor('document.body && document.body.dataset.ready === "1"', 10000);
  }
  // Evaluates an expression, or (if that is not valid syntax) a function body with `return`.
  async eval(expr) {
    const run = src => this.ws.send('Runtime.evaluate', { expression: `(async () => { ${src} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
    let r = await run('return (' + expr + '\n)');
    if (r.exceptionDetails && /SyntaxError/.test(r.exceptionDetails.exception?.description || '')) r = await run(expr);
    if (r.exceptionDetails) throw new Error('eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  async waitFor(expr, timeout = 5000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { if (await this.eval(expr)) return true; } catch (_) {}
      await sleep(60);
    }
    throw new Error('Timed out waiting for: ' + expr);
  }
  async setFiles(selector, files) {
    const r = await this.ws.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
    if (!r.result.objectId) throw new Error('No element ' + selector);
    await this.ws.send('DOM.setFileInputFiles', { files, objectId: r.result.objectId });
  }
  async viewport(width, height, mobile = false) {
    await this.ws.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  }
  async screenshot(file) {
    const r = await this.ws.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  }
}

/* Minimal PNG encoder for test pictures. */
export function makePng(w, h, painter) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) { const [r, g, b] = painter(x, y); const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xFFFFFFFF; for (const b of buf) c = crcTable[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
