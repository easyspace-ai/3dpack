import * as pc from 'playcanvas';

/**
 * 全 demo 共用的尺寸与坐标约定（1 单位 = 1mm，Y 向上，电芯 GLB 原点在底面中心）
 * 数值对齐主工程 src/data/cells.ts 的 LF280K 与默认箱体内腔 340×580×232。
 */
export const CELL = { t: 71.5, z: 173.9, h: 205.5 };
export const STEP_X = 73.7;
export const STEP_Z = 176.1;
export const GRID_MIN = -12;
export const GRID_MAX = 12;

/** 箱体内腔（宽 X / 深 Z / 高 Y） */
export const INNER = { w: 340, d: 580, h: 232 };
/** 板厚 / 底板厚 */
export const WALL = 6;
export const BASE_T = 12;

/** 默认 4×3 排布居中在原点：把格位坐标减去半个排布 */
export const OFFSET = { x: 1.5 * STEP_X, z: 1.0 * STEP_Z };

export const cellPos = (i: number, j: number): pc.Vec3 =>
  new pc.Vec3(i * STEP_X - OFFSET.x, 0, j * STEP_Z - OFFSET.z);

export const slotX = (x: number): number => Math.round((x + OFFSET.x) / STEP_X);
export const slotZ = (z: number): number => Math.round((z + OFFSET.z) / STEP_Z);
