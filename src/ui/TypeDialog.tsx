import React from 'react';
import type { CellType } from '../doc/types';
import { newId, termSizeOf } from '../domain/layout';
import { useStore } from '../doc/store';
import { rememberType } from '../io/libStore';
import { Button, Num, Row, Sel } from './fields';

const EMPTY: CellType = {
  id: '',
  form: 'prism',
  brand: '自定义',
  model: '新电芯',
  t: 72,
  w: 174,
  h: 207,
  capAh: 280,
  volt: 3.2,
  weight: 5.4,
  termShape: 'square',
  termSize: [30, 20],
  termGap: 80,
  termLayout: 'same-end',
  color: '#2f6fd0',
};

export function TypeDialog(props: { edit?: CellType; onClose: () => void; onToast: (s: string) => void }): React.ReactElement {
  const [t, setT] = React.useState<CellType>(() => ({
    ...(props.edit ?? EMPTY),
    id: props.edit?.id ?? '',
  }));
  const addType = useStore((s) => s.addType);
  const updateType = useStore((s) => s.updateType);
  const setTypeId = useStore((s) => s.setTypeId);
  const patch = (p: Partial<CellType>): void => setT((cur) => ({ ...cur, ...p }));
  const isCyl = t.form === 'cylinder';
  const layout: 'same-end' | 'both-ends' = t.termLayout ?? 'same-end';
  const eff = termSizeOf(t);
  const effNote = isCyl
    ? `极柱 φ${eff.a.toFixed(1)} mm；间距上限 ${(t.w * 0.9).toFixed(0)} mm`
    : `极柱 ${eff.a.toFixed(1)} × ${eff.b.toFixed(1)} mm（受电芯本体尺寸限制）`;
  const onForm = (v: CellType['form']): void => {
    if (v === 'cylinder') {
      // 圆柱只有一个直径，X / Z 取同值，极柱默认改圆形
      patch({ form: v, t: t.w, termShape: 'round', termGap: Math.min(t.termGap || t.w * 0.6, t.w * 0.9) });
    } else patch({ form: v });
  };

  const save = (): void => {
    const type: CellType = { ...t, id: t.id || newId('ct'), builtin: false };
    if (props.edit) updateType(type);
    else addType(type);
    // 同时存进本机库：换工程 / 打开别人的方案也还在
    rememberType(type);
    setTypeId(type.id);
    props.onToast(props.edit ? '型号已更新' : `已新增型号 ${type.model}`);
    props.onClose();
  };

  return (
    <div className="modal-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className="modal-box narrow">
        <div className="modal-head">
          <b>{props.edit ? '编辑电芯型号' : '新建电芯型号'}</b>
          <span className="modal-sub">单位 mm；「宽」= 厚度 X，「长」= 宽度 Z</span>
        </div>
        <div className="modal-body">
          <Row label="品牌"><input className="inp" value={t.brand} onChange={(e) => patch({ brand: e.target.value })} /></Row>
          <Row label="型号"><input className="inp" value={t.model} onChange={(e) => patch({ model: e.target.value })} /></Row>
          <Sel
            label="形态"
            value={t.form}
            options={[
              { value: 'prism', label: '方壳 / 大单体' },
              { value: 'cylinder', label: '圆柱' },
              { value: 'pouch', label: '软包' },
              { value: 'blade', label: '刀片' },
            ]}
            onChange={(v) => onForm(v)}
          />
          {isCyl ? (
            <Num label="直径（X = Z）" value={t.w} unit="mm" onChange={(v) => patch({ w: v, t: v })} />
          ) : (
            <>
              <Num label="宽（厚度 X）" value={t.t} unit="mm" onChange={(v) => patch({ t: v })} />
              <Num label="长（宽度 Z）" value={t.w} unit="mm" onChange={(v) => patch({ w: v })} />
            </>
          )}
          <Num label="高（Y）" value={t.h} unit="mm" onChange={(v) => patch({ h: v })} />
          <Num label="容量" value={t.capAh} unit="Ah" onChange={(v) => patch({ capAh: v })} />
          <Num label="电压" value={t.volt} unit="V" step={0.1} onChange={(v) => patch({ volt: v })} />
          <Num label="重量" value={t.weight} unit="kg" step={0.1} onChange={(v) => patch({ weight: v })} />
          <div className="dlg-sub">极柱</div>
          <Sel
            label="形状"
            value={t.termShape}
            options={[{ value: 'square', label: '方形' }, { value: 'round', label: '圆形' }]}
            onChange={(v) => patch({ termShape: v })}
          />
          {t.termShape === 'square' ? (
            <>
              <Num label="极柱长（X 向）" value={t.termSize[0]} unit="mm" onChange={(v) => patch({ termSize: [v, t.termSize[1]] })} />
              <Num label="极柱宽（Z 向）" value={t.termSize[1]} unit="mm" onChange={(v) => patch({ termSize: [t.termSize[0], v] })} />
            </>
          ) : (
            <Num label="极柱直径" value={t.termSize[0]} unit="mm" onChange={(v) => patch({ termSize: [v, v] })} />
          )}
          <Sel
            label="方向"
            value={layout}
            options={[
              { value: 'same-end', label: '同端并列（两个都在顶面）' },
              { value: 'both-ends', label: '一顶一底（正极在上 / 负极在下）' },
            ]}
            onChange={(v) => patch({ termLayout: v })}
          />
          {layout === 'same-end' ? (
            <Num
              label="极柱间距"
              value={t.termGap}
              unit="mm"
              min={0}
              onChange={(v) => patch({ termGap: v })}
            />
          ) : (
            <Row label="极柱间距">
              <span className="dlg-note">一顶一底，居中相对，无需间距</span>
            </Row>
          )}
          <Row label="实际生效">
            <span className="dlg-note">{effNote}</span>
          </Row>
        </div>
        <div className="modal-foot dlg-foot">
          <span>按规格书填尺寸，创建后自动应用到当前电池组</span>
          <span className="spacer" />
          <Button kind="ghost" onClick={props.onClose}>取消</Button>
          <Button kind="primary" onClick={save}>{props.edit ? '保存修改' : '创建并应用'}</Button>
        </div>
      </div>
    </div>
  );
}
