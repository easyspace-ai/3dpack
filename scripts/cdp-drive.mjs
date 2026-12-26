// 无依赖 CDP 驱动：用本机缓存的 Chromium 打开 dev 页面，做真实指针拖动 + 截图
// 用法：node scripts/cdp-drive.mjs <url> <outDir>
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const CHROME = process.env.CHROME_BIN;
const PORT = 9333;
const url = process.argv[2] || 'http://127.0.0.1:5178/';
const outDir = process.argv[3] || '/tmp/pf-shots';
mkdirSync(outDir, { recursive: true });

const child = spawn(
  CHROME,
  [
    `--remote-debugging-port=${PORT}`,
    '--user-data-dir=/tmp/pf-chrome-profile',
    '--headless=new',
    '--hide-scrollbars',
    '--window-size=1280,800',
    '--force-device-scale-factor=1',
    '--use-gl=angle',
    '--use-angle=metal',
    '--enable-unsafe-swiftshader',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

const getJson = async (p) => {
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`);
  return r.json();
};

let wsUrl = null;
for (let i = 0; i < 60; i++) {
  try {
    const list = await getJson('/json/list');
    const page = list.find((t) => t.type === 'page');
    if (page?.webSocketDebuggerUrl) {
      wsUrl = page.webSocketDebuggerUrl;
      break;
    }
  } catch {
    /* not up yet */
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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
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

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url });
await sleep(4500);

const out = {};
out.title = await evalJs('document.title');
out.text = (await evalJs('document.body.innerText')).slice(0, 120);
out.canvas = await evalJs(
  `(() => { const c = document.querySelector('canvas'); return c ? [c.width, c.height] : null; })()`,
);
out.shot0 = await shot('00-initial');

// 画布区域：右侧面板默认展开（宽窗口）→ 画布约 0..954
const canvasBox = await evalJs(
  `(() => { const c = document.querySelector('canvas'); const r = c.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`,
);
out.canvasBox = canvasBox;

// 试拖：从左中位置往右拖一段（是否能抓到开孔/元器件手柄看运气，先记录提示文字变化）
const [cx, cy, cw, ch] = canvasBox;
const sx = cx + cw * 0.45;
const sy = cy + ch * 0.5;
await mouse('mouseMoved', sx, sy, { buttons: 0 });
await mouse('mousePressed', sx, sy);
for (let i = 1; i <= 8; i++) {
  await mouse('mouseMoved', sx + i * 6, sy + i * 2);
  await sleep(30);
}
await mouse('mouseReleased', sx + 48, sy + 16, { buttons: 0 });
await sleep(600);
out.hintAfterDrag = await evalJs(
  `(() => { const f = document.querySelector('footer'); return f ? f.innerText.replace(/\\n/g, ' | ') : ''; })()`,
);
out.dragBar = await evalJs(`(() => { const d = document.querySelector('.dragbar'); return d ? d.innerText.replace(/\\n/g, ' ') : null; })()`);
out.shot1 = await shot('01-after-drag');

ws.close();
child.kill();
console.log(JSON.stringify(out, null, 2));
