import React from 'react';
import type { Derived } from '../doc/derive';
import type { Doc } from '../doc/types';
import { buildInspection, inspectSummary, type InspectItem } from '../domain/inspect';
import { useStore } from '../doc/store';
import { Button } from './fields';

const LEVEL_LABEL: Record<InspectItem['level'], string> = {
  error: '需处理',
  warn: '建议看',
  ok: '通过',
};

/**
 * 体检中心：一张清单看完全部判断点，能自动修的直接点。
 * 不做假数据——一条电芯都没有时只有「还没有电芯」一条，其余项自动不出现。
 */
export function InspectDialog(props: {
  doc: Doc;
  der: Derived;
  onClose: () => void;
  onToast: (s: string) => void;
}): React.ReactElement {
  const st = useStore();
  const items = React.useMemo(() => buildInspection(props.der, props.doc), [props.der, props.doc]);
  const sum = inspectSummary(items);
  const [onlyBad, setOnlyBad] = React.useState(false);
  const shown = onlyBad ? items.filter((i) => i.level !== 'ok') : items;

  // 按分组渲染，保持「先装配、后结构/电气/走线/出图」的现场顺序
  const groups: { name: string; rows: InspectItem[] }[] = [];
  for (const it of shown) {
    const g = groups.find((x) => x.name === it.group);
    if (g) g.rows.push(it);
    else groups.push({ name: it.group, rows: [it] });
  }

  const runFix = (fix: InspectItem['fix']): void => {
    if (fix === 'autofit') {
      st.autoFit();
      props.onToast('已按当前电芯包贴合箱体');
    } else if (fix === 'balance') {
      st.setBalance({ enabled: true });
      props.onToast('已开启电压采样线');
    } else if (fix === 'cable') {
      st.commit((d) => {
        const p = d.packs.find((q) => q.id === d.activeId) ?? d.packs[0]!;
        p.cable.enabled = true;
      }, '开启内部线缆');
      props.onToast('已开启总正/总负引线');
    }
  };

  return (
    <div className="modal-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className="modal-box insp-box">
        <div className="modal-head">
          <b>体检</b>
          <span className="modal-sub">
            {sum.errors > 0 ? (
              <span className="insp-count bad">{sum.errors} 项需处理</span>
            ) : sum.warns > 0 ? (
              <span className="insp-count warn">{sum.warns} 项建议看</span>
            ) : (
              <span className="insp-count good">全部通过</span>
            )}
            <span className="insp-sub">· {sum.oks} 项正常</span>
          </span>
          <span className="spacer" />
          <button type="button" className="numpan-x" onClick={props.onClose}>×</button>
        </div>

        <div className="insp-bar">
          <label className="insp-toggle">
            <input type="checkbox" checked={onlyBad} onChange={(e) => setOnlyBad(e.target.checked)} />
            <span>只看问题项</span>
          </label>
          <span className="spacer" />
          <span className="insp-hint">当前工程的实时判断，改完自动刷新</span>
        </div>

        <div className="modal-body insp-body">
          {groups.map((g) => (
            <div className="insp-group" key={g.name}>
              <div className="insp-gname">{g.name}</div>
              {g.rows.map((it) => (
                <div className={`insp-row ${it.level}`} key={it.id}>
                  <span className="insp-dot" />
                  <div className="insp-txt">
                    <b>{it.title}</b>
                    <em>{it.detail}</em>
                  </div>
                  <span className="insp-lv">{LEVEL_LABEL[it.level]}</span>
                  {it.fix ? (
                    <button type="button" className="insp-fix" onClick={() => runFix(it.fix)}>
                      {it.fix === 'autofit' ? '贴合' : it.fix === 'balance' ? '开启采样线' : '接引线'}
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ))}
          {shown.length === 0 ? (
            <div className="insp-empty">没有需要处理的问题。取消勾选「只看问题项」可看全部检查结果。</div>
          ) : null}
        </div>

        <div className="modal-foot dlg-foot">
          <span className="insp-foot">
            体检不阻断操作；标「需处理」的项会影响出图或安全，建议先修再导出车间包。
          </span>
          <Button onClick={props.onClose}>关闭</Button>
        </div>
      </div>
    </div>
  );
}
