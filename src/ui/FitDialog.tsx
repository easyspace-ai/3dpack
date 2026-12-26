import React from 'react';
import { Button } from './fields';
import { useStore } from '../doc/store';
import { plansForEnergy, plansInSpace, type FitPlan, type Space3 } from '../domain/fitPlan';
import { typeOf } from '../doc/defaults';

/**
 * 空间反推 / 能量反推：客户给你一个仓，问能装多少；或者说"我要 100 度 51.2V"，问箱子多大。
 * 只算不改，点「套用到当前包」才落进文档。
 */
export function FitDialog(props: {
  onClose: () => void;
  onToast: (s: string) => void;
}): React.ReactElement {
  const doc = useStore((s) => s.doc);
  const pack = doc.packs.find((p) => p.id === doc.activeId) ?? doc.packs[0]!;
  const type = typeOf(doc, pack.typeId);

  const [mode, setMode] = React.useState<'space' | 'energy'>('space');
  const [space, setSpace] = React.useState<Space3>({
    w: Math.round(doc.enclosure.w),
    h: Math.round(doc.enclosure.h),
    d: Math.round(doc.enclosure.d),
  });
  const [volt, setVolt] = React.useState(51.2);
  const [kwh, setKwh] = React.useState(100);
  const [typeId, setTypeId] = React.useState(pack.typeId);
  const [idx, setIdx] = React.useState(0);

  const cur = typeOf(doc, typeId);
  const gap = pack.gap;

  const spacePlans = React.useMemo(
    () => (mode === 'space' ? plansInSpace(space, cur, gap, volt) : []),
    [mode, space, cur, gap, volt],
  );
  const energyPlans = React.useMemo(
    () => (mode === 'energy' ? plansForEnergy(kwh, volt, cur, gap, 3) : []),
    [mode, kwh, volt, cur, gap],
  );

  const list: { plan: FitPlan; space?: Space3 }[] =
    mode === 'space' ? spacePlans.map((p) => ({ plan: p })) : energyPlans;
  const pick = list[Math.min(idx, Math.max(0, list.length - 1))];

  const apply = (): void => {
    if (!pick) return;
    const st = useStore.getState();
    if (typeId !== pack.typeId) st.setTypeId(typeId);
    st.arrangeTo(pick.plan.series, pick.plan.parallel);
    const s: Space3 = pick.space ?? space;
    if (s.w > 0 && s.h > 0 && s.d > 0) st.setEnc({ w: Math.round(s.w), h: Math.round(s.h), d: Math.round(s.d) });
    props.onToast(
      `已套用 ${pick.plan.series}S${pick.plan.parallel}P（${pick.plan.count} 芯 · ${pick.plan.energyKwh} kWh）`,
    );
    props.onClose();
  };

  return (
    <div className="modal-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className="modal-box fit-box">
        <div className="modal-head">
          <b>反推布局</b>
          <span className="modal-sub">给仓算芯 / 给度数算箱</span>
          <span className="spacer" />
          <button type="button" className="numpan-x" onClick={props.onClose}>×</button>
        </div>
        <div className="modal-body">
          <div className="fit-modes">
            <button
              type="button"
              className={mode === 'space' ? 'on' : ''}
              onClick={() => { setMode('space'); setIdx(0); }}
            >有仓，算能装多少</button>
            <button
              type="button"
              className={mode === 'energy' ? 'on' : ''}
              onClick={() => { setMode('energy'); setIdx(0); }}
            >要多少电，算箱子多大</button>
          </div>

          {mode === 'space' ? (
            <div className="fit-row sel">
              <label><span>电芯型号</span>
                <select className="inp" value={typeId} onChange={(e) => { setTypeId(e.target.value); setIdx(0); }}>
                  {doc.library.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.brand} {t.model} · {t.capAh}Ah {t.volt}V · {t.t}×{t.w}×{t.h}mm
                    </option>
                  ))}
                </select>
              </label>
              <label><span>目标电压（V，0 = 不指定）</span>
                <input className="inp" inputMode="decimal" value={volt}
                  onChange={(e) => { setVolt(Number(e.target.value) || 0); setIdx(0); }} />
              </label>
            </div>
          ) : (
            <label className="fit-row">
              <span>电芯型号</span>
              <select className="inp" value={typeId} onChange={(e) => { setTypeId(e.target.value); setIdx(0); }}>
                {doc.library.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.brand} {t.model} · {t.capAh}Ah {t.volt}V · {t.t}×{t.w}×{t.h}mm
                  </option>
                ))}
              </select>
            </label>
          )}

          {mode === 'space' ? (
            <div className="fit-row three">
              <label><span>内腔宽 W（mm）</span>
                <input className="inp" inputMode="decimal" value={space.w}
                  onChange={(e) => { setSpace({ ...space, w: Number(e.target.value) || 0 }); setIdx(0); }} />
              </label>
              <label><span>内腔高 H（mm）</span>
                <input className="inp" inputMode="decimal" value={space.h}
                  onChange={(e) => { setSpace({ ...space, h: Number(e.target.value) || 0 }); setIdx(0); }} />
              </label>
              <label><span>内腔深 D（mm）</span>
                <input className="inp" inputMode="decimal" value={space.d}
                  onChange={(e) => { setSpace({ ...space, d: Number(e.target.value) || 0 }); setIdx(0); }} />
              </label>
            </div>
          ) : (
            <div className="fit-row two">
              <label><span>目标电量（kWh）</span>
                <input className="inp" inputMode="decimal" value={kwh}
                  onChange={(e) => { setKwh(Number(e.target.value) || 0); setIdx(0); }} />
              </label>
              <label><span>目标电压（V）</span>
                <input className="inp" inputMode="decimal" value={volt}
                  onChange={(e) => { setVolt(Number(e.target.value) || 0); setIdx(0); }} />
              </label>
            </div>
          )}

          {list.length === 0 ? (
            <div className="qt-empty">
              {mode === 'space'
                ? `这个仓一颗 ${type.model} 都放不进去：电芯 ${type.t}×${type.w}×${type.h} mm，间隙 ${gap} mm`
                : '先填目标和电压'}
            </div>
          ) : (
            <>
              <div className="fit-list">
                {list.map((it, i) => (
                  <button
                    type="button"
                    key={i}
                    className={`fit-card${i === Math.min(idx, list.length - 1) ? ' on' : ''}`}
                    onClick={() => setIdx(i)}
                  >
                    <b>{it.plan.layers} 层 · {it.plan.cols}×{it.plan.rows}</b>
                    <em>
                      {it.plan.series}S{it.plan.parallel}P · {it.plan.count} 芯 · {it.plan.voltage}V ·{' '}
                      {it.plan.capacityAh}Ah · {it.plan.energyKwh} kWh
                    </em>
                    <i>
                      占用 {it.plan.usedW}×{it.plan.usedH}×{it.plan.usedD} mm
                      {it.space ? `（推荐内腔）` : ` · 空间利用率 ${(it.plan.fill * 100).toFixed(0)}%`}
                    </i>
                  </button>
                ))}
              </div>

              {pick ? (
                <div className="fit-sum">
                  <div><span>电芯总数</span><b>{pick.plan.count} 颗（最多可塞 {pick.plan.total}）</b></div>
                  <div><span>串并</span><b>{pick.plan.series}S{pick.plan.parallel}P</b></div>
                  <div><span>电压 / 容量</span><b>{pick.plan.voltage} V / {pick.plan.capacityAh} Ah</b></div>
                  <div><span>电量</span><b>{pick.plan.energyKwh} kWh</b></div>
                  <div><span>阵列占用</span><b>{pick.plan.usedW} × {pick.plan.usedH} × {pick.plan.usedD} mm</b></div>
                  <div className={pick.plan.guessed ? 'qt-warn' : ''}>{pick.plan.note}</div>
                </div>
              ) : null}
            </>
          )}
        </div>
        <div className="modal-foot dlg-foot">
          <span className="dlg-note in-foot">
            套用会改当前包的型号 / 串并 / 内腔尺寸，可用 Ctrl+Z 撤回
          </span>
          <span className="spacer" />
          <Button kind="ghost" onClick={props.onClose}>关闭</Button>
          <Button kind="primary" onClick={apply} disabled={!pick}>套用到当前包</Button>
        </div>
      </div>
    </div>
  );
}
