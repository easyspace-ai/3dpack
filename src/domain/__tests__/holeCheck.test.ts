import { describe, expect, it } from 'vitest';
import type { Cutout, Enclosure, Part } from '../../doc/types';
import { checkHoles, edgeGap, overlapArea, pointInLoop } from '../holeCheck';

const enc = (patch: Partial<Enclosure> = {}): Enclosure => ({
  w: 400,
  h: 300,
  d: 220,
  wall: 2,
  clearance: { left: 0, right: 0, bottom: 0, top: 0, front: 0, back: 0 },
  visible: true,
  shell: { enabled: true, t: 2, opacity: 1 },
  cutouts: [],
  parts: [],
  bend: { r: 1, k: 0.42 },
  ext: { enabled: false, side: 'right', w: 120, d: 160, align: 'top' },
  ...patch,
} as unknown as Enclosure);

const cut = (id: string, patch: Partial<Cutout> = {}): Cutout => ({
  id,
  panel: 'front',
  kind: 'rect',
  w: 60,
  h: 30,
  r: 0,
  uv: [0, 0],
  label: id,
  ...patch,
} as Cutout);

const part = (id: string, patch: Partial<Part> = {}): Part => ({
  id,
  kind: 'charge',
  label: '充电插座',
  panel: 'front',
  uv: [0, 0],
  size: [72, 72],
  depth: 22,
  cut: true,
  ...patch,
} as Part);

describe('pointInLoop / overlapArea', () => {
  const box = (hu: number, hv: number) => [
    [-hu, -hv],
    [hu, -hv],
    [hu, hv],
    [-hu, hv],
  ] as Array<[number, number]>;

  it('点在矩形内 / 外', () => {
    const b = box(10, 5);
    expect(pointInLoop(0, 0, b)).toBe(true);
    expect(pointInLoop(9, 4, b)).toBe(true);
    expect(pointInLoop(11, 0, b)).toBe(false);
    expect(pointInLoop(0, 6, b)).toBe(false);
  });

  it('两个 20×10 矩形偏移 5mm 重叠面积约 150mm²', () => {
    const a = box(10, 5);
    const b = box(10, 5).map((p) => [p[0] + 5, p[1]] as [number, number]);
    const area = overlapArea(a, b);
    // 真实值 15 × 10 = 150，格子采样 2mm 允许 ±15%
    expect(area).toBeGreaterThan(125);
    expect(area).toBeLessThan(175);
  });

  it('bbox 相交但轮廓不相交（L 形缺口）不算重叠', () => {
    const l: Array<[number, number]> = [
      [-20, -20], [20, -20], [20, 2], [-2, 2], [-2, 20], [-20, 20],
    ];
    const small = box(5, 5).map((p) => [p[0] + 12, p[1] + 12] as [number, number]);
    // small 落在 L 的缺口里：bbox 相交，实际不相交
    expect(overlapArea(l, small)).toBe(0);
  });
});

describe('checkHoles', () => {
  it('孤立孔在板中心：不报', () => {
    const r = checkHoles(enc({ cutouts: [cut('a')] }));
    expect(r.issues).toHaveLength(0);
  });

  it('两个同面板孔重叠：报 hole-hole 并给出面积', () => {
    const r = checkHoles(enc({ cutouts: [cut('a'), cut('b', { uv: [20, 0] })] }));
    const hit = r.issues.filter((i) => i.kind === 'hole-hole');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.sev).toBe('bad');
    expect(hit[0]!.cutIds.sort()).toEqual(['a', 'b']);
    expect(hit[0]!.area).toBeGreaterThan(50);
    expect(r.badCount).toBe(1);
  });

  it('不同面板同样位置：不报', () => {
    const r = checkHoles(enc({ cutouts: [cut('a'), cut('b', { panel: 'back' })] }));
    expect(r.issues.filter((i) => i.kind === 'hole-hole')).toHaveLength(0);
  });

  it('手绘孔压在元器件安装面上：报 hole-part', () => {
    const r = checkHoles(enc({ cutouts: [cut('a', { w: 40, h: 40 })], parts: [part('p1')] }));
    const hit = r.issues.filter((i) => i.kind === 'hole-part');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.partId).toBe('p1');
    expect(hit[0]!.text).toContain('充电插座');
    expect(r.byPart.p1).toHaveLength(1);
  });

  it('元器件联动孔不算冲突（只看手绘孔）', () => {
    const r = checkHoles(enc({
      cutouts: [cut('auto', { partId: 'p1' })],
      parts: [part('p1')],
    }));
    expect(r.issues).toHaveLength(0);
  });

  it('孔距板边过近：报 hole-bend（折弯圆角 + 壁厚）', () => {
    // 前面板 400×300 → 半高 150，孔高 30，孔心 v=133 → 距边 2mm < r1 + t2 = 3mm
    const r = checkHoles(enc({ cutouts: [cut('a', { uv: [0, 133] })] }));
    const hit = r.issues.filter((i) => i.kind === 'hole-bend');
    expect(hit).toHaveLength(1);
    expect(hit[0]!.sev).toBe('warn');
    expect(edgeGap(enc(), cut('a', { uv: [0, 133] }))).toBeCloseTo(2, 5);
  });

  it('孔距板边很近但不到折弯带：报 hole-edge', () => {
    // 距边 10mm：bend.r+壁厚 = 3，2×板厚 = 4 → 都不触发
    const roomy = checkHoles(enc({ cutouts: [cut('a', { uv: [0, 125] })] }));
    expect(roomy.issues).toHaveLength(0);
    // 把壁厚调大，边距建议变严
    const strict = checkHoles(enc({ wall: 6, shell: { enabled: true, t: 6, opacity: 1 }, cutouts: [cut('a', { uv: [0, 125] })] }));
    expect(strict.issues.filter((i) => i.kind === 'hole-edge')).toHaveLength(1);
  });

  it('越界孔不重复报边距（交给 cutoutOverflow）', () => {
    const r = checkHoles(enc({ cutouts: [cut('a', { uv: [0, 200] })] }));
    expect(r.issues).toHaveLength(0);
  });
});
