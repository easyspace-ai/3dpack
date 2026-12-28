import * as pc from 'playcanvas';
import { CELL, STEP_X, STEP_Z, GRID_MIN, GRID_MAX, cellPos, slotX, slotZ } from './config';
import { bindDevice } from './materials';
import { buildEnclosure } from './enclosure';
import { Gizmo, type Axis } from './gizmo';

/**
 * PlayCanvas 电芯 / 箱体 3D 演示
 *
 * 目的：在真渲染管线里验证"这套 3D 到底好不好看、拖拽跟不跟手"。
 * 只做视口：不做参数面板、不做工程计算（开孔、走线、干涉、DXF 都在主工程里）。
 * 单位沿用主工程：1 单位 = 1mm，Y 向上，电芯 GLB 原点在底面中心。
 */

// ── 引擎初始化
const canvas = document.getElementById('app') as HTMLCanvasElement;
const app = new pc.Application(canvas, {
  graphicsDeviceOptions: { antialias: true, alpha: false, preserveDrawingBuffer: false },
});
app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
app.setCanvasResolution(pc.RESOLUTION_AUTO);
app.start();

// 调试：把引擎实例挂到 window 上，方便在控制台里查状态
(window as any).app = app;
bindDevice(app.graphicsDevice);

const scene = app.scene;
scene.ambientLight = new pc.Color(0.022, 0.026, 0.034);
// 略压一点曝光，让蓝膜更沉、顶盖金属的高光更收
scene.exposure = 0.92;

// ── 摄影棚环境：一张程序化的等距柱状"软光箱"贴图 → 预过滤成 envAtlas
// 没有 envAtlas 的话金属（顶盖、极柱、箱体）会反射不到东西，看着像黑塑料。
function studioAtlas(): pc.Texture {
  const W = 1024;
  const H = 512;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;

  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0.0, '#e7edf5');
  grad.addColorStop(0.42, '#7d8794');
  grad.addColorStop(0.5, '#2a3038');
  grad.addColorStop(1.0, '#080a0d');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);

  const blob = (x: number, y: number, r: number, a: number) => {
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, `rgba(255,255,255,${a})`);
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  blob(W * 0.5, H * 0.16, W * 0.3, 0.85);
  blob(W * 0.13, H * 0.34, W * 0.17, 0.5);
  blob(W * 0.85, H * 0.3, W * 0.19, 0.4);

  const tex = new pc.Texture(app.graphicsDevice, {
    width: W, height: H, format: pc.PIXELFORMAT_SRGBA8, mipmaps: true, addressU: pc.ADDRESS_REPEAT,
  });
  tex.setSource(cv);
  return pc.EnvLighting.generateAtlas(tex, { size: 256 });
}
scene.envAtlas = studioAtlas();

// ── 相机（绕视点球坐标转动，行为跟主工程的 OrbitControls 类似）
const camera = new pc.Entity('camera');
camera.addComponent('camera', {
  clearColor: new pc.Color(0.031, 0.037, 0.047),
  fov: 40,
  nearClip: 2,
  farClip: 30000,
});
app.root.addChild(camera);

const view = {
  // 加了 232mm 高的箱体之后，视点抬高一点、距离收一点，箱子才不会被地面顶出去
  target: new pc.Vec3(0, 132, 0),
  yaw: 38,
  pitch: 24,
  dist: 1430,
};
function applyCamera(): void {
  const y = (view.yaw * Math.PI) / 180;
  const p = (view.pitch * Math.PI) / 180;
  const r = view.dist;
  camera.setPosition(
    view.target.x + r * Math.cos(p) * Math.sin(y),
    view.target.y + r * Math.sin(p),
    view.target.z + r * Math.cos(p) * Math.cos(y),
  );
  camera.lookAt(view.target);
}
applyCamera();

// ── 后处理：ACES 色调映射 + 4×MSAA + SSAO 与一点点泛光
const frame = new pc.CameraFrame(app, camera.camera!);
frame.rendering.toneMapping = pc.TONEMAP_ACES;
frame.rendering.samples = 4;
frame.ssao.type = pc.SSAOTYPE_COMBINE;
frame.ssao.intensity = 0.6;
frame.ssao.radius = 30;
frame.ssao.samples = 12;
frame.bloom.intensity = 0.015;
frame.update();

// ── 灯光：主光（带软阴影）+ 侧后补光
const sun = new pc.Entity('sun');
sun.addComponent('light', {
  type: 'directional',
  color: new pc.Color(1, 0.972, 0.94),
  intensity: 1.85,
  castShadows: true,
  shadowResolution: 2048,
  shadowDistance: 3000,
  shadowBias: 0.22,
  normalOffsetBias: 0.06,
  shadowType: pc.SHADOW_PCF5_32F,
} as any);
sun.setEulerAngles(52, 140, 0);
app.root.addChild(sun);

const fill = new pc.Entity('fill');
fill.addComponent('light', {
  type: 'directional',
  color: new pc.Color(0.72, 0.82, 1.0),
  intensity: 0.5,
  castShadows: false,
} as any);
fill.setEulerAngles(-24, -40, 0);
app.root.addChild(fill);

// ── 地面：深色磨砂 + 细网格，用来读阴影和尺度
function gridTexture(): pc.Texture {
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#1b2028';
  g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(120,150,185,0.16)';
  g.lineWidth = 2;
  g.strokeRect(1, 1, S - 2, S - 2);
  const tex = new pc.Texture(app.graphicsDevice, {
    width: S, height: S, format: pc.PIXELFORMAT_SRGBA8, mipmaps: true,
    addressU: pc.ADDRESS_REPEAT, addressV: pc.ADDRESS_REPEAT,
  });
  tex.setSource(cv);
  return tex;
}
const floorMat = new pc.StandardMaterial();
floorMat.diffuse = new pc.Color(0.75, 0.78, 0.82);
floorMat.diffuseMap = gridTexture();
floorMat.diffuseMapTiling = new pc.Vec2(36, 36);
floorMat.metalness = 0.0;
floorMat.gloss = 0.28;
floorMat.useMetalness = true;
floorMat.update();

const floor = new pc.Entity('floor');
floor.addComponent('render', { type: 'plane', material: floorMat, castShadows: false, receiveShadows: true });
floor.setLocalScale(9000, 1, 9000);
floor.setPosition(0, -1, 0);
app.root.addChild(floor);

// ── 箱体与箱上组件（纯展示）
const enclosure = new pc.Entity('enclosure');
app.root.addChild(enclosure);
buildEnclosure(enclosure);

// ── 贴地高亮片
function haloMaterial(color: pc.Color, opacity: number): pc.StandardMaterial {
  const m = new pc.StandardMaterial();
  m.diffuse = new pc.Color(0, 0, 0);
  m.emissive = color;
  m.blendType = pc.BLEND_ADDITIVE;
  m.opacity = opacity;
  m.depthWrite = false;
  m.useLighting = false;
  m.cull = pc.CULLFACE_NONE;
  m.update();
  return m;
}
function makeHalo(color: pc.Color, opacity: number): pc.Entity {
  const e = new pc.Entity('halo');
  e.addComponent('render', { type: 'plane', material: haloMaterial(color, opacity), castShadows: false, receiveShadows: false });
  // 比电芯底面略大一圈，才不会被电芯本体盖住，形成贴地的高亮边框
  e.setLocalScale(STEP_X * 1.12, 1, STEP_Z * 1.04);
  e.enabled = false;
  app.root.addChild(e);
  return e;
}
const haloHover = makeHalo(new pc.Color(0.35, 0.75, 1.0), 0.14);
const haloWarn = makeHalo(new pc.Color(1.0, 0.32, 0.28), 0.42);

// ── 电芯
interface Cell {
  root: pc.Entity;
  i: number;
  j: number;
}
const cells: Cell[] = [];
const occupied = new Map<string, Cell>();
const key = (i: number, j: number): string => `${i},${j}`;

function refreshOccupancy(): void {
  occupied.clear();
  for (const c of cells) occupied.set(key(c.i, c.j), c);
}

let cellProto: pc.Entity | null = null;
function addCell(i: number, j: number): Cell {
  const root = cellProto!.clone() as pc.Entity;
  // 克隆会继承原型上的 enabled=false（原型是为了只保留一份网格才隐藏的），这里必须显式打开
  root.enabled = true;
  app.root.addChild(root);
  root.setPosition(cellPos(i, j));
  const cell: Cell = { root, i, j };
  cells.push(cell);
  occupied.set(key(i, j), cell);
  updateHud();
  return cell;
}

// ── 拖拽手柄
const gizmo = new Gizmo(app);

// ── HUD
const elFps = document.getElementById('fps')!;
const elCount = document.getElementById('count')!;
const elDc = document.getElementById('dc')!;
const elSelName = document.getElementById('selName')!;
const elSelPos = document.getElementById('selPos')!;
let selected: Cell | null = null;

// 选中高亮：直接给选中那颗电芯的材质加自发光（贴地光环会被电芯本体盖住，几乎看不见）
let glowSwaps: { mi: pc.MeshInstance; glow: any }[] = [];
function setSelection(c: Cell | null): void {
  for (const g of glowSwaps) g.mi.material = g.glow.__orig;
  glowSwaps = [];
  selected = c;
  // 调试用：控制台里能直接看到当前选中的是哪一颗
  (window as any).__sel = c;
  if (!c) {
    gizmo.show(null);
    return;
  }

  const seen = new Map<any, any>();
  const walk = (e: pc.Entity): void => {
    const rc = e.render;
    if (rc) {
      for (const mi of rc.meshInstances as any[]) {
        const orig = mi.material;
        if (!orig || orig.emissive === undefined) continue;
        let glow = seen.get(orig);
        if (!glow) {
          glow = orig.clone();
          glow.emissive = new pc.Color(0.045, 0.24, 0.5);
          glow.emissiveIntensity = 0.9;
          glow.update();
          glow.__orig = orig;
          seen.set(orig, glow);
        }
        glowSwaps.push({ mi, glow });
        mi.material = glow;
      }
    }
    for (const ch of e.children) walk(ch as pc.Entity);
  };
  walk(c.root);
  gizmo.show(Gizmo.at(c.root.getPosition()));
}

function updateHud(): void {
  elCount.textContent = String(cells.length);
}
function updateSelHud(): void {
  if (!selected) {
    elSelName.textContent = '未选中';
    elSelPos.textContent = '点一颗电芯开始';
    return;
  }
  elSelName.textContent = `电芯 #${cells.indexOf(selected) + 1}`;
  const p = selected.root.getPosition();
  const h = p.y > 0.5 ? ` · 高度 ${Math.round(p.y)}` : '';
  elSelPos.textContent = `格位 (${selected.i}, ${selected.j}) · ${Math.round(p.x)} / ${Math.round(p.z)} mm${h}`;
}

// ── 拾取：电芯都是轴对齐盒子，直接做射线-AABB
interface Wood {
  o: pc.Vec3;
  d: pc.Vec3;
}
function screenRay(sx: number, sy: number): Wood {
  const cam = camera.camera!;
  const start = cam.screenToWorld(sx, sy, cam.nearClip);
  const end = cam.screenToWorld(sx, sy, cam.farClip);
  const d = end.clone().sub(start).normalize();
  return { o: start, d };
}

function hitCell(ray: Wood): Cell | null {
  let best: Cell | null = null;
  let bestT = Infinity;
  const hx = CELL.t / 2 + 2;
  const hz = CELL.z / 2 + 2;
  const hy = CELL.h / 2;
  for (const c of cells) {
    const cx = c.root.getPosition();
    const ox = ray.o.x - cx.x;
    const oy = ray.o.y - (cx.y + hy);
    const oz = ray.o.z - cx.z;
    let tmin = -Infinity;
    let tmax = Infinity;
    const slab = (o: number, d: number, h: number): boolean => {
      if (Math.abs(d) < 1e-9) return Math.abs(o) <= h;
      let t1 = (-h - o) / d;
      let t2 = (h - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      return tmax >= tmin;
    };
    if (!slab(ox, ray.d.x, hx)) continue;
    if (!slab(oy, ray.d.y, hy)) continue;
    if (!slab(oz, ray.d.z, hz)) continue;
    if (tmin > 0 && tmin < bestT) {
      bestT = tmin;
      best = c;
    }
  }
  return best;
}

function groundHit(ray: Wood, y = 0): pc.Vec3 | null {
  if (Math.abs(ray.d.y) < 1e-6) return null;
  const t = (y - ray.o.y) / ray.d.y;
  if (t <= 0) return null;
  return ray.o.clone().add(ray.d.clone().mulScalar(t));
}

// ── 相机 / 拖拽状态
type Mode = 'none' | 'orbit' | 'pan' | 'drag' | 'axis';
let mode: Mode = 'none';
let px = 0;
let py = 0;
let dragOffset = new pc.Vec3();
let dragFrom = { i: 0, j: 0 };
let moved = false;
/** 手柄拖拽：记录按下时的电芯底面位置与手柄高度 */
let axisDrag: { axis: Axis; base: pc.Vec3; handle: pc.Vec3; startPy: number } | null = null;

function pointer(e: PointerEvent): { x: number; y: number } {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  const p = pointer(e);
  px = p.x;
  py = p.y;
  moved = false;

  if (e.button === 2 || e.button === 1) {
    mode = 'pan';
    canvas.style.cursor = 'grabbing';
    return;
  }

  const ray = screenRay(p.x, p.y);

  // 手柄优先：命中箭头就进入"沿轴拖"
  if (selected) {
    const ax = gizmo.hit(ray);
    if (ax) {
      const base = selected.root.getPosition().clone();
      axisDrag = { axis: ax, base, handle: Gizmo.at(base), startPy: p.y };
      dragFrom = { i: selected.i, j: selected.j };
      mode = 'axis';
      canvas.style.cursor = 'grabbing';
      return;
    }
  }

  const hit = hitCell(ray);
  if (hit) {
    setSelection(hit);
    if (e.altKey) {
      // ⌥+拖动：原地留一个，拖出来的是新复制的一颗
      const copy = addCell(hit.i, hit.j);
      setSelection(copy);
      const g = groundHit(ray);
      dragOffset.copy(g ? g.clone().sub(copy.root.getPosition()) : new pc.Vec3());
      dragFrom = { i: copy.i, j: copy.j };
    } else {
      const g = groundHit(ray);
      dragOffset.copy(g ? g.clone().sub(hit.root.getPosition()) : new pc.Vec3());
      dragFrom = { i: hit.i, j: hit.j };
    }
    mode = 'drag';
    canvas.style.cursor = 'grabbing';
    updateSelHud();
    return;
  }

  setSelection(null);
  updateSelHud();
  mode = 'orbit';
});

canvas.addEventListener('pointermove', (e) => {
  const p = pointer(e);
  const dx = p.x - px;
  const dy = p.y - py;

  if (mode === 'orbit') {
    if (dx || dy) moved = true;
    view.yaw -= dx * 0.28;
    view.pitch = Math.min(84, Math.max(4, view.pitch + dy * 0.22));
    applyCamera();
  } else if (mode === 'pan') {
    if (dx || dy) moved = true;
    const right = (camera.right as pc.Vec3).clone();
    const up = (camera.up as pc.Vec3).clone();
    const k = view.dist * 0.0016;
    view.target.add(right.mulScalar(-dx * k)).add(up.mulScalar(dy * k));
    applyCamera();
  } else if (mode === 'drag' && selected) {
    if (dx || dy) moved = true;
    const ray = screenRay(p.x, p.y);
    const g = groundHit(ray);
    if (g) {
      selected.root.setPosition(g.x - dragOffset.x, 0, g.z - dragOffset.z);
      const np = selected.root.getPosition();
      const si = slotX(np.x);
      const sj = slotZ(np.z);
      const occ = occupied.get(key(si, sj));
      const blocked = !!occ && occ !== selected;
      haloWarn.enabled = blocked;
      const wp = cellPos(si, sj);
      haloWarn.setPosition(wp.x, 1.3, wp.z);
    }
  } else if (mode === 'axis' && selected && axisDrag) {
    if (dx || dy) moved = true;
    const ray = screenRay(p.x, p.y);
    const base = axisDrag.base;
    if (axisDrag.axis === 'y') {
      // 用"从按下到当前"的总位移，而不是每一帧的增量，否则高度会一直从小往大弹回
      const mm = -(p.y - axisDrag.startPy) * view.dist * 0.0022;
      const ny = Math.max(0, Math.min(600, base.y + mm));
      const snapped = Math.round(ny / 5) * 5;
      selected.root.setPosition(base.x, snapped, base.z);
    } else if (axisDrag.axis === 'x') {
      const d = gizmo.axisDelta('x', ray, axisDrag.handle, 0, view.dist);
      const raw = base.x + d;
      // 吸附到格位中心，和格位规则保持一致
      const sx = cellPos(slotX(raw), 0).x;
      selected.root.setPosition(sx, base.y, base.z);
    } else {
      const d = gizmo.axisDelta('z', ray, axisDrag.handle, 0, view.dist);
      const raw = base.z + d;
      const sz = cellPos(0, slotZ(raw)).z;
      selected.root.setPosition(base.x, base.y, sz);
    }
    const np = selected.root.getPosition();
    const occ = occupied.get(key(slotX(np.x), slotZ(np.z)));
    const blocked = !!occ && occ !== selected;
    haloWarn.enabled = blocked;
    const wp = cellPos(slotX(np.x), slotZ(np.z));
    haloWarn.setPosition(wp.x, 1.3, wp.z);
  } else {
    // 悬停高亮
    const ray = screenRay(p.x, p.y);
    const onGizmo = !!gizmo.hit(ray);
    const hit = onGizmo ? null : hitCell(ray);
    canvas.style.cursor = onGizmo ? 'grab' : hit ? 'grab' : 'default';
    if (hit && hit !== selected) {
      haloHover.enabled = true;
      haloHover.setPosition(hit.root.getPosition().x, 0.9, hit.root.getPosition().z);
    } else {
      haloHover.enabled = false;
    }
  }

  px = p.x;
  py = p.y;
});

function endDrag(): void {
  if ((mode === 'drag' || mode === 'axis') && selected) {
    const pos = selected.root.getPosition();
    const i = Math.max(GRID_MIN, Math.min(GRID_MAX, slotX(pos.x)));
    const j = Math.max(GRID_MIN, Math.min(GRID_MAX, slotZ(pos.z)));
    // 用手柄拖的，高度保持不动；直接在地上拖的，落回地面
    const keepY = mode === 'axis' ? pos.y : 0;
    // 落点被别的电芯占着就退回原格位（工程上宁可不动，也不要叠在一起）
    const occupant = occupied.get(key(i, j));
    if (occupant && occupant !== selected) {
      selected.i = dragFrom.i;
      selected.j = dragFrom.j;
      selected.root.setPosition(cellPos(dragFrom.i, dragFrom.j));
    } else {
      occupied.delete(key(selected.i, selected.j));
      selected.i = i;
      selected.j = j;
      selected.root.setPosition(cellPos(i, j).x, keepY, cellPos(i, j).z);
      refreshOccupancy();
    }
    gizmo.show(Gizmo.at(selected.root.getPosition()));
    updateSelHud();
  }
  if (!moved && mode === 'drag') updateSelHud();
  axisDrag = null;
  mode = 'none';
  canvas.style.cursor = 'default';
  haloWarn.enabled = false;
}

canvas.addEventListener('pointerup', (e) => {
  endDrag();
  canvas.releasePointerCapture(e.pointerId);
});
canvas.addEventListener('pointercancel', () => endDrag());

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  view.dist = Math.max(300, Math.min(6000, view.dist * (1 + Math.sign(e.deltaY) * 0.08)));
  applyCamera();
}, { passive: false });

// ── 键盘：方向键阵列复制、Del 删除、R 复位、~ 换圆柱
let cylMode = false;
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    setSelection(null);
    updateSelHud();
    return;
  }
  if (!selected) return;

  if (e.key === 'Backspace' || e.key === 'Delete') {
    e.preventDefault();
    const idx = cells.indexOf(selected);
    if (idx >= 0) {
      occupied.delete(key(selected.i, selected.j));
      selected.root.destroy();
      cells.splice(idx, 1);
      setSelection(null);
      updateHud();
      updateSelHud();
    }
    return;
  }

  // 方向键：按相机朝向在"上下左右"复制一颗（也就是主工程里那种拖出去复制的感觉）
  const dirs: Record<string, [number, number]> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  };
  const d = dirs[e.key];
  if (!d) return;
  e.preventDefault();

  // 世界轴 ↔ 屏幕方向：以相机 yaw 决定"屏幕上下左右"落在哪两个格子轴上
  const yaw = ((Math.round(view.yaw / 90) * 90) % 360 + 360) % 360;
  const [du, dv] = d;
  let gi = du;
  let gj = dv;
  if (yaw === 90) { gi = -dv; gj = du; }
  else if (yaw === 180) { gi = -du; gj = -dv; }
  else if (yaw === 270) { gi = dv; gj = -du; }

  // 顺着方向往外找第一个空格，找不到就叠一格（不阻止）
  let ni = selected.i;
  let nj = selected.j;
  for (let k = 0; k < 24; k++) {
    ni += gi;
    nj += gj;
    if (!occupied.get(key(ni, nj))) break;
  }
  const c = addCell(ni, nj);
  setSelection(c);
  updateSelHud();
});

window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'r' || e.metaKey || e.ctrlKey) return;
  // R：把超出初始 4×3 的复制体全部回收，回到初始排布
  for (const c of [...cells]) {
    if (c.i < 0 || c.i > 3 || c.j < 0 || c.j > 2) {
      occupied.delete(key(c.i, c.j));
      c.root.destroy();
      cells.splice(cells.indexOf(c), 1);
    } else {
      c.root.setPosition(cellPos(c.i, c.j));
    }
  }
  setSelection(null);
  refreshOccupancy();
  updateHud();
  updateSelHud();
});

// ── FPS + 手柄跟随
let frames = 0;
let last = performance.now();
app.on('update', () => {
  frames++;
  const now = performance.now();
  if (now - last >= 500) {
    elFps.textContent = String(Math.round((frames * 1000) / (now - last)));
    const dc = (app as any).stats?.drawCalls?.total;
    if (typeof dc === 'number') elDc.textContent = String(dc);
    frames = 0;
    last = now;
  }
  if (selected) gizmo.show(Gizmo.at(selected.root.getPosition()));
});

// ── 装载电芯模型，摆出 4×3 = 12 颗
const loadEl = document.getElementById('load')!;

function start(url: string): void {
  app.assets.loadFromUrl(url, 'container', (err, asset) => {
    if (err || !asset) {
      loadEl.textContent = '模型加载失败：' + (err ?? 'unknown');
      return;
    }
    const res = asset.resource as any;
    if (cellProto) {
      cellProto.destroy();
      cellProto = null;
    }
    setSelection(null);
    const proto = res.instantiateRenderEntity() as pc.Entity;
    proto.enabled = false;
    app.root.addChild(proto);
    cellProto = proto;

    cells.forEach((c) => c.root.destroy());
    cells.length = 0;
    occupied.clear();
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 3; j++) addCell(i, j);
    }
    refreshOccupancy();
    updateHud();
    updateSelHud();
    loadEl.style.opacity = '0';
    setTimeout(() => {
      if (loadEl.parentElement) loadEl.remove();
    }, 450);
  });
}
start('models/eve-280.glb');

// 圆柱电芯切换（按 ~ 键），验证另一类资产在同一个视口里也能直接换
window.addEventListener('keydown', (e) => {
  if (e.key !== '`') return;
  cylMode = !cylMode;
  start(cylMode ? 'models/cyl-21700.glb' : 'models/eve-280.glb');
});
