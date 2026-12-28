import React from 'react';
import type { Derived } from '../doc/derive';
import type { Cutout, PanelKey, Part, PartKind, PresetField, RouteCorner } from '../doc/types';
import { appendPolyPoint, polyPreset, removePolyPoint, retargetCut, setPolyPoint } from '../domain/cutshape';
import { ALL_PRESET_FIELDS, PRESET_FIELDS, PRESET_FIELD_LABEL, presetFields } from '../domain/preset';
import { useStore } from '../doc/store';
import { activePack } from '../doc/defaults';
import { bendAllowance, EXT_SIDE_LABEL, PANEL_LABEL } from '../domain/enclosure';
import { PART_KINDS, PART_SPECS } from '../domain/parts';
import { bomToCsv } from '../domain/bom';
import { BUS_MATERIALS, checkLoad, compareThickness } from '../domain/eleccheck';
import { barsToSvg } from '../io/svg';
import { barsPrintSheet } from '../io/printSheet';
import { pathLength } from '../geo/bar';
import { pitch, termSizeOf } from '../domain/layout';
import { download, downloadBlob } from '../io/project';
import { HOLDER_DEFAULT, geomToStl, holderMesh, holderPlate, splitPlate } from '../domain/holder';
import { makeZip } from '../io/zip';
import { Button, Num, Row, Section, Sel, Slide, TabCtx, Toggle } from './fields';
import { Workstation } from './Workstation';

const PANELS: PanelKey[] = ['top', 'bottom', 'left', 'right', 'front', 'back'];

function gridCount(der: Derived): { cols: number; rows: number } {
  const pd = der.active;
  // 生成时记下的阵列尺寸更可靠（蜂窝错列没法从坐标反推）
  const saved = pd.pack.size;
  if (saved && pd.pack.cells.length === saved[0] * saved[1]) return { cols: saved[0], rows: saved[1] };
  const { px, pz } = pitch(pd.type, pd.pack.gap);
  const xs = new Set<number>();
  const zs = new Set<number>();
  for (const c of pd.pack.cells) {
    xs.add(Math.round(c.pos[0] / Math.max(1, px)));
    zs.add(Math.round(c.pos[2] / Math.max(1, pz)));
  }
  return { cols: Math.max(1, xs.size), rows: Math.max(1, zs.size) };
}

export function RightPanel(props: {
  der: Derived;
  onPreview: () => void;
  onExportDxf: () => void;
  onToast: (s: string) => void;
  onExplode: (v: number) => void;
  onPlay: () => void;
  onRecord: () => void;
  onGif: () => void;
  /** 工作站：打开选型浮层 / 新建型号 */
  onPickCell?: (entry: 'brand' | 'spec' | 'keyword') => void;
  onManualCell?: () => void;
  /** 顶栏点「工作站」时递增，面板收到后切到工作站页 */
  openWs?: number;
  /** 点某条干涉 → 视口高亮 + 相机跳过去 */
  onIssue: (cellIds: string[]) => void;
  /** 视口显示开关（与顶栏同一份状态） */
  view: { box: boolean; dims: boolean; wire: boolean };
  onToggleBox: () => void;
  onToggleDims: () => void;
  onToggleWire: () => void;
  onImmersive: () => void;
  onShot: () => void;
  /** 分件 ZIP：每件一个 STL + 展开图 + BOM + 工程 */
  onExportParts?: () => void;
  /** 工程报告：A4 单页，打印即 PDF */
  onExportReport?: () => void;
  /** 紧凑态下由面板自己提供关闭入口 */
  onClose?: () => void;
  /** 手机底部抽屉：点把手在「半屏 / 近全屏」之间切换 */
  onToggleSheet?: () => void;
}): React.ReactElement {
  const { der } = props;
  /** 「按串并排布」输入（0 = 跟随当前实际值） */
  const [tS, setTS] = React.useState(0);
  const [tP, setTP] = React.useState(0);
  const doc = useStore((s) => s.doc);
  const selected = useStore((s) => s.selected);
  const presets = useStore((s) => s.presets);
  const mode = useStore((s) => s.mode);
  const st = useStore.getState();
  const pack = activePack(doc);
  const pd = der.active;
  const type = pd.type;
  const eff = termSizeOf(type);
  const { cols, rows } = gridCount(der);
  const [holdOpts, setHoldOpts] = React.useState(HOLDER_DEFAULT);
  const [holdLip, setHoldLip] = React.useState(3);
  const [bed, setBed] = React.useState(220);
  const plate = React.useMemo(() => holderPlate(pd.pack, pd.type, holdOpts), [pd, holdOpts]);
  const elec = doc.elec ?? { loadA: 60, material: 'Ni' as const, cellR: 15, jointR: 0.3, hCoef: 15, cellDT: 0 };
  const load = checkLoad(pd.pack, pd.type, pd.barLength, elec);
  const tb = compareThickness(pd.pack, pd.barLength, elec, [0.1, 0.15, 0.2, 0.3]);
  const th = pd.pack.barT;
  const hexLayout = (pd.pack.layout ?? 'grid') === 'hex' && type.form === 'cylinder' && Math.abs(type.t - type.w) < 0.8;
  const [tab, setTab] = React.useState<'ws' | 'param' | 'design' | 'view' | 'data'>('ws');
  React.useEffect(() => {
    if (props.openWs) setTab('ws');
  }, [props.openWs]);
  const [presetName, setPresetName] = React.useState('');
  const [presetGroup, setPresetGroup] = React.useState('');
  const [presetPick, setPresetPick] = React.useState<PresetField[]>([...ALL_PRESET_FIELDS]);
  const [checked, setChecked] = React.useState<string[]>([]);
  const grouped = React.useMemo(() => {
    const m = new Map<string, typeof presets>();
    for (const p of presets) {
      const g = p.group?.trim() || '未分组';
      const arr = m.get(g);
      if (arr) arr.push(p);
      else m.set(g, [p]);
    }
    return [...m.entries()].sort((a, b) => (a[0] === '未分组' ? 1 : b[0] === '未分组' ? -1 : a[0].localeCompare(b[0])));
  }, [presets]);

  const cutPanel = (panel: PanelKey): Cutout[] => doc.enclosure.cutouts.filter((c) => c.panel === panel);

  const TABS = [
    { k: 'ws', label: '工作站' },
    { k: 'param', label: '参数' },
    { k: 'design', label: '设计' },
    { k: 'view', label: '显示' },
    { k: 'data', label: '数据' },
  ] as const;

  return (
    <aside className="panel right">
      {props.onToggleSheet ? (
        <button className="sheet-grip" type="button" onClick={props.onToggleSheet} aria-label="调整面板高度" />
      ) : null}
      <div className="ptabs">
        {TABS.map((t) => (
          <button
            key={t.k}
            type="button"
            className={`ptab${tab === t.k ? ' on' : ''}`}
            onClick={() => setTab(t.k)}
          >
            {t.label}
          </button>
        ))}
        {props.onClose ? (
          <button type="button" className="panel-x" title="收起面板" onClick={props.onClose}>×</button>
        ) : null}
      </div>
      <TabCtx.Provider value={tab}>
      <div className="scroll">
      {tab === 'ws' ? (
        <Workstation
          der={der}
          onPreview={props.onPreview}
          onExportDxf={props.onExportDxf}
          onRecord={props.onRecord}
          onGif={props.onGif}
          onToast={props.onToast}
          onPickCell={(e) => props.onPickCell?.(e)}
          onManualCell={() => props.onManualCell?.()}
          onGotoTab={(t) => setTab(t as typeof tab)}
        />
      ) : null}

      <Section title="电池包" tab="param" hint={`${doc.packs.length} 个${doc.packs.length > 1 ? '（可分层）' : ''}`}>
        <div className="pack-list">
          {doc.packs.map((p) => (
            <div key={p.id} className={`pack-row${p.id === doc.activeId ? ' on' : ''}`}>
              <button
                type="button"
                className={`eye${p.visible ? ' on' : ''}`}
                title={p.visible ? '隐藏' : '显示'}
                onClick={() => st.setPackVisible(p.id, !p.visible)}
              >
                {p.visible ? '◉' : '○'}
              </button>
              <input
                className="pack-name"
                value={p.name}
                onChange={(e) => st.renamePack(p.id, e.target.value)}
                onFocus={() => st.setActive(p.id)}
              />
              <span className="pack-n">{p.cells.length}</span>
              <button type="button" className="mini" onClick={() => st.moveLayer(p.id, 1)} title="上移一层">↑</button>
              <button type="button" className="mini" onClick={() => st.moveLayer(p.id, -1)} title="下移一层">↓</button>
              <button type="button" className="mini del" onClick={() => st.removePack(p.id)} title="删除该包">×</button>
            </div>
          ))}
        </div>
        <div className="btn-row">
          <Button onClick={() => st.addPack()}>并排新增包</Button>
          <Button onClick={() => st.addPackLayer()}>向上叠一层</Button>
          <Button onClick={() => st.duplicatePack(pack.id)}>复制当前包</Button>
        </div>
        <p className="tip">一个电池仓可放多个包：新增会并排到右侧（阶梯仓），↑↓ 调层高，超过仓高自动扩箱。</p>
      </Section>

      <Section title="电池组" tab="param" hint={`${pd.pack.cells.length} 颗`}>
        {pd.pack.cells.length === 0 ? (
          <div className="empty-card">
            <b>当前包还没有电芯</b>
            <p>从画布左下角的型号条拖进画布放单颗，或用下方「生成布局」按行列批量排布。</p>
          </div>
        ) : null}
        <Sel
          label="电芯型号"
          value={pack.typeId}
          options={doc.library.map((c) => ({ value: c.id, label: `${c.model} · ${c.capAh}Ah` }))}
          onChange={(v) => st.setTypeId(v)}
        />
        <div className="kv">
          <span>尺寸</span>
          <b>{type.t}×{type.w}×{type.h}</b>
          <span>极柱</span>
          <b>
            {type.termShape === 'square' ? `${eff.a}×${eff.b}` : `φ${eff.a}`}
            {' · '}
            {type.termLayout === 'both-ends' ? '双端' : '同端'}
          </b>
        </div>
        <Num label="电芯间隙" value={pack.gap} min={0} max={40} unit="mm" onChange={(v) => st.setGap(v)} />
        <Num label="并数 P" value={pack.parallel} min={1} max={8} unit="P" onChange={(v) => st.setParallel(v)} />
        <p className="tip">极性按 P 自动翻转：1P 一颗一翻，2P 两颗一翻（双并后串）。</p>
        <div className="auto-arr">
          <span className="aa-k">串并</span>
          <input
            className="aa-in"
            type="number"
            min={1}
            max={200}
            value={tS || der.elec.series || 1}
            onChange={(e) => setTS(Math.max(1, Number(e.target.value) || 1))}
            aria-label="串数 S"
          />
          <em>S</em>
          <span className="aa-x">×</span>
          <input
            className="aa-in"
            type="number"
            min={1}
            max={8}
            value={tP || pack.parallel || 1}
            onChange={(e) => setTP(Math.max(1, Number(e.target.value) || 1))}
            aria-label="并数 P"
          />
          <em>P</em>
          <button
            type="button"
            className="aa-go"
            onClick={() => st.arrangeTo(tS || der.elec.series || 1, tP || pack.parallel || 1)}
            title={`按 ${tS || der.elec.series || 1}S${tP || pack.parallel || 1}P 重排（共 ${(tS || der.elec.series || 1) * (tP || pack.parallel || 1)} 芯）`}
          >
            重排
          </button>
        </div>
        <p className="tip">「按串并排布」按电芯数在仓内选最省空间的阵列（装不下会顺手扩箱），再按 P 重排极性编号。</p>
        <Toggle
          label="极柱同侧"
          checked={!!pack.poleSame}
          onChange={(v) => st.setPoleSame(v)}
        />
        <div className="grid2">
          <Num label="总正落点 #" value={pack.lead?.plusNo ?? 0} min={0} max={pack.cells.length} onChange={(v) => st.setLead({ plusNo: v > 0 ? v : null })} />
          <Num label="总负落点 #" value={pack.lead?.minusNo ?? 0} min={0} max={pack.cells.length} onChange={(v) => st.setLead({ minusNo: v > 0 ? v : null })} />
        </div>
        <p className="tip">落点填 0 = 自动取首/末编号电芯。</p>
        {type.form === 'cylinder' && Math.abs(type.t - type.w) < 0.8 ? (
          <Sel
            label="排布方式"
            value={pd.pack.layout ?? 'grid'}
            options={[
              { value: 'grid' as const, label: '正交网格' },
              { value: 'hex' as const, label: '蜂窝错列（更密）' },
            ]}
            onChange={(v) => st.setPackLayout(v)}
          />
        ) : null}
        <div className="grid2">
          <Num label="列数 X" value={cols} min={1} max={60} unit="列" onChange={(v) => st.resizeGrid(v, rows)} />
          <Num label="行数 Z" value={rows} min={1} max={40} unit="行" onChange={(v) => st.resizeGrid(cols, v)} />
        </div>
        <Button kind="primary" onClick={() => st.resizeGrid(cols, rows)}>{`生成布局 ${cols} × ${rows}`}</Button>
        <div className="btn-row">
          <Button
            disabled={hexLayout}
            title={hexLayout ? '蜂窝错列请用「生成布局」重排，拖箭头可能压到相邻行' : undefined}
            onClick={() => st.duplicateAlong('x', cols)}
          >沿 X 复制 {cols} 列</Button>
          <Button
            disabled={hexLayout}
            title={hexLayout ? '蜂窝错列请用「生成布局」重排，拖箭头可能压到相邻行' : undefined}
            onClick={() => st.duplicateAlong('z', 1)}
          >沿 Z 复制 1 行</Button>
        </div>
        {selected.length === 1 ? (
          <Num
            label="选中编号"
            value={(pd.pack.cells.find((c) => c.id === selected[0])?.no ?? 1)}
            min={1}
            max={Math.max(1, pd.pack.cells.length)}
            onChange={(v) => st.setCellNo(selected[0]!, v)}
          />
        ) : null}
        <div className="grid2">
          <Sel
            label="起始角"
            value={pack.route.start}
            options={[
              { value: 'back-left' as RouteCorner, label: '后左' },
              { value: 'back-right' as RouteCorner, label: '后右' },
              { value: 'front-left' as RouteCorner, label: '前左' },
              { value: 'front-right' as RouteCorner, label: '前右' },
            ]}
            onChange={(v) => st.setRoute({ start: v })}
          />
          <Sel
            label="走向"
            value={pack.route.axis}
            options={[
              { value: 'row' as const, label: '行优先' },
              { value: 'col' as const, label: '列优先' },
            ]}
            onChange={(v) => st.setRoute({ axis: v })}
          />
        </div>
        <p className="tip">编号按「起始角 + 走向」蛇形生成，改编号即锁定；走线跟编号走。</p>
        <div className="btn-row">
          <Button kind="ghost" onClick={() => st.renumberPack()}>按走向重排编号</Button>
          <Button kind="ghost" onClick={() => st.flipSelected()} title="Shift 多选后翻转">翻转选中</Button>
        </div>
        <div className="btn-row">
          <Button kind="ghost" onClick={() => st.rotateSelected()}>旋转 90°</Button>
          <Button kind="ghost" onClick={() => st.deleteSelected()}>删除选中{selected.length ? `（${selected.length}）` : ''}</Button>
        </div>
        <Toggle label="显示编号" checked={doc.view.showNumbers} onChange={(v) => st.setView({ showNumbers: v })} />
      </Section>

      <Section title="箱体 / 电池仓" tab="param" hint={`${doc.enclosure.w}×${doc.enclosure.h}×${doc.enclosure.d}`}>
        <Num label="内宽 W(X)" value={doc.enclosure.w} min={40} unit="mm" onChange={(v) => st.setEnc({ w: v })} />
        <Num label="内高 H(Y)" value={doc.enclosure.h} min={40} unit="mm" onChange={(v) => st.setEnc({ h: v })} />
        <Num label="内深 D(Z)" value={doc.enclosure.d} min={40} unit="mm" onChange={(v) => st.setEnc({ d: v })} />
        <Num label="板厚" value={doc.enclosure.wall} min={0.5} max={10} step={0.5} unit="mm" onChange={(v) => st.setEnc({ wall: v })} />
        <div className="kv-title">六向余量（自动收紧用）</div>
        <div className="grid2">
          <Num label="左" value={doc.enclosure.clearance.left} min={0} unit="mm" onChange={(v) => st.setClearance({ left: v })} />
          <Num label="右" value={doc.enclosure.clearance.right} min={0} unit="mm" onChange={(v) => st.setClearance({ right: v })} />
          <Num label="前" value={doc.enclosure.clearance.front} min={0} unit="mm" onChange={(v) => st.setClearance({ front: v })} />
          <Num label="后" value={doc.enclosure.clearance.back} min={0} unit="mm" onChange={(v) => st.setClearance({ back: v })} />
          <Num label="上" value={doc.enclosure.clearance.top} min={0} unit="mm" onChange={(v) => st.setClearance({ top: v })} />
          <Num label="下" value={doc.enclosure.clearance.bottom} min={0} unit="mm" onChange={(v) => st.setClearance({ bottom: v })} />
        </div>
        <div className="btn-row">
          <Button kind="primary" onClick={() => st.autoFit()}>箱体贴合电芯包</Button>
        </div>
        <div className="kv-title">异形仓（主箱 + 扩展仓拼焊）</div>
        <Sel
          label="仓型"
          value={doc.enclosure.ext.enabled ? doc.enclosure.ext.align : 'box'}
          options={[
            { value: 'box' as const, label: '矩形（单箱）' },
            { value: 'corner' as const, label: 'L 型（贴角）' },
            { value: 'center' as const, label: 'T 型（居中）' },
          ]}
          onChange={(v) =>
            st.setExt(v === 'box' ? { enabled: false } : { enabled: true, align: v })
          }
        />
        {doc.enclosure.ext.enabled ? (
          <>
            <Sel
              label="扩展仓位置"
              value={doc.enclosure.ext.side}
              options={[
                { value: 'pz' as const, label: EXT_SIDE_LABEL.pz },
                { value: 'nz' as const, label: EXT_SIDE_LABEL.nz },
                { value: 'px' as const, label: EXT_SIDE_LABEL.px },
                { value: 'nx' as const, label: EXT_SIDE_LABEL.nx },
              ]}
              onChange={(v) => st.setExt({ side: v })}
            />
            <div className="grid2">
              <Num label="扩展宽" value={doc.enclosure.ext.w} min={20} max={2000} unit="mm" onChange={(v) => st.setExt({ w: v })} />
              <Num label="伸出深" value={doc.enclosure.ext.d} min={20} max={2000} unit="mm" onChange={(v) => st.setExt({ d: v })} />
            </div>
            <p className="tip">扩展仓与主箱拼焊：3D 里主箱对应面会自动开通过孔，展开图出「主箱 + 扩展仓」两份，DXF 并排导出。</p>
          </>
        ) : null}
        <Toggle label="箱体外壳" checked={doc.enclosure.shell.enabled} onChange={(v) => st.setShell({ enabled: v })} />
        <Num label="壳厚" value={doc.enclosure.shell.t} min={0.5} max={10} step={0.5} unit="mm" onChange={(v) => st.setShell({ t: v })} />
        {/* 透视和实体各存一份透明度：实体的那份默认 100%，调低就是「半透明钣金」，
            外观件（边梁/筋/螺栓）还在，但能隔着板看到里面的电芯 */}
        <Slide
          label={doc.enclosure.shell.solid ? '实体透明度' : '透视透明度'}
          value={doc.enclosure.shell.solid ? (doc.enclosure.shell.solidOpacity ?? 1) : doc.enclosure.shell.opacity}
          min={doc.enclosure.shell.solid ? 0.1 : 0.03}
          max={doc.enclosure.shell.solid ? 1 : 0.85}
          fmt={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => st.setShell(doc.enclosure.shell.solid ? { solidOpacity: v } : { opacity: v })}
        />
      </Section>

      <Section title="走线 / 汇流排" tab="design" hint={`${pd.bars.length} 条 · ${Math.round(pd.barLength)}mm`}>
        <div className="kv">
          <span>串联片</span><b>{pd.topology.edges.filter((e) => e.kind === 'series').length}</b>
          <span>并联片</span><b>{pd.topology.edges.filter((e) => e.kind === 'parallel').length}</b>
          <span>手动连线</span><b>{pack.manualEdges.length}</b>
          <span>已删除</span><b>{pack.removedBars.length}</b>
        </div>
        <div className="grid2">
          <Num label="铜排宽" value={pack.barW} min={6} max={60} unit="mm" onChange={(v) => st.setBar({ w: v })} />
          <Num label="铜排厚" value={pack.barT} min={0.4} max={6} step={0.1} unit="mm" onChange={(v) => st.setBar({ t: v })} />
        </div>
        <Toggle
          label="接线模式（点端子手连）"
          checked={mode === 'wire'}
          onChange={(v) => st.setMode(v ? 'wire' : 'select')}
        />
        <div className="btn-row">
          <Button kind="ghost" onClick={() => st.restoreBars()}>恢复全部走线</Button>
          <Button kind="ghost" onClick={() => st.setView({ showBars: !doc.view.showBars })}>
            {doc.view.showBars ? '隐藏铜排' : '显示铜排'}
          </Button>
        </div>
        <div className="btn-row">
          <Button
            kind="ghost"
            disabled={pd.bars.length === 0}
            title="按 1:1 毫米出汇流排图纸，浏览器里打印选 100% 即为实物大小"
            onClick={() => {
              download(`${doc.name || 'pack'}-busbar-1to1.svg`, barsToSvg(pd.bars, pd.pack.barW, `${doc.name || 'Pack'} 汇流排 1:1`), 'image/svg+xml');
              props.onToast('汇流排 SVG 已导出（1:1 mm）');
            }}
          >导出汇流排 SVG 1:1</Button>
          <Button
            kind="ghost"
            disabled={pd.bars.length === 0}
            title="生成 A4 纸样页：带 100mm 校验尺，浏览器打印选 100% 即实物大小"
            onClick={() => {
              const svg = barsToSvg(pd.bars, pd.pack.barW, `${doc.name || 'Pack'} 汇流排 1:1`, { labels: false });
              const html = barsPrintSheet(svg, {
                project: doc.name || '未命名项目',
                packName: pd.pack.name || '电池包',
                barWidth: pd.pack.barW,
                bars: pd.bars.map((b, i) => ({ index: i + 1, kind: b.kind, length: pathLength(b.pts) })),
              });
              download(`${doc.name || 'pack'}-汇流排纸样.html`, html, 'text/html;charset=utf-8');
              props.onToast('纸样已下载，用浏览器打开后 Ctrl+P 选 100% 打印');
            }}
          >1:1 打印纸样</Button>
        </div>
        <p className="tip">接线模式下：点第一颗的端子 → 点第二颗的端子即建成一条；点已有铜排则删除。Esc 退出。</p>
      </Section>

      <Section title="包覆 / 绝缘" tab="design" hint={[pack.epoxy.enabled ? '环氧' : '', pack.foam.enabled ? '泡棉' : '', pack.bms.enabled ? 'BMS' : ''].filter(Boolean).join(' · ')}>
        <Toggle label="环氧板（包底）" checked={pack.epoxy.enabled} onChange={(v) => st.commit((d) => { activePack(d).epoxy.enabled = v; })} />
        <Num label="环氧厚" value={pack.epoxy.t} min={0.5} max={10} step={0.5} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).epoxy.t = v; })} />
        <Toggle label="泡棉（四周）" checked={pack.foam.enabled} onChange={(v) => st.commit((d) => { activePack(d).foam.enabled = v; })} />
        <Num label="泡棉厚" value={pack.foam.t} min={0.5} max={10} step={0.5} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).foam.t = v; })} />
        <Toggle label="保护板 BMS" checked={pack.bms.enabled} onChange={(v) => st.commit((d) => { activePack(d).bms.enabled = v; })} />
        <Toggle
          label="自动贴最近仓壁"
          checked={pack.bms.auto}
          onChange={(v) => st.commit((d) => { activePack(d).bms.auto = v; })}
        />
        {pack.bms.auto ? null : (
          <Sel
            label="贴面"
            value={pack.bms.panel}
            options={PANELS.map((p) => ({ value: p, label: PANEL_LABEL[p] }))}
            onChange={(v) => st.commit((d) => { activePack(d).bms.panel = v; })}
          />
        )}
        <div className="grid2">
          <Num label="BMS 宽" value={pack.bms.size[0]} min={20} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).bms.size[0] = v; })} />
          <Num label="BMS 高" value={pack.bms.size[1]} min={20} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).bms.size[1] = v; })} />
        </div>
        <Num label="BMS 厚" value={pack.bms.thickness} min={2} max={60} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).bms.thickness = v; })} />
        <div className="grid2">
          <Sel
            label="板面旋转"
            value={String(pack.bms.rotate ?? 0)}
            options={[
              { value: '0', label: '0°' },
              { value: '90', label: '90°' },
              { value: '180', label: '180°' },
              { value: '270', label: '270°' },
            ]}
            onChange={(v) => st.commit((d) => { activePack(d).bms.rotate = Number(v) as 0 | 90 | 180 | 270; })}
          />
          <Num
            label="绝缘垫厚"
            value={pack.bms.insulator?.t ?? 0.5}
            min={0.2}
            max={5}
            step={0.1}
            unit="mm"
            onChange={(v) => st.commit((d) => { activePack(d).bms.insulator.t = v; })}
          />
        </div>
        <Toggle
          label="板下绝缘垫（云母）"
          checked={pack.bms.insulator?.enabled ?? true}
          onChange={(v) => st.commit((d) => { activePack(d).bms.insulator.enabled = v; })}
        />
        <Toggle
          label="四角支撑柱（M3 铜柱）"
          checked={pack.bms.standoff?.enabled ?? true}
          onChange={(v) => st.commit((d) => { activePack(d).bms.standoff.enabled = v; })}
        />
        {pack.bms.standoff?.enabled ? (
          <div className="grid2">
            <Num label="柱径" value={pack.bms.standoff.d} min={2} max={20} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).bms.standoff.d = v; })} />
            <Num label="柱高" value={pack.bms.standoff.h} min={2} max={60} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).bms.standoff.h = v; })} />
          </div>
        ) : null}
        <div className="kv-title">电压采样线（均衡线）</div>
        <Toggle
          label="采样线（每颗一根）"
          checked={pack.balance?.enabled ?? true}
          onChange={(v) => st.setBalance({ enabled: v })}
        />
        {pack.balance?.enabled ?? true ? (
          <>
            <Num
              label="线径"
              value={pack.balance?.gauge ?? 1.5}
              min={0.3}
              max={6}
              step={0.1}
              unit="mm"
              onChange={(v) => st.setBalance({ gauge: v })}
            />
            <p className="tip">
              {pd.balance.wires > 0
                ? `${pd.balance.wires} 芯，合计 ${Math.round(pd.balance.length)} mm（极柱抬起 → 前缘走线槽 → 保护板）`
                : '需要先开保护板 BMS 才会生成采样线'}
            </p>
          </>
        ) : null}
        <div className="kv-title">内部线缆（总正/总负 → 保护板）</div>
        <Toggle
          label="BMS 线缆"
          checked={pack.cable.enabled}
          onChange={(v) => st.commit((d) => { activePack(d).cable.enabled = v; })}
        />
        {pack.cable.enabled ? (
          <>
            <Num label="线径" value={pack.cable.d} min={4} max={60} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).cable.d = v; })} />
            <p className="tip">
              {pd.cables.length > 0
                ? `已生成 ${pd.cables.length} 条：合计 ${pd.cables.reduce((a, c) => a + c.length, 0)} mm`
                : '需要先开保护板 BMS 与总正/总负引出'}
            </p>
          </>
        ) : null}
        <div className="kv-title">上盖板（可开泄压阀孔）</div>
        <Toggle
          label="上盖板"
          checked={pack.cover.enabled}
          onChange={(v) => st.commit((d) => { activePack(d).cover.enabled = v; })}
        />
        {pack.cover.enabled ? (
          <>
            <Num label="盖厚" value={pack.cover.t} min={0.5} max={10} step={0.5} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).cover.t = v; })} />
            <Toggle
              label="泄压阀开孔"
              checked={pack.cover.vent.enabled}
              onChange={(v) => st.commit((d) => { activePack(d).cover.vent.enabled = v; })}
            />
            {pack.cover.vent.enabled ? (
              <>
                <Sel
                  label="孔形"
                  value={pack.cover.vent.kind}
                  options={[
                    { value: 'circle' as const, label: '圆孔' },
                    { value: 'rect' as const, label: '方孔' },
                  ]}
                  onChange={(v) => st.commit((d) => { activePack(d).cover.vent.kind = v; })}
                />
                {pack.cover.vent.kind === 'circle' ? (
                  <Num label="孔径" value={pack.cover.vent.d} min={5} max={200} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).cover.vent.d = v; })} />
                ) : (
                  <div className="grid2">
                    <Num label="孔宽" value={pack.cover.vent.w} min={5} max={400} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).cover.vent.w = v; })} />
                    <Num label="孔高" value={pack.cover.vent.h} min={5} max={400} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).cover.vent.h = v; })} />
                  </div>
                )}
              </>
            ) : null}
          </>
        ) : null}
        <div className="kv-title">层间隔板</div>
        <Toggle
          label="自动间隔板"
          checked={pack.divider.enabled}
          onChange={(v) => st.commit((d) => { activePack(d).divider.enabled = v; })}
        />
        <Num label="隔板厚" value={pack.divider.t} min={0.5} max={10} step={0.5} unit="mm" onChange={(v) => st.commit((d) => { activePack(d).divider.t = v; })} />
        <p className="tip">{pd.stacked ? '当前包上方有包 → 已生成隔板' : '该包上方还没有包，隔板暂不生成'}</p>
      </Section>

      <Section title="元器件" tab="design" hint={`${doc.enclosure.parts.length} 件 · 联动开孔`}>
        <div className="part-list">
          {doc.enclosure.parts.map((p) => (
            <div key={p.id} className={`part-card${(der.holes.byPart[p.id] ?? []).length ? ' bad' : ''}`}>
              <div className="part-head">
                <i className="part-dot" style={{ background: PART_SPECS[p.kind].color }} />
                <input className="cut-label" value={p.label} onChange={(e) => st.updatePart(p.id, { label: e.target.value })} />
                <select
                  className="mini-sel"
                  value={p.panel}
                  onChange={(e) => st.updatePart(p.id, { panel: e.target.value as Part['panel'] })}
                >
                  {PANELS.map((k) => (
                    <option key={k} value={k}>{PANEL_LABEL[k]}</option>
                  ))}
                </select>
                <button type="button" className="mini del" onClick={() => st.removePart(p.id)}>×</button>
              </div>
              <div className="part-nums">
                <label>宽<input value={p.size[0]} onChange={(e) => st.updatePart(p.id, { size: [Number(e.target.value) || 1, p.size[1]] })} /></label>
                <label>高<input value={p.size[1]} onChange={(e) => st.updatePart(p.id, { size: [p.size[0], Number(e.target.value) || 1] })} /></label>
                <label>厚<input value={p.depth} onChange={(e) => st.updatePart(p.id, { depth: Number(e.target.value) || 1 })} /></label>
                <label>u<input value={p.uv[0]} onChange={(e) => st.updatePart(p.id, { uv: [Number(e.target.value) || 0, p.uv[1]] })} /></label>
                <label>v<input value={p.uv[1]} onChange={(e) => st.updatePart(p.id, { uv: [p.uv[0], Number(e.target.value) || 0] })} /></label>
              </div>
              <label className="part-cut">
                <input type="checkbox" checked={p.cut} onChange={(e) => st.updatePart(p.id, { cut: e.target.checked })} />
                联动开孔
              </label>
              {(der.holes.byPart[p.id] ?? []).length > 0 ? (
                <div className="cut-issue bad">
                  {(der.holes.byPart[p.id] ?? []).map((it) => (
                    <span key={it.key}>{it.text}</span>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
          {doc.enclosure.parts.length === 0 ? <div className="empty">还没有元器件</div> : null}
        </div>
        <div className="btn-row wrap">
          <Button kind="primary" onClick={() => st.addFrontKit()}>前门套件</Button>
          {PART_KINDS.map((k) => (
            <Button key={k} kind="ghost" onClick={() => st.addPart(k as PartKind)}>{PART_SPECS[k].label}+</Button>
          ))}
        </div>
        <p className="tip">贴在选定面板上，勾了「联动开孔」就自动在钣金件上开洞，DXF / BOM 同步；也能直接在 3D 里拖元器件改 u/v（拖过 4px 才起拖，中途 Esc 取消）。</p>
      </Section>

      <Section
        title="组件开孔"
        tab="design"
        hint={der.holes.badCount
          ? `${der.holes.badCount} 处冲突`
          : `${der.cutouts.length} 处（含联动 ${der.cutouts.length - doc.enclosure.cutouts.filter((c) => !c.partId).length}）`}
      >
        {der.holes.issues.length > 0 ? (
          <div className={`hole-sum${der.holes.badCount ? ' bad' : ''}`}>
            <b>{der.holes.badCount ? `${der.holes.badCount} 处开孔冲突` : `${der.holes.warnCount} 处边距告警`}</b>
            <span>出图前处理掉，否则钣金切出来就是废件</span>
          </div>
        ) : null}
        <div className="cut-hint">在 3D 里按住开孔的蓝色框就能拖到别处（Enter 落库 / Esc 复位）；下面的 u / v 也可以直接填数</div>
        <div className="cut-list">
          {doc.enclosure.cutouts.filter((c) => !c.partId).map((c) => (
            <div key={c.id} className={`cut-card${(der.holes.byCut[c.id] ?? []).some((i) => i.sev === 'bad') ? ' bad' : ''}`}>
              <div className="cut-row">
                <span className="cut-panel">{PANEL_LABEL[c.panel]}</span>
                <input
                  className="cut-label"
                  value={c.label}
                  onChange={(e) => st.updateCutout(c.id, { label: e.target.value })}
                />
                <select
                  className="mini-sel"
                  value={c.kind}
                  onChange={(e) => st.updateCutout(c.id, retargetCut(c, e.target.value as Cutout['kind']), '切换开孔形状')}
                >
                  <option value="rect">矩形</option>
                  <option value="rrect">圆角矩形</option>
                  <option value="circle">圆孔</option>
                  <option value="poly">多边形</option>
                </select>
                <button type="button" className="mini del" onClick={() => st.removeCutout(c.id)}>×</button>
              </div>
              <div className="cut-row">
                {c.kind === 'circle' ? (
                  <label className="cut-num">R<input className="mini-inp" value={c.r} onChange={(e) => st.updateCutout(c.id, { r: Number(e.target.value) || 0 })} /></label>
                ) : c.kind === 'poly' ? (
                  <span className="cut-num">顶点 {c.poly?.length ?? 0}</span>
                ) : (
                  <>
                    <label className="cut-num">宽<input className="mini-inp" value={c.w} onChange={(e) => st.updateCutout(c.id, { w: Number(e.target.value) || 0 })} /></label>
                    <label className="cut-num">高<input className="mini-inp" value={c.h} onChange={(e) => st.updateCutout(c.id, { h: Number(e.target.value) || 0 })} /></label>
                    {c.kind === 'rrect' ? (
                      <label className="cut-num">圆角<input className="mini-inp" value={c.cr ?? 0} onChange={(e) => st.updateCutout(c.id, { cr: Number(e.target.value) || 0 })} /></label>
                    ) : null}
                  </>
                )}
                <label className="cut-num">u<input className="mini-inp" value={c.uv[0]} onChange={(e) => st.updateCutout(c.id, { uv: [Number(e.target.value) || 0, c.uv[1]] }, '移动开孔')} /></label>
                <label className="cut-num">v<input className="mini-inp" value={c.uv[1]} onChange={(e) => st.updateCutout(c.id, { uv: [c.uv[0], Number(e.target.value) || 0] }, '移动开孔')} /></label>
                <button type="button" className="mini wide" title="回到板面中心" onClick={() => st.updateCutout(c.id, { uv: [0, 0] }, '开孔居中')}>居中</button>
              </div>
              {c.kind === 'poly' ? (
                <div className="cut-pts">
                  {(c.poly ?? []).map((pt, i) => (
                    <div key={i} className="cut-pt">
                      <span className="cut-idx">{i + 1}</span>
                      <label className="cut-num">u<input className="mini-inp" value={pt[0]} onChange={(e) => st.updateCutout(c.id, { poly: setPolyPoint(c, i, 0, Number(e.target.value) || 0) }, '改多边形顶点')} /></label>
                      <label className="cut-num">v<input className="mini-inp" value={pt[1]} onChange={(e) => st.updateCutout(c.id, { poly: setPolyPoint(c, i, 1, Number(e.target.value) || 0) }, '改多边形顶点')} /></label>
                      <button type="button" className="mini del" title="删除这个顶点" onClick={() => st.updateCutout(c.id, { poly: removePolyPoint(c, i) }, '删除顶点')}>×</button>
                    </div>
                  ))}
                  <div className="cut-row">
                    <button type="button" className="mini wide" onClick={() => st.updateCutout(c.id, { poly: appendPolyPoint(c) }, '加顶点')}>+ 顶点</button>
                    <button type="button" className="mini wide" title="按宽高重排成 L 形" onClick={() => st.updateCutout(c.id, { poly: polyPreset('L', c) }, '套用 L 形')}>L 形</button>
                    <button type="button" className="mini wide" title="按宽高重排成梯形" onClick={() => st.updateCutout(c.id, { poly: polyPreset('trap', c) }, '套用梯形')}>梯形</button>
                    <button type="button" className="mini wide" title="按宽高重排成矩形四点" onClick={() => st.updateCutout(c.id, { poly: polyPreset('box', c) }, '套用矩形')}>矩形</button>
                  </div>
                </div>
              ) : null}
              {(der.holes.byCut[c.id] ?? []).length > 0 ? (
                <div className={`cut-issue${(der.holes.byCut[c.id] ?? []).some((i) => i.sev === 'bad') ? ' bad' : ''}`}>
                  {(der.holes.byCut[c.id] ?? []).map((it) => (
                    <span key={it.key}>{it.text}</span>
                  ))}
                  <button type="button" className="mini" onClick={() => st.removeCutout(c.id)}>删掉这个孔</button>
                </div>
              ) : null}
            </div>
          ))}
          {doc.enclosure.cutouts.filter((c) => !c.partId).length === 0 ? <div className="empty">还没有手绘开孔</div> : null}
        </div>
        <div className="btn-row wrap">
          {PANELS.map((p) => (
            <Button key={p} kind="ghost" onClick={() => st.addCutout(p)}>{PANEL_LABEL[p]}+</Button>
          ))}
        </div>
        <p className="tip">4 种形状：矩形 / 圆角矩形 / 圆孔 / 多边形（顶点可逐个改，或一键套 L 形·梯形）。u/v = 孔心相对板面中心的偏移（mm，u 沿板宽、v 沿板高），在 3D 里按住孔框也能直接拖；越界会在校验里报。</p>
      </Section>

      <Section title="校验" tab="data" hint={der.problems.length ? `${der.problems.length} 项` : '通过'}>
        {der.problems.length === 0 ? (
          <div className="ok-line">✓ 干涉 / 容纳 / 拓扑自检均通过</div>
        ) : (
          <ul className="issues">
            {der.problems.slice(0, 12).map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        <div className="kv-title">六向余量（包到仓壁）</div>
        <div className="clr-row">
          {([
            ['左', pd.clearance.left],
            ['右', pd.clearance.right],
            ['前', pd.clearance.front],
            ['后', pd.clearance.back],
            ['上', pd.clearance.top],
            ['下', pd.clearance.bottom],
          ] as const).map(([k, v]) => (
            <span key={k} className={`clr${v < 0 ? ' bad' : v < 1 ? ' warn' : ''}`}>
              <i>{k}</i>
              {Math.round(v * 10) / 10}
            </span>
          ))}
        </div>
        {der.collisions.length > 0 ? (
          <>
            <div className="btn-row">
              <Button kind="ghost" onClick={() => st.fixCollisions()}>一键消除干涉</Button>
              <Button kind="ghost" onClick={() => props.onIssue([])}>清除高亮</Button>
            </div>
            <p className="tip">点任意一条 → 视口里把这两颗电芯描红并把镜头推过去；「一键消除」按最大穿透量加间隙重排，再把超出的部分自动扩箱。</p>
            <div className="colli">
              {der.collisions.slice(0, 10).map((c, i) => {
                const ids =
                  c.ids ??
                  [c.aId, c.bId]
                    .filter((x) => x.includes(':'))
                    .map((x) => x.split(':')[1] as string);
                return (
                  <button
                    type="button"
                    key={`${c.aId}-${c.bId}-${i}`}
                    className="colli-row"
                    onClick={() => props.onIssue(ids)}
                  >
                    <span>{c.aLabel} ↔ {c.bLabel}{c.ids && c.ids.length > 1 ? `（${c.ids.length} 颗）` : ''}</span>
                    <b>{c.overlap}mm</b>
                  </button>
                );
              })}
              {der.collisions.length > 10 ? <div className="colli-more">… 另有 {der.collisions.length - 10} 处</div> : null}
            </div>
          </>
        ) : null}
      </Section>

      <Section title="电气校核" tab="data" hint={`${pd.elec.series}S${pd.elec.parallel}P · ${load.current}A`}>
        <div className="kv">
          <span>串并</span>
          <b>{pd.elec.series}S{pd.elec.parallel}P · {load.voltOc.toFixed(1)}V</b>
          <span>过渡 / 接触</span>
          <b>{pd.stats.transitions} 段 · 每段 {pd.stats.contacts} 点（单侧）</b>
          <span>B− / B+ 距离</span>
          <b>#{pd.stats.minusNo} ↔ #{pd.stats.plusNo} · {pd.stats.leadDist}mm</b>
          <span>汇流排总长</span>
          <b>{Math.round(pd.barLength)}mm · {pd.bars.length} 段</b>
        </div>
        <div className="grid2">
          <Num label="负载电流" value={elec.loadA} min={0} max={600} step={5} unit="A" onChange={(v) => st.setElec({ loadA: v })} />
          <Sel
            label="汇流排材料"
            value={elec.material}
            options={(Object.keys(BUS_MATERIALS) as (keyof typeof BUS_MATERIALS)[]).map((k) => ({
              value: k,
              label: `${BUS_MATERIALS[k].label} ${BUS_MATERIALS[k].rho}`,
            }))}
            onChange={(v) => st.setElec({ material: v })}
          />
        </div>
        <div className="grid2">
          <Num label="单芯内阻" value={elec.cellR} min={1} max={120} step={0.5} unit="mΩ" onChange={(v) => st.setElec({ cellR: v })} />
          <Num label="单焊点电阻" value={elec.jointR} min={0.05} max={5} step={0.05} unit="mΩ" onChange={(v) => st.setElec({ jointR: v })} />
        </div>
        <Num label="散热系数 h" value={elec.hCoef} min={1} max={80} step={1} unit="W/(m²·K)" onChange={(v) => st.setElec({ hCoef: v })} />
        <div className="kv">
          <span>压降 / 端电压</span>
          <b>{load.dropV.toFixed(2)}V → {load.voltLoad.toFixed(1)}V（{load.eff}%）</b>
          <span>损耗 芯/排/焊</span>
          <b>{load.lossCell}W / {load.lossBus}W / {load.lossJoint}W</b>
          <span>总损耗</span>
          <b>{load.lossTotal}W · 排温升 ≈{load.busDT}K</b>
          <span>回路电阻</span>
          <b>{load.totalOhm}mΩ（芯 {load.cellOhm} + 排 {load.busOhm} + 焊 {load.jointOhm}）</b>
        </div>
        <div className="kv-title">材料 × 厚度 损耗对比（W）</div>
        <table className="mini-table">
            <thead>
              <tr>
                <th>材料</th>
                {tb.map((r) => <th key={r.t}>{r.t}mm</th>)}
              </tr>
            </thead>
            <tbody>
              {(Object.keys(BUS_MATERIALS) as (keyof typeof BUS_MATERIALS)[]).map((m) => (
                <tr key={m}>
                  <td>{BUS_MATERIALS[m].label}</td>
                  {tb.map((r) => {
                    const cell = r.rows.find((x) => x.material === m)!;
                    const best = th === r.t;
                    return <td key={`${m}-${r.t}`} className={best ? 'best' : ''}>{cell.loss}</td>;
                  })}
                </tr>
              ))}
          </tbody>
        </table>
        <p className="tip">口径：R=ρL/A，损耗 I²R，温升按双面自然对流 P/(h·A)。绿底为你当前选的厚度；改宽度看「汇流排」分区。</p>
      </Section>

      <Section title="出图 / 导出" tab="data" hint="DXF R12 · mm">
        <div className="kv">
          <span>展开尺寸</span>
          <b>{der.flat.bbox.w.toFixed(1)} × {der.flat.bbox.h.toFixed(1)} mm</b>
          <span>开孔 / 折弯</span>
          <b>{der.flat.holes.length} 处 / {der.flat.bends.length} 条</b>
          <span>单折补偿</span>
          <b>{bendAllowance(doc.enclosure).toFixed(2)} mm</b>
        </div>
        <div className="grid2">
          <Num label="折弯内半径 r" value={doc.enclosure.bend.r} min={0} max={20} step={0.5} unit="mm" onChange={(v) => st.setBend({ r: v })} />
          <Num label="K 因子" value={doc.enclosure.bend.k} min={0} max={0.5} step={0.01} onChange={(v) => st.setBend({ k: v })} />
        </div>
        <p className="tip">展开长度按中性层算：每道 90° 折弯多出 (π/2)(r + K·板厚)；K 取 0 即退化成净尺寸展开。</p>
        <div className="btn-row">
          <Button kind="primary" onClick={props.onPreview}>展开图预览</Button>
          <Button onClick={props.onExportDxf}>导出 DXF</Button>
        </div>
        <div className="kv-title">3D 打印支架（STL · 毫米）</div>
        <div className="grid2">
          <Num label="支架厚" value={holdOpts.thickness} min={2} max={30} step={0.5} unit="mm" onChange={(v) => setHoldOpts({ ...holdOpts, thickness: v })} />
          <Num label="孔径公差" value={holdOpts.clearance} min={0} max={1} step={0.05} unit="mm" onChange={(v) => setHoldOpts({ ...holdOpts, clearance: v })} />
        </div>
        <div className="grid2">
          <Num label="板边余量" value={holdOpts.margin} min={0} max={20} step={0.5} unit="mm" onChange={(v) => setHoldOpts({ ...holdOpts, margin: v })} />
          <Num label="立边高" value={holdLip} min={0} max={20} step={0.5} unit="mm" onChange={setHoldLip} />
        </div>
        <Num label="打印平台" value={bed} min={100} max={600} step={10} unit="mm" onChange={setBed} />
        <div className="kv">
          <span>支架尺寸</span>
          <b>{plate ? `${plate.w} × ${plate.d} mm` : '—'}</b>
          <span>孔数 / 孔径</span>
          <b>{plate ? `${plate.holes.length} 孔 · φ${(plate.holes[0]!.r * 2).toFixed(1)}` : '—'}</b>
          <span>拆分块数</span>
          <b>{plate ? `${splitPlate(plate, bed).length} 块 / 面` : '—'}</b>
        </div>
        <div className="btn-row">
          <Button
            disabled={!plate}
            onClick={() => {
              if (!plate) return;
              const stl = geomToStl(holderMesh(plate, holdOpts, 'bottom', holdLip));
              downloadBlob(`${doc.name || 'pack'}-holder-bottom.stl`, new Blob([stl], { type: 'model/stl' }));
              props.onToast('下支架 STL 已导出');
            }}
          >下支架 STL</Button>
          <Button
            disabled={!plate}
            onClick={() => {
              if (!plate) return;
              const stl = geomToStl(holderMesh(plate, holdOpts, 'top', holdLip));
              downloadBlob(`${doc.name || 'pack'}-holder-top.stl`, new Blob([stl], { type: 'model/stl' }));
              props.onToast('上支架 STL 已导出（装配时翻面）');
            }}
          >上支架 STL</Button>
        </div>
        <div className="btn-row">
          <Button
            kind="ghost"
            disabled={!plate}
            title="把上下支架按打印平台切块，打成一个 ZIP"
            onClick={() => {
              if (!plate) return;
              const parts = splitPlate(plate, bed);
              const entries: { name: string; data: Uint8Array<ArrayBuffer> }[] = [];
              parts.forEach((part, i) => {
                const tag = `bed${i + 1}of${parts.length}`;
                entries.push({ name: `holder-bottom-${tag}.stl`, data: geomToStl(holderMesh(part, holdOpts, 'bottom', holdLip)) });
                entries.push({ name: `holder-top-${tag}.stl`, data: geomToStl(holderMesh(part, holdOpts, 'top', holdLip)) });
              });
              downloadBlob(`${doc.name || 'pack'}-holder-${bed}bed.zip`, makeZip(entries));
              props.onToast(`支架已按 ${bed}mm 平台拆成 ${parts.length} 块 × 2 面`);
            }}
          >按平台拆分 ZIP</Button>
        </div>
        <p className="tip">支架按当前电芯阵列开孔：孔位 = 电芯中心，孔径 = 电芯外径 + 公差；立边高 &gt;0 会加一圈挡边。STL 单位 mm，切片软件直接开。</p>
        <div className="btn-row">
          <Button kind="ghost" onClick={() => {
            download(`${doc.name || 'pack'}-BOM.csv`, `\ufeff${bomToCsv(der.bom)}`, 'text/csv');
            props.onToast('BOM 已导出');
          }}>导出 BOM</Button>
          {props.onExportParts ? (
            <Button kind="ghost" onClick={() => props.onExportParts?.()}>分件 ZIP</Button>
          ) : null}
          {props.onExportReport ? (
            <Button kind="ghost" onClick={() => props.onExportReport?.()}>工程报告</Button>
          ) : null}
          <Button kind="ghost" onClick={() => props.onShot()}>截图当前视图</Button>
        </div>
        <p className="tip">出图口径：DXF 单位 mm、R12；BOM 为 UTF-8 带 BOM 的 CSV，Excel 直接开不会乱码。</p>
      </Section>

      <Section title="视口" tab="view" hint={doc.view.clip >= 0.999 ? '完整' : `剖切 ${Math.round(doc.view.clip * 100)}%`}>
        {/* 箱体外观三态：和左上快设卡同一个开关，放到显示页第一行，别让人为了看一眼实体外壳去翻快设卡 */}
        <div className="row">
          <span className="row-label">箱体外观</span>
          <span className="row-ctrl seg3">
            <Button kind={!doc.enclosure.visible ? 'ghost' : doc.enclosure.shell.solid ? 'ghost' : 'primary'} onClick={() => st.commit((d) => { d.enclosure.visible = true; d.enclosure.shell.solid = false; }, '箱体回透视')}>透视</Button>
            <Button kind={doc.enclosure.visible && doc.enclosure.shell.solid ? 'primary' : 'ghost'} onClick={() => st.commit((d) => { d.enclosure.visible = true; d.enclosure.shell.solid = true; }, '箱体切实体')}>实体</Button>
            <Button kind={doc.enclosure.visible ? 'ghost' : 'primary'} onClick={() => st.setEnc({ visible: false })}>隐藏</Button>
          </span>
        </div>
        <Toggle label="箱体线框" checked={props.view.box} onChange={() => props.onToggleBox()} />
        <Toggle label="尺寸标注" checked={props.view.dims} onChange={() => props.onToggleDims()} />
        <Toggle label="接线模式" checked={props.view.wire} onChange={() => props.onToggleWire()} />
        <Toggle label="电芯编号" checked={doc.view.showNumbers} onChange={(v) => st.setView({ showNumbers: v })} />
        <Toggle label="编辑辅助" checked={doc.view.showAids !== false} onChange={(v) => st.setView({ showAids: v })} />
        <Toggle label="开孔框" checked={doc.view.showCuts !== false} onChange={(v) => st.setView({ showCuts: v })} />
        <p className="tip">「实体」是不透明钣金外观（转到底下能看到真实箱底），「透视」能看里面排布；蓝框 / 红框只是孔的定位框，关掉不影响真实开孔。绿色拖拽手柄属于编辑辅助，编辑辅助关闭时只会亮外框。</p>
        <Slide
          label="剖切位置"
          value={doc.view.clip}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => st.setView({ clip: v })}
          fmt={(v: number) => (v >= 0.999 ? '关闭' : `${Math.round(v * 100)}%`)}
        />
        <div className="btn-row">
          <Button onClick={() => st.setView({ clip: doc.view.clip >= 0.999 ? 0.55 : 1 })}>
            {doc.view.clip >= 0.999 ? '剖切一半' : '取消剖切'}
          </Button>
          <Button onClick={() => props.onImmersive()}>沉浸模式</Button>
        </div>
        <p className="tip">剖切跟着箱体厚度方向切一刀，用来检查内部排布；沉浸模式隐掉两侧面板只看模型，Esc 退出。</p>
      </Section>

      <Section title="装配动画" tab="view" hint={`合箱 ${Math.round(doc.view.explode * 100)}%`}>
        <Slide
          label="爆炸 / 拆箱"
          value={doc.view.explode}
          min={0}
          max={1}
          step={0.01}
          fmt={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => {
            st.setView({ explode: v });
            props.onExplode(v);
          }}
        />
        <div className="btn-row">
          <Button kind="primary" onClick={props.onPlay}>播放装配动画</Button>
          <Button onClick={props.onRecord}>导出视频</Button>
          <Button onClick={props.onGif}>导出 GIF</Button>
        </div>
        <p className="tip">播放时上盖抬起、各层分开再合箱；「导出视频」会录下完整一轮（约 2.8s，优先 mp4，不支持则 webm）。</p>
      </Section>

      <Section title="预设" tab="design" hint={`${presets.length} 条`}>
        <div className="btn-row">
          <input className="inp" placeholder="预设名称" value={presetName} onChange={(e) => setPresetName(e.target.value)} />
        </div>
        <div className="btn-row">
          <input className="inp" placeholder="分组（可选，如 小包 / 12S1P）" value={presetGroup} onChange={(e) => setPresetGroup(e.target.value)} />
        </div>
        <div className="preset-fields">
          <div className="preset-fields-head">
            <span>存 / 应用的参数</span>
            <button
              type="button"
              className="mini"
              onClick={() => setPresetPick(presetPick.length === ALL_PRESET_FIELDS.length ? [] : [...ALL_PRESET_FIELDS])}
            >
              {presetPick.length === ALL_PRESET_FIELDS.length ? '全不选' : '全选'}
            </button>
          </div>
          <div className="preset-chips">
            {PRESET_FIELDS.map((f) => (
              <button
                key={f.key}
                type="button"
                title={f.hint}
                className={`chip-btn${presetPick.includes(f.key) ? ' on' : ''}`}
                onClick={() => setPresetPick(presetPick.includes(f.key) ? presetPick.filter((k) => k !== f.key) : [...presetPick, f.key])}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <div className="btn-row">
          <Button disabled={presetPick.length === 0} onClick={() => { st.savePreset(presetName, 'pack', presetGroup, presetPick); setPresetName(''); }}>存当前包</Button>
          <Button disabled={presetPick.length === 0} onClick={() => { st.savePreset(presetName, 'project', presetGroup, presetPick); setPresetName(''); }}>存整个项目</Button>
        </div>
        <p className="tip">勾上面的组决定「存哪些参数」，也决定「应用时只覆盖哪些」：比如只勾「排布 + 电池组」就是换个排布方案，箱体和开孔不动；「存整个项目」记下所有包。</p>
        {presets.length > 0 ? (
          <div className="preset-bar">
            <span className="preset-bar-label">已选 {checked.length}</span>
            <button
              type="button"
              className="mini"
              onClick={() => setChecked(checked.length === presets.length ? [] : presets.map((p) => p.id))}
            >
              {checked.length === presets.length ? '全不选' : '全选'}
            </button>
            <button
              type="button"
              className="mini"
              disabled={checked.length === 0}
              onClick={() => { st.applyPresets(checked); }}
            >
              批量应用
            </button>
            <button
              type="button"
              className="mini del"
              disabled={checked.length === 0}
              onClick={() => { st.removePresets(checked); setChecked([]); }}
            >
              批量删除
            </button>
          </div>
        ) : null}
        <div className="preset-list">
          {grouped.map(([g, list]) => (
            <div key={g}>
              <div className="preset-group">{g}</div>
              {list.map((p) => (
                <div key={p.id} className="preset-row">
                  <input
                    type="checkbox"
                    checked={checked.includes(p.id)}
                    onChange={(e) => setChecked(e.target.checked ? [...checked, p.id] : checked.filter((x) => x !== p.id))}
                  />
                  <span className="preset-name" title={p.name}>
                    {p.name}
                    <em className="preset-scope">{p.scope === 'project' ? '整项目' : '单包'}</em>
                    <em className="preset-fields-tag">
                      {presetFields(p).length === ALL_PRESET_FIELDS.length
                        ? '全部参数'
                        : presetFields(p).map((f) => PRESET_FIELD_LABEL[f]).join('·')}
                    </em>
                  </span>
                  <button type="button" className="mini" onClick={() => st.applyPreset(p.id)}>应用</button>
                  <button type="button" className="mini del" onClick={() => st.removePreset(p.id)}>×</button>
                </div>
              ))}
            </div>
          ))}
          {presets.length === 0 ? <div className="empty">存一套配置，下次一键套用</div> : null}
        </div>
      </Section>
      </div>
      </TabCtx.Provider>
    </aside>
  );
}
