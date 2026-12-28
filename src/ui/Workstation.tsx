import React from 'react';
import type { Derived } from '../doc/derive';
import { useStore } from '../doc/store';
import { activePack } from '../doc/defaults';
import { pitch, termSizeOf } from '../domain/layout';
import { faceLabel } from '../domain/bmsPlace';
import { PANEL_LABEL } from '../domain/enclosure';

type StepKey = 'box' | 'cell' | 'array' | 'wire' | 'wrap' | 'draw' | 'preset';
type PickEntry = 'brand' | 'spec' | 'keyword';

const STEPS: { k: StepKey; t: string; s: string }[] = [
  { k: 'box', t: '箱体约束', s: '内腔三向 + 余量' },
  { k: 'cell', t: '选电芯', s: '品牌 / 参数 / 关键词 / 手输' },
  { k: 'array', t: '排布与编号', s: 'XYZ 阵列 · 双并后串' },
  { k: 'wire', t: '走线与保护板', s: '铜排按编号连' },
  { k: 'wrap', t: '包板贴棉合箱', s: '环氧 / 泡棉 / 外壳' },
  { k: 'draw', t: '出图', s: '盖板开孔 / 折弯 / 动画' },
  { k: 'preset', t: '预设', s: '存一套参数，下次重建' },
];

/** 工作站里的数字输入（失焦提交，Enter 提交） */
function WN(props: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  unit?: string;
  min?: number;
  step?: number;
}): React.ReactElement {
  const [txt, setTxt] = React.useState(String(props.value));
  React.useEffect(() => setTxt(String(props.value)), [props.value]);
  const commit = (s: string): void => {
    const v = Number(s);
    if (Number.isFinite(v)) props.onChange(Math.max(props.min ?? -Infinity, v));
    else setTxt(String(props.value));
  };
  return (
    <label className="ws-num">
      <span>{props.label}</span>
      <span className="ws-num-box">
        <input
          className="inp"
          value={txt}
          inputMode="decimal"
          onChange={(e) => setTxt(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
          }}
        />
        {props.unit ? <em>{props.unit}</em> : null}
      </span>
    </label>
  );
}

function Toggle(props: { label: string; on: boolean; onChange: (v: boolean) => void }): React.ReactElement {
  return (
    <button type="button" className={`ws-tg${props.on ? ' on' : ''}`} onClick={() => props.onChange(!props.on)}>
      <i />
      {props.label}
    </button>
  );
}

function gridOf(der: Derived): { cols: number; rows: number } {
  const pd = der.active;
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

export function Workstation(props: {
  der: Derived;
  onPreview: () => void;
  onExportDxf: () => void;
  onRecord: () => void;
  onGif: () => void;
  onToast: (s: string) => void;
  onPickCell: (entry: PickEntry) => void;
  onManualCell: () => void;
  onGotoTab: (tab: string) => void;
}): React.ReactElement {
  const { der } = props;
  const doc = useStore((s) => s.doc);
  const presets = useStore((s) => s.presets);
  const pack = activePack(doc);
  const pd = der.active;
  const type = pd.type;
  const st = useStore.getState();
  const { cols, rows } = gridOf(der);
  const layers = Math.max(1, Math.round(pd.pack.cells.length / Math.max(1, cols * rows)));

  const [open, setOpen] = React.useState<StepKey>(() => {
    const cells = der.elec.cellCount;
    if (cells === 0) return 'cell';
    if (der.active.bars.length === 0) return 'wire';
    return 'box';
  });
  const [ax, setAx] = React.useState(cols);
  const [ay, setAy] = React.useState(layers);
  const [az, setAz] = React.useState(rows);
  const [gapMm, setGapMm] = React.useState(8);
  const [holeW, setHoleW] = React.useState(120);
  const [holeH, setHoleH] = React.useState(80);
  const [presetName, setPresetName] = React.useState('');
  const [unit, setUnit] = React.useState<'mm' | 'cm'>('mm');

  React.useEffect(() => {
    setAx(cols);
    setAy(layers);
    setAz(rows);
  }, [cols, layers, rows]);

  const done: Record<StepKey, boolean> = {
    box: doc.enclosure.w > 0 && doc.enclosure.h > 0 && doc.enclosure.d > 0,
    cell: der.elec.cellCount > 0,
    array: der.elec.cellCount > 1,
    wire: pd.bars.length > 0,
    wrap: pack.epoxy.enabled || pack.foam.enabled || doc.enclosure.shell.enabled,
    draw: pack.cover.enabled || doc.enclosure.cutouts.length > 0,
    preset: presets.length > 0,
  };
  const doneCount = STEPS.filter((s) => done[s.k]).length;

  const minClear = Math.min(
    pd.clearance.left, pd.clearance.right, pd.clearance.front,
    pd.clearance.back, pd.clearance.top, pd.clearance.bottom,
  );

  const setEnc = (patch: Record<string, number | boolean>): void => st.setEnc(patch as never);
  const quickSizes: [string, number, number, number][] = [
    ['小单排', 480, 320, 220],
    ['12 芯常见', 580, 380, 240],
    ['大单体 16 芯', 600, 460, 400],
    ['长条 24 芯', 700, 500, 260],
  ];

  const head = (k: StepKey, extra?: React.ReactNode): React.ReactElement => {
    const idx = STEPS.findIndex((s) => s.k === k);
    const meta = STEPS[idx]!;
    return (
      <button
        type="button"
        className={`ws-step-head${open === k ? ' open' : ''}`}
        onClick={() => setOpen(open === k ? ('box' as StepKey) : k)}
      >
        <span className={`ws-n${done[k] ? ' done' : ''}`}>{done[k] ? '✓' : idx + 1}</span>
        <span className="ws-t">{meta.t}</span>
        <span className="ws-s">{meta.s}</span>
        {extra}
        <span className="ws-caret">{open === k ? '▾' : '▸'}</span>
      </button>
    );
  };

  const body = (k: StepKey, children: React.ReactNode): React.ReactNode =>
    open === k ? <div className="ws-body">{children}</div> : null;

  return (
    <div className="ws">
      <div className="ws-head">
        <div>
          <b>工作站</b>
          <span>一条主线：箱体 → 电芯 → 排布 → 走线 → 合箱 → 出图</span>
        </div>
        <div className="ws-prog">
          <span>{doneCount} / 7</span>
          <i><b style={{ width: `${(doneCount / 7) * 100}%` }} /></i>
        </div>
      </div>

      <section className={`ws-step${open === 'box' ? ' open' : ''}`}>
        {head('box')}
        {body('box', (
          <>
            <div className="ws-grid3">
              <WN label="内宽 X" value={doc.enclosure.w} unit="mm" min={60} onChange={(v) => setEnc({ w: Math.round(v) })} />
              <WN label="内高 Y" value={doc.enclosure.h} unit="mm" min={40} onChange={(v) => setEnc({ h: Math.round(v) })} />
              <WN label="内深 Z" value={doc.enclosure.d} unit="mm" min={60} onChange={(v) => setEnc({ d: Math.round(v) })} />
            </div>
            <div className="ws-chips">
              {quickSizes.map(([name, w, h, d]) => (
                <button
                  key={name}
                  type="button"
                  className="ws-chip"
                  title={`${w}×${h}×${d} mm`}
                  onClick={() => {
                    setEnc({ w, h, d });
                    props.onToast(`箱体改为 ${w}×${h}×${d} mm（${name}）`);
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
            <div className="ws-row">
              <Toggle label="显示仓" on={doc.enclosure.visible} onChange={(v) => setEnc({ visible: v })} />
              <button type="button" className="btn" onClick={() => { st.autoFit(); props.onToast('已按电芯包重算内腔'); }}>按包贴合</button>
            </div>
            <p className="ws-note">
              内腔 {doc.enclosure.w}×{doc.enclosure.h}×{doc.enclosure.d} mm · 最小余量 {minClear.toFixed(1)} mm
              {minClear < 0 ? '（已越界，会标红）' : ''}。拖动箱壁手柄也能直接改，松手一次可撤销。
            </p>
          </>
        ))}
      </section>

      <section className={`ws-step${open === 'cell' ? ' open' : ''}`}>
        {head('cell')}
        {body('cell', (
          <>
            <div className="ws-type">
              <span className="ws-type-sw" style={{ background: type.color }} />
              <div>
                <b>{type.brand} {type.model}</b>
                <em>{type.capAh}Ah · {type.volt}V · {type.form === 'prism' ? '大单体' : type.form === 'cylinder' ? '圆柱' : type.form === 'pouch' ? '软包' : '刀片'}</em>
              </div>
              <span className="ws-type-dim">
                {unit === 'cm'
                  ? `${(type.t / 10).toFixed(1)}×${(type.w / 10).toFixed(1)}×${(type.h / 10).toFixed(1)} cm`
                  : `${type.t}×${type.w}×${type.h} mm`}
              </span>
            </div>
            <div className="ws-entries">
              <button type="button" onClick={() => props.onPickCell('brand')}><b>品牌</b><em>下拉筛选</em></button>
              <button type="button" onClick={() => props.onPickCell('spec')}><b>参数</b><em>容量 / 厚度</em></button>
              <button type="button" onClick={() => props.onPickCell('keyword')}><b>关键词</b><em>型号 / 尺寸</em></button>
              <button type="button" onClick={props.onManualCell}><b>手动尺寸</b><em>直接输长宽高</em></button>
            </div>
            <div className="ws-row">
              <span className="ws-lbl">端子</span>
              <button
                type="button"
                className={`ws-chip${type.termShape === 'square' ? ' on' : ''}`}
                onClick={() => st.updateType({ ...type, termShape: 'square' })}
              >方形</button>
              <button
                type="button"
                className={`ws-chip${type.termShape === 'round' ? ' on' : ''}`}
                onClick={() => st.updateType({ ...type, termShape: 'round' })}
              >圆形</button>
              <span className="ws-lbl right">显示</span>
              <button type="button" className={`ws-chip${unit === 'mm' ? ' on' : ''}`} onClick={() => setUnit('mm')}>mm</button>
              <button type="button" className={`ws-chip${unit === 'cm' ? ' on' : ''}`} onClick={() => setUnit('cm')}>cm</button>
            </div>
            <p className="ws-note">
              极柱 {termSizeOf(type).a.toFixed(1)}×{termSizeOf(type).b.toFixed(1)} mm · 间距 {type.termGap} mm。
              注意：尺寸里的「宽」是电芯厚度；改单位只影响显示，数据仍按毫米存。
            </p>
          </>
        ))}
      </section>

      <section className={`ws-step${open === 'array' ? ' open' : ''}`}>
        {head('array')}
        {body('array', (
          <>
            <div className="ws-grid3">
              <WN label="X 列" value={ax} min={1} onChange={setAx} />
              <WN label="Y 层" value={ay} min={1} onChange={setAy} />
              <WN label="Z 行" value={az} min={1} onChange={setAz} />
            </div>
            <div className="ws-row">
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  st.arrayXYZ(ax, ay, az);
                  props.onToast(`已生成 ${ax}×${ay}×${az} 阵列（${ax * ay * az} 芯）`);
                }}
              >生成阵列</button>
              <button type="button" className="btn" onClick={() => { st.renumberPack(); props.onToast('已按走线方向重排编号'); }}>按走线重排</button>
              <button type="button" className="btn" onClick={() => { st.renumberByCreate(); props.onToast('已按复制 / 追加顺序重排编号'); }}>按复制顺序</button>
            </div>
            <div className="ws-chips">
              {([[4, 1, 3], [6, 1, 4], [8, 1, 2], [1, 2, 1]] as const).map(([x, y, z]) => (
                <button
                  key={`${x}${y}${z}`}
                  type="button"
                  className="ws-chip"
                  onClick={() => { setAx(x); setAy(y); setAz(z); st.arrayXYZ(x, y, z); }}
                >{x}×{y}×{z}</button>
              ))}
            </div>
            <div className="ws-row">
              <span className="ws-lbl">并数 P</span>
              <WN label="" value={pack.parallel} min={1} onChange={(v) => st.setParallel(Math.round(v))} />
              <button type="button" className="ws-chip" onClick={() => st.setParallel(2)}>双并 P=2（每 2 颗一翻）</button>
            </div>
            <p className="ws-note">
              编号顺序决定走线：按走线方向排是「顺着电流」；按复制顺序排是「谁先复制谁在前」。
              编号错了可以点电芯直接改号（改过的号会被锁定，重排时保留）。
            </p>
            <div className={`ws-alert${der.collisions.length ? ' bad' : ' ok'}`}>
              {der.collisions.length === 0 ? '无干涉' : `${der.collisions.length} 处干涉`}
              {der.collisions.length > 0 ? (
                <button type="button" className="btn" onClick={() => { st.fixCollisions(); props.onToast('已按最大穿透量重排，必要时扩箱'); }}>一键消除</button>
              ) : null}
            </div>
          </>
        ))}
      </section>

      <section className={`ws-step${open === 'wire' ? ' open' : ''}`}>
        {head('wire')}
        {body('wire', (
          <>
            <div className="ws-row">
              <button type="button" className="btn primary" onClick={() => { st.restoreBars(); props.onToast('已按编号生成走线（组内并联、组间串联）'); }}>生成走线</button>
              <button type="button" className="btn" onClick={() => { st.clearBars(); props.onToast('走线已清空，可一键恢复'); }}>清空走线</button>
            </div>
            <div className="ws-kv">
              <span>连接片 <b>{pd.bars.length}</b> 条</span>
              <span>总长 <b>{Math.round(pd.barLength)}</b> mm</span>
              <span>总正 <b>#{pd.stats.plusNo}</b> / 总负 <b>#{pd.stats.minusNo}</b></span>
            </div>
            <div className="ws-row">
              <Toggle label="保护板" on={pack.bms.enabled} onChange={(v) => st.setBms({ enabled: v })} />
              <button type="button" className="btn" onClick={() => { st.bmsAutoToLead(); props.onToast('保护板已贴到离总正 / 总负最近的面'); }}>贴总正 / 总负最近面</button>
            </div>
            <p className="ws-note">
              自动贴面 = <b>{faceLabel(pd.bmsSpot.panel)}</b>，距引出点 {pd.bmsSpot.gap.toFixed(1)} mm
              （总正 #{pd.bmsSpot.plusNo} / 总负 #{pd.bmsSpot.minusNo}），板面偏移 {pd.bmsSpot.drift.toFixed(1)} mm。
              拖青色手柄可以手动挪，挪过就不再自动贴。
            </p>
            <div className="ws-grid3">
              <WN label="板宽" value={pack.bms.size[0]} unit="mm" min={20} onChange={(v) => st.setBms({ size: [Math.round(v), pack.bms.size[1]] })} />
              <WN label="板高" value={pack.bms.size[1]} unit="mm" min={20} onChange={(v) => st.setBms({ size: [pack.bms.size[0], Math.round(v)] })} />
              <WN label="板厚" value={pack.bms.thickness} unit="mm" min={2} onChange={(v) => st.setBms({ thickness: Math.round(v) })} />
            </div>
            <div className="ws-row">
              <Toggle label="云母垫" on={pack.bms.insulator.enabled} onChange={(v) => st.setBms({ insulator: { ...pack.bms.insulator, enabled: v } })} />
              <Toggle label="铜柱" on={pack.bms.standoff.enabled} onChange={(v) => st.setBms({ standoff: { ...pack.bms.standoff, enabled: v } })} />
              <Toggle label="采样线" on={pack.balance.enabled} onChange={(v) => st.setBalance({ enabled: v })} />
            </div>
            <div className="ws-row">
              <span className="ws-lbl">落点</span>
              <WN label="总正 #" value={pack.lead?.plusNo ?? pd.stats.plusNo} min={1} onChange={(v) => st.setLead({ plusNo: Math.round(v) })} />
              <WN label="总负 #" value={pack.lead?.minusNo ?? pd.stats.minusNo} min={1} onChange={(v) => st.setLead({ minusNo: Math.round(v) })} />
            </div>
            <p className="ws-note">接线模式下点连接片可单独删除；点端子 A → 端子 B 建立一条，Ctrl 多选做并联。</p>
          </>
        ))}
      </section>

      <section className={`ws-step${open === 'wrap' ? ' open' : ''}`}>
        {head('wrap')}
        {body('wrap', (
          <>
            <div className="ws-row">
              <Toggle label="环氧板" on={pack.epoxy.enabled} onChange={(v) => st.commit((d) => { activePack(d).epoxy.enabled = v; })} />
              <WN label="厚" value={pack.epoxy.t} unit="mm" min={0.2} onChange={(v) => st.commit((d) => { activePack(d).epoxy.t = v; })} />
            </div>
            <div className="ws-row">
              <Toggle label="缓冲泡棉" on={pack.foam.enabled} onChange={(v) => st.commit((d) => { activePack(d).foam.enabled = v; })} />
              <WN label="厚" value={pack.foam.t} unit="mm" min={0.2} onChange={(v) => st.commit((d) => { activePack(d).foam.t = v; })} />
            </div>
            <div className="ws-row">
              <Toggle label="外壳" on={doc.enclosure.shell.enabled} onChange={(v) => st.setShell({ enabled: v })} />
              <WN label="壁厚" value={doc.enclosure.shell.t} unit="mm" min={0.5} onChange={(v) => st.setShell({ t: v })} />
            </div>
            <div className="ws-row">
              <span className="ws-lbl">间距</span>
              <WN label="" value={gapMm} unit="mm" min={0} onChange={setGapMm} />
              <button type="button" className="btn" onClick={() => { st.growToGap(gapMm); props.onToast(`箱体按 ${gapMm} mm 间距外扩`); }}>按间距扩箱</button>
            </div>
            <label className="ws-slide">
              <span>{doc.enclosure.shell.solid ? '实体透明度' : '外壳透明度'}</span>
              <input
                type="range"
                min={doc.enclosure.shell.solid ? 0.1 : 0}
                max={1}
                step={0.01}
                value={doc.enclosure.shell.solid ? (doc.enclosure.shell.solidOpacity ?? 1) : doc.enclosure.shell.opacity}
                onChange={(e) => st.setShell(doc.enclosure.shell.solid ? { solidOpacity: Number(e.target.value) } : { opacity: Number(e.target.value) })}
              />
              <b>{Math.round((doc.enclosure.shell.solid ? (doc.enclosure.shell.solidOpacity ?? 1) : doc.enclosure.shell.opacity) * 100)}%</b>
            </label>
            <label className="ws-slide">
              <span>剖切</span>
              <input
                type="range" min={0} max={1} step={0.01}
                value={doc.view.clip}
                onChange={(e) => st.setView({ clip: Number(e.target.value) })}
              />
              <b>{doc.view.clip >= 0.999 ? '关' : `${Math.round(doc.view.clip * 100)}%`}</b>
            </label>
            <p className="ws-note">
              环氧、泡棉、箱体三层厚度各自独立；箱体透明度与剖切随时可调，剖切拉满等于关闭。
            </p>
          </>
        ))}
      </section>

      <section className={`ws-step${open === 'draw' ? ' open' : ''}`}>
        {head('draw')}
        {body('draw', (
          <>
            <div className="ws-row">
              <WN label="孔宽" value={holeW} unit="mm" min={5} onChange={setHoleW} />
              <WN label="孔高" value={holeH} unit="mm" min={5} onChange={setHoleH} />
              <button type="button" className="btn" onClick={() => { st.addCoverHole(holeW, holeH); props.onToast('上盖板已加开孔，可导出 DXF'); }}>加上盖开孔</button>
            </div>
            <div className="ws-row">
              <button type="button" className="btn" onClick={props.onPreview}>开孔预览</button>
              <button type="button" className="btn primary" onClick={props.onExportDxf}>导出 DXF（开孔 + 折弯展开）</button>
            </div>
            <div className="ws-row">
              <button type="button" className="btn" onClick={props.onRecord}>导出动画（mp4 / webm）</button>
              <button type="button" className="btn" onClick={props.onGif}>导出 GIF</button>
            </div>
            <div className="ws-kv">
              <span>上盖板 <b>{pack.cover.enabled ? '开' : '关'}</b></span>
              <span>开孔 <b>{doc.enclosure.cutouts.filter((c) => c.panel === 'top').length}</b> 处</span>
              <span>折弯 r <b>{doc.enclosure.bend.r}</b> / K <b>{doc.enclosure.bend.k}</b></span>
            </div>
            {der.holes.issues.length > 0 ? (
              <div
                className={`ws-alert${der.holes.badCount ? ' bad' : ' ok'}`}
                title={der.holes.issues.map((i) => i.text).join('\n')}
              >
                {der.holes.badCount > 0
                  ? `${der.holes.badCount} 处开孔冲突 · 出图前先处理`
                  : `${der.holes.warnCount} 处开孔边距告警`}
              </div>
            ) : null}
            <p className="ws-note">
              DXF 按毫米 1:1 出：OUTLINE 外轮廓、CUT 开孔、BEND 折弯线、ANNOTATION 标注，数控切割和折弯都能直接用。
            </p>
          </>
        ))}
      </section>

      <section className={`ws-step${open === 'preset' ? ' open' : ''}`}>
        {head('preset')}
        {body('preset', (
          <>
            <div className="ws-row">
              <input
                className="inp ws-preset-inp"
                placeholder="预设名（如 16S 280Ah 标准箱）"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
              />
            </div>
            <div className="ws-row">
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  st.savePreset(presetName.trim() || `${type.model} ${pack.parallel}P`, 'pack');
                  setPresetName('');
                  props.onToast('已存为包级预设');
                }}
              >存当前包</button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  st.savePreset(presetName.trim() || `${doc.name} 整套`, 'project');
                  setPresetName('');
                  props.onToast('已存为项目级预设');
                }}
              >存整个项目</button>
            </div>
            <div className="ws-presets">
              {presets.slice(0, 4).map((p) => (
                <div key={p.id} className="ws-preset">
                  <span title={p.name}>{p.name}</span>
                  <em>{p.scope === 'project' ? '整套' : '单包'}{p.group ? ` · ${p.group}` : ''}</em>
                  <button type="button" onClick={() => { st.applyPreset(p.id); props.onToast(`已应用预设「${p.name}」`); }}>应用</button>
                </div>
              ))}
              {presets.length === 0 ? <div className="empty">还没有预设</div> : null}
            </div>
            <button type="button" className="ws-link" onClick={() => props.onGotoTab('design')}>
              打开完整预设列表（分组 / 勾选参数 / 批量应用）→
            </button>
            <p className="ws-note">预设存的是参数不是画面：箱体、电芯、排布、走线、开孔、包覆可分组挑着存。</p>
          </>
        ))}
      </section>

      <div className="ws-foot">
        <span>当前 {der.elec.cellCount} 芯 · {der.elec.series}S{der.elec.parallel}P · {der.elec.voltage}V</span>
        <button type="button" onClick={() => props.onGotoTab('data')}>去数据页核对 →</button>
      </div>
    </div>
  );
}
