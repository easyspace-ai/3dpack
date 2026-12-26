import * as THREE from 'three';
import type { Part } from '../doc/types';

/**
 * 面板件外观（v4.4）：把「一块彩色方块」换成能认出是什么的实体造型。
 * 局部坐标系：面板外表面为 z=0，+z 朝箱外，-z 入腔；x=宽，y=高，单位 mm。
 * 全部用几何体 + 程序化贴图拼，不依赖任何外部模型文件。
 */

export interface PartLookCtx {
  volts: number;
  ah: number;
  sp: string;
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();

function mat(color: string, metal = 0.3, rough = 0.5): THREE.MeshStandardMaterial {
  const key = `${color}|${metal}|${rough}`;
  const hit = matCache.get(key);
  if (hit) return hit;
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), metalness: metal, roughness: rough });
  matCache.set(key, m);
  return m;
}

const texCache = new Map<string, THREE.Texture>();

function canvasTex(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.Texture {
  const hit = texCache.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d');
  if (g) draw(g);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  texCache.set(key, tex);
  return tex;
}

/** 仪表屏：黑底 + 绿色数码，字就是当前工程的电压/容量/串并 */
function screenTex(ctx: PartLookCtx): THREE.Texture {
  const key = `scr|${ctx.volts}|${ctx.ah}|${ctx.sp}`;
  return canvasTex(key, 512, 256, (g) => {
    g.fillStyle = '#0a0e12';
    g.fillRect(0, 0, 512, 256);
    // 屏内细网格，像点阵屏
    g.strokeStyle = 'rgba(80,255,170,0.07)';
    g.lineWidth = 1;
    for (let x = 0; x < 512; x += 16) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, 256);
      g.stroke();
    }
    for (let y = 0; y < 256; y += 16) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(512, y);
      g.stroke();
    }
    g.fillStyle = '#6effc2';
    g.font = 'bold 30px ui-monospace, Menlo, monospace';
    g.fillText(ctx.sp, 26, 46);
    g.textAlign = 'right';
    g.font = 'bold 26px ui-monospace, Menlo, monospace';
    g.fillText(`${ctx.ah.toFixed(0)}Ah`, 486, 46);
    g.textAlign = 'left';
    g.font = 'bold 96px ui-monospace, Menlo, monospace';
    const big = ctx.volts.toFixed(1);
    g.fillText(big, 26, 168);
    g.font = 'bold 34px ui-monospace, Menlo, monospace';
    g.fillText('V', 30 + g.measureText(big).width, 166);
    g.fillStyle = '#2f8f68';
    g.fillRect(26, 196, 460, 3);
    g.fillStyle = '#4bd39a';
    g.font = 'bold 20px ui-monospace, Menlo, monospace';
    g.fillText('PACKFORGE · BMS', 26, 232);
  });
}

/** 警示贴：黄黑斜条 + 白底黑字 */
function warnTex(): THREE.Texture {
  return canvasTex('warn', 384, 144, (g) => {
    g.fillStyle = '#f0c020';
    g.fillRect(0, 0, 384, 144);
    g.strokeStyle = '#161616';
    g.lineWidth = 18;
    for (let x = -144; x < 420; x += 48) {
      g.beginPath();
      g.moveTo(x, 144);
      g.lineTo(x + 144, 0);
      g.stroke();
    }
    g.fillStyle = 'rgba(22,22,22,0.92)';
    g.fillRect(0, 44, 384, 56);
    g.fillStyle = '#ffd24a';
    g.font = 'bold 40px system-ui, "PingFang SC", sans-serif';
    g.textAlign = 'center';
    g.fillText('高压危险', 192, 89);
  });
}

/** 铭牌/标签底纹：白底黑字 */
function nameTex(text: string): THREE.Texture {
  return canvasTex(`nm|${text}`, 256, 64, (g) => {
    g.fillStyle = '#f2f5f8';
    g.fillRect(0, 0, 256, 64);
    g.strokeStyle = '#9aa5b2';
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, 253, 61);
    g.fillStyle = '#1a1f26';
    g.font = 'bold 34px ui-monospace, Menlo, monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 128, 34);
  });
}

function box(w: number, h: number, d: number): THREE.BoxGeometry {
  return new THREE.BoxGeometry(Math.max(0.6, w), Math.max(0.6, h), Math.max(0.6, d));
}

/** 沿 z 轴的圆柱（three 默认沿 y） */
function disc(r: number, h: number, seg = 28): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(Math.max(0.4, r), Math.max(0.4, r), Math.max(0.3, h), seg);
  g.rotateX(Math.PI / 2);
  return g;
}

function add(g: THREE.Group, geo: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  g.add(m);
  return m;
}

export function buildPartLook(p: Part, ctx: PartLookCtx): THREE.Group {
  const g = new THREE.Group();
  const w = Math.max(6, p.size[0]);
  const h = Math.max(6, p.size[1]);
  const d = Math.max(1, p.depth);
  const r = Math.min(w, h) / 2;

  switch (p.kind) {
    case 'display': {
      const body = mat('#20262e', 0.5, 0.42);
      const frame = mat('#2b3239', 0.55, 0.35);
      const bezel = mat('#15191e', 0.3, 0.6);
      add(g, box(w * 0.98, h * 0.94, d + 2), body, 0, 0, -d / 2 + 1);
      add(g, box(w, h, 3.4), mat('#aeb8c4', 0.9, 0.22), 0, 0, 1.7);
      add(g, box(w - 2, h - 2, 3.2), frame, 0, 0, 2.2);
      add(g, box(w - 5, h - 5, 1.6), bezel, 0, 0, 4.1);
      const tex = screenTex(ctx);
      const sm = new THREE.MeshStandardMaterial({
        color: 0xffffff, map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1.3,
        metalness: 0, roughness: 0.35,
      });
      const sw = w - 13;
      const sh = (sw * 256) / 512;
      add(g, new THREE.PlaneGeometry(sw, Math.min(sh, h - 12)), sm, 0, 0.6, 4.8);
      // 屏下三颗蓝色功能键
      const key = mat('#2f7fe0', 0.2, 0.5);
      const ky = -h / 2 + 4.2;
      for (const dx of [-w * 0.16, 0, w * 0.16]) add(g, disc(2.1, 1.4, 16), key, dx, ky, 4.2);
      break;
    }
    case 'switch': {
      const base = mat('#e8b81c', 0.25, 0.55);
      const silver = mat('#c3cbd6', 0.85, 0.28);
      const red = mat('#d8322a', 0.1, 0.45);
      const dark = mat('#8c1c18', 0.1, 0.6);
      add(g, disc(r, 3.2), base, 0, 0, 1.6);
      add(g, disc(r * 0.78, 5.2), silver, 0, 0, 4.5);
      add(g, new THREE.TorusGeometry(r * 0.78, 1.1, 10, 32), dark, 0, 0, 7.1);
      add(g, disc(r * 0.66, Math.max(6, d * 0.42)), red, 0, 0, 8 + Math.max(3, d * 0.21));
      const cap = new THREE.SphereGeometry(r * 0.66, 26, 14, 0, Math.PI * 2, 0, Math.PI / 2);
      cap.scale(1, 1, 0.55);
      add(g, cap, red, 0, 0, 8 + Math.max(6, d * 0.42));
      break;
    }
    case 'breaker': {
      const shell = mat('#d7dce3', 0.2, 0.55);
      const face = mat('#eef2f6', 0.1, 0.5);
      const black = mat('#1c1f23', 0.2, 0.55);
      const plate = mat('#f4f6f8', 0.05, 0.5);
      add(g, box(w * 0.96, h * 0.96, d * 0.82), shell, 0, 0, -d * 0.41);
      add(g, box(w, h, 2.6), face, 0, 0, 1.3);
      // 面板分缝 + 凹槽，远看也能认出是空开
      add(g, box(w * 0.9, 1.2, 0.6), black, 0, h * 0.44, 2.7);
      add(g, box(w * 0.9, 1.2, 0.6), black, 0, -h * 0.44, 2.7);
      add(g, box(w * 0.36, h * 0.5, 1.2), shell, 0, h * 0.06, 2.3);
      const lever = add(g, box(w * 0.3, h * 0.34, Math.max(10, d * 0.34)), black, 0, h * 0.1, Math.max(7, d * 0.17));
      lever.rotation.x = -0.22;
      add(g, box(w * 0.5, h * 0.18, 1), plate, 0, -h * 0.3, 2.8);
      const nm = nameTex('C63');
      add(g, new THREE.PlaneGeometry(w * 0.44, h * 0.14), new THREE.MeshStandardMaterial({
        color: 0xffffff, map: nm, metalness: 0, roughness: 0.55,
      }), 0, -h * 0.3, 3.35);
      for (const dx of [-w * 0.38, w * 0.38]) add(g, disc(2.2, 2, 12), black, dx, h * 0.36, 2.9);
      break;
    }
    case 'charge': {
      const shell = mat('#2a3037', 0.35, 0.55);
      const inner = mat('#3b434d', 0.4, 0.5);
      const hole = mat('#0d1013', 0.1, 0.8);
      const pin = mat('#d9c07a', 0.9, 0.3);
      const ring = mat('#c8d0da', 0.9, 0.25);
      add(g, disc(r, 6), shell, 0, 0, 3);
      add(g, disc(r * 0.8, 4), inner, 0, 0, 6.4);
      add(g, disc(r * 0.56, 2.4), hole, 0, 0, 8.4);
      add(g, new THREE.TorusGeometry(r * 0.86, 1.3, 10, 34), ring, 0, 0, 8.4);
      // 2 大 3 小插针：直流双芯 + 信号
      add(g, disc(r * 0.13, 5, 16), pin, -r * 0.2, r * 0.16, 10.2);
      add(g, disc(r * 0.13, 5, 16), pin, r * 0.2, r * 0.16, 10.2);
      for (const [dx, dy] of [[-r * 0.2, -r * 0.24], [0, -r * 0.34], [r * 0.2, -r * 0.24]]) {
        add(g, disc(r * 0.05, 4, 10), pin, dx, dy, 9.8);
      }
      break;
    }
    case 'connector': {
      const shell = mat('#b9c3cf', 0.8, 0.32);
      const rubber = mat('#16191d', 0.15, 0.75);
      const bolt = mat('#e2e8ef', 0.95, 0.2);
      add(g, box(w * 0.98, h * 0.94, d * 0.55), shell, 0, 0, -d * 0.27 + 1);
      for (const dx of [-w * 0.23, w * 0.23]) {
        add(g, disc(h * 0.2, Math.max(8, d * 0.62)), shell, dx, -h * 0.04, Math.max(5, d * 0.3));
        add(g, disc(h * 0.13, Math.max(9, d * 0.66)), rubber, dx, -h * 0.04, Math.max(5.5, d * 0.32));
      }
      for (const [dx, dy] of [[-w * 0.42, h * 0.38], [w * 0.42, h * 0.38], [-w * 0.42, -h * 0.38], [w * 0.42, -h * 0.38]]) {
        add(g, disc(2.2, 2.6, 12), bolt, dx, dy, 3.2);
      }
      break;
    }
    case 'valve': {
      const silver = mat('#c9d2dd', 0.9, 0.28);
      const cap = mat('#9aa5b2', 0.85, 0.35);
      const dark = mat('#12161a', 0.1, 0.8);
      add(g, disc(r, 3), silver, 0, 0, 1.5);
      add(g, new THREE.TorusGeometry(r * 0.9, 1.1, 10, 30), cap, 0, 0, 3.2);
      add(g, disc(r * 0.62, Math.max(5, d * 0.5)), cap, 0, 0, Math.max(4, d * 0.25) + 2);
      for (const [dx, dy] of [[-r * 0.3, 0], [r * 0.3, 0], [0, -r * 0.3], [0, r * 0.3]]) {
        add(g, disc(r * 0.11, 1.6, 12), dark, dx, dy, Math.max(7, d * 0.5) + 2.2);
      }
      break;
    }
    case 'fuse': {
      const yellow = mat('#e0a41c', 0.35, 0.5);
      const metal = mat('#cfd6df', 0.9, 0.25);
      const dark = mat('#20242a', 0.2, 0.6);
      add(g, box(w * 0.62, h * 0.86, Math.max(8, d * 0.55)), yellow, 0, 0, -d * 0.27);
      add(g, box(w * 0.62, h * 0.86, 1.6), dark, 0, 0, 1.2);
      for (const dx of [-w * 0.42, w * 0.42]) {
        const cyl = new THREE.CylinderGeometry(Math.max(2, h * 0.2), Math.max(2, h * 0.2), Math.max(4, w * 0.16), 18);
        cyl.rotateZ(Math.PI / 2);
        add(g, cyl, metal, dx, 0, -d * 0.2);
        add(g, disc(Math.max(2.4, h * 0.22), 2.6, 16), metal, dx + Math.sign(dx) * w * 0.09, 0, -d * 0.2);
      }
      break;
    }
    case 'label':
    default: {
      const tex = warnTex();
      const m = new THREE.MeshStandardMaterial({
        color: 0xffffff, map: tex, metalness: 0, roughness: 0.6, transparent: true,
      });
      const pw = w;
      const ph = Math.max(4, Math.min(h, (pw * 144) / 384));
      add(g, new THREE.PlaneGeometry(pw, ph), m, 0, 0, 0.8);
      break;
    }
  }
  return g;
}
