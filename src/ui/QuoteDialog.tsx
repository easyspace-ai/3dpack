import React from 'react';
import type { BomRow } from '../doc/types';
import { Button } from './fields';
import { buildQuote, quoteTotals, type QuoteInput } from '../io/quote';
import { loadPrices, priceKey, priceSheet, rememberPrice, round2, type PriceItem } from '../io/priceStore';

export interface QuoteMeta {
  project: string;
  packName: string;
  series: number;
  parallel: number;
  cellCount: number;
  voltage: number;
  capacityAh: number;
  energyKwh: number;
  size: [number, number, number];
  weightKg: number;
}

const money = (v: number): string => v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const QUOTE_KEY = 'packforge.quote.v1';

interface QuotePrefs {
  company: string;
  customer: string;
  qty: number;
  labor: number;
  scrapRate: number;
  marginRate: number;
  taxRate: number;
  validDays: number;
  note: string;
}

const DEFAULT_PREFS: QuotePrefs = {
  company: '',
  customer: '',
  qty: 1,
  labor: 0,
  scrapRate: 3,
  marginRate: 25,
  taxRate: 0,
  validDays: 15,
  note: '',
};

function loadPrefs(): QuotePrefs {
  try {
    const raw = localStorage.getItem(QUOTE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const v = JSON.parse(raw) as Partial<QuotePrefs>;
    const n = (x: unknown, d: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : d);
    const s = (x: unknown, d: string): string => (typeof x === 'string' ? x : d);
    return {
      company: s(v.company, ''),
      customer: s(v.customer, ''),
      qty: n(v.qty, 1),
      labor: n(v.labor, 0),
      scrapRate: n(v.scrapRate, 3),
      marginRate: n(v.marginRate, 25),
      taxRate: n(v.taxRate, 0),
      validDays: n(v.validDays, 15),
      note: s(v.note, ''),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

/**
 * 报价单弹窗：BOM 逐行填单价 → 实时算成本/毛利/总价 → 导出 A4 报价单 HTML。
 * 价格存在本机（`packforge.price.v1`），不写进工程文件、不进撤销栈。
 */
export function QuoteDialog(props: {
  onClose: () => void;
  bom: BomRow[];
  meta: QuoteMeta;
  onToast: (s: string) => void;
  onExport: (html: string) => void;
}): React.ReactElement {
  const [prices, setPrices] = React.useState<PriceItem[]>(() => loadPrices());
  const [prefs, setPrefs] = React.useState<QuotePrefs>(() => loadPrefs());
  const [draft, setDraft] = React.useState<Record<string, string>>({});

  const setPref = <K extends keyof QuotePrefs>(k: K, v: QuotePrefs[K]): void => {
    setPrefs((p) => {
      const next = { ...p, [k]: v };
      try {
        localStorage.setItem(QUOTE_KEY, JSON.stringify(next));
      } catch {
        /* 存不下不影响当前计算 */
      }
      return next;
    });
  };

  const rows = React.useMemo(() => priceSheet(props.bom, prices), [props.bom, prices]);

  type Row = ReturnType<typeof priceSheet>[number];
  /** 屏幕上看到的价格：用户正在打字的优先，否则用价格本里的 */
  const eff = (r: Row): { unit: number; amount: number; filled: boolean } => {
    const typed = draft[r.key];
    const unit = typed != null && typed !== '' ? Math.max(0, Number(typed) || 0) : r.unit;
    return { unit, amount: round2(unit * r.row.qty), filled: unit > 0 };
  };

  const model: QuoteInput = React.useMemo(
    () => ({
      project: props.meta.project,
      packName: props.meta.packName,
      at: new Date().toLocaleString('zh-CN', { hour12: false }),
      quoteNo: `PQ-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(
        Math.floor(Date.now() / 60000) % 1000,
      ).padStart(3, '0')}`,
      company: prefs.company,
      customer: prefs.customer,
      validDays: prefs.validDays,
      qty: prefs.qty,
      labor: prefs.labor,
      scrapRate: prefs.scrapRate,
      marginRate: prefs.marginRate,
      taxRate: prefs.taxRate,
      note: prefs.note,
      lines: rows.map((r) => {
        const c = eff(r);
        return {
          item: r.row.item,
          spec: r.row.spec,
          qty: r.row.qty,
          unit: r.row.unit,
          unitPrice: c.unit,
          amount: c.amount,
          pending: !c.filled,
          vendor: r.vendor,
          lead: r.lead,
        };
      }),
      meta: props.meta,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [prefs, rows, draft, props.meta],
  );

  const t = quoteTotals(model);

  /** 单价输入：失焦时落库，本机价格本按「物料|单位」记忆 */
  const fillPrice = (key: string, raw: string): void => {
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0) return;
    const hit = prices.find((p) => p.key === key);
    const next = rememberPrice({ key, unit: v, vendor: hit?.vendor, lead: hit?.lead, at: Date.now() });
    setPrices(next);
    setDraft((d) => {
      const n = { ...d };
      delete n[key];
      return n;
    });
  };

  const doExport = (): void => {
    if (t.pending > 0) {
      props.onToast(`还有 ${t.pending} 行没填单价，合计里按 0 计（单子上会标「待询价」）`);
    }
    props.onExport(buildQuote(model));
  };

  return (
    <div
      className="modal-mask"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className="modal-box quote-box">
        <div className="modal-head">
          <b>报价单</b>
          <span className="modal-sub">物料单价存本机 · 不进工程文件</span>
          <span className="spacer" />
          <button type="button" className="numpan-x" onClick={props.onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">
          <div className="quote-head">
            <label>
              <span>公司</span>
              <input
                className="inp"
                value={prefs.company}
                placeholder="报价方名称"
                onChange={(e) => setPref('company', e.target.value)}
              />
            </label>
            <label>
              <span>客户</span>
              <input
                className="inp"
                value={prefs.customer}
                placeholder="客户名称"
                onChange={(e) => setPref('customer', e.target.value)}
              />
            </label>
            <label className="sm">
              <span>套数</span>
              <input
                className="inp"
                inputMode="decimal"
                value={String(prefs.qty)}
                onChange={(e) => setPref('qty', Number(e.target.value) || 0)}
              />
            </label>
            <label className="sm">
              <span>工时/套</span>
              <input
                className="inp"
                inputMode="decimal"
                value={String(prefs.labor)}
                onChange={(e) => setPref('labor', Number(e.target.value) || 0)}
              />
            </label>
            <label className="sm">
              <span>损耗%</span>
              <input
                className="inp"
                inputMode="decimal"
                value={String(prefs.scrapRate)}
                onChange={(e) => setPref('scrapRate', Number(e.target.value) || 0)}
              />
            </label>
            <label className="sm">
              <span>毛利%</span>
              <input
                className="inp"
                inputMode="decimal"
                value={String(prefs.marginRate)}
                onChange={(e) => setPref('marginRate', Number(e.target.value) || 0)}
              />
            </label>
            <label className="sm">
              <span>税率%</span>
              <input
                className="inp"
                inputMode="decimal"
                value={String(prefs.taxRate)}
                onChange={(e) => setPref('taxRate', Number(e.target.value) || 0)}
              />
            </label>
            <label className="sm">
              <span>有效天</span>
              <input
                className="inp"
                inputMode="decimal"
                value={String(prefs.validDays)}
                onChange={(e) => setPref('validDays', Number(e.target.value) || 0)}
              />
            </label>
          </div>

          <div className="quote-tbl">
            <div className="qt-row qt-head">
              <span>物料</span>
              <span>规格</span>
              <span className="n">数量</span>
              <span>单位</span>
              <span className="n">单价</span>
              <span className="n">小计</span>
            </div>
            {rows.map((r, i) => {
              const c = eff(r);
              return (
              <div className={`qt-row${c.filled ? '' : ' pend'}`} key={`${r.key}-${i}`}>
                <span title={r.row.note ?? ''}>{r.row.item}</span>
                <span className="dim" title={r.row.spec}>
                  {r.row.spec}
                </span>
                <span className="n">{r.row.qty}</span>
                <span>{r.row.unit}</span>
                <span className="n">
                  <input
                    className={`inp qt-inp${c.filled ? '' : ' warn'}`}
                    inputMode="decimal"
                    placeholder="待填"
                    value={draft[r.key] ?? (r.unit > 0 ? String(r.unit) : '')}
                    onChange={(e) => setDraft((d) => ({ ...d, [r.key]: e.target.value }))}
                    onBlur={(e) => fillPrice(r.key, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') fillPrice(r.key, (e.target as HTMLInputElement).value);
                    }}
                  />
                </span>
                <span className="n">{c.filled ? money(c.amount) : '—'}</span>
              </div>
              );
            })}
            {rows.length === 0 ? <div className="qt-empty">还没有物料（先排几颗电芯）</div> : null}
          </div>

          <div className="quote-sum">
            <div className="qs-l">
              <input
                className="inp"
                value={prefs.note}
                placeholder="给客户看的备注（可不填）"
                onChange={(e) => setPref('note', e.target.value)}
              />
              <div className="dlg-note">
                单价只存在这台机器上（换工程也还在），不会写进 .packproj.json、不会随分享链接发出去。
              </div>
            </div>
            <div className="qs-r">
              <div>
                <span>材料</span>
                <b>{money(t.material)}</b>
              </div>
              <div>
                <span>损耗</span>
                <b>{money(t.scrap)}</b>
              </div>
              <div>
                <span>工时</span>
                <b>{money(t.labor)}</b>
              </div>
              <div>
                <span>单套成本</span>
                <b>{money(t.cost)}</b>
              </div>
              <div>
                <span>单套报价</span>
                <b>{money(t.unitPrice)}</b>
              </div>
              <div className="big">
                <span>{prefs.qty} 套总价</span>
                <b>{money(t.totalWithTax)}</b>
              </div>
            </div>
          </div>
        </div>
        <div className="modal-foot dlg-foot">
          {t.pending > 0 ? <span className="qt-warn">{t.pending} 行待填价</span> : <span className="qt-ok">价格已齐</span>}
          <span className="spacer" />
          <Button onClick={props.onClose}>关闭</Button>
          <Button kind="primary" onClick={doExport}>
            导出报价单 .html
          </Button>
        </div>
      </div>
    </div>
  );
}
