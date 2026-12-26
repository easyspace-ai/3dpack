import React from 'react';
import { useStore } from '../doc/store';
import { Slide, Toggle } from './fields';

/**
 * 「电芯序号」浮卡：编号显隐、字号、抬升、按序号定位。
 * 收起后只留一个小方块，不挡画布。
 */
export function NumPanel(props: {
  onLocate: (no: number) => void;
  count: number;
}): React.ReactElement {
  const view = useStore((s) => s.doc.view);
  const setView = useStore((s) => s.setView);
  const [open, setOpen] = React.useState(false);
  const [no, setNo] = React.useState('');

  const goto = (): void => {
    const n = Number(no);
    if (Number.isFinite(n) && n > 0) props.onLocate(n);
  };

  if (!open) {
    return (
      <button type="button" className="numpan-mini" title="电芯序号" onClick={() => setOpen(true)}>
        ①②
      </button>
    );
  }

  return (
    <div className="numpan">
      <div className="numpan-head">
        <span className="numpan-dot" />
        <b>电芯序号</b>
        <span className="numpan-tg">
          <Toggle label="" checked={view.showNumbers} onChange={(v) => setView({ showNumbers: v })} />
        </span>
        <button type="button" className="numpan-x" title="收起" onClick={() => setOpen(false)}>×</button>
      </div>
      {view.showNumbers ? (
        <div className="numpan-body">
          <Slide
            label="字号"
            value={view.numScale ?? 1}
            min={0.4}
            max={2}
            step={0.05}
            fmt={(v) => `${v.toFixed(2)}×`}
            onChange={(v) => setView({ numScale: v })}
          />
          <Slide
            label="抬升"
            value={view.numLift ?? 0}
            min={0}
            max={120}
            step={1}
            fmt={(v) => `${v} mm`}
            onChange={(v) => setView({ numLift: v })}
          />
          <div className="numpan-locate">
            <span>定位</span>
            <input
              className="numpan-inp"
              value={no}
              placeholder="序号"
              inputMode="numeric"
              onChange={(e) => setNo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') goto();
              }}
            />
            <button type="button" className="numpan-go" onClick={goto}>跳转</button>
          </div>
          <div className="numpan-foot">{props.count} 节 · 输入序号定位并选中</div>
        </div>
      ) : (
        <div className="numpan-foot">编号已隐藏</div>
      )}
    </div>
  );
}
