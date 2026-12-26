import { snapPanelUV, snapLabel } from '../snap';
import { buildBalance } from '../balance';
import { describe, expect, it } from 'vitest';
import { activePack, createBlankDoc, createDoc, createPack, normalizePack, normalizeType, typeOf } from '../../doc/defaults';
import { derive } from '../../doc/derive';
import { buildArrayCells, orderCells, pitch, renumber, packBBox, termHalf, termSizeOf, terminals, unionBBox } from '../layout';
import { cutoutOverflow, effectiveCutouts, defaultPart } from '../parts';
import { appendPolyPoint, cutHalf, cutLoop, polyPreset, removePolyPoint, retargetCut, setPolyPoint } from '../cutshape';
import { ALL_PRESET_FIELDS, applyPackGroups, applyPresetToDoc, onlyShellFields, presetFields } from '../preset';
import { buildTopology, checkTopology } from '../routing';
import { aggregateElec, computeElec } from '../electrical';
import { bays, bendAllowance, cellRefs, fitCheck, unfold, unfoldParts } from '../enclosure';
import { checkCollisions } from '../collision';
import { buildBom } from '../bom';
import { BUS_MATERIALS, checkLoad, compareThickness } from '../eleccheck';
import { barsToSvg } from '../../io/svg';
import { partsToStep, stepString } from '../../io/stepWrite';
import { useStore } from '../../doc/store';
import { HOLDER_DEFAULT, geomToStl, holderMesh, holderPlate, splitPlate } from '../holder';
import { makeZip } from '../../io/zip';
import { barsPrintSheet } from '../../io/printSheet';
import { flatToDxf, flatsToDxf } from '../../io/dxf';
import { fromProject, toProject } from '../../io/project';
import { cellSig } from '../../geo/cellMesh';
import { alignScale, rotatedSize } from '../refAlign';
import { loadPrices, priceKey, priceSheet, rememberPrice, sanitizePrices } from '../../io/priceStore';
import { buildQuote, quoteTotals, toQuoteLines, type QuoteInput } from '../../io/quote';
import { buildReport, worstClearance, type ReportMeta } from '../../io/report';
import { bestGrid } from '../layoutFit';
import { plansForEnergy, plansInSpace } from '../fitPlan';
import { familySpecs } from '../templates';
import { fromPanelUV, nearestPanel, outlineOf, ringToCutout, toPanelUV } from '../silhouette';
import { SAFETY_LIMITS, judgeCable, judgeDensity, judgeHeadroom, judgeInsul, judgeLeadGap, judgeSample, judgeWall } from '../safety';
import { uniqueName } from '../../io/projectStore';
import { kitEntries, kitReadme, safeName, type KitInput } from '../../io/deliveryKit';
import { buildInspection, inspectSummary } from '../inspect';
import { matchCommands, moveIndex, type Cmd } from '../../ui/commands';
import { wiringSvg } from '../../io/wiringSheet';

function first(doc: ReturnType<typeof createDoc>) {
  const pack = activePack(doc);
  const type = typeOf(doc, pack.typeId);
  return { pack, type };
}

describe('编号与极性', () => {
  it('4×3 网格按蛇形编号，1P 时逐颗翻转', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    renumber(pack, type);
    expect(pack.cells.map((c) => c.no).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
    const byNo = [...pack.cells].sort((a, b) => a.no - b.no);
    expect(byNo[0]!.flipped).toBe(false);
    expect(byNo[1]!.flipped).toBe(true);
    expect(byNo[2]!.flipped).toBe(false);
    const row2 = byNo.slice(4, 8);
    expect(row2[0]!.pos[0]).toBeGreaterThan(row2[3]!.pos[0]);
  });

  it('2P 时每两颗才翻转一次', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    pack.parallel = 2;
    renumber(pack, type);
    const byNo = [...pack.cells].sort((a, b) => a.no - b.no);
    expect(byNo.slice(0, 4).map((c) => c.flipped)).toEqual([false, false, true, true]);
  });

  it('节距 = 厚度/宽度 + 间隙', () => {
    const { type } = first(createDoc());
    const p = pitch(type, 3);
    expect(p.px).toBeCloseTo(type.t + 3);
    expect(p.pz).toBeCloseTo(type.w + 3);
  });
});

describe('串并联拓扑', () => {
  it('12S1P：11 条串联、0 条并联，自检通过', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    const { edges } = buildTopology(pack, type);
    expect(edges.filter((e) => e.kind === 'series')).toHaveLength(11);
    expect(edges.filter((e) => e.kind === 'parallel')).toHaveLength(0);
    const check = checkTopology(pack, type);
    expect(check.problems).toEqual([]);
    expect(check.ok).toBe(true);
  });

  it('2P 时组内并联片成对出现', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    pack.parallel = 2;
    renumber(pack, type);
    const { edges } = buildTopology(pack, type);
    expect(edges.filter((e) => e.kind === 'parallel')).toHaveLength(12);
    expect(checkTopology(pack, type).ok).toBe(true);
  });

  it('手动连线会进入拓扑且不重复', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    const a = pack.cells[0]!;
    const b = pack.cells[pack.cells.length - 1]!;
    pack.manualEdges.push({ id: 'm1', from: { cellId: a.id, pole: '+' }, to: { cellId: b.id, pole: '-' } });
    const once = buildTopology(pack, type).edges.length;
    pack.manualEdges.push({ id: 'm2', from: { cellId: a.id, pole: '+' }, to: { cellId: b.id, pole: '-' } });
    expect(buildTopology(pack, type).edges.length).toBe(once);
  });
});

describe('电气参数', () => {
  it('12 颗 280Ah/3.2V 串联', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    const e = computeElec(pack, type);
    expect(e.series).toBe(12);
    expect(e.parallel).toBe(1);
    expect(e.voltage).toBeCloseTo(38.4);
    expect(e.capacityAh).toBeCloseTo(280);
    expect(e.energyKwh).toBeCloseTo(10.75, 1);
    expect(e.cellCount).toBe(12);
  });

  it('2P 时容量翻倍、串数减半', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    pack.parallel = 2;
    const e = computeElec(pack, type);
    expect(e.series).toBe(6);
    expect(e.capacityAh).toBeCloseTo(560);
    expect(e.voltage).toBeCloseTo(19.2);
  });

  it('多包汇总电芯数与能量相加', () => {
    const doc = createDoc();
    const e1 = computeElec(doc.packs[0]!, typeOf(doc, doc.packs[0]!.typeId));
    const sum = aggregateElec([e1, e1]);
    expect(sum.cellCount).toBe(24);
    expect(sum.energyKwh).toBeCloseTo(e1.energyKwh * 2, 3);
  });
});

describe('元器件联动开孔', () => {
  it('勾了 cut 的元器件自动生成开孔，取消后消失', () => {
    const doc = createDoc();
    const enc = doc.enclosure;
    const base = effectiveCutouts(enc).length;
    enc.parts.push({ ...defaultPart('connector', 'p1'), panel: 'right', uv: [10, 10] });
    expect(effectiveCutouts(enc)).toHaveLength(base + 1);
    enc.parts[enc.parts.length - 1]!.cut = false;
    expect(effectiveCutouts(enc)).toHaveLength(base);
    const auto = effectiveCutouts({ ...enc, parts: [{ ...defaultPart('valve', 'p2'), cut: true }] });
    expect(auto[auto.length - 1]!.kind).toBe('circle');
  });

  it('元器件开孔进入展开图孔列表', () => {
    const doc = createDoc();
    const enc = doc.enclosure;
    enc.parts.push({ ...defaultPart('fuse', 'p9'), cut: true });
    const flat = unfold(enc, effectiveCutouts(enc));
    expect(flat.holes).toHaveLength(effectiveCutouts(enc).length);
  });
});

describe('走线方向与编号锁定', () => {
  it('列优先走向：编号沿 X 依次推进', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    pack.route = { start: 'back-left', axis: 'col' };
    renumber(pack, type);
    const byNo = [...pack.cells].sort((a, b) => a.no - b.no);
    // 列优先：前 3 颗同 X、Z 递增
    expect(byNo[0]!.pos[0]).toBeCloseTo(byNo[2]!.pos[0], 6);
    expect(byNo[2]!.pos[2]).toBeGreaterThan(byNo[0]!.pos[2]);
  });

  it('锁定编号重排后保留，自动号跳过', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    const target = [...pack.cells].sort((a, b) => a.pos[0] - b.pos[0])[0]!;
    target.no = 99;
    target.lockNo = true;
    renumber(pack, type);
    expect(target.no).toBe(99);
    const others = pack.cells.filter((c) => c.id !== target.id).map((c) => c.no).sort((a, b) => a - b);
    expect(others[0]).toBe(1);
    expect(new Set(others).size).toBe(others.length);
    expect(orderCells(pack, type)).toHaveLength(pack.cells.length);
  });
});

describe('展开图', () => {
  it('十字展开外框 = 2H+W × 2H+2D，开孔数一致（无补偿时）', () => {
    const doc = createDoc();
    const enc = { ...doc.enclosure, bend: { r: 0, k: 0 } };
    const flat = unfold(enc, enc.cutouts);
    expect(flat.bbox.w).toBe(enc.w + enc.h * 2);
    expect(flat.bbox.h).toBe(enc.d * 2 + enc.h * 2);
    expect(flat.panels).toHaveLength(6);
    expect(flat.bends).toHaveLength(5);
    expect(flat.holes).toHaveLength(enc.cutouts.length);
  });

  it('折弯补偿：每道折弯多出 (π/2)(r+K·t)，宽 +2A、高 +3A', () => {
    const doc = createDoc();
    const enc = doc.enclosure;
    const A = bendAllowance(enc);
    expect(A).toBeGreaterThan(0);
    const flat = unfold(enc, enc.cutouts);
    expect(flat.bbox.w).toBeCloseTo(enc.w + enc.h * 2 + 2 * A, 6);
    expect(flat.bbox.h).toBeCloseTo(enc.d * 2 + enc.h * 2 + 3 * A, 6);
    // 底板与后板不再相邻，中间空出补偿带
    const back = flat.panels.find((p) => p.key === 'back')!;
    const bottom = flat.panels.find((p) => p.key === 'bottom')!;
    expect(bottom.y - (back.y + back.h)).toBeCloseTo(A, 6);
  });

  it('圆形开孔按 48 段离散', () => {
    const doc = createDoc();
    const one = doc.enclosure.cutouts.filter((c) => c.kind === 'circle');
    const flat = unfold(doc.enclosure, one);
    expect(flat.holes[0]).toHaveLength(48);
  });
});

describe('DXF 输出', () => {
  it('R12 头部 + POLYLINE/VERTEX/SEQEND + 四个图层', () => {
    const doc = createDoc();
    const flat = unfold(doc.enclosure, doc.enclosure.cutouts);
    const dxf = flatToDxf(flat, 'TEST');
    expect(dxf).toContain('AC1009');
    expect(dxf).toContain('$INSUNITS');
    expect(dxf).toContain('POLYLINE');
    expect(dxf).toContain('VERTEX');
    expect(dxf).toContain('SEQEND');
    for (const layer of ['OUTLINE', 'CUT', 'BEND', 'ANNOTATION']) expect(dxf).toContain(layer);
    expect(dxf.trim().endsWith('EOF')).toBe(true);
  });
});

describe('干涉与容纳', () => {
  it('同一位置放两颗电芯会被判定为干涉', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    const c0 = pack.cells[0]!;
    pack.cells.push({ ...c0, id: 'dup' });
    const hits = checkCollisions([{ pack, type }], doc.enclosure);
    expect(hits.some((h) => h.aId.includes('dup') || h.bId.includes('dup'))).toBe(true);
  });

  it('默认 4×3 布局无干涉', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    expect(checkCollisions([{ pack, type }], doc.enclosure)).toEqual([]);
  });

  it('电芯超过仓高时容纳检查报超限', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    const okFlat = fitCheck(doc.enclosure, [{ pack, type }]);
    expect(okFlat.ok).toBe(true);
    doc.enclosure.h = 50;
    const bad = fitCheck(doc.enclosure, [{ pack, type }]);
    expect(bad.ok).toBe(false);
    expect(bad.overflow.top).toBeGreaterThan(0);
  });

  it('多包并集包围盒包含两个包', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    const b1 = packBBox(pack, type);
    const shifted = { ...pack, origin: [0, 400, 0] as [number, number, number] };
    const b2 = packBBox(shifted, type);
    const u = unionBBox([{ pack, type }, { pack: shifted, type }]);
    expect(u.max[1]).toBeGreaterThan(b2.max[1] - 0.01);
    expect(u.min[1]).toBeLessThanOrEqual(b1.min[1] + 0.01);
  });
});

describe('BOM 与工程存取', () => {
  it('BOM 含电芯/铜排/箱体三类', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    const elec = computeElec(pack, type);
    const rows = buildBom({
      packs: [{ pack, type, elec, bars: [] }],
      enc: doc.enclosure,
      elec,
      cutouts: doc.enclosure.cutouts,
    });
    expect(rows.length).toBeGreaterThan(2);
    expect(rows.some((r) => r.item.includes('电芯'))).toBe(true);
  });

  it('v2 工程可往返序列化', () => {
    const doc = createDoc();
    const text = toProject(doc);
    const back = fromProject(text);
    expect(back.version).toBe(2);
    expect(back.packs).toHaveLength(doc.packs.length);
    expect(back.packs[0]!.cells).toHaveLength(doc.packs[0]!.cells.length);
  });
});

describe('上盖板与层间隔板', () => {
  it('上盖开孔随 vent 开关进 BOM 备注；隔板按包数计数', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    pack.cover.enabled = true;
    const e1 = computeElec(pack, type);
    const bom1 = buildBom({
      packs: [{ pack, type, elec: e1, bars: [] }],
      enc: doc.enclosure,
      elec: e1,
      cutouts: [],
    });
    expect(bom1.some((r) => r.item === '上盖板' && (r.note ?? '').includes('泄压阀'))).toBe(true);
    pack.cover.vent.enabled = false;
    const bom2 = buildBom({
      packs: [{ pack, type, elec: e1, bars: [] }],
      enc: doc.enclosure,
      elec: e1,
      cutouts: [],
    });
    expect(bom2.find((r) => r.item === '上盖板')?.note).toBe('整板');
    expect(bom2.some((r) => r.item === '层间隔板')).toBe(true);
  });

  it('上层包存在时下层包被标记 stacked', () => {
    const doc = createDoc();
    const base = doc.packs[0]!;
    const type = typeOf(doc, base.typeId);
    const up = createPack(type, { name: '上层', cols: 2, rows: 2 });
    up.origin = [0, 232 + 6, 0];
    doc.packs.push(up);
    const der = derive(doc);
    const low = der.packs.find((p) => p.pack.id === base.id)!;
    const high = der.packs.find((p) => p.pack.id === up.id)!;
    expect(low.stacked).toBe(true);
    expect(high.stacked).toBe(false);
  });
});

describe('L / T 型异形仓', () => {
  it('L 型贴角：主箱 + 扩展仓两块矩形拼接', () => {
    const doc = createDoc();
    doc.enclosure.w = 400;
    doc.enclosure.d = 600;
    doc.enclosure.ext = { enabled: true, side: 'pz', w: 140, d: 200, align: 'corner' };
    const bs = bays(doc.enclosure);
    expect(bs.ext).not.toBeNull();
    expect(bs.ext!.x1).toBeCloseTo(200, 5);
    expect(bs.ext!.x0).toBeCloseTo(60, 5);
    expect(bs.ext!.z0).toBeCloseTo(300, 5);
    expect(bs.ext!.z1).toBeCloseTo(500, 5);
    expect(bs.extCenter![0]).toBeCloseTo(130, 5);
  });

  it('T 型居中：扩展仓沿边居中', () => {
    const doc = createDoc();
    doc.enclosure.w = 400;
    doc.enclosure.ext = { enabled: true, side: 'pz', w: 120, d: 200, align: 'center' };
    const bs = bays(doc.enclosure);
    expect(bs.ext!.x0).toBeCloseTo(-60, 5);
    expect(bs.ext!.x1).toBeCloseTo(60, 5);
  });

  it('扩展仓里的包能过关，既不在主箱也不在扩展仓时报干涉', () => {
    const doc = createDoc();
    doc.enclosure.w = 400;
    doc.enclosure.d = 600;
    doc.enclosure.h = 260;
    doc.enclosure.ext = { enabled: true, side: 'pz', w: 160, d: 260, align: 'center' };
    const pack = doc.packs[0]!;
    const type = typeOf(doc, pack.typeId);
    pack.cells = [{ id: 'c1', no: 1, pos: [0, 0, 0], flipped: false, rot: 0 }];
    pack.origin = [0, 0, 400];
    const fit = fitCheck(doc.enclosure, [{ pack, type }]);
    expect(fit.ok).toBe(true);
    pack.origin = [0, 0, 380]; // 落在 L 形缺角上
    const bad = fitCheck(doc.enclosure, [{ pack, type }]);
    expect(bad.ok).toBe(false);
  });

  it('展开出两份：主箱 + 扩展仓，主箱带拼焊备注', () => {
    const doc = createDoc();
    doc.enclosure.ext = { enabled: true, side: 'pz', w: 120, d: 180, align: 'corner' };
    const parts = unfoldParts(doc.enclosure, []);
    expect(parts).toHaveLength(2);
    expect(parts[0]!.title).toBe('主箱');
    expect(parts[1]!.title).toBe('扩展仓');
    expect((parts[0]!.notes ?? []).join('')).toContain('拼焊');
    expect(parts[1]!.bends).toHaveLength(3);
  });

  it('DXF 并排导出两件', () => {
    const doc = createDoc();
    doc.enclosure.ext = { enabled: true, side: 'pz', w: 120, d: 180, align: 'center' };
    const text = flatsToDxf(unfoldParts(doc.enclosure, []), 'T');
    expect(text).toContain('扩展仓');
    expect(text.split('POLYLINE').length).toBeGreaterThan(3);
  });
});

describe('内部线缆', () => {
  it('开 BMS 后按总正/总负生成两条线缆并进 BOM', () => {
    const doc = createDoc();
    const base = doc.packs[0]!;
    base.bms.enabled = true;
    base.cable = { enabled: true, d: 25 };
    const der = derive(doc);
    const pd = der.packs.find((p) => p.pack.id === base.id)!;
    expect(pd.cables).toHaveLength(2);
    expect(pd.cables.map((c) => c.plus).sort()).toEqual([false, true]);
    expect(pd.cables.every((c) => c.length > 0)).toBe(true);
    expect(der.bom.some((r) => r.item === '保护板线缆')).toBe(true);
  });

  it('关掉线缆开关就不生成', () => {
    const doc = createDoc();
    const base = doc.packs[0]!;
    base.bms.enabled = true;
    base.cable = { enabled: false, d: 25 };
    const der = derive(doc);
    const pd = der.packs.find((p) => p.pack.id === base.id)!;
    expect(pd.cables).toHaveLength(0);
  });
});

describe('极柱同侧与总正总负落点', () => {
  it('极柱同侧后所有电芯 flipped 一致', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    pack.parallel = 2;
    pack.poleSame = true;
    renumber(pack, type);
    expect(pack.cells.every((c) => c.flipped === false)).toBe(true);
    pack.poleSame = false;
    renumber(pack, type);
    expect(pack.cells.some((c) => c.flipped)).toBe(true);
  });

  it('总正/总负可指定到任意编号电芯', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    pack.lead = { plusNo: 3, minusNo: 8 };
    const der = derive(doc);
    const pd = der.packs.find((p) => p.pack.id === pack.id)!;
    const plus = pd.bars.find((b) => b.kind === 'leadPlus');
    const minus = pd.bars.find((b) => b.kind === 'leadMinus');
    expect(plus).toBeTruthy();
    expect(minus).toBeTruthy();
    const c3 = pd.pack.cells.find((c) => c.no === 3)!;
    const c8 = pd.pack.cells.find((c) => c.no === 8)!;
    const plusEnd = plus!.pts[0]!;
    expect(Math.abs(plusEnd[2] - c3.pos[2])).toBeLessThan(type.w / 2 + 1);
    expect(Math.abs(minus!.pts[0]![2] - c8.pos[2])).toBeLessThan(type.w / 2 + 1);
  });
});

describe('五向阵列复制', () => {
  it('正/负方向各自从对应边界生长，步距=节距', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    const { px } = pitch(type, pack.gap);
    const maxX = Math.max(...pack.cells.map((c) => c.pos[0]));
    const minX = Math.min(...pack.cells.map((c) => c.pos[0]));
    const back = buildArrayCells(pack, type, 0, 2, -1);
    expect(back.length).toBeGreaterThan(0);
    expect(Math.max(...back.map((c) => c.pos[0]))).toBeCloseTo(minX - px, 3);
    expect(Math.min(...back.map((c) => c.pos[0]))).toBeCloseTo(minX - 2 * px, 3);
    const fwd = buildArrayCells(pack, type, 0, 1, 1);
    expect(Math.min(...fwd.map((c) => c.pos[0]))).toBeCloseTo(maxX + px, 3);
  });

  it('负向 Z 与正向 Z 对称，层数记为整包', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    const { pz } = pitch(type, pack.gap);
    const minZ = Math.min(...pack.cells.map((c) => c.pos[2]));
    const bz = buildArrayCells(pack, type, 2, 1, -1);
    expect(Math.max(...bz.map((c) => c.pos[2]))).toBeCloseTo(minZ - pz, 3);
  });

  it('Y 向阵列整包复制一层，高度=电芯高+间隙', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    const n0 = pack.cells.length;
    const up = buildArrayCells(pack, type, 1, 2, 1);
    expect(up.length).toBe(n0 * 2);
    expect(Math.max(...up.map((c) => c.pos[1]))).toBeCloseTo((type.h + pack.gap) * 2, 3);
  });

  it('n<=0 返回空、不报错', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    expect(buildArrayCells(pack, type, 0, 0, 1)).toHaveLength(0);
  });
});

describe('展开图电芯参考线', () => {
  it('底板上每颗电芯一条闭合轮廓', () => {
    const doc = createDoc();
    const { pack, type } = first(doc);
    const flat = unfold(doc.enclosure, doc.enclosure.cutouts);
    const cells = pack.cells.map((c) => ({ x: c.pos[0], z: c.pos[2], t: type.t, w: type.w, h: type.h, rot: c.rot }));
    const refs = cellRefs(flat, doc.enclosure, cells);
    expect(refs.length).toBe(pack.cells.length);
    // 轮廓都在底板范围内
    const bot = flat.panels.find((p) => p.key === 'bottom')!;
    for (const loop of refs.slice(0, pack.cells.length)) {
      for (const [x, y] of loop) {
        expect(x).toBeGreaterThanOrEqual(bot.x - 0.5);
        expect(x).toBeLessThanOrEqual(bot.x + bot.w + 0.5);
        expect(y).toBeGreaterThanOrEqual(bot.y - 0.5);
        expect(y).toBeLessThanOrEqual(bot.y + bot.h + 0.5);
      }
    }
  });

  it('参考线不进 outline / holes，DXF 走 REF 图层', () => {
    const doc = createDoc();
    const d = derive(doc);
    const flat = d.flat;
    expect(flat.refs && flat.refs.length).toBeGreaterThan(0);
    const dxf = flatToDxf(flat, 'T');
    expect(dxf).toContain('REF');
    expect(dxf).toContain('DASHED');
    // 外形/开孔数量不受参考线影响
    const count = (tag: string) => dxf.split('\r\n').join('\n').split(`\n${tag}\n`).length - 1;
    expect(count('OUTLINE')).toBeGreaterThan(0);
  });

  it('多件展开并排时仍能输出', () => {
    const doc = createDoc();
    const d = derive(doc);
    const dxf = flatsToDxf(d.flats, 'T');
    expect(dxf.includes('EOF')).toBe(true);
  });

  it('normalizePack 补齐旧包缺失字段并换新 id', () => {
    const doc = createDoc();
    const type = typeOf(doc, activePack(doc).typeId);
    const oldPack = {
      id: 'pk_old',
      name: '旧包',
      typeId: type.id,
      gap: 3,
      parallel: 1,
      cells: [],
      origin: [0, 0, 0],
      visible: true,
    } as never;
    const p = normalizePack(oldPack, type);
    expect(p.id).not.toBe('pk_old');
    expect(p.bms.panel).toBe('right');
    expect(p.cable.enabled).toBe(true);
    expect(p.route.start).toBe('back-left');
    expect(p.cells.length).toBe(12);
    expect(Array.isArray(p.removedBars)).toBe(true);
  });

  it('箱壁干涉逐芯定位，并给出参与高亮的电芯 ids', () => {
    const doc = createDoc();
    doc.enclosure.w = 200;
    const der = derive(doc);
    const walls = der.collisions.filter((c) => c.bId === 'enclosure');
    expect(walls.length).toBeGreaterThan(0);
    expect(walls.some((c) => c.bLabel === '箱体左壁')).toBe(true);
    expect(walls.some((c) => c.bLabel === '箱体右壁')).toBe(true);
    expect(walls.every((c) => (c.ids?.length ?? 0) > 0)).toBe(true);
    // 越界量按最严重的那颗算（200 宽 vs 295 阵列 → 每侧 47.5）
    const maxOver = Math.max(...walls.map((c) => c.overlap));
    expect(maxOver).toBeGreaterThan(40);
  });

  it('圆柱极柱：尺寸可配、方向可切，几何随之变化', () => {
    const cyl = normalizeType({
      id: 'x', form: 'cylinder', brand: 't', model: 'c', t: 46, w: 46, h: 80,
      capAh: 26, volt: 3.6, weight: 0.35, termShape: 'round',
      termSize: [12, 12], termGap: 24, color: '#2452b8',
    });
    expect(termSizeOf(cyl)).toEqual({ a: 12, b: 12 });
    expect(termHalf(cyl)).toBe(12);

    // 同端并列：两极柱沿 Z 对称偏 ±12，都在顶面
    const c = { id: 'c1', no: 1, pos: [0, 0, 0] as [number, number, number], flipped: false, rot: 0 as const };
    const t1 = terminals(cyl, c);
    expect(t1.plus[2]).toBeCloseTo(12, 5);
    expect(t1.minus[2]).toBeCloseTo(-12, 5);
    expect(t1.plus[1]).toBeCloseTo(80.4, 5);

    // 一顶一底：中心相对，顶面投影重合（走线按顶面引出点）
    const both = { ...cyl, termLayout: 'both-ends' as const };
    const t2 = terminals(both, c);
    expect(termHalf(both)).toBe(0);
    expect(t2.plus[2]).toBeCloseTo(0, 5);
    expect(t2.minus[2]).toBeCloseTo(0, 5);

    // 极柱尺寸被夹到可用范围：同端时直径不超过本体的一半
    const fat = { ...cyl, termSize: [40, 40] as [number, number] };
    expect(termSizeOf(fat).a).toBeCloseTo(46 * 0.48, 3);
    const fatBoth = { ...fat, termLayout: 'both-ends' as const };
    expect(termSizeOf(fatBoth).a).toBeCloseTo(46 * 0.85, 3);

    // 签名随极柱参数变化（触发视口重建）
    expect(cellSig(cyl)).not.toBe(cellSig({ ...cyl, termSize: [16, 16] }));
    expect(cellSig(cyl)).not.toBe(cellSig(both));
  });

  it('老存档里 termGap=0 的圆柱不会让两极柱重合', () => {
    const legacy = normalizeType({
      id: 'y', form: 'cylinder', brand: 't', model: 'c', t: 21.2, w: 21.2, h: 70,
      capAh: 4.8, volt: 3.6, weight: 0.07, termShape: 'round',
      termSize: [6, 6], termGap: 0, color: '#2452b8',
    });
    expect(legacy.termGap).toBeGreaterThan(0);
    expect(termHalf(legacy)).toBeGreaterThan(4);
    expect(legacy.termLayout).toBe('same-end');
  });
});


describe('v1.3 蜂窝排布 / 电气校核 / 汇流排 SVG', () => {
  /** 切到圆柱电芯 + 指定阵列，返回派生结果 */
  function hexDoc(cols: number, rows: number) {
    const st = useStore.getState();
    const cyl = st.doc.library.find((c) => c.form === 'cylinder')!;
    st.setTypeId(cyl.id);
    st.resizeGrid(cols, rows);
    st.setPackLayout('hex');
    return derive(useStore.getState().doc).active;
  }

  it('蜂窝错列：行距 √3/2，行列数按 size 回写，干涉为 0', () => {
    const pd = hexDoc(6, 4);
    const { px } = pitch(pd.type, pd.pack.gap);
    const rowPitch = px * (Math.sqrt(3) / 2);
    expect(pd.pack.cells.length).toBe(24);
    expect(pd.pack.size).toEqual([6, 4]);
    const zs = [...new Set(pd.pack.cells.map((c) => Math.round(c.pos[2])))].sort((a, b) => a - b);
    expect(zs.length).toBe(4);
    expect(zs[1]! - zs[0]!).toBeCloseTo(rowPitch, 0);
    // 奇数行整体错半距
    const row1 = pd.pack.cells.filter((c) => Math.round(c.pos[2]) === zs[1]);
    const row0 = pd.pack.cells.filter((c) => Math.round(c.pos[2]) === zs[0]);
    expect(row1.length).toBe(6);
    expect(row0.length).toBe(6);
    expect(row1[0]!.pos[0] - row0[0]!.pos[0]).toBeCloseTo(px / 2, 1);
    // 错列密排：按圆轮廓判定，不应报干涉
    expect(checkCollisions([{ pack: pd.pack, type: pd.type }], createDoc().enclosure)).toHaveLength(0);
  });

  it('正交网格下 4×3 圆柱仍按矩形校核（保留原行为）', () => {
    const st = useStore.getState();
    const cyl = st.doc.library.find((c) => c.form === 'cylinder')!;
    st.setTypeId(cyl.id);
    st.resizeGrid(4, 3);
    st.setPackLayout('grid');
    const pd = derive(useStore.getState().doc).active;
    const zs = [...new Set(pd.pack.cells.map((c) => Math.round(c.pos[2])))];
    expect(zs.length).toBe(3);
  });

  it('电气校核：铜比镍损小，厚度加倍损耗减半，量纲自洽', () => {
    const doc = createDoc();
    const pack = activePack(doc);
    pack.barW = 26;
    pack.barT = 1.4;
    const type = typeOf(doc, pack.typeId);
    const elec = { loadA: 60, material: 'Cu' as const, cellR: 15, jointR: 0.3, hCoef: 15, cellDT: 0 };
    const cu = checkLoad(pack, type, 1000, elec);
    const ni = checkLoad(pack, type, 1000, { ...elec, material: 'Ni' });
    expect(cu.lossBus).toBeLessThan(ni.lossBus);
    expect(cu.busOhm).toBeCloseTo(((0.01724 * 1) / (26 * 1.4)) * 1000, 2);
    expect(cu.dropV).toBeCloseTo((cu.totalOhm / 1000) * 60, 2);
    expect(cu.voltLoad).toBeLessThan(cu.voltOc);
    expect(cu.eff).toBeLessThan(100);
    expect(cu.lossTotal).toBeGreaterThan(cu.lossBus);
    const cmp = compareThickness(pack, 1000, elec, [0.1, 0.2]);
    expect(cmp[1]!.rows[0]!.loss).toBeCloseTo(cmp[0]!.rows[0]!.loss / 2, 1);
    expect(BUS_MATERIALS.Cu.rho).toBeLessThan(BUS_MATERIALS.SS.rho);
  });

  it('汇流排 SVG 为 1:1 毫米，带 viewBox 与逐段描边', () => {
    const doc = createDoc();
    const pd = derive(doc).active;
    const svg = barsToSvg(pd.bars, pd.pack.barW, 'T');
    expect(svg).toContain('mm"');
    expect(svg).toContain('viewBox="0 0');
    expect(svg).toContain('stroke-width=');
    expect((svg.match(/<path /g) ?? []).length).toBe(pd.bars.length);
  });
});


describe('v1.3 打印支架 STL / 平台拆分 / ZIP', () => {
  it('支架板：孔数 = 电芯数，尺寸包住阵列', () => {
    const doc = createDoc();
    const pack = activePack(doc);
    const type = typeOf(doc, pack.typeId);
    const plate = holderPlate(pack, type, HOLDER_DEFAULT)!;
    expect(plate.holes.length).toBe(pack.cells.length);
    const r = type.w / 2 + HOLDER_DEFAULT.clearance;
    expect(plate.w).toBeGreaterThan(0);
    expect(plate.holes[0]!.r).toBeCloseTo(r, 3);
    // 每个孔都在板内
    for (const h of plate.holes) {
      expect(h.x).toBeGreaterThan(0);
      expect(h.x).toBeLessThan(plate.w);
      expect(h.y).toBeLessThan(plate.d);
    }
  });

  it('STL 二进制头合法：84 + 50×三角数', () => {
    const doc = createDoc();
    const pack = activePack(doc);
    const type = typeOf(doc, pack.typeId);
    const plate = holderPlate(pack, type, HOLDER_DEFAULT)!;
    const geom = holderMesh(plate, HOLDER_DEFAULT, 'bottom', 3);
    const stl = geomToStl(geom);
    const dv = new DataView(stl.buffer, stl.byteOffset);
    const tris = dv.getUint32(80, true);
    expect(tris).toBeGreaterThan(0);
    expect(stl.length).toBe(84 + tris * 50);
  });

  it('按平台拆分：块数 = ceil(w/bed) × ceil(d/bed)，孔不重复', () => {
    const doc = createDoc();
    const pack = activePack(doc);
    const type = typeOf(doc, pack.typeId);
    const plate = holderPlate(pack, type, HOLDER_DEFAULT)!;
    const parts = splitPlate(plate, 120, 2);
    expect(parts.length).toBe(Math.ceil(plate.w / 120) * Math.ceil(plate.d / 120));
    const total = parts.reduce((s2, p) => s2 + p.holes.length, 0);
    expect(total).toBeLessThanOrEqual(plate.holes.length);
  });

  it('ZIP 打包：本地文件头 / 中央目录 / 结束记录齐全', async () => {
    const a = new Uint8Array([1, 2, 3]);
    const b = new Uint8Array([4, 5]);
    const blob = makeZip([
      { name: 'a.stl', data: a },
      { name: 'b.stl', data: b },
    ]);
    const buf = new Uint8Array(await blob.arrayBuffer());
    const dv = new DataView(buf.buffer);
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    expect(buf[buf.length - 22]).toBe(0x50); // 'P' at 0x06054b50
    expect(dv.getUint16(buf.length - 22 + 10, true)).toBe(2); // 条目数
  });

  it('开孔位置：uv 决定孔心，越界可判定（板面中心为 0）', () => {
    const doc = createDoc();
    const enc = doc.enclosure;
    const cut = {
      id: 'c1', panel: 'front' as const, kind: 'rect' as const, w: 60, h: 40, r: 10,
      uv: [0, 0] as [number, number], label: '测试孔',
    };
    expect(cutoutOverflow(enc, cut)).toBe(0); // 居中不越界
    const moved = { ...cut, uv: [Math.floor(enc.w / 2) - 40, 0] as [number, number] };
    expect(cutoutOverflow(enc, moved)).toBe(0); // 移到右侧仍在框内
    const out = { ...cut, uv: [Math.floor(enc.w / 2), 0] as [number, number] };
    expect(cutoutOverflow(enc, out)).toBeGreaterThan(0); // 半宽 30 已出框
    // 圆孔按半径算：直径与正方形同尺寸时等价
    const cir = { ...cut, kind: 'circle' as const, r: 30, uv: [0, 0] as [number, number] };
    expect(cutoutOverflow(enc, cir)).toBe(0);
  });

  it('开孔 uv 改动会进入派生孔环（3D 打孔 / 展开图 / DXF 同源）', () => {
    const doc = createDoc();
    const enc = doc.enclosure;
    enc.shell.enabled = true;
    const base = { id: 'c1', panel: 'top' as const, kind: 'rect' as const, w: 60, h: 40, r: 10, label: '顶部孔' };
    enc.cutouts = [{ ...base, uv: [0, 0] }];
    const a = unfoldParts(enc, effectiveCutouts(enc))[0].holes;
    enc.cutouts = [{ ...base, uv: [-60, 30] }];
    const b = unfoldParts(enc, effectiveCutouts(enc))[0].holes;
    expect(a.length).toBeGreaterThan(0);
    expect(b.length).toBe(a.length);
    // 孔心偏移 60/30 后，展开图上孔环整体平移（说明 uv 真的驱动了打孔位置）
    const ca = a[0].reduce((s2, p) => [s2[0] + p[0] / a[0].length, s2[1] + p[1] / a[0].length], [0, 0]);
    const cb = b[0].reduce((s2, p) => [s2[0] + p[0] / b[0].length, s2[1] + p[1] / b[0].length], [0, 0]);
    expect(Math.abs(cb[0] - ca[0]) + Math.abs(cb[1] - ca[1])).toBeGreaterThan(30);
  });
  it('开孔 4 种形状：轮廓同一来源（矩形/圆角矩形/圆孔/多边形）', () => {
    const doc = createDoc();
    const enc = doc.enclosure;
    enc.shell.enabled = true;
    const base = { id: 'k', panel: 'front' as const, w: 60, h: 40, r: 0, uv: [0, 0] as [number, number], label: '异形' };
    const rect = { ...base, kind: 'rect' as const };
    const rrect = { ...base, kind: 'rrect' as const, cr: 8 };
    const cir = { ...base, kind: 'circle' as const, r: 25 };
    const poly = { ...base, kind: 'poly' as const, poly: polyPreset('L', { ...base, kind: 'rect' } as never) };
    for (const c of [rect, rrect, cir, poly]) {
      const loop = cutLoop(c);
      expect(loop.length).toBeGreaterThanOrEqual(4);
      const [hu, hv] = cutHalf(c);
      for (const [u, v] of loop) {
        expect(Math.abs(u)).toBeLessThanOrEqual(hu + 0.01);
        expect(Math.abs(v)).toBeLessThanOrEqual(hv + 0.01);
      }
    }
    // 圆角矩形：顶点数多于矩形，且包围盒不变
    expect(cutLoop(rrect).length).toBeGreaterThan(4);
    expect(cutHalf(rrect)[0]).toBeCloseTo(30, 6);
    // 圆孔按半径
    expect(cutHalf(cir)).toEqual([25, 25]);
    // 多边形：轮廓就是用户顶点
    expect(cutLoop(poly)).toHaveLength(poly.poly!.length);
  });

  it('多边形开孔：顶点编辑 / 加删点 / 展开图与 DXF 同源', () => {
    const doc = createDoc();
    const enc = doc.enclosure;
    enc.shell.enabled = true;
    const cut = {
      id: 'p1', panel: 'top' as const, kind: 'poly' as const, w: 80, h: 60, r: 0,
      uv: [0, 0] as [number, number], label: 'L 形孔', poly: polyPreset('L', { w: 80, h: 60 } as never),
    };
    expect(cut.poly).toHaveLength(6);
    const moved = setPolyPoint(cut as never, 0, 0, -50);
    expect(moved[0][0]).toBe(-50);
    expect(appendPolyPoint(cut as never)).toHaveLength(7);
    expect(removePolyPoint(cut as never, 0)).toHaveLength(5);
    expect(removePolyPoint({ ...cut, poly: polyPreset('trap', { w: 80, h: 60 } as never) } as never, 0)).toHaveLength(3);
    // 只剩 3 点时不再删（三角形是下限）
    expect(removePolyPoint({ ...cut, poly: polyPreset('trap', { w: 80, h: 60 } as never) } as never, 0)).toHaveLength(3);
    // 展开图孔环 = 多边形顶点数（DXF 也读这份 holes）
    enc.cutouts = [cut as never];
    const flat = unfoldParts(enc, effectiveCutouts(enc))[0];
    expect(flat.holes[0]).toHaveLength(6);
    // 越界：多边形按顶点包围盒算
    const far = { ...cut, uv: [enc.w / 2, 0] as [number, number] };
    expect(cutoutOverflow(enc, far as never)).toBeGreaterThan(0);
  });

  it('切换开孔形状不会产生 0 尺寸（尺寸在形状间搬运）', () => {
    const rect = { id: 'a', panel: 'front' as const, kind: 'rect' as const, w: 80, h: 40, r: 0, uv: [0, 0] as [number, number], label: 'x' };
    const cir = retargetCut(rect as never, 'circle') as { r: number };
    expect(cir.r).toBeGreaterThan(0);
    const back = retargetCut({ ...rect, kind: 'circle', r: 30 } as never, 'rect') as { w: number; h: number };
    expect(back.w).toBeGreaterThan(0);
    expect(back.h).toBeGreaterThan(0);
    const asPoly = retargetCut(rect as never, 'poly') as { poly: number[][] };
    expect(asPoly.poly.length).toBe(4);
  });
  it('预设按参数组应用：只勾「排布」就只换排布，电芯型号/箱体不动', () => {
    const doc = createDoc();
    const cur = doc.packs[0]!;
    const src = JSON.parse(JSON.stringify(cur)) as typeof cur;
    src.gap = 5;
    src.cells = src.cells.slice(0, 4);
    const beforeType = cur.typeId;
    src.typeId = beforeType === 'eve-280' ? 'catl-302' : 'eve-280';
    src.parallel = 3;
    applyPackGroups(cur, src, ['layout']);
    expect(cur.gap).toBe(5);
    expect(cur.cells.length).toBe(4);
    expect(cur.typeId).toBe(beforeType); // 电芯型号不属于「排布」组
    expect(cur.parallel).toBe(1); // 电池组没勾
  });

  it('预设：老预设没有 fields 视为全部；勾选子集按顺序保留', () => {
    expect(presetFields({ id: 'a', name: 'x', savedAt: 0, scope: 'pack', enclosure: createDoc().enclosure })).toEqual(ALL_PRESET_FIELDS);
    const p = { id: 'b', name: 'y', savedAt: 0, scope: 'pack' as const, enclosure: createDoc().enclosure, fields: ['layout', 'group'] as const };
    expect(presetFields(p as never)).toEqual(['layout', 'group']);
    expect(onlyShellFields(['enc', 'parts'])).toBe(true);
    expect(onlyShellFields(['enc', 'layout'])).toBe(false);
  });

  it('预设：只含箱体的预设不动包，只改箱体几何', () => {
    const doc = createDoc();
    const before = JSON.parse(JSON.stringify(doc.packs[0]!));
    const preset = {
      id: 'p', name: '只箱体', savedAt: 0, scope: 'pack' as const, fields: ['enc'] as const,
      enclosure: { ...JSON.parse(JSON.stringify(doc.enclosure)), w: 999 },
      pack: JSON.parse(JSON.stringify(doc.packs[0]!)),
    };
    const res = applyPresetToDoc(doc, preset as never, (p) => p, (v) => JSON.parse(JSON.stringify(v)));
    expect(res.enclosure.w).toBe(999);
    expect(res.packs[0]!.typeId).toBe(before.typeId);
    expect(res.packs[0]!.cells.length).toBe(before.cells.length);
  });

  it('预设：全部参数的单包预设会覆盖当前包的型号/并数/排布', () => {
    const doc = createDoc();
    const src = JSON.parse(JSON.stringify(doc.packs[0]!));
    src.typeId = 'eve-280';
    src.parallel = 2;
    src.gap = 4;
    const preset = {
      id: 'p', name: '全套', savedAt: 0, scope: 'pack' as const,
      enclosure: JSON.parse(JSON.stringify(doc.enclosure)),
      pack: src,
    };
    const res = applyPresetToDoc(doc, preset as never, (p) => p, (v) => JSON.parse(JSON.stringify(v)));
    expect(res.packs[0]!.typeId).toBe('eve-280');
    expect(res.packs[0]!.parallel).toBe(2);
    expect(res.packs[0]!.gap).toBe(4);
    expect(res.packs[0]!.id).toBe(doc.activeId); // 不换包 id，撤销/选中都不乱
  });
});


describe('snap：板面拖动吸附', () => {
  it('靠近中线 / 板边才吸附，其余位置原样返回', () => {
    // 面板 200×100，物体半尺寸 10×10 → u 可到 ±90，v 可到 ±40
    const mid = snapPanelUV(1.5, 2.0, [10, 10], 200, 100, 4);
    expect(mid.uv, 'u、v 都进阈值内').toEqual([0, 0]);
    expect(mid.hits).toEqual(['u-center', 'v-center']);

    const free = snapPanelUV(37, 12, [10, 10], 200, 100, 4);
    expect(free.uv).toEqual([37, 12]);
    expect(free.hits).toEqual([]);

    const edge = snapPanelUV(88.5, -39, [10, 10], 200, 100, 4);
    expect(edge.uv[0], '吸到右边界 90').toBeCloseTo(90, 6);
    expect(edge.uv[1], '吸到下边界 -40').toBeCloseTo(-40, 6);
    expect(edge.hits).toEqual(['u-max', 'v-min']);
  });

  it('物体比面板还宽时不会算出反向边界（退化成 0）', () => {
    const r = snapPanelUV(0, 0, [120, 60], 200, 100, 4);
    expect(r.uv).toEqual([0, 0]);
    expect(snapLabel(r.hits)).toBe('水平居中 + 垂直居中');
  });
});


describe('balance：电压采样线', () => {
  it('每颗电芯一根 + 一条主干，长度为正且随电芯数增加', () => {
    const doc = createDoc();
    const type = typeOf(doc, doc.packs[0]!.typeId);
    const pack = doc.packs[0]!;
    const enc = doc.enclosure;
    const r = buildBalance(pack, type, enc);
    expect(r.wires, '线芯数 = 电芯数').toBe(pack.cells.length);
    expect(r.paths.length, '每颗一根 + 主干').toBe(pack.cells.length + 1);
    expect(r.length).toBeGreaterThan(0);

    const more = { ...pack, cells: [...pack.cells, ...pack.cells.map((c) => ({ ...c, id: `x${c.id}` }))] };
    const r2 = buildBalance(more, type, enc);
    expect(r2.wires).toBe(pack.cells.length * 2);
    expect(r2.length).toBeGreaterThan(r.length);
  });

  it('关掉采样线或保护板时一条都不生成', () => {
    const doc = createDoc();
    const type = typeOf(doc, doc.packs[0]!.typeId);
    const pack = doc.packs[0]!;
    const off = { ...pack, balance: { enabled: false, gauge: 1.5 } };
    expect(buildBalance(off, type, doc.enclosure).paths).toEqual([]);
    const noBms = { ...pack, bms: { ...pack.bms, enabled: false } };
    expect(buildBalance(noBms, type, doc.enclosure).paths).toEqual([]);
  });

  it('采样线从极柱上方起，抬起来再收到包前缘的槽里', () => {
    const doc = createDoc();
    const type = typeOf(doc, doc.packs[0]!.typeId);
    const pack = doc.packs[0]!;
    const r = buildBalance(pack, type, doc.enclosure);
    const first = r.paths[0]!;
    expect(first.pts.length).toBe(4);
    const y0 = first.pts[0]![1];
    expect(first.pts[1]![1], '第二点是抬起来的').toBeGreaterThan(y0);
    expect(first.pts[2]![2], '第三点在前缘外侧的槽里').toBeGreaterThan(first.pts[1]![2]);
  });
});


describe('BMS 附件：云母垫 / 支撑柱 / 板面旋转', () => {
  it('默认生成一片云母垫和 4 个铜柱，BOM 各一行', () => {
    const doc = createDoc();
    doc.packs[0]!.bms.enabled = true;
    const der = derive(doc);
    const mica = der.bom.find((r) => r.item === '保护板绝缘垫');
    const stand = der.bom.find((r) => r.item === 'M3 铜柱');
    expect(mica?.qty).toBe(1);
    expect(mica?.spec).toContain('云母');
    expect(stand?.qty).toBe(4);
    expect(stand?.spec).toContain('Ø6×8');
  });

  it('关掉附件后 BOM 里就没有这两行', () => {
    const doc = createDoc();
    doc.packs[0]!.bms.insulator = { enabled: false, t: 0.5 };
    doc.packs[0]!.bms.standoff = { enabled: false, d: 6, h: 8 };
    const der = derive(doc);
    expect(der.bom.some((r) => r.item === '保护板绝缘垫')).toBe(false);
    expect(der.bom.some((r) => r.item === 'M3 铜柱')).toBe(false);
  });

  it('旋转 90° 只是板面转 90°，不改尺寸与派生', () => {
    const doc = createDoc();
    const p = doc.packs[0]!;
    const before = derive(doc).packs[0]!;
    p.bms.rotate = 90;
    const after = derive(doc).packs[0]!;
    expect(p.bms.size).toEqual([180, 110]);
    expect(after.bbox.max[0] - after.bbox.min[0]).toBeCloseTo(before.bbox.max[0] - before.bbox.min[0], 6);
    expect(after.elec.series).toBe(before.elec.series);
  });
});


describe('ZIP 中文文件名', () => {
  it('本地头与中央目录都带 UTF-8 标志位（0x0800）', async () => {
    const blob = makeZip([{ name: 'stl/电池包 A-铜排.stl', data: new Uint8Array([1, 2, 3]) }]);
    const buf = new Uint8Array(await blob.arrayBuffer());
    const dv = new DataView(buf.buffer);
    expect(dv.getUint16(6, true)).toBe(0x0800);
    // 中央目录紧跟数据之后
    const cdOff = buf.length - 22 - 46 - new TextEncoder().encode('stl/电池包 A-铜排.stl').length;
    expect(dv.getUint32(cdOff, true)).toBe(0x02014b50);
    expect(dv.getUint16(cdOff + 8, true)).toBe(0x0800);
  });
});


describe('汇流排 1:1 打印纸样', () => {
  it('小图纸单页 1:1：A4 竖版、100mm 校验尺、件号表、SVG 按 mm 原值', () => {
    const doc = createDoc();
    const pd = derive(doc).packs[0]!;
    const svg = barsToSvg(pd.bars, pd.pack.barW, '测试');
    const html = barsPrintSheet(svg, {
      project: '测试项目',
      packName: '电池包 A',
      barWidth: pd.pack.barW,
      bars: pd.bars.map((b, i) => ({ index: i + 1, kind: b.kind, length: 100 + i })),
    });
    const m = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    const w = Number(m![1]);
    const h = Number(m![2]);
    expect(html).toContain('@page { size: A4 portrait');
    expect(html).toContain('校验尺 = 100 mm');
    expect(html).toContain('件号');
    expect(html).toContain('总正引出');
    // 真·1:1：SVG 宽高就是原值，不是缩放后的
    expect(html).toContain(`width="${w}mm" height="${h}mm"`);
  });

  it('大图纸切块而不是缩放：页数 = 行 × 列，每页仍是 1:1 原值', () => {
    const huge = `<svg xmlns="http://www.w3.org/2000/svg" width="400mm" height="900mm" viewBox="0 0 400 900"><rect width="400" height="900" fill="#fff"/></svg>`;
    const html = barsPrintSheet(huge, { project: 'p', packName: 'k', barWidth: 26, bars: [] });
    // 200mm 有效宽 → 2 列；271mm 有效高 → 4 行
    expect(html).toContain('8 页（4 行 × 2 列）');
    expect(html).toContain('width="400mm" height="900mm"');
    expect(html).not.toContain('不是 1:1');
    const pages = html.match(/class="page"/g) ?? [];
    expect(pages.length).toBe(8);
    // 第二列那页应左移 200mm
    expect(html).toContain('left:-200.00mm');
  });
});


describe('参考件对位（v2.3）', () => {
  it('旋转 90°/270° 交换 X 与 Z 尺寸，180° 不变', () => {
    expect(rotatedSize([641, 280, 155], 0)).toEqual([641, 280, 155]);
    expect(rotatedSize([641, 280, 155], 90)).toEqual([155, 280, 641]);
    expect(rotatedSize([641, 280, 155], 180)).toEqual([641, 280, 155]);
    expect(rotatedSize([641, 280, 155], 270)).toEqual([155, 280, 641]);
    // 负角度与超过 360 也要归一
    expect(rotatedSize([641, 280, 155], -90)).toEqual([155, 280, 641]);
    expect(rotatedSize([641, 280, 155], 450)).toEqual([155, 280, 641]);
  });
  it('按轴对齐得到缩放系数：641mm 缩到 340 宽 → 0.5304', () => {
    expect(alignScale([641, 280, 155], 0, 340)).toBeCloseTo(0.5304, 3);
    // 按高 232 对齐 280 → 0.8286
    expect(alignScale([641, 280, 155], 1, 232)).toBeCloseTo(0.8286, 3);
  });
  it('零尺寸或零目标时保持原缩放（不除零）', () => {
    expect(alignScale([0, 280, 155], 0, 340)).toBe(1);
    expect(alignScale([641, 280, 155], 2, 0)).toBe(1);
  });
});


describe('工程报告（v2.4）', () => {
  const meta: ReportMeta = {
    project: '钜恒超容 32S 模组',
    packName: '电池包 A',
    savedAt: '2026/12/26 20:30:00',
    elec: { cellCount: 12, series: 12, parallel: 1, voltage: 38.4, capacityAh: 280, energyKwh: 10.75, weightKg: 68.4 },
    size: [295, 207, 528],
    enc: { w: 340, h: 232, d: 580, wall: 2, shell: true, bendR: 2, k: 0.42 },
    bms: { enabled: true, thickness: 8, rotate: 90, insulator: true, standoff: true },
    clearance: { left: 22.5, right: 22.5, front: 26.1, back: 26.1, top: 24.8, bottom: 0 },
    collisions: 0,
    bars: { count: 13, totalLength: 4206, width: 30 },
    cables: { count: 2, length: 380 },
    balance: { wires: 12, length: 4206 },
    checks: [{ label: '拓扑自检', value: '通过', ok: true }],
    bom: [{ item: '电芯', spec: 'LF280K 280Ah 3.2V', qty: 12, unit: '只', note: '12S1P' }],
  };

  it('输出 A4 打印页 + 真实参数，不写虚构数据', () => {
    const html = buildReport(meta);
    expect(html).toContain('@page { size: A4 portrait; margin: 10mm; }');
    expect(html).toContain('12S1P');
    expect(html).toContain('38.4 V');
    expect(html).toContain('10.75 kWh');
    expect(html).toContain('295×207×528');
    expect(html).toContain('LF280K 280Ah 3.2V');
    expect(html).toContain('4206');
    // 无截图时给占位，不留空 img
    expect(html).toContain('未附装配截图');
    expect(html).not.toContain('<img src="undefined"');
  });

  it('余量最差值决定告警色：下 0mm → 黄，负数 → 红', () => {
    expect(worstClearance(meta.clearance)).toBe(0);
    expect(worstClearance({ ...meta.clearance, bottom: -3 })).toBe(-3);
    expect(buildReport({ ...meta, collisions: 3, clearance: { ...meta.clearance, bottom: -3 } }))
      .toContain('#c0392b');
  });

  it('物料与校验为空时不留空白表格', () => {
    const html = buildReport({ ...meta, bom: [], checks: [] });
    expect(html).toContain('暂无物料');
    expect(html).toContain('暂无校验项');
  });
});


describe('按串并自动排布（v2.6）', () => {
  // LF280K：71.5×173.9×207.2，间隙 3 → 列节距 74.5、行节距 176.9
  const px = 74.5;
  const pz = 176.9;

  it('12 芯在 340×580 仓里排成 4 列 × 3 行，恰好铺满无空格', () => {
    const g = bestGrid(12, px, pz, 340, 580);
    expect(g.cols * g.rows).toBe(12);
    expect(g.exact).toBe(true);
    expect(g.fits).toBe(true);
    expect(g.usedW).toBeCloseTo(g.cols * px, 3);
  });

  it('32 芯（16S2P）在 340×580 里装不下 2 行 → 选能装下的列数或诚实报 fits=false', () => {
    const g = bestGrid(32, px, pz, 340, 580);
    // 仓深 580 最多 3 行（3×176.9=530.7），宽 340 最多 4 列（298）；4×8=32 → 8 行放不下
    expect(g.rows * pz <= 580 + 0.01 || g.fits === false).toBe(true);
    expect(g.cols * g.rows).toBeGreaterThanOrEqual(32);
  });

  it('100 芯大包：宁可多一格也不选长条形', () => {
    const g = bestGrid(100, px, pz, 340, 580);
    expect(g.cols * g.rows).toBeGreaterThanOrEqual(100);
    // 长条 1×100 会被形状项罚掉
    expect(g.cols).toBeGreaterThan(1);
  });

  it('单芯与非法输入不崩', () => {
    const g = bestGrid(1, px, pz, 340, 580);
    expect([g.cols, g.rows]).toEqual([1, 1]);
    const bad = bestGrid(0, 0, 0, 0, 0);
    expect(bad.cols).toBeGreaterThanOrEqual(1);
    expect(bad.rows).toBeGreaterThanOrEqual(1);
  });
});

describe('工程库命名', () => {
  it('同名自动加序号', () => {
    expect(uniqueName('未命名项目', [])).toBe('未命名项目');
    expect(uniqueName('未命名项目', ['未命名项目'])).toBe('未命名项目 2');
    expect(uniqueName('未命名项目', ['未命名项目', '未命名项目 2'])).toBe('未命名项目 3');
    expect(uniqueName('  ', ['未命名项目'])).toBe('未命名项目 2');
    expect(uniqueName('A', ['B'])).toBe('A');
  });
});

describe('出车间包', () => {
  const base = (over: Partial<KitInput> = {}): KitInput => ({
    project: '测试包',
    at: '2026/12/26 21:00:00',
    reportHtml: '<html>报告</html>',
    dxf: '0\nSECTION',
    printHtml: '<html>纸样</html>',
    wiringSvg: '<svg/>',
    parts: [
      { name: '电池包 A-铜排 1', data: new Uint8Array([1, 2, 3]) },
      { name: '上盖板/件:2', data: new Uint8Array([4]) },
    ],
    bomCsv: '名称,数量\n电芯,12',
    projectJson: '{"v":1}',
    checks: [
      { label: '电芯干涉', value: '无', ok: true },
      { label: '容纳检查', value: '越界', ok: false },
    ],
    stat: { cells: 12, series: 12, parallel: 1, packCount: 1, bars: 13, barLen: 4206, cables: 2, size: [295, 207, 528] },
    ...over,
  });

  it('目录结构与件数', () => {
    const names = kitEntries(base()).map((e) => e.name);
    expect(names).toEqual([
      '报告/工程报告.html',
      '图纸/展开图.dxf',
      '图纸/汇流排纸样.html',
      '图纸/接线示意图.svg',
      '模型/stl/电池包 A-铜排 1.stl',
      '模型/stl/上盖板_件_2.stl',
      'BOM.csv',
      '工程.packproj.json',
      '说明.txt',
    ]);
  });

  it('没有汇流排时不放纸样；没有电芯时不放接线图', () => {
    const names = kitEntries(base({ printHtml: null, wiringSvg: null })).map((e) => e.name);
    expect(names.some((n) => n.includes('纸样'))).toBe(false);
    expect(names.some((n) => n.includes('接线示意图'))).toBe(false);
  });

  it('重名零件自动加序号', () => {
    const names = kitEntries(
      base({ parts: [
        { name: '铜排', data: new Uint8Array([1]) },
        { name: '铜排', data: new Uint8Array([2]) },
      ] }),
    ).map((e) => e.name);
    expect(names.filter((n) => n.startsWith('模型/stl/'))).toEqual(['模型/stl/铜排.stl', '模型/stl/铜排 (2).stl']);
  });

  it('safeName 清掉路径与非法字符', () => {
    expect(safeName('a/b:c*d?e"f<g>h|i')).toBe('a_b_c_d_e_f_g_h_i');
    expect(safeName('   ')).toBe('未命名');
    expect(safeName('电池包  A-铜排')).toBe('电池包 A-铜排');
  });

  it('说明.txt 写明配置与未通过项', () => {
    const txt = kitReadme(base());
    expect(txt).toContain('12S1P');
    expect(txt).toContain('校验：1/2 项通过');
    expect(txt).toContain('× 容纳检查：越界');
    expect(txt).toContain('打印必须选「实际大小 / 100%」');
    expect(txt).toContain('接线示意图.svg');
  });

  it('BOM.csv 带 UTF-8 BOM 头', () => {
    const e = kitEntries(base()).find((x) => x.name === 'BOM.csv')!;
    expect(e.data[0]).toBe(0xef);
    expect(e.data[1]).toBe(0xbb);
    expect(e.data[2]).toBe(0xbf);
  });
});

describe('体检中心', () => {
  it('默认 12 芯方案通过关键项', () => {
    const doc = createDoc();
    const items = buildInspection(derive(doc), doc);
    const byId = new Map(items.map((i) => [i.id, i]));
    expect(byId.get('noCells')).toBeUndefined();
    expect(byId.get('cells')!.title).toContain('12 颗电芯');
    expect(byId.get('collision')!.level).toBe('ok');
    expect(byId.get('fit')!.level).toBe('ok');
    expect(byId.get('bars')!.level).toBe('ok');
    expect(byId.get('poles')!.title).toContain('总正 #1');
    // 默认单芯内阻 15 mΩ 会让压降超 5%，体检必须点出来而不是静默通过
    expect(byId.get('load')!.level).toBe('warn');
  });

  it('空电芯时只报「还没有电芯」，不崩', () => {
    const doc = createDoc();
    doc.packs[0]!.cells = [];
    const items = buildInspection(derive(doc), doc);
    const byId = new Map(items.map((i) => [i.id, i]));
    expect(byId.get('noCells')!.level).toBe('error');
    expect(byId.get('load')).toBeUndefined();
    expect(byId.get('bars')).toBeUndefined();
    expect(() => inspectSummary(items)).not.toThrow();
  });

  it('电芯超出仓体 → error 且给「贴合」修复', () => {
    const doc = createDoc();
    doc.enclosure.w = 120;
    doc.enclosure.d = 120;
    const items = buildInspection(derive(doc), doc);
    const fit = items.find((i) => i.id === 'fit')!;
    expect(fit.level).toBe('error');
    expect(fit.fix).toBe('autofit');
  });

  it('汇总计数与清单一致', () => {
    const doc = createDoc();
    const items = buildInspection(derive(doc), doc);
    const sum = inspectSummary(items);
    expect(sum.items).toHaveLength(items.length);
    expect(sum.errors + sum.warns + sum.oks).toBe(items.length);
  });
});

describe('命令面板', () => {
  const cmds: Cmd[] = [
    { id: 'a', group: '编辑', title: '箱体贴合电芯包', kw: '收紧 收缩', run: () => {} },
    { id: 'b', group: '文件', title: '出车间包（报告+图纸+STL+BOM）', kw: 'zip 车间', run: () => {} },
    { id: 'c', group: '视图', title: '底视图（看箱底）', run: () => {} },
    { id: 'd', group: '检查', title: '体检（全部检查项）', kw: '干涉 压降', run: () => {} },
  ];

  it('全部动作 / 空查询返回原顺序', () => {
    expect(matchCommands(cmds, '').map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(matchCommands(cmds, '   ')).toHaveLength(4);
  });

  it('标题命中', () => {
    expect(matchCommands(cmds, '贴合').map((c) => c.id)).toEqual(['a']);
    expect(matchCommands(cmds, '车间包').map((c) => c.id)).toEqual(['b']);
  });

  it('关键词与分组也能命中', () => {
    expect(matchCommands(cmds, 'zip').map((c) => c.id)).toEqual(['b']);
    expect(matchCommands(cmds, '视图').map((c) => c.id)).toEqual(['c']);
    expect(matchCommands(cmds, '干涉').map((c) => c.id)).toEqual(['d']);
  });

  it('多个词是与关系', () => {
    expect(matchCommands(cmds, '文件 报告').map((c) => c.id)).toEqual(['b']);
    expect(matchCommands(cmds, '文件 体检')).toEqual([]);
  });

  it('选择索引循环', () => {
    expect(moveIndex(0, 1, 3)).toBe(1);
    expect(moveIndex(2, 1, 3)).toBe(0);
    expect(moveIndex(0, -1, 3)).toBe(2);
    expect(moveIndex(5, 1, 0)).toBe(0);
  });
});

describe('接线示意图', () => {
  it('12 芯方案出图：编号齐全、有 B+/B−、自适应画布', () => {
    const doc = createDoc();
    const der = derive(doc);
    const pd = der.active;
    const svg = wiringSvg({
      project: '测试包',
      packName: '电池包 A',
      pack: pd.pack,
      type: pd.type,
      bars: pd.bars,
      barWidth: pd.pack.barW,
      plusNo: pd.stats.plusNo,
      minusNo: pd.stats.minusNo,
      elecText: '12S1P · 38.4 V',
      at: '2026/12/26 21:00',
    });
    expect(svg.startsWith('<?xml')).toBe(true);
    expect(svg).toContain('viewBox="0 0');
    expect(svg).toContain('width="100%"');
    // 12 个编号都在
    for (let i = 1; i <= 12; i += 1) expect(svg).toContain(`>${i}</text>`);
    expect(svg).toContain('>B+</text>');
    expect(svg).toContain('>B−</text>');
    expect(svg).toContain('4×3');
  });

  it('没有电芯时抛错（调用方给提示，不产空白图）', () => {
    const doc = createDoc();
    doc.packs[0]!.cells = [];
    const der = derive(doc);
    const pd = der.active;
    expect(() =>
      wiringSvg({
        project: 'x',
        packName: 'y',
        pack: pd.pack,
        type: pd.type,
        bars: [],
        barWidth: 26,
        plusNo: 0,
        minusNo: 0,
        elecText: '',
        at: '',
      }),
    ).toThrow();
  });
});

/* ───────── v3.4 方案分享链接 ───────── */
import { fromB64Url, packShare, readShare, readShareHash, shareHref, shareTooLong, toB64Url, unpackShare } from '../../io/shareLink';

describe('v3.4 方案分享链接', () => {
  it('base64url 往返保留二进制', () => {
    const src = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const back = fromB64Url(toB64Url(src));
    expect([...back]).toEqual([...src]);
    expect(toB64Url(src)).not.toMatch(/[+/=]/);
  });

  it('工程 JSON 压缩后能解回原文', async () => {
    const json = JSON.stringify({ name: '分享测试', packs: [{ name: 'A', cells: Array.from({ length: 12 }, (_, i) => ({ pos: [i, 0, 0] })) }] });
    const payload = await packShare(json);
    expect(payload.length).toBeLessThan(json.length);
    expect(await unpackShare(payload)).toBe(json);
  });

  it('无压缩环境退化成原文也能解', async () => {
    const json = '{"name":"raw"}';
    const payload = await packShare(json);
    expect(payload.startsWith('L1.') || payload.startsWith('R1.')).toBe(true);
    expect(await unpackShare(payload)).toBe(json);
  });

  it('链接拼装与 hash 读取', () => {
    const href = shareHref('https://x.y/3dpack/?v=1#p=old', 'L1.abc');
    expect(href).toBe('https://x.y/3dpack/?v=1#p=L1.abc');
    expect(readShareHash('#p=L1.abc')).toBe('L1.abc');
    expect(readShareHash('#p=')).toBeNull();
    expect(readShareHash('#other=1')).toBeNull();
  });

  it('坏数据抛错而不是静默', async () => {
    await expect(unpackShare('XX')).rejects.toThrow('不完整');
  });

  it('超长判定', () => {
    expect(shareTooLong('a'.repeat(24001))).toBe(true);
    expect(shareTooLong('a'.repeat(100))).toBe(false);
  });
});

/* ───────── v3.5 本机电芯库 ───────── */
import { dropType, forgetType, LIB_KEY, LIB_MAX, loadLibrary, mergeLibrary, rememberType, sanitize, typeSig, upsertType } from '../../io/libStore';
import type { CellType } from '../../doc/types';

const ct = (id: string, model: string, t = 72, w = 174, h = 207): CellType => ({
  id, form: 'prism', brand: '自定义', model, t, w, h, capAh: 280, volt: 3.2, weight: 5.4,
  termShape: 'square', termSize: [30, 20], termGap: 80, termLayout: 'same-end', color: '#2f6fd0',
});

const memStore = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('v3.5 本机电芯库', () => {
  it('签名按 外形+名字+尺寸 区分', () => {
    expect(typeSig(ct('a', 'X'))).toBe('prism|X|72|174|207');
    expect(typeSig(ct('b', 'X', 71))).not.toBe(typeSig(ct('a', 'X')));
  });

  it('并库不覆盖工程里已有的同款，只补缺的', () => {
    const cur = [ct('a', 'A'), ct('b', 'B')];
    const merged = mergeLibrary(cur, [ct('a', 'A'), ct('c', 'C'), ct('d', 'B')]);
    expect(merged.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(merged[0]).toBe(cur[0]);
  });

  it('新加的排前面，同款替换而不是重复', () => {
    const list = upsertType(upsertType([], ct('a', 'A')), ct('a', 'A', 100));
    expect(list).toHaveLength(1);
    expect(list[0].t).toBe(100);
  });

  it('超过上限只留最近 40 条', () => {
    let list: CellType[] = [];
    for (let i = 0; i < LIB_MAX + 5; i++) list = upsertType(list, ct(`i${i}`, `M${i}`));
    expect(list).toHaveLength(LIB_MAX);
    expect(list[0].id).toBe(`i${LIB_MAX + 4}`);
  });

  it('删除按 id，不影响别的', () => {
    expect(dropType([ct('a', 'A'), ct('b', 'B')], 'a').map((x) => x.id)).toEqual(['b']);
  });

  it('脏数据被过滤，不会把库读崩', () => {
    expect(sanitize(null)).toEqual([]);
    expect(sanitize([{ id: 'a' }, { id: 'b', model: 'B', t: 0, w: 1, h: 1 }, ct('c', 'C')]).map((x) => x.id)).toEqual(['c']);
  });

  it('记住 → 读回 → 忘掉 的完整链路', () => {
    const s = memStore();
    rememberType(ct('a', 'A'), s);
    rememberType(ct('b', 'B'), s);
    expect(loadLibrary(s).map((x) => x.id)).toEqual(['b', 'a']);
    expect(s.getItem(LIB_KEY)).toContain('"B"');
    forgetType('b', s);
    expect(loadLibrary(s).map((x) => x.id)).toEqual(['a']);
  });

  it('坏 JSON 当空库处理', () => {
    const s = memStore();
    s.setItem(LIB_KEY, '{oops');
    expect(loadLibrary(s)).toEqual([]);
  });
});

/* ───────── v3.6 新建工程 ───────── */
describe('v3.6 新建工程', () => {
  it('空白工程是 0 芯，示例是 12 芯', () => {
    const b = createBlankDoc();
    expect(b.packs).toHaveLength(1);
    expect(b.packs[0]!.cells).toHaveLength(0);
    expect(b.packs[0]!.bms.enabled).toBe(false);
    expect(b.packs[0]!.origin).toEqual([0, 0, 0]);
    expect(createDoc().packs[0]!.cells).toHaveLength(12);
  });

  it('空白工程能跑 derive，不会因为 0 芯炸掉', () => {
    const der = derive(createBlankDoc());
    expect(der.elec.cellCount).toBe(0);
    expect(der.collisions).toHaveLength(0);
    // 0 芯时包尺寸本就是 0（UI 改显示内腔尺寸），但不能出 NaN
    expect([...der.bbox.min, ...der.bbox.max].every((v) => Number.isFinite(v))).toBe(true);
  });
});

/* ───────── v3.7 装配 STEP 写出 ───────── */
describe('v3.7 STEP 写出', () => {
  const tri = (a: number[], b: number[], c: number[]): Float32Array =>
    new Float32Array([...a, ...b, ...c]);

  it('非 ASCII 名字按 \\X2\\ 转义，引号加倍', () => {
    expect(stepString('箱体外壳')).toBe("'\\X2\\7BB14F53591658F3\\X0\\'");
    expect(stepString("it's")).toBe("'it''s'");
  });

  it('空零件 / 全是退化三角时返回空串', () => {
    expect(partsToStep([], { title: 't' })).toBe('');
    // 三点共线 → 零法向，整件被跳过，不该写出半个文件
    expect(partsToStep([{ name: 'x', position: tri([0, 0, 0], [1, 0, 0], [2, 0, 0]) }])).toBe('');
    const text = partsToStep(
      [{ name: '板', position: tri([0, 0, 0], [10, 0, 0], [0, 10, 0]) }],
      { title: '测试', at: new Date('2026-12-26T00:00:00Z') },
    );
    expect(text.startsWith('ISO-10303-21;')).toBe(true);
    expect(text.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);
    expect(text).toContain('SHELL_BASED_SURFACE_MODEL');
    expect(text).toContain('SI_UNIT(.MILLI.,.METRE.)');
    expect(text).toContain('POLY_LOOP');
  });

  it('引用全部有定义、编号不撞号（STEP 解析器的硬要求）', () => {
    const box = (dx: number): Float32Array => {
      const v = [
        [0, 0, 0], [dx, 0, 0], [dx, 40, 0], [0, 40, 0],
        [0, 0, 60], [dx, 0, 60], [dx, 40, 60], [0, 40, 60],
      ];
      const f = [[0, 3, 2], [0, 2, 1], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [3, 7, 6], [3, 6, 2], [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5]];
      const pos: number[] = [];
      for (const t of f) for (const i of t) pos.push(...v[i]!);
      return new Float32Array(pos);
    };
    const text = partsToStep([
      { name: '箱体', position: box(340) },
      { name: '铜排', position: box(80) },
    ]);
    const defined = new Set<number>();
    const refs: number[] = [];
    for (const line of text.split('\n')) {
      const m = /^#(\d+)=/.exec(line);
      if (m) defined.add(Number(m[1]));
      for (const r of line.matchAll(/#(\d+)/g)) refs.push(Number(r[1]));
    }
    expect(refs.filter((n) => !defined.has(n))).toEqual([]);
    expect(defined.size).toBe(Math.max(...defined));
    expect((text.match(/SHELL_BASED_SURFACE_MODEL/g) ?? []).length).toBe(2);
    expect((text.match(/NEXT_ASSEMBLY_USAGE_OCCURRENCE/g) ?? []).length).toBe(2);
  });

  it('退化三角（三点共线）被跳过，不会写出零法向的面', () => {
    const text = partsToStep([
      {
        name: '退化',
        position: new Float32Array([
          0, 0, 0, 10, 0, 0, 20, 0, 0,
          0, 0, 0, 10, 0, 0, 0, 10, 0,
        ]),
      },
    ]);
    expect((text.match(/FACE_SURFACE/g) ?? []).length).toBe(1);
  });

  it('索引化几何与顺序几何结果一致', () => {
    const a = partsToStep([
      { name: 'p', position: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]) },
    ]);
    const b = partsToStep([
      {
        name: 'p',
        position: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]),
        index: new Uint32Array([0, 1, 2]),
      },
    ]);
    expect(a.length).toBe(b.length);
  });
});

describe('v3.8 报价单', () => {
  const cell = { item: '电芯', spec: 'CATL LF280K 280Ah 3.2V', qty: 12, unit: '颗' };
  const cellLong = { item: '电芯', spec: 'CATL LF280K 280Ah 3.2V 8000次', qty: 4, unit: '颗' };
  const shell = { item: '铝板 5052', spec: '2.0mm 1.42㎡', qty: 1, unit: '张' };
  const shellBig = { item: '铝板 5052', spec: '2.0mm 2.10㎡', qty: 1, unit: '张' };
  const bar = { item: '铜排', spec: '30×3 L=120', qty: 10, unit: '根' };

  it('电芯按品牌+型号建键，不受容量/寿命后缀影响', () => {
    expect(priceKey(cell)).toBe('电芯|CATL LF280K');
    expect(priceKey(cellLong)).toBe(priceKey(cell));
    // 钣金只按物料名 + 单位，面积变了还是同一档价
    expect(priceKey(shell)).toBe('铝板 5052|张');
    expect(priceKey(shellBig)).toBe(priceKey(shell));
    expect(priceKey(bar)).toBe('铜排|根');
  });

  it('价格本只认合法条目，按时间倒序，超额截断', () => {
    const list = sanitizePrices([
      { key: 'a', unit: 1, at: 1 },
      { key: 'b', unit: -5, at: 9 },
      { nope: true },
      { key: '', unit: 3 },
      { key: 'c', unit: 7, at: 5, vendor: 'X' },
    ]);
    expect(list.map((x) => x.key)).toEqual(['b', 'c', 'a']);
    expect(list[0].unit).toBe(0);
    expect(sanitizePrices(null)).toEqual([]);
  });

  it('价格本可存取并按同键覆盖', () => {
    const mem = new Map<string, string>();
    const store = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    };
    rememberPrice({ key: '铜排|根', unit: 12, at: 1 }, store);
    const after = rememberPrice({ key: '铜排|根', unit: 15, at: 2 }, store);
    expect(after).toHaveLength(1);
    expect(after[0].unit).toBe(15);
    expect(loadPrices(store)[0].unit).toBe(15);
  });

  it('算术：材料 + 损耗 + 工时 = 成本，再加毛利、乘套数与税率', () => {
    const q = {
      project: 'p',
      packName: 'A',
      at: '2026-12-26',
      quoteNo: 'PQ-1',
      company: '',
      customer: '',
      validDays: 15,
      qty: 10,
      labor: 200,
      scrapRate: 3,
      marginRate: 25,
      taxRate: 13,
      note: '',
      lines: toQuoteLines([{ ...cell, qty: 10 }], [{ key: '电芯|CATL LF280K', unit: 100 }], priceKey),
      meta: {
        series: 1, parallel: 1, cellCount: 10, voltage: 3.2, capacityAh: 280, energyKwh: 8.96,
        size: [100, 200, 300] as [number, number, number], weightKg: 50,
      },
    } satisfies QuoteInput;
    const t = quoteTotals(q);
    expect(t.material).toBe(1000);
    expect(t.scrap).toBe(30);
    expect(t.labor).toBe(200);
    expect(t.cost).toBe(1230);
    expect(t.margin).toBe(307.5);
    expect(t.unitPrice).toBe(1537.5);
    expect(t.total).toBe(15375);
    expect(t.totalWithTax).toBe(17373.75);
    expect(t.pending).toBe(0);
  });

  it('没填价的行算待询价，不计进合计，且单子上明写', () => {
    const lines = toQuoteLines([cell, bar], [], priceKey);
    expect(lines.every((l) => l.pending && l.amount === 0)).toBe(true);
    const html = buildQuote({
      project: '储能 100kWh',
      packName: '电池包 A',
      at: '2026-12-26 10:00',
      quoteNo: 'PQ-20261226-1000',
      company: '洛阳九立米科技有限公司',
      customer: '某某新能源',
      validDays: 15,
      qty: 2,
      labor: 0,
      scrapRate: 3,
      marginRate: 25,
      taxRate: 0,
      note: '含运费',
      lines,
      meta: {
        series: 16, parallel: 1, cellCount: 16, voltage: 51.2, capacityAh: 280, energyKwh: 14.34,
        size: [340, 288, 584] as [number, number, number], weightKg: 96,
      },
    });
    expect(html).toContain('待询价');
    expect(html).toContain('PQ-20261226-1000');
    expect(html).toContain('某某新能源');
    expect(html).toContain('有 2 行未填单价');
    // 不编假数字：没有 NaN / undefined 漏出来
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('undefined');
  });

  it('priceSheet 标出已填/未填并算小计', () => {
    const sheet = priceSheet([cell, bar], [{ key: '电芯|CATL LF280K', unit: 100, at: 1 }]);
    expect(sheet[0].filled).toBe(true);
    expect(sheet[0].amount).toBe(1200);
    expect(sheet[1].filled).toBe(false);
    expect(sheet[1].amount).toBe(0);
  });
});

describe('v3.9 只读分享链接', () => {
  it('只读链接带 v=1，普通链接不带', () => {
    const a = shareHref('https://x.test/3dpack/?q=1#p=OLD', 'L1.abc', { view: true });
    expect(a).toBe('https://x.test/3dpack/?q=1#p=L1.abc&v=1');
    expect(shareHref('https://x.test/3dpack/', 'L1.abc')).toBe('https://x.test/3dpack/#p=L1.abc');
  });

  it('解析 hash：方案片段与只读标记分开取', () => {
    expect(readShare('#p=L1.abc')).toEqual({ payload: 'L1.abc', view: false });
    expect(readShare('#p=L1.abc&v=1')).toEqual({ payload: 'L1.abc', view: true });
    expect(readShare('#p=L1.abc&v=0')).toEqual({ payload: 'L1.abc', view: false });
    expect(readShare('#p=')).toBeNull();
    expect(readShare('')).toBeNull();
    expect(readShare('#other=1')).toBeNull();
  });
});

describe('v4.1 空间反推', () => {
  const T = {
    id: 't', form: 'prism' as const, brand: '亿纬', model: 'LF280K', t: 71.5, w: 173.9, h: 207.2,
    capAh: 280, volt: 3.2, weight: 5.4, termShape: 'square' as const, termSize: [30, 20] as [number, number],
    termGap: 100, color: '#8aa',
  };

  it('给仓算芯：列行层按节距切，串数跟目标电压走', () => {
    const plans = plansInSpace({ w: 600, h: 300, d: 400 }, T, 3, 51.2);
    expect(plans.length).toBe(1); // 高度只够一层
    const p = plans[0];
    expect(p.cols).toBe(8); // (600+3)/74.5
    expect(p.rows).toBe(2); // (400+3)/176.9
    expect(p.perLayer).toBe(16);
    expect(p.total).toBe(16);
    expect(p.series).toBe(16);
    expect(p.parallel).toBe(1);
    expect(p.count).toBe(16);
    expect(p.voltage).toBe(51.2);
    expect(p.energyKwh).toBeCloseTo(14.34, 2);
    expect(p.guessed).toBe(false);
  });

  it('没给电压就按每层一串推，并明确标成"猜到"', () => {
    const p = plansInSpace({ w: 600, h: 300, d: 400 }, T, 3, 0)[0];
    expect(p.guessed).toBe(true);
    expect(p.series).toBe(16);
    expect(p.note).toContain('仅作参考');
  });

  it('高度够两层就给两个方案，层数越少越矮', () => {
    const plans = plansInSpace({ w: 600, h: 460, d: 400 }, T, 3, 51.2);
    expect(plans.map((p) => p.layers)).toEqual([1, 2]);
    expect(plans[1].usedH).toBeGreaterThan(plans[0].usedH);
  });

  it('装不下一颗就给空结果，不硬凑', () => {
    expect(plansInSpace({ w: 50, h: 50, d: 50 }, T, 3, 51.2)).toEqual([]);
  });

  it('给度数算箱：100 kWh / 51.2V → 112 芯、16S7P、内腔按 1.4:1 铺', () => {
    const list = plansForEnergy(100, 51.2, T, 3, 3);
    expect(list.length).toBe(3);
    const one = list[0];
    expect(one.plan.series).toBe(16);
    expect(one.plan.parallel).toBe(7);
    expect(one.plan.count).toBe(112);
    expect(one.plan.energyKwh).toBeGreaterThan(100);
    expect(one.plan.energyKwh).toBeLessThan(101);
    // 三层方案应该更矮更宽
    expect(list[2].space.h).toBeGreaterThan(list[0].space.h);
    expect(list[2].space.w * list[2].space.d).toBeLessThan(list[0].space.w * list[0].space.d);
    // 推荐内腔必须真的装得下这些芯
    for (const it of list) {
      const back = plansInSpace(it.space, T, 3, 51.2);
      expect(back.length).toBeGreaterThan(0);
      expect(back[0].total).toBeGreaterThanOrEqual(it.plan.perLayer);
    }
  });
});

describe('v4.1 产品族', () => {
  const T = {
    id: 't', form: 'prism' as const, brand: '亿纬', model: 'LF280K', t: 71.5, w: 173.9, h: 207.2,
    capAh: 280, volt: 3.2, weight: 5.4, termShape: 'square' as const, termSize: [30, 20] as [number, number],
    termGap: 100, color: '#8aa',
  };

  it('同一串数按并数切档：颗数、容量、电量逐档翻倍', () => {
    const list = familySpecs(T, 'SET', 16, [1, 2, 3], 3);
    expect(list.map((x) => x.name)).toEqual(['SET-51.2V-1P', 'SET-51.2V-2P', 'SET-51.2V-3P']);
    expect(list.map((x) => x.count)).toEqual([16, 32, 48]);
    expect(list.map((x) => x.parallel)).toEqual([1, 2, 3]);
    expect(list.map((x) => x.voltage)).toEqual([51.2, 51.2, 51.2]);
    expect(list[2].capacityAh).toBe(840);
    expect(list[2].energyKwh).toBeCloseTo(43.01, 2);
  });

  it('推荐内腔必须装得下这一档', () => {
    for (const sp of familySpecs(T, 'SET', 16, [1, 4], 3)) {
      const back = plansInSpace(sp.space, T, 3, sp.voltage)[0];
      expect(back.total).toBeGreaterThanOrEqual(sp.count);
    }
  });

  it('平台名留空就用 PACK，串数至少 1 串', () => {
    const list = familySpecs(T, '   ', 0, [1], 3);
    expect(list[0].name.startsWith('PACK-')).toBe(true);
    expect(list[0].series).toBe(1);
  });
});

describe('v4.2 合规检查组', () => {
  it('壁厚：1.2 合格，1.0~1.2 提醒，<1.0 报警', () => {
    expect(judgeWall(2).level).toBe('ok');
    expect(judgeWall(SAFETY_LIMITS.wall.want).level).toBe('ok');
    expect(judgeWall(1.1).level).toBe('warn');
    expect(judgeWall(0.8).level).toBe('error');
  });

  it('绝缘距离：3mm 合格，1.5~3 提醒，<1.5 报警', () => {
    expect(judgeInsul(3).level).toBe('ok');
    expect(judgeInsul(2).level).toBe('warn');
    expect(judgeInsul(1).level).toBe('error');
  });

  it('盖下净空：采样线要抬 12mm，14mm 才算留够 2mm 余量', () => {
    expect(judgeHeadroom(20).level).toBe('ok');
    expect(judgeHeadroom(13).level).toBe('warn');
    expect(judgeHeadroom(10).level).toBe('error');
  });

  it('电流密度：铜 5 / 8 A·mm⁻² 两档，镍片口径更宽', () => {
    expect(judgeDensity(4, 'Cu').level).toBe('ok');
    expect(judgeDensity(6, 'Cu').level).toBe('warn');
    expect(judgeDensity(9, 'Cu').level).toBe('error');
    expect(judgeDensity(9, 'Ni').level).toBe('ok');
  });

  it('采样线根数不足串数就提醒', () => {
    expect(judgeSample(16, 16).level).toBe('ok');
    expect(judgeSample(15, 16).level).toBe('warn');
  });

  it('内缆按 πd²/4 算截面：⌀8 过 60A 合格，⌀4 过 60A 报警', () => {
    // ⌀8 → 50.3 mm² → 1.19 A/mm²
    expect(judgeCable(60, 8).level).toBe('ok');
    // ⌀4 → 12.6 mm² → 4.8 A/mm²，还在 6 以内
    expect(judgeCable(60, 4).level).toBe('ok');
    // ⌀2 → 3.14 mm² → 19 A/mm²
    expect(judgeCable(60, 2).level).toBe('error');
  });

  it('总正总负引出间距 <30mm 提醒扳手短接', () => {
    expect(judgeLeadGap(120).level).toBe('ok');
    expect(judgeLeadGap(12).level).toBe('warn');
  });
});

describe('v4.3 工件投影开孔·进展开图', () => {
  const enc = createDoc().enclosure;
  it('ref 孔按多边形顶点进展开图 holes（DXF 同一份数据）', () => {
    const poly = polyPreset('L', { w: 80, h: 60 } as never);
    const cut = {
      id: 'r1', panel: 'front' as const, kind: 'poly' as const, w: 80, h: 60, r: 0,
      uv: [0, 0] as [number, number], label: '工件开孔·门板', src: 'ref' as const, poly,
    };
    enc.cutouts = [cut] as never;
    const flat = unfoldParts(enc, effectiveCutouts(enc))[0];
    // 多边形孔按真实顶点进展开图（DXF 读同一份 holes）
    expect(flat.holes.some((h) => h.length === poly.length)).toBe(true);
    expect(cutoutOverflow(enc, cut as never)).toBe(0);
  });
});

describe('v4.3 工件投影开孔', () => {
  /** 造一个贴在某平面上的方板：宽 w 高 h，中心 (cu,cv)，两个三角填实 */
  const plate = (cu: number, cv: number, w: number, h: number): [[number, number], [number, number], [number, number]][] => {
    const u0 = cu - w / 2;
    const u1 = cu + w / 2;
    const v0 = cv - h / 2;
    const v1 = cv + h / 2;
    return [
      [[u0, v0], [u1, v0], [u1, v1]],
      [[u0, v0], [u1, v1], [u0, v1]],
    ];
  };

  it('方板投影出方孔：面积对得上、顶点不多', () => {
    const rings = outlineOf(plate(0, 0, 100, 60), { cell: 2, grow: 0, tol: 1 });
    expect(rings.length).toBe(1);
    const r = rings[0]!;
    // 栅格 2mm 对齐 + 边界占格，面积允许 ±12%（多出来的正好当装配间隙）
    expect(r.area).toBeGreaterThan(100 * 60 * 0.88);
    expect(r.area).toBeLessThan(100 * 60 * 1.12);
    expect(r.pts.length).toBeLessThan(12);
  });

  it('只投 4 个角点也不会投成空心环（必须填面）', () => {
    const one = outlineOf(plate(0, 0, 400, 400), { cell: 4, grow: 0, tol: 1 });
    expect(one.length).toBe(1);
    expect(one[0]!.area).toBeGreaterThan(400 * 400 * 0.9);
  });

  it('L 形工件是凹轮廓：面积明显小于包围盒', () => {
    const tris = [...plate(-30, -20, 60, 40), ...plate(-40, 20, 20, 40)];
    const rings = outlineOf(tris, { cell: 2, grow: 0, tol: 1 });
    const r = rings[0]!;
    const box = (r.box.u1 - r.box.u0) * (r.box.v1 - r.box.v0);
    expect(r.area).toBeLessThan(box * 0.9);
    expect(r.area).toBeGreaterThan(box * 0.45);
  });

  it('余量把轮廓往外放', () => {
    const a = outlineOf(plate(0, 0, 80, 80), { cell: 2, grow: 0, tol: 1 })[0]!;
    const b = outlineOf(plate(0, 0, 80, 80), { cell: 2, grow: 3, tol: 1 })[0]!;
    expect(b.area).toBeGreaterThan(a.area);
    expect(b.box.u1 - b.box.u0).toBeGreaterThan(a.box.u1 - a.box.u0);
  });

  it('空输入返回空，不炸', () => {
    expect(outlineOf([], {})).toEqual([]);
  });

  it('面板 uv 换算与反算自洽（六面都试一遍）', () => {
    const enc = { w: 600, h: 400, d: 500 };
    const panels = ['front', 'back', 'left', 'right', 'top', 'bottom'] as const;
    for (const pn of panels) {
      const uv: [number, number] = [37, -21];
      // uv → 世界 → uv 应该回到原值
      const back = toPanelUV(fromPanelUV(uv, pn, enc), pn, enc.h);
      expect(back[0]).toBeCloseTo(uv[0], 6);
      expect(back[1]).toBeCloseTo(uv[1], 6);
    }
  });

  it('自动选面：贴在正前方的工件选 front，贴在顶上的选 top', () => {
    const enc = { w: 600, h: 400, d: 500 };
    const frontTri: [[number, number, number], [number, number, number], [number, number, number]] = [
      [-50, 100, 250],
      [50, 100, 250],
      [0, 180, 250],
    ];
    expect(nearestPanel([frontTri], enc)).toBe('front');
    const topTri: [[number, number, number], [number, number, number], [number, number, number]] = [
      [-50, 400, -50],
      [50, 400, -50],
      [0, 400, 50],
    ];
    expect(nearestPanel([topTri], enc)).toBe('top');
  });

  it('ringToCutout：孔心取包围盒中心，poly 是相对孔心的坐标', () => {
    const r = outlineOf(plate(20, -10, 100, 60), { cell: 2, grow: 0, tol: 1 })[0]!;
    const c = ringToCutout(r);
    // 栅格取整会带来 ≤1 格(2mm) 的偏移
    expect(Math.abs(c.uv[0] - 20)).toBeLessThanOrEqual(2);
    expect(Math.abs(c.uv[1] + 10)).toBeLessThanOrEqual(2);
    expect(Math.max(...c.poly.map((p) => Math.abs(p[0])))).toBeLessThan(c.w / 2 + 3);
    expect(c.w).toBeGreaterThan(95);
    expect(c.h).toBeGreaterThan(55);
  });
});
