import React from 'react';

/** 当前激活的分页（参数 / 设计 / 显示 / 数据），Section 按 tab 归属自动显隐 */
export const TabCtx = React.createContext<string>('param');

export function Section(props: {
  title: string;
  children: React.ReactNode;
  open?: boolean;
  hint?: string;
  tab?: string;
}): React.ReactElement | null {
  const active = React.useContext(TabCtx);
  const [open, setOpen] = React.useState(props.open ?? true);
  if (props.tab && props.tab !== active) return null;
  return (
    <section className={`sec${open ? ' open' : ''}`}>
      <button className="sec-head" onClick={() => setOpen((v) => !v)} type="button">
        <span className="caret">{open ? '▾' : '▸'}</span>
        <span className="sec-title">{props.title}</span>
        {props.hint ? <span className="sec-hint">{props.hint}</span> : null}
      </button>
      {open ? <div className="sec-body">{props.children}</div> : null}
    </section>
  );
}

export function Row(props: { label: string; children: React.ReactNode; unit?: string }): React.ReactElement {
  return (
    <label className="row">
      <span className="row-label">{props.label}</span>
      <span className="row-ctrl">
        {props.children}
        {props.unit ? <em className="unit">{props.unit}</em> : null}
      </span>
    </label>
  );
}

export function Num(props: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}): React.ReactElement {
  const [txt, setTxt] = React.useState(String(props.value));
  React.useEffect(() => setTxt(String(props.value)), [props.value]);
  const commit = (s: string): void => {
    const v = Number(s);
    if (Number.isFinite(v)) props.onChange(clamp(v, props.min, props.max));
    else setTxt(String(props.value));
  };
  return (
    <Row label={props.label} unit={props.unit}>
      <input
        className="inp"
        value={txt}
        inputMode="decimal"
        onChange={(e) => setTxt(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const d = (props.step ?? 1) * (e.key === 'ArrowUp' ? 1 : -1);
            const nv = clamp((Number(txt) || 0) + d, props.min, props.max);
            setTxt(String(nv));
            props.onChange(nv);
          }
        }}
      />
    </Row>
  );
}

export function Sel<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}): React.ReactElement {
  return (
    <Row label={props.label}>
      <select className="inp sel" value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Row>
  );
}

export function Toggle(props: { label: string; checked: boolean; onChange: (v: boolean) => void }): React.ReactElement {
  return (
    <label className="row toggle">
      <span className="row-label">{props.label}</span>
      <span className="row-ctrl">
        <button
          type="button"
          className={`switch${props.checked ? ' on' : ''}`}
          onClick={() => props.onChange(!props.checked)}
          aria-pressed={props.checked}
        >
          <i />
        </button>
      </span>
    </label>
  );
}

export function Slide(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  fmt?: (v: number) => string;
}): React.ReactElement {
  return (
    <div className="slide">
      <div className="slide-head">
        <span>{props.label}</span>
        <b>{props.fmt ? props.fmt(props.value) : props.value}</b>
      </div>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 0.01}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </div>
  );
}

export function Button(props: {
  children: React.ReactNode;
  onClick: () => void;
  kind?: 'primary' | 'ghost';
  title?: string;
  disabled?: boolean;
}): React.ReactElement {
  return (
    <button
      type="button"
      title={props.title}
      disabled={props.disabled}
      className={`btn ${props.kind ?? ''}`}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

export function clamp(v: number, min?: number, max?: number): number {
  let x = v;
  if (min !== undefined) x = Math.max(min, x);
  if (max !== undefined) x = Math.min(max, x);
  return x;
}
