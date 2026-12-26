// 通用 CDP 场景驱动：node scripts/cdp-scenario.mjs <scenario.mjs> <outDir>
// 场景模块导出 default async (t) => {}，t 提供 eval / clickText / drag / key / shot / sleep
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const CHROME =
  process.env.CHROME_BIN ||
  `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const PORT = Number(process.env.CDP_PORT || 9334);
const scenarioPath = resolve(process.argv[2]);
const outDir = process.argv[3] || '/tmp/pf-shots';
const startUrl = process.env.START_URL || 'http://127.0.0.1:5178/';
mkdirSync(outDir, { recursive: true });

const child = spawn(
  CHROME,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=/tmp/pf-chrome-profile-${PORT}`,
    '--headless=new',
    '--hide-scrollbars',
    '--window-size=1280,800',
    '--force-device-scale-factor=1',
    '--enable-unsafe-swiftshader',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

const getJson = async (p) => (await fetch(`http://127.0.0.1:${PORT}${p}`)).json();
let wsUrl = null;
for (let i = 0; i < 60; i++) {
  try {
    const page = (await getJson('/json/list')).find((t) => t.type === 'page');
    if (page?.webSocketDebuggerUrl) {
      wsUrl = page.webSocketDebuggerUrl;
      break;
    }
  } catch {
    /* waiting */
  }
  await sleep(300);
}
if (!wsUrl) {
  child.kill();
  throw new Error('CDP 没起来');
}

const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});
let seq = 0;
const waits = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && waits.has(msg.id)) {
    const { res, rej } = waits.get(msg.id);
    waits.delete(msg.id);
    if (msg.error) rej(new Error(JSON.stringify(msg.error)));
    else res(msg.result);
  }
};
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++seq;
    waits.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });

const evalJs = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result?.value;
};

const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  const path = `${outDir}/${name}.png`;
  writeFileSync(path, Buffer.from(r.data, 'base64'));
  return path;
};

const mouse = (type, x, y, extra = {}) =>
  send('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    button: 'left',
    buttons: type === 'mouseReleased' ? 0 : 1,
    clickCount: 1,
    ...extra,
  });

const t = {
  sleep,
  eval: evalJs,
  shot,
  /** 按可见文字点按钮（取第一个匹配） */
  clickText: async (text, tag = 'button') => {
    const ok = await evalJs(`(() => {
      const els = [...document.querySelectorAll(${JSON.stringify(tag)})];
      const el = els.find((e) => e.textContent.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(text)});
      if (!el) return false;
      el.click();
      return true;
    })()`);
    if (!ok) throw new Error(`找不到文字为「${text}」的 ${tag}`);
    await sleep(250);
    return ok;
  },
  /** 真实指针拖动 */
  drag: async (from, to, steps = 10) => {
    await mouse('mouseMoved', from[0], from[1], { buttons: 0 });
    await sleep(60);
    await mouse('mousePressed', from[0], from[1]);
    await sleep(60);
    for (let i = 1; i <= steps; i++) {
      await mouse('mouseMoved', from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps);
      await sleep(28);
    }
    await mouse('mouseReleased', to[0], to[1], { buttons: 0 });
    await sleep(400);
  },
  click: async ([x, y]) => {
    await mouse('mouseMoved', x, y, { buttons: 0 });
    await mouse('mousePressed', x, y);
    await mouse('mouseReleased', x, y, { buttons: 0 });
    await sleep(300);
  },
  /** 原始 CDP 命令（如 Page.setDownloadBehavior） */
  send,
  key: async (key, code = key, keyCode = key === 'Enter' ? 13 : 27) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    await sleep(300);
  },
};

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: startUrl });
await sleep(4500);

const scenario = (await import(pathToFileURL(scenarioPath).href)).default;
let result;
try {
  result = await scenario(t);
} catch (e) {
  result = { error: String(e && e.stack ? e.stack.split('\n')[0] : e) };
  await shot('error');
}

ws.close();
child.kill();
console.log(JSON.stringify(result ?? null, null, 2));
