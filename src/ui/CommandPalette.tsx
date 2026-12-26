import React from 'react';
import { matchCommands, moveIndex, type Cmd } from './commands';

/**
 * 命令面板（Ctrl/⌘ + K）：打字找动作，↑↓ 选，回车执行，Esc 退出。
 * 只渲染清单本身，动作由 App 组装（面板不碰 store，避免两处状态）。
 */
export function CommandPalette(props: {
  cmds: Cmd[];
  onClose: () => void;
}): React.ReactElement {
  const [q, setQ] = React.useState('');
  const [idx, setIdx] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const list = React.useMemo(() => matchCommands(props.cmds, q), [props.cmds, q]);

  React.useEffect(() => {
    inputRef.current?.focus();
  }, []);

  React.useEffect(() => {
    setIdx(0);
  }, [q]);

  const run = (c: Cmd | undefined): void => {
    if (!c) return;
    props.onClose();
    // 让面板先卸载，再执行动作（避免动作里 setState 与卸载冲突）
    setTimeout(() => c.run(), 0);
  };

  const onKeyDown = (ev: React.KeyboardEvent): void => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      props.onClose();
      return;
    }
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      setIdx((i) => moveIndex(i, 1, list.length));
      return;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      setIdx((i) => moveIndex(i, -1, list.length));
      return;
    }
    if (ev.key === 'Enter') {
      ev.preventDefault();
      run(list[idx]);
    }
  };

  return (
    <div
      className="modal-mask cmd-mask"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className="cmd-box">
        <input
          ref={inputRef}
          className="cmd-in"
          value={q}
          placeholder="输入动作，例如「贴合」「体检」「导出」「顶视图」…"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="cmd-list">
          {list.length === 0 ? (
            <div className="cmd-empty">没有匹配的动作。试试「视图」「导出」「贴合」「接线」。</div>
          ) : (
            list.map((c, i) => (
              <button
                type="button"
                key={c.id}
                className={`cmd-row${i === idx ? ' on' : ''}`}
                onMouseEnter={() => setIdx(i)}
                onClick={() => run(c)}
              >
                <span className="cmd-g">{c.group}</span>
                <span className="cmd-t">{c.title}</span>
                <span className="cmd-k">{c.keys ?? ''}</span>
              </button>
            ))
          )}
        </div>
        <div className="cmd-foot">
          <span>↑↓ 选择</span>
          <span>Enter 执行</span>
          <span>Esc 关闭</span>
          <span className="spacer" />
          <span>{list.length} 个动作</span>
        </div>
      </div>
    </div>
  );
}
