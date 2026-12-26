import React from 'react';
import type { Flat, Vec2 } from '../doc/types';
import { PANEL_LABEL } from '../domain/enclosure';

export function PreviewDialog(props: {
  flats: Flat[];
  title: string;
  onClose: () => void;
  onExportDxf: () => void;
}): React.ReactElement {
  const [tab, setTab] = React.useState(0);
  const flat = props.flats[Math.min(tab, props.flats.length - 1)] ?? props.flats[0]!;
  const ref = React.useRef<HTMLCanvasElement | null>(null);
  const [zoom, setZoom] = React.useState(1);
  const [pan, setPan] = React.useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const drag = React.useRef<{ x: number; y: number } | null>(null);

  React.useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    cv.width = Math.floor(w * dpr);
    cv.height = Math.floor(h * dpr);
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#05080d';
    ctx.fillRect(0, 0, w, h);

    const f = flat;
    const pad = 70;
    const s = Math.min(w / (f.bbox.w + pad * 2), h / (f.bbox.h + pad * 2)) * zoom;
    const ox = w / 2 + pan.x;
    const oy = h / 2 + pan.y;
    const X = (x: number): number => ox + (x - f.bbox.w / 2) * s;
    const Y = (y: number): number => oy - (y - f.bbox.h / 2) * s;

    const drawLoop = (loop: Vec2[], color: string, width: number, dash?: number[]): void => {
      if (loop.length === 0) return;
      ctx.beginPath();
      loop.forEach((p, i) => {
        const px = X(p[0]);
        const py = Y(p[1]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.setLineDash(dash ?? []);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.setLineDash([]);
    };

    // 面板填充
    ctx.fillStyle = 'rgba(47,156,255,0.045)';
    for (const p of f.panels) {
      ctx.fillRect(X(p.x), Y(p.y + p.h), p.w * s, p.h * s);
    }

    for (const loop of f.outline) drawLoop(loop, '#2f9cff', 2);
    for (const b of f.bends) {
      ctx.beginPath();
      ctx.moveTo(X(b.a[0]), Y(b.a[1]));
      ctx.lineTo(X(b.b[0]), Y(b.b[1]));
      ctx.setLineDash([7, 5]);
      ctx.strokeStyle = '#ffb35c';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    for (const loop of f.holes) drawLoop(loop, '#5ad0ff', 1.4);
    // 电芯参考线：灰色虚线，仅核对用，不参与切割
    for (const loop of f.refs ?? []) drawLoop(loop, 'rgba(150,165,180,0.75)', 1, [5, 4]);

    // 面板标签
    ctx.fillStyle = 'rgba(120,170,220,0.55)';
    ctx.font = '11px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    for (const p of f.panels) {
      ctx.fillText(p.label ?? PANEL_LABEL[p.key], X(p.x + p.w / 2), Y(p.y + p.h / 2) + 4);
    }

    // 尺寸标注
    const dimY = f.bbox.h + 46;
    ctx.strokeStyle = '#4b6b8a';
    ctx.fillStyle = '#7fa6c8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(X(0), Y(dimY));
    ctx.lineTo(X(f.bbox.w), Y(dimY));
    ctx.moveTo(X(0), Y(dimY) - 5);
    ctx.lineTo(X(0), Y(dimY) + 5);
    ctx.moveTo(X(f.bbox.w), Y(dimY) - 5);
    ctx.lineTo(X(f.bbox.w), Y(dimY) + 5);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = '12px ui-monospace, Menlo, monospace';
    ctx.fillText(`${f.bbox.w.toFixed(1)} mm`, X(f.bbox.w / 2), Y(dimY) + 18);

    const dimX = f.bbox.w + 46;
    ctx.beginPath();
    ctx.moveTo(X(dimX), Y(0));
    ctx.lineTo(X(dimX), Y(f.bbox.h));
    ctx.moveTo(X(dimX) - 5, Y(0));
    ctx.lineTo(X(dimX) + 5, Y(0));
    ctx.moveTo(X(dimX) - 5, Y(f.bbox.h));
    ctx.lineTo(X(dimX) + 5, Y(f.bbox.h));
    ctx.stroke();
    ctx.save();
    ctx.translate(X(dimX) + 16, Y(f.bbox.h / 2));
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(`${f.bbox.h.toFixed(1)} mm`, 0, 0);
    ctx.restore();
  }, [flat, zoom, pan]);

  return (
    <div className="modal-mask" onMouseDown={props.onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <b>{props.title}</b>
          <span className="modal-sub">展开图 2D 预览 · 滚轮缩放 · 拖动平移</span>
          {props.flats.length > 1 ? (
            <span className="flat-tabs">
              {props.flats.map((f, i) => (
                <button
                  key={f.title}
                  type="button"
                  className={`btn ghost${i === tab ? ' on' : ''}`}
                  onClick={() => { setTab(i); setZoom(1); setPan({ x: 0, y: 0 }); }}
                >
                  {f.title}
                </button>
              ))}
            </span>
          ) : null}
          <div className="modal-actions">
            <button className="btn ghost" onClick={() => setZoom((z) => Math.max(0.3, z / 1.25))}>缩小</button>
            <button className="btn ghost" onClick={() => setZoom((z) => Math.min(6, z * 1.25))}>放大</button>
            <button className="btn ghost" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>复位</button>
            <button className="btn primary" onClick={props.onExportDxf}>导出 DXF</button>
            <button className="btn" onClick={props.onClose}>关闭</button>
          </div>
        </header>
        <canvas
          ref={ref}
          className="flat-canvas"
          onWheel={(e) => {
            e.preventDefault();
            setZoom((z) => Math.max(0.3, Math.min(6, z * (e.deltaY > 0 ? 0.9 : 1.1))));
          }}
          onMouseDown={(e) => {
            drag.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
          }}
          onMouseMove={(e) => {
            if (!drag.current) return;
            setPan({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y });
          }}
          onMouseUp={() => { drag.current = null; }}
          onMouseLeave={() => { drag.current = null; }}
        />
        <footer className="modal-foot">
          外形 {flat.bbox.w.toFixed(1)} × {flat.bbox.h.toFixed(1)} mm　开孔 {flat.holes.length} 处　折弯线{' '}
          {flat.bends.length} 条　（DXF 单位 mm，R12 格式）
          {flat.notes && flat.notes.length > 0 ? <div className="flat-notes">{flat.notes.join('　|　')}</div> : null}
        </footer>
      </div>
    </div>
  );
}
