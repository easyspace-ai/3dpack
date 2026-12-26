import React from 'react';
import type { Derived } from '../doc/derive';
import { useStore } from '../doc/store';
import { activePack } from '../doc/defaults';

type Tab = 'box' | 'array' | 'view';

/**
 * 画布左上角的「快设」浮卡（对齐参考视频的 箱体约束 / 整包阵列 双页签）：
 * 不打开右侧工作站也能改内腔、排阵列、切显示。
 */
export function QuickDock(props: {
  der: Derived;
  open: boolean;
  onClose: () => void;
  onToast: (s: string) => void;
  onOpenWorkstation: () => void;
}): React.ReactElement | null {
  const doc = useStore((s) => s.doc);
  const st = useStore.getState();
  const pack = activePack(doc);
  const [tab, setTab] = React.useState<Tab>('box');
  const [cols, setCols] = React.useState(4);
  const [rows, setRows] = React.useState(3);
  const [layers, setLayers] = React.useState(1);

  React.useEffect(() => {
    const saved = pack.size;
    if (saved && saved[0] > 0 && saved[1] > 0) {
      setCols(saved[0]);
      setRows(saved[1]);
      const per = Math.max(1, saved[0] * saved[1]);
      setLayers(Math.max(1, Math.round(pack.cells.length / per)));
    }
  }, [pack.id]);

  if (!props.open) return null;

  const set = (patch: Record<string, number | boolean>): void => st.setEnc(patch as never);
  const num = (v: string, fallback: number): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };

  // 箱体外观三态：透视（默认，看得到里面的电芯）→ 实体（不透明钣金，转到底下能看真实底面）→ 隐藏
  const shellMode: 'xray' | 'solid' | 'hidden' = !doc.enclosure.visible
    ? 'hidden'
    : doc.enclosure.shell.solid
      ? 'solid'
      : 'xray';
  const shellLabel = shellMode === 'hidden' ? '箱体 · 隐藏' : shellMode === 'solid' ? '箱体 · 实体' : '箱体 · 透视';
  const cycleShell = (): void => {
    if (shellMode === 'xray') {
      st.commit((d) => { d.enclosure.visible = true; d.enclosure.shell.solid = true; }, '箱体切实体');
      props.onToast('箱体切实体：不透明钣金外观，转到底下能看真实底面');
    } else if (shellMode === 'solid') {
      st.setEnc({ visible: false });
      props.onToast('箱体已隐藏，只剩电芯包');
    } else {
      st.commit((d) => { d.enclosure.visible = true; d.enclosure.shell.solid = false; }, '箱体回透视');
      props.onToast('箱体回透视，能看到里面的排布');
    }
  };

  const sizes: [string, number, number, number][] = [
    ['480×320×220', 480, 320, 220],
    ['580×380×240', 580, 380, 240],
    ['600×460×400', 600, 460, 400],
  ];

  return (
    <div className="dock">
      <div className="dock-tabs">
        <button type="button" className={tab === 'box' ? 'on' : ''} onClick={() => setTab('box')}>箱体约束</button>
        <button type="button" className={tab === 'array' ? 'on' : ''} onClick={() => setTab('array')}>整包阵列</button>
        <button type="button" className={tab === 'view' ? 'on' : ''} onClick={() => setTab('view')}>显示</button>
        <button type="button" className="dock-x" title="收起快设" onClick={props.onClose}>×</button>
      </div>

      {tab === 'box' ? (
        <div className="dock-body">
          <div className="dock-grid">
            <label><span>内宽 X</span><input className="inp" type="number" value={doc.enclosure.w} onChange={(e) => set({ w: Math.round(num(e.target.value, doc.enclosure.w)) })} /></label>
            <label><span>内高 Y</span><input className="inp" type="number" value={doc.enclosure.h} onChange={(e) => set({ h: Math.round(num(e.target.value, doc.enclosure.h)) })} /></label>
            <label><span>内深 Z</span><input className="inp" type="number" value={doc.enclosure.d} onChange={(e) => set({ d: Math.round(num(e.target.value, doc.enclosure.d)) })} /></label>
          </div>
          <div className="dock-chips">
            {sizes.map(([name, w, h, d]) => (
              <button key={name} type="button" onClick={() => { set({ w, h, d }); props.onToast(`箱体改为 ${name}`); }}>{name}</button>
            ))}
          </div>
          <div className="dock-row">
            <button type="button" className={`dock-tg${shellMode !== 'hidden' ? ' on' : ''}`} onClick={cycleShell}>
              {shellLabel}
            </button>
            <button type="button" className="dock-btn" onClick={() => { st.autoFit(); props.onToast('已按电芯包重算内腔'); }}>按包贴合</button>
            <button type="button" className="dock-btn" onClick={props.onOpenWorkstation}>展开工作站</button>
          </div>
          <p className="dock-note">
            {doc.enclosure.w}×{doc.enclosure.h}×{doc.enclosure.d} mm · 当前 {pack.cells.length} 芯
          </p>
        </div>
      ) : null}

      {tab === 'array' ? (
        <div className="dock-body">
          <div className="dock-grid three">
            <label><span>列 X</span><input className="inp" type="number" min={1} value={cols} onChange={(e) => setCols(Math.max(1, num(e.target.value, cols)))} /></label>
            <label><span>层 Y</span><input className="inp" type="number" min={1} value={layers} onChange={(e) => setLayers(Math.max(1, num(e.target.value, layers)))} /></label>
            <label><span>行 Z</span><input className="inp" type="number" min={1} value={rows} onChange={(e) => setRows(Math.max(1, num(e.target.value, rows)))} /></label>
          </div>
          <button
            type="button"
            className="dock-primary"
            onClick={() => {
              st.arrayXYZ(cols, layers, rows);
              props.onToast(`已生成 ${cols}×${layers}×${rows} 阵列`);
            }}
          >生成阵列（{cols * layers * rows} 芯）</button>
          <div className="dock-chips">
            {([[4, 1, 3], [6, 1, 4], [8, 1, 2], [1, 2, 1]] as const).map(([x, y, z]) => (
              <button key={`${x}${y}${z}`} type="button" onClick={() => { setCols(x); setLayers(y); setRows(z); st.arrayXYZ(x, y, z); }}>{x}×{y}×{z}</button>
            ))}
            <button type="button" onClick={() => { st.setParallel(2); props.onToast('已切双并 P=2：每 2 颗电芯一翻'); }}>双并 P=2</button>
          </div>
          <p className="dock-note">
            间隙 {pack.gap} mm · 列 / 行按电芯尺寸自动步进；编号顺序会影响走线
          </p>
        </div>
      ) : null}

      {tab === 'view' ? (
        <div className="dock-body">
          <div className="dock-toggles">
            <button type="button" className={`dock-tg${shellMode !== 'hidden' ? ' on' : ''}`} onClick={cycleShell}>
              {shellMode === 'hidden' ? '箱体' : shellMode === 'solid' ? '实体' : '透视'}
            </button>
            <button type="button" className={`dock-tg${doc.view.showNumbers ? ' on' : ''}`} onClick={() => st.setView({ showNumbers: !doc.view.showNumbers })}>编号</button>
            <button type="button" className={`dock-tg${doc.view.showBars ? ' on' : ''}`} onClick={() => st.setView({ showBars: !doc.view.showBars })}>铜排</button>
            <button type="button" className={`dock-tg${pack.cover.enabled ? ' on' : ''}`} onClick={() => st.commit((d) => { const p = activePack(d); p.cover.enabled = !p.cover.enabled; })}>上盖</button>
          </div>
          <label className="dock-slide">
            <span>剖切</span>
            <input type="range" min={0} max={1} step={0.01} value={doc.view.clip} onChange={(e) => st.setView({ clip: Number(e.target.value) })} />
            <b>{doc.view.clip >= 0.999 ? '关' : `${Math.round(doc.view.clip * 100)}%`}</b>
          </label>
          <label className="dock-slide">
            <span>爆炸</span>
            <input type="range" min={0} max={1} step={0.01} value={doc.view.explode} onChange={(e) => st.setView({ explode: Number(e.target.value) })} />
            <b>{Math.round(doc.view.explode * 100)}%</b>
          </label>
          <p className="dock-note">剖切拉满 = 关闭；爆炸用于给客户看内部结构。</p>
        </div>
      ) : null}
    </div>
  );
}
