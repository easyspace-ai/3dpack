import React from 'react';
import type { CellType } from '../doc/types';
import { useStore } from '../doc/store';
import { activePack } from '../doc/defaults';
import { forgetType } from '../io/libStore';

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

/**
 * 电芯型号条 + 型号库浮层。
 * 收起时只占左上角一行（当前型号 + 尺寸 + 换型号），点开才铺开网格，避免常驻面板吃掉画布。
 */
export function CellPicker(props: {
  compact?: boolean;
  onDragType: (id: string) => void;
  onCreateType: () => void;
  onToast?: (s: string) => void;
}): React.ReactElement {
  const library = useStore((s) => s.doc.library);
  const active = useStore((s) => activePack(s.doc).typeId);
  const setTypeId = useStore((s) => s.setTypeId);
  const [tab, setTab] = React.useState<Group>('all');
  const [q, setQ] = React.useState('');
  const [brand, setBrand] = React.useState('all');
  const [open, setOpen] = React.useState(false);

  const cur = library.find((c) => c.id === active) ?? library[0]!;
  const brands = React.useMemo(() => Array.from(new Set(library.map((c) => c.brand))), [library]);

  const list = React.useMemo(() => {
    const kw = q.trim().toLowerCase();
    return library.filter((c) => {
      if (tab !== 'all' && groupOf(c) !== tab) return false;
      if (brand !== 'all' && c.brand !== brand) return false;
      if (!kw) return true;
      return `${c.brand} ${c.model} ${c.capAh} ${c.volt} ${c.t}x${c.w}x${c.h}`.toLowerCase().includes(kw);
    });
  }, [library, tab, q, brand]);

  const pick = (id: string): void => {
    setTypeId(id);
    setOpen(false);
  };

  return (
    <>
      <div className={`modbar${open ? ' on' : ''}`}>
        <span className="mod-swatch" style={{ background: cur.color }} />
        <span className="mod-name">{cur.model}</span>
        <span className="mod-spec">
          {cur.capAh}Ah · {cur.t}×{cur.w}×{cur.h}
        </span>
        <button type="button" className="mod-btn" onClick={() => setOpen((v) => !v)} title="切换电芯型号">
          {open ? '收起' : '换型号'}
        </button>
      </div>

      {open ? (
        <div className="lib-pop">
          <div className="lib-head">
            <input
              className="lib-search"
              placeholder="型号 / 品牌 / Ah / 尺寸"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoFocus
            />
            <select className="lib-brand" value={brand} onChange={(e) => setBrand(e.target.value)}>
              <option value="all">全部品牌</option>
              {brands.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
            <button type="button" className="lib-new" onClick={props.onCreateType} title="新建自定义型号">＋</button>
            <button type="button" className="lib-close" onClick={() => setOpen(false)}>×</button>
          </div>
          <div className="lib-chips">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                className={`chip${tab === t.key ? ' on' : ''}`}
                onClick={() => setTab(t.key)}
              >
                {t.label}
              </button>
            ))}
            <span className="lib-count">{list.length} 款</span>
          </div>
          <div className="lib-grid">
            {list.map((c) => (
              <div className="lib-cell" key={c.id}>
                <button
                  type="button"
                  className={`lib-card${c.id === active ? ' on' : ''}`}
                  draggable
                  onDragStart={(e) => {
                    props.onDragType(c.id);
                    e.dataTransfer.setData('text/plain', c.id);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => pick(c.id)}
                  title={`${c.brand} ${c.model}｜${c.t}×${c.w}×${c.h} mm`}
                >
                  <span className="lib-swatch" style={{ background: c.color }} />
                  <span className="lib-name">{c.model}</span>
                  <span className="lib-meta">{c.capAh}Ah</span>
                  <span className="lib-dim">{c.t}×{c.w}×{c.h}</span>
                  {c.builtin === false ? <span className="lib-tag">自定义</span> : null}
                </button>
                {c.builtin === false ? (
                  <button
                    type="button"
                    className="lib-del"
                    title="从型号库删掉（本机也不再记住）"
                    onClick={(e) => {
                      e.stopPropagation();
                      const st = useStore.getState();
                      if (st.doc.packs.some((p) => p.typeId === c.id)) {
                        props.onToast?.('这个型号正被某个电池包用着，先换掉再删');
                        return;
                      }
                      if (st.doc.library.length <= 1) {
                        props.onToast?.('至少要留一个型号');
                        return;
                      }
                      st.removeType(c.id);
                      forgetType(c.id);
                      props.onToast?.(`已删除型号 ${c.model}`);
                    }}
                  >
                    ×
                  </button>
                ) : null}
              </div>
            ))}
            {list.length === 0 ? <div className="empty">没有匹配的型号</div> : null}
          </div>
          <div className="lib-foot">点击 = 换型号并重排 · 拖进画布 = 放单颗</div>
        </div>
      ) : null}
    </>
  );
}
