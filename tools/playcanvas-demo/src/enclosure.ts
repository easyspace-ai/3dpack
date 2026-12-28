import * as pc from 'playcanvas';
import { CELL, INNER, WALL, BASE_T, STEP_X, STEP_Z } from './config';
import {
  aluDark, aluLight, copper, plasticBlack, pcb, insulator, gfCover,
  ventTexture, nameplateTexture, canvasTexture, pbr,
} from './materials';
import { cyl } from './prim';

/**
 * 展示用的电池箱体（只做外观，不做参数化建模）
 *
 * 结构跟主工程一致：底板 + 两块端板 + 两块侧板 + 顶框，内腔 340×580×232。
 * 上面的"组件"都是装饰件：加强筋、螺栓、散热网孔、铭牌、铜排、线束、保护板、主接插件、
 * 以及一块抬起来待装配的半透明盖板——目的是让画面像一台真机，而不是一堆电芯悬在空中。
 */

function box(
  parent: pc.Entity,
  name: string,
  size: [number, number, number],
  pos: [number, number, number],
  mat: pc.StandardMaterial,
  shadow = true,
): pc.Entity {
  const e = new pc.Entity(name);
  e.addComponent('render', {
    type: 'box', material: mat, castShadows: shadow, receiveShadows: true,
  });
  e.setLocalScale(size[0], size[1], size[2]);
  e.setLocalPosition(pos[0], pos[1], pos[2]);
  parent.addChild(e);
  return e;
}

function tube(
  parent: pc.Entity,
  name: string,
  radius: number,
  length: number,
  pos: [number, number, number],
  mat: pc.StandardMaterial,
  euler: [number, number, number] = [0, 0, 0],
  segments = 20,
): pc.Entity {
  return cyl(parent, name, radius, length, pos, mat, euler, segments, true);
}

/** 一块贴图平面（网孔板、指示标签用），默认法线 +Y，按 euler 转到需要的朝向 */
function patch(
  parent: pc.Entity,
  name: string,
  w: number,
  h: number,
  pos: [number, number, number],
  mat: pc.StandardMaterial,
  euler: [number, number, number],
): pc.Entity {
  const e = new pc.Entity(name);
  e.addComponent('render', { type: 'plane', material: mat, castShadows: false, receiveShadows: false });
  e.setLocalScale(w, 1, h);
  e.setLocalPosition(pos[0], pos[1], pos[2]);
  e.setLocalEulerAngles(euler[0], euler[1], euler[2]);
  parent.addChild(e);
  return e;
}

export function buildEnclosure(parent: pc.Entity): void {
  const W = INNER.w;
  const D = INNER.d;
  const H = INNER.h;
  const T = WALL;
  const BT = BASE_T;

  const dAlu = aluDark();
  const lAlu = aluLight();
  const cu = copper();
  const blk = plasticBlack();

  // ── 底板 / 绝缘垫
  box(parent, 'base-plate', [W + 2 * T, BT, D + 2 * T], [0, -BT / 2, 0], dAlu);
  box(parent, 'base-insulator', [W - 4, 3, D - 4], [0, 1.5, 0], insulator());

  // ── 四块立板（端板 X± / 侧板 Z±）
  box(parent, 'end-plate-x1', [T, H, D + 2 * T], [W / 2 + T / 2, H / 2, 0], dAlu);
  box(parent, 'end-plate-x0', [T, H, D + 2 * T], [-W / 2 - T / 2, H / 2, 0], dAlu);
  box(parent, 'side-plate-z1', [W + 2 * T, H, T], [0, H / 2, D / 2 + T / 2], dAlu);
  box(parent, 'side-plate-z0', [W + 2 * T, H, T], [0, H / 2, -D / 2 - T / 2], dAlu);

  // ── 顶框：四条压在立板上沿的边梁
  const rimW = 26;
  box(parent, 'rim-z1', [W + 2 * T, 12, rimW], [0, H + 6, D / 2 + T - rimW / 2], lAlu);
  box(parent, 'rim-z0', [W + 2 * T, 12, rimW], [0, H + 6, -D / 2 - T + rimW / 2], lAlu);
  box(parent, 'rim-x1', [rimW, 12, D + 2 * T - rimW * 2], [W / 2 + T - rimW / 2, H + 6, 0], lAlu);
  box(parent, 'rim-x0', [rimW, 12, D + 2 * T - rimW * 2], [-W / 2 - T + rimW / 2, H + 6, 0], lAlu);

  // ── 侧板加强筋（外侧竖向凸条）
  for (const z of [D / 2 + T + 4, -D / 2 - T - 4]) {
    for (const x of [-110, 0, 110]) {
      box(parent, 'rib', [18, H - 34, 7], [x, H / 2, z], lAlu);
    }
  }

  // ── 侧板散热网孔（贴在外表面的一层孔阵）
  const vent = ventTexture();
  const ventMat = pbr({ diffuse: new pc.Color(0.85, 0.88, 0.92), diffuseMap: vent, metalness: 0.75, gloss: 0.5 });
  patch(parent, 'vent-z1', W * 0.62, H * 0.52, [0, H * 0.52, D / 2 + T + 0.8], ventMat, [90, 0, 0]);
  patch(parent, 'vent-z0', W * 0.62, H * 0.52, [0, H * 0.52, -D / 2 - T - 0.8], ventMat, [-90, 0, 0]);

  // ── 沿口一圈螺栓
  const boltMat = lAlu;
  for (const x of [-130, -45, 45, 130]) {
    tube(parent, 'bolt', 5, 6, [x, H + 12, D / 2 + T - 13], boltMat, [90, 0, 0], 12);
    tube(parent, 'bolt', 5, 6, [x, H + 12, -D / 2 - T + 13], boltMat, [90, 0, 0], 12);
  }
  for (const z of [-150, 0, 150]) {
    tube(parent, 'bolt', 5, 6, [W / 2 + T - 13, H + 12, z], boltMat, [0, 0, 90], 12);
    tube(parent, 'bolt', 5, 6, [-W / 2 - T + 13, H + 12, z], boltMat, [0, 0, 90], 12);
  }

  // ── 铭牌（+X 端板外侧）
  const plate = nameplateTexture();
  const plateMat = pbr({ diffuse: new pc.Color(1, 1, 1), diffuseMap: plate, metalness: 0.55, gloss: 0.6 });
  const pl = box(parent, 'nameplate', [1.6, 44, 88], [W / 2 + T + 1, H * 0.56, 0], plateMat, false);
  pl.render!.meshInstances.forEach((mi: any) => { mi.castShadow = false; });

  // ── 铜排：三根沿 X 横跨电芯顶盖
  const barLen = 3 * STEP_X + 66;
  const barY = CELL.h + 7;
  for (const z of [-STEP_Z, 0, STEP_Z]) {
    box(parent, 'busbar', [barLen, 5, 22], [0, barY, z], cu);
    box(parent, 'busbar-pad', [26, 8, 26], [-barLen / 2 + 20, barY - 2, z], cu);
    box(parent, 'busbar-pad', [26, 8, 26], [barLen / 2 - 20, barY - 2, z], cu);
  }

  // ── 线束：两根黑线沿 Z 走在铜排外侧，末端各一个扎带块
  for (const x of [-barLen / 2 + 8, barLen / 2 - 8]) {
    tube(parent, 'harness', 5, D - 30, [x, barY + 8, 0], blk, [90, 0, 0], 12);
    box(parent, 'harness-clip', [14, 12, 12], [x, barY + 8, -D / 2 + 44], blk);
  }

  // ── 保护板（BMS）贴在 -X 端板内侧，带两个接插件
  box(parent, 'bms-pcb', [7, 120, 176], [-W / 2 + 8, H * 0.58, 0], pcb());
  box(parent, 'bms-conn', [16, 16, 30], [-W / 2 + 12, H * 0.86, 44], blk);
  box(parent, 'bms-conn', [16, 20, 26], [-W / 2 + 12, H * 0.86, -44], blk);

  // ── 主接插件（+X 端板外侧两个大端子）
  for (const z of [-56, 56]) {
    tube(parent, 'terminal', 20, 22, [W / 2 + T + 11, H * 0.6, z], cu, [0, 0, 90], 24);
    tube(parent, 'terminal-ring', 26, 6, [W / 2 + T + 2, H * 0.6, z], blk, [0, 0, 90], 24);
  }

  // ── 抬起来待装配的盖板（半透明玻璃纤维），从斜上方示意"还没合箱"
  // 盖板做成“合上一半”的样子：贴着顶框沿口，只盖住后端约四成，比悬空一整块更像真机
  const coverD = (D + 2 * T) * 0.42;
  const cover = box(parent, 'top-cover', [W + 2 * T - 6, 7, coverD],
    [0, H + 12 + 3, -D / 2 - T + coverD / 2 - 2], gfCover(), false);
  cover.render!.meshInstances.forEach((mi: any) => { mi.castShadow = false; });
}
