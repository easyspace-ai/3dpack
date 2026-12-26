import React from 'react';
import type { CellType } from '../doc/types';
import { useStore } from '../doc/store';
import { activePack } from '../doc/defaults';

type Group = 'all' | 'prism' | 'cylinder' | 'pouch' | 'blade';

const TABS: { key: Group; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'prism', label: '大单体' },
  { key: 'cylinder', label: '圆柱' },
  { key: 'pouch', label: '软包' },
  { key: 'blade', label: '刀片' },
];

function groupOf(t: CellType): Group {
  if (t.form === 'cylinder') return 'cylinder';
  if (t.form === 'pouch') return 'pouch';
  if (t.form === 'blade') return 'blade';
  if (t.id.startsWith('pouch')) return 'pouch';
  if (t.id.startsWith('blade')) return 'blade';
  if (t.id.startsWith('cyl')) return 'cylinder';
  return 'prism';
}

export function CellPicker(props: {
  compact?: boolean;
  onDragType: (id: string) => void;
  onCreateType: () => void;
}): React.ReactElement {
  const library = useStore((s) => s.doc.library);
  const active = useStore((s) => activePack(s.doc).typeId);
  const setTypeId = useStore((s) => s.setTypeId);
  const [tab, setTab] = React.useState<Group>('all');
  const [q, setQ] = React.useState('');
  const [brand, setBrand] = React.useState('all');
  const [minCap, setMinCap] = React.useState(0);
  const [maxT, setMaxT] = React.useState(0);
  const [cm, setCm] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState(!!props.compact);

  const brands = React.useMemo(() => Array.from(new Set(library.map((c) => c.brand))), [library]);

  const list = React.useMemo(() => {
    const kw = q.trim().toLowerCase();
    return library.filter((c) => {
      if (tab !== 'all' && groupOf(c) !== tab) return false;
      if (brand !== 'all' && c.brand !== brand) return false;
      if (minCap > 0 && c.capAh < minCap) return false;
      if (maxT > 0 && c.t > maxT) return false;
      if (!kw) return true;
      return `${c.brand} ${c.model} ${c.capAh} ${c.volt} ${c.t}x${c.w}x${c.h}`.toLowerCase().includes(kw);
    });
  }, [library, tab, q, brand, minCap, maxT]);

  const fmt = (mm: number): string => (cm ? String(Number((mm / 10).toFixed(2))) : String(mm));

  return (
    <div className={collapsed ? 'picker collapsed' : 'picker'}>
      <div className="picker-head">
        <span>电芯库</span>
        {collapsed ? null : (
          <input className="picker-search" placeholder="型号 / 品牌 / Ah" value={q} onChange={(e) => setQ(e.target.value)} />
        )}
        <button className="picker-toggle" title={collapsed ? '展开电芯库' : '收起电芯库'} onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? '»' : '«'}
        </button>
      </div>

      {collapsed ? null : (
        <>
          <div className="chips">
            {TABS.map((t) => (
              <button key={t.key} type="button" className={`chip${tab === t.key ? ' on' : ''}`} onClick={() => setTab(t.key)}>
                {t.label}
              </button>
            ))}
            <button type="button" className="chip new" onClick={props.onCreateType} title="新建自定义型号">＋</button>
          </div>

          <div className="filter-row">
            <select className="mini-sel" value={brand} onChange={(e) => setBrand(e.target.value)}>
              <option value="all">全部品牌</option>
              {brands.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
            <label className="mini-num">
              ≥
              <input value={minCap || ''} placeholder="Ah" onChange={(e) => setMinCap(Number(e.target.value) || 0)} />
            </label>
            <label className="mini-num">
              t≤
              <input value={maxT || ''} placeholder="mm" onChange={(e) => setMaxT(Number(e.target.value) || 0)} />
            </label>
            <button type="button" className={`unit-tg${cm ? ' on' : ''}`} onClick={() => setCm(!cm)} title="切换显示单位">
              {cm ? 'cm' : 'mm'}
            </button>
          </div>

          <div className="picker-grid">
            {list.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`cell-card${c.id === active ? ' on' : ''}`}
                draggable
                onDragStart={(e) => {
                  props.onDragType(c.id);
                  e.dataTransfer.setData('text/plain', c.id);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => setTypeId(c.id)}
                title={`${c.brand} ${c.model}｜宽 ${fmt(c.t)} × 长 ${fmt(c.w)} × 高 ${fmt(c.h)} ${cm ? 'cm' : 'mm'}`}
              >
                <span className="cell-swatch" style={{ background: c.color }} />
                <span className="cell-name">{c.model}</span>
                <span className="cell-meta">
                  {c.capAh}Ah · {c.volt}V
                </span>
                <span className="cell-dim">
                  {fmt(c.t)}×{fmt(c.w)}×{fmt(c.h)}
                </span>
                {c.builtin === false ? <span className="cell-tag">自定义</span> : null}
              </button>
            ))}
            {list.length === 0 ? <div className="empty">没有匹配的型号</div> : null}
          </div>
          <div className="picker-foot">点击换型号重排 · 拖进视口放单颗</div>
        </>
      )}
    </div>
  );
}
