import * as pc from 'playcanvas';

/**
 * 材质与贴图工厂
 *
 * 箱体这批零件是纯展示的：不做参数化建模，只求"看起来像一个真的 Pack"。
 * 所以材质偏向"工业件"：深色阳极氧化铝、暖铜、哑光黑塑料、半透明玻璃纤维板。
 */

export interface PbrOpts {
  diffuse?: pc.Color;
  metalness?: number;
  gloss?: number;
  emissive?: pc.Color;
  opacity?: number;
  blend?: number;
  depthWrite?: boolean;
  cull?: number;
  diffuseMap?: pc.Texture;
  tiling?: pc.Vec2;
  useMetalness?: boolean;
}

export function pbr(o: PbrOpts = {}): pc.StandardMaterial {
  const m = new pc.StandardMaterial();
  m.diffuse = o.diffuse ?? new pc.Color(0.6, 0.62, 0.66);
  m.useMetalness = o.useMetalness ?? true;
  m.metalness = o.metalness ?? 0;
  m.gloss = o.gloss ?? 0.4;
  if (o.emissive) m.emissive = o.emissive;
  if (o.opacity !== undefined) {
    m.opacity = o.opacity;
    m.blendType = o.blend ?? pc.BLEND_NORMAL;
  }
  if (o.depthWrite === false) m.depthWrite = false;
  if (o.cull !== undefined) m.cull = o.cull;
  if (o.diffuseMap) {
    m.diffuseMap = o.diffuseMap;
    if (o.tiling) m.diffuseMapTiling = o.tiling;
  }
  m.update();
  return m;
}

/** 深色阳极氧化铝（箱体主材） */
export const aluDark = (): pc.StandardMaterial =>
  pbr({ diffuse: new pc.Color(0.34, 0.37, 0.43), metalness: 0.7, gloss: 0.52 });

/** 稍亮的机加工铝（边条、加强件） */
export const aluLight = (): pc.StandardMaterial =>
  pbr({ diffuse: new pc.Color(0.42, 0.46, 0.52), metalness: 0.9, gloss: 0.62 });

/** 铜排 */
export const copper = (): pc.StandardMaterial =>
  pbr({ diffuse: new pc.Color(0.78, 0.42, 0.2), metalness: 1, gloss: 0.55 });

/** 哑光黑塑料（接插件、线束） */
export const plasticBlack = (): pc.StandardMaterial =>
  pbr({ diffuse: new pc.Color(0.045, 0.05, 0.06), metalness: 0, gloss: 0.42 });

/** PCB / 保护板 */
export const pcb = (): pc.StandardMaterial =>
  pbr({ diffuse: new pc.Color(0.05, 0.12, 0.09), metalness: 0.1, gloss: 0.5 });

/** 箱内绝缘垫（浅灰蓝棉/环氧） */
export const insulator = (): pc.StandardMaterial =>
  pbr({ diffuse: new pc.Color(0.34, 0.4, 0.48), metalness: 0, gloss: 0.18 });

/** 半透明玻璃纤维盖板 */
export const gfCover = (): pc.StandardMaterial =>
  pbr({
    diffuse: new pc.Color(0.72, 0.78, 0.86),
    metalness: 0,
    gloss: 0.55,
    opacity: 0.28,
    depthWrite: false,
    cull: pc.CULLFACE_NONE,
  });

/** 自发光片（标签、指示灯、手柄） */
export function glow(color: pc.Color, opacity = 1): pc.StandardMaterial {
  return pbr({
    diffuse: new pc.Color(0, 0, 0),
    emissive: color,
    metalness: 0,
    gloss: 0,
    opacity,
    blend: pc.BLEND_ADDITIVE,
    depthWrite: false,
  });
}

/** 把 canvas 转成引擎贴图 */
export function canvasTexture(cv: HTMLCanvasElement, clamp = true): pc.Texture {
  const tex = new pc.Texture(device(), {
    width: cv.width,
    height: cv.height,
    format: pc.PIXELFORMAT_SRGBA8,
    mipmaps: true,
    addressU: clamp ? pc.ADDRESS_CLAMP_TO_EDGE : pc.ADDRESS_REPEAT,
    addressV: clamp ? pc.ADDRESS_CLAMP_TO_EDGE : pc.ADDRESS_REPEAT,
  });
  tex.setSource(cv);
  return tex;
}

/** 由 canvasTexture 调用，engineless 的全局设备引用（main.ts 启动时注入） */
let deviceRef: pc.GraphicsDevice | null = null;
export function bindDevice(d: pc.GraphicsDevice): void {
  deviceRef = d;
}
export function device(): pc.GraphicsDevice {
  if (!deviceRef) throw new Error('bindDevice() 未调用');
  return deviceRef;
}

/** 侧板散热网孔：金属底 + 深色孔阵 */
export function ventTexture(): pc.Texture {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#2b323c';
  g.fillRect(0, 0, S, S);
  for (let y = 10; y < S; y += 20) {
    for (let x = 10; x < S; x += 20) {
      const r = 4.2;
      const grd = g.createRadialGradient(x, y, 0, x, y, r + 1.6);
      grd.addColorStop(0, '#080a0d');
      grd.addColorStop(0.75, '#0b0e12');
      grd.addColorStop(1, '#39414d');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(x, y, r + 1.6, 0, Math.PI * 2);
      g.fill();
    }
  }
  return canvasTexture(cv, false);
}

/** 铭牌：银底黑字 */
export function nameplateTexture(): pc.Texture {
  const W = 512;
  const H = 256;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, W, H);
  grd.addColorStop(0, '#e8ecf2');
  grd.addColorStop(1, '#b9c2ce');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#161b22';
  g.font = 'bold 64px "Helvetica Neue", Arial, sans-serif';
  g.fillText('PACKFORGE', 34, 92);
  g.font = '32px "Helvetica Neue", Arial, sans-serif';
  g.fillStyle = '#2a323d';
  g.fillText('51.2V · 280Ah · 14.3kWh', 34, 146);
  g.fillText('PACK-12S1P  LF280K', 34, 190);
  g.strokeStyle = '#8d97a4';
  g.lineWidth = 6;
  g.strokeRect(3, 3, W - 6, H - 6);
  return canvasTexture(cv);
}
