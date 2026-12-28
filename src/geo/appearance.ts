import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Enclosure } from '../doc/types';

/**
 * 箱体外观件（纯展示层）
 *
 * 只有六块平板的时候，箱子看着像一只塑料收纳盒：面上没有可以"读"的层次，
 * 高光走到板边就断掉。这里补一圈能提供高光线的结构件——顶框边梁、四角立柱、
 * 侧板加强筋、沿口螺栓、侧面散热网孔、端面铭牌——全部是程序化几何，
 * 不参与开孔/DXF/干涉计算，只在实体外观下显示。
 *
 * 单位 mm，原点在箱体内腔中心（与 panelDefs 一致）。
 */

export interface AppearanceCtx {
  volts: number;
  ah: number;
  sp: string;
}

const matCache = new Map<string, THREE.Material>();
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

/** 机加工铝：边梁、立柱、螺帽都用它，比钣金面亮一档，才有"亮边压暗面"的层次 */
function trimMat(): THREE.MeshPhysicalMaterial {
  const hit = matCache.get('trim');
  if (hit) return hit as THREE.MeshPhysicalMaterial;
  const m = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xb4bec9),
    metalness: 0.78,
    roughness: 0.34,
    clearcoat: 0.3,
    clearcoatRoughness: 0.4,
  });
  matCache.set('trim', m);
  return m;
}

function boltMat(): THREE.MeshStandardMaterial {
  const hit = matCache.get('bolt');
  if (hit) return hit as THREE.MeshStandardMaterial;
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(0xc6cfda), metalness: 0.85, roughness: 0.28 });
  matCache.set('bolt', m);
  return m;
}

/** 散热网孔板：孔阵画在贴图上，比真开孔便宜得多 */
function ventMat(): THREE.MeshStandardMaterial {
  const hit = matCache.get('vent');
  if (hit) return hit as THREE.MeshStandardMaterial;
  const tex = canvasTex('vent', 256, 256, (g) => {
    g.fillStyle = '#8f9aa6';
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#0a0c0f';
    const s = 256 / 12;
    for (let i = 0; i < 12; i++) {
      for (let j = 0; j < 12; j++) {
        g.beginPath();
        g.arc(i * s + s / 2, j * s + s / 2, s * 0.3, 0, Math.PI * 2);
        g.fill();
      }
    }
  });
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, map: tex, metalness: 0.55, roughness: 0.55 });
  matCache.set('vent', m);
  return m;
}

function plateTex(ctx: AppearanceCtx): THREE.Texture {
  return canvasTex(`plate|${ctx.volts}|${ctx.ah}|${ctx.sp}`, 512, 256, (g) => {
    g.fillStyle = '#d7dde5';
    g.fillRect(0, 0, 512, 256);
    g.strokeStyle = '#8d98a6';
    g.lineWidth = 6;
    g.strokeRect(8, 8, 496, 240);
    g.fillStyle = '#23292f';
    g.font = 'bold 46px system-ui, sans-serif';
    g.fillText('PACKFORGE', 34, 78);
    g.font = '30px system-ui, sans-serif';
    g.fillStyle = '#3a444f';
    g.fillText(`${ctx.volts.toFixed(1)}V · ${ctx.ah.toFixed(0)}Ah`, 34, 130);
    g.fillText(ctx.sp, 34, 176);
    g.font = '24px system-ui, sans-serif';
    g.fillStyle = '#5a6572';
    g.fillText('LiFePO4 PACK', 34, 216);
    // 右侧条码块
    g.fillStyle = '#2b323a';
    for (let i = 0; i < 18; i++) {
      const w = 3 + ((i * 7) % 5);
      g.fillRect(350 + i * 8, 40, w, 176);
    }
  });
}

export function buildAppearance(enc: Enclosure, thickness: number, ctx: AppearanceCtx): THREE.Group {
  const t = Math.max(0.8, thickness);
  const W = enc.w;
  const H = enc.h;
  const D = enc.d;
  const group = new THREE.Group();
  group.name = 'appearance';

  // ── 顶框边梁 + 四角立柱 + 侧板加强筋：合成一个几何，一次绘制
  const boxes: THREE.BufferGeometry[] = [];
  const add = (w: number, h: number, d: number, x: number, y: number, z: number): void => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    boxes.push(g);
  };

  const rimH = 14;
  const rimW = 26;
  const rimY = H + rimH / 2;
  add(W + 2 * t, rimH, rimW, 0, rimY, D / 2 + t - rimW / 2);
  add(W + 2 * t, rimH, rimW, 0, rimY, -D / 2 - t + rimW / 2);
  add(rimW, rimH, D + 2 * t - rimW * 2, W / 2 + t - rimW / 2, rimY, 0);
  add(rimW, rimH, D + 2 * t - rimW * 2, -W / 2 - t + rimW / 2, rimY, 0);

  // 四角立柱：把顶框和底边连起来，箱子才有"骨架"
  const post = 20;
  for (const sx of [1, -1]) {
    for (const sz of [1, -1]) {
      add(post, H, post, sx * (W / 2 + t - post / 2), H / 2, sz * (D / 2 + t - post / 2));
    }
  }

  // 侧板加强筋：竖向凸条，破掉大片平板
  const ribH = Math.max(40, H - 70);
  for (const sz of [1, -1]) {
    for (const x of [-W / 3, 0, W / 3]) {
      add(18, ribH, 7, x, H / 2, sz * (D / 2 + t + 3.5));
    }
  }
  for (const sx of [1, -1]) {
    for (const z of [-D / 4, D / 4]) {
      add(7, ribH, 18, sx * (W / 2 + t + 3.5), H / 2, z);
    }
  }

  const trim = new THREE.Mesh(mergeGeometries(boxes, false)!, trimMat());
  trim.name = '外观结构件';
  trim.castShadow = false;
  trim.receiveShadow = true;
  group.add(trim);

  // ── 沿口螺栓：也是一次合并，螺帽朝外
  const bolts: THREE.BufferGeometry[] = [];
  const nut = (x: number, y: number, z: number, axis: 'x' | 'z'): void => {
    const g = new THREE.CylinderGeometry(5, 5, 5, 12);
    if (axis === 'z') g.rotateX(Math.PI / 2);
    else g.rotateZ(Math.PI / 2);
    g.translate(x, y, z);
    bolts.push(g);
  };
  const nx = Math.max(2, Math.round(W / 90));
  const nz = Math.max(2, Math.round(D / 110));
  for (let i = 0; i <= nx; i++) {
    const x = -W / 2 + (W * i) / nx;
    nut(x, H + rimH + 2, D / 2 + t - 6, 'z');
    nut(x, H + rimH + 2, -D / 2 - t + 6, 'z');
  }
  for (let i = 0; i <= nz; i++) {
    const z = -D / 2 + (D * i) / nz;
    nut(W / 2 + t - 6, H + rimH + 2, z, 'x');
    nut(-W / 2 - t + 6, H + rimH + 2, z, 'x');
  }
  const boltMesh = new THREE.Mesh(mergeGeometries(bolts, false)!, boltMat());
  boltMesh.name = '沿口螺栓';
  boltMesh.castShadow = false;
  group.add(boltMesh);

  // ── 侧面散热网孔（两块，朝 ±Z）
  const vw = Math.min(W * 0.5, W - 40);
  const vh = Math.min(H * 0.45, H - 50);
  const ventGeo = new THREE.PlaneGeometry(vw, vh);
  const ventMeshes: THREE.Mesh[] = [];
  for (const sz of [1, -1]) {
    const m = new THREE.Mesh(ventGeo, ventMat());
    m.name = '散热网孔';
    m.position.set(0, H * 0.45, sz * (D / 2 + t + 0.8));
    m.rotation.y = sz > 0 ? 0 : Math.PI;
    m.castShadow = false;
    group.add(m);
    ventMeshes.push(m);
  }

  // ── 端面铭牌（+X）
  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(96, 48),
    new THREE.MeshStandardMaterial({ color: 0xffffff, map: plateTex(ctx), metalness: 0.35, roughness: 0.45 }),
  );
  plate.name = '铭牌';
  plate.position.set(W / 2 + t + 0.7, H * 0.56, 0);
  plate.rotation.y = Math.PI / 2;
  plate.castShadow = false;
  group.add(plate);

  for (const o of ventMeshes) o.userData.partName = '散热网孔';
  return group;
}
