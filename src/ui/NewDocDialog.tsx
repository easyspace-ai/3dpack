import React from 'react';
import { Button } from './fields';
import { useStore } from '../doc/store';

/**
 * 新建工程：两种起手式。
 * - 空白：0 芯，一个空包 + 默认箱体，自己一颗一颗往里放；
 * - 示例：12 芯 4×3 的现成排布，先看效果再改。
 * 不用 window.confirm —— 它会挡掉事件、也没法承载「两种起手式」。
 */
export function NewDocDialog(props: {
  onClose: () => void;
  onToast: (s: string) => void;
  /** 建好后通知外层：清掉工程库关联、清 hash、重新构图 */
  onCreated?: (kind: 'blank' | 'demo') => void;
}): React.ReactElement {
  const [kind, setKind] = React.useState<'blank' | 'demo'>('blank');
  const [name, setName] = React.useState('未命名项目');
  const cells = useStore((s) => s.doc.packs.reduce((n, p) => n + p.cells.length, 0));

  const create = (): void => {
    const st = useStore.getState();
    if (kind === 'blank') st.loadBlank();
    else st.loadDemo();
    const nm = name.trim();
    if (nm) st.rename(nm);
    props.onToast(kind === 'blank' ? '已新建空白工程：拖一颗电芯进来开始' : '已新建示例工程（12 芯 4×3）');
    props.onCreated?.(kind);
    props.onClose();
  };

  return (
    <div className="modal-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className="modal-box newdoc">
        <div className="modal-head">
          <b>新建工程</b>
          <span className="modal-sub">选一种起手式；当前编辑会被替换</span>
          <span className="spacer" />
          <button type="button" className="numpan-x" onClick={props.onClose}>×</button>
        </div>
        <div className="modal-body">
          <div className="imp-modes">
            <button
              type="button"
              className={`imp-mode exp-mode${kind === 'blank' ? ' rec' : ''}`}
              onClick={() => setKind('blank')}
            >
              <b>空白工程{kind === 'blank' ? <i className="rec-tag">推荐</i> : null}</b>
              <em>0 颗电芯，一个空电池包 + 默认箱体。从型号条拖一颗进来，或按行列生成布局</em>
            </button>
            <button
              type="button"
              className={`imp-mode exp-mode${kind === 'demo' ? ' rec' : ''}`}
              onClick={() => setKind('demo')}
            >
              <b>示例工程</b>
              <em>12 芯 4×3 的现成排布（12S1P · 280Ah），先看整体效果，再改成自己的</em>
            </button>
          </div>
          <label className="newdoc-row">
            <span>工程名</span>
            <input
              className="inp"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') create(); }}
              autoFocus
            />
          </label>
          <div className="dlg-note">
            {cells > 0
              ? `当前工程有 ${cells} 颗电芯，新建会替换掉它（想留着就先去「工程库」存一份）。`
              : '当前是空工程，新建不会丢东西。'}
          </div>
        </div>
        <div className="modal-foot dlg-foot">
          <span className="spacer" />
          <Button kind="ghost" onClick={props.onClose}>取消</Button>
          <Button kind="primary" onClick={create}>创建</Button>
        </div>
      </div>
    </div>
  );
}
