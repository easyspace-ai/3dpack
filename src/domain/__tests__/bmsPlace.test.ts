import { describe, expect, it } from 'vitest';
import type { BarPath, CellType, Enclosure, Pack } from '../../doc/types';
import { bmsAutoSpot, leadPoints } from '../bmsPlace';

const type: CellType = {
  id: 't1',
  brand: 'TEST',
  model: 'T-100',
  form: 'prism',
  t: 50,
  w: 100,
  h: 200,
  capAh: 100,
  volt: 3.2,
  color: '#3f7bf0',
  termShape: 'square',
  termLayout: 'same-end',
  termGap: 40,
  termSize: 20,
  builtin: true,
} as unknown as CellType;

const enc = (w = 400, h = 300, d = 200): Enclosure => ({
  w, h, d, wall: 2,
  clearance: { left: 10, right: 10, bottom: 10, top: 10, front: 10, back: 10 },
  visible: true,
  shell: { enabled: true, t: 1, opacity: 0.2 },
  cutouts: [],
  parts: [],
  bend: { r: 1, k: 0.42 },
  ext: { enabled: false },
} as unknown as Enclosure);

function packWith(xs: number[], zs?: number[]): Pack {
  return {
    id: 'p1',
    name: 'P',
    typeId: 't1',
    visible: true,
    cells: xs.map((x, i) => ({
      id: `c${i}`,
      no: i + 1,
      pos: [x, 0, zs ? zs[i]! : 0] as [number, number, number],
      flipped: false,
      rot: 0 as const,
    })),
    gap: 2,
    parallel: 1,
    poleSame: false,
    origin: [0, 0, 0],
    removedBars: [],
    size: [xs.length, 1] as [number, number],
    bms: {
      enabled: true, auto: true, size: [100, 60], thickness: 12,
      panel: 'front', uv: [0, 0], rotate: 0,
      insulator: { enabled: true, t: 1 },
      standoff: { enabled: true, d: 6, h: 10 },
    },
    lead: { plusNo: null, minusNo: null },
    epoxy: { enabled: false, t: 2 },
    foam: { enabled: false, t: 2 },
    cover: { enabled: true, t: 3, vent: { enabled: false, kind: 'rect', d: 20, w: 20, h: 20 } },
    divider: { enabled: true, t: 2 },
    balance: { enabled: false },
  } as unknown as Pack;
}

const bar = (kind: BarPath['kind'], at: [number, number, number]): BarPath => ({
  id: kind,
  kind,
  level: 1,
  pts: [at, at],
  width: 20,
  thickness: 2,
  label: kind === 'leadPlus' ? '总正 #1' : '总负 #4',
});

describe('保护板就近贴面', () => {
  it('没有走线时取总正 / 总负电芯的落点，贴最近立面', () => {
    const p = packWith([-150, -50, 50, 150]);
    const spot = bmsAutoSpot(p, type, enc(), [], [100, 60]);
    expect(spot.panel).toBe('front');
    expect(Math.abs(spot.uv[0])).toBeLessThan(2);
    expect(spot.plusNo).toBe(1);
    expect(spot.minusNo).toBe(4);
  });

  it('总正 / 总负都靠左时贴左面，而不是按包中心选前后', () => {
    const p = packWith([-150, -50, 50, 150]);
    const bars = [bar('leadPlus', [-190, 20, 0]), bar('leadMinus', [-170, 20, 10])];
    const spot = bmsAutoSpot(p, type, enc(), bars, [100, 60]);
    expect(spot.panel).toBe('left');
    expect(spot.gap).toBeLessThan(40);
  });

  it('板面偏移会被箱体边界夹住，不会跑到箱外', () => {
    const p = packWith([-150, -50, 50, 150]);
    const bars = [bar('leadPlus', [-150, 20, 90]), bar('leadMinus', [-150, 20, 90])];
    const spot = bmsAutoSpot(p, type, enc(400, 300, 200), bars, [160, 60]);
    // 引出点贴着前面（z=90），所以贴 front；板宽 160 在 400 内腔里最多偏 200-80-4=116
    expect(spot.panel).toBe('front');
    expect(spot.uv[0]).toBeLessThanOrEqual(116.001);
    expect(spot.drift).toBeGreaterThan(0);
  });

  it('leadPoints 优先读铜排末端', () => {
    const p = packWith([-150, 150]);
    const bars = [bar('leadPlus', [12, 34, 56]), bar('leadMinus', [78, 90, 12])];
    const pts = leadPoints(p, bars, 5);
    expect(pts.plus).toEqual([12, 34, 56]);
    expect(pts.minus).toEqual([78, 90, 12]);
    expect(pts.plusNo).toBe(1);
    expect(pts.minusNo).toBe(4);
  });
});
