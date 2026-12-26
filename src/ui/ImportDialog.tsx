import React from 'react';
import type * as THREE from 'three';
import { analyzeMeshes, type StepReport } from '../io/stepAnalyze';
import { isMeshFile, meshesToObject, parseMeshFile } from '../io/meshIO';
import type { RawMesh } from '../io/meshTypes';
import { createPack } from '../doc/defaults';
import { newId } from '../domain/layout';
import { useStore } from '../doc/store';
import { Button } from './fields';

type Phase = 'pick' | 'parsing' | 'ready' | 'error';

export interface ImportResult {
  name: string;
  size: [number, number, number];
}

/**
 * 导入向导：
 *  选文件 → （STEP 走 Worker 解析，界面不卡）→ 测量报告 → 选落地方式 → 导入
 */
export function ImportDialog(props: {
  onClose: () => void;
  onObject: (obj: THREE.Object3D, name: string) => ImportResult | null;
  onOpenProject: (file: File) => void;
  onToast: (s: string) => void;
  onApplied: () => void;
}): React.ReactElement {
  const commit = useStore((s) => s.commit);
  const [phase, setPhase] = React.useState<Phase>('pick');
  const [fileName, setFileName] = React.useState('');
  const [stage, setStage] = React.useState('');
  const [elapsed, setElapsed] = React.useState(0);
  const [err, setErr] = React.useState('');
  const [report, setReport] = React.useState<StepReport | null>(null);
  const [meshes, setMeshes] = React.useState<RawMesh[] | null>(null);
  const [mode, setMode] = React.useState<'box' | 'ref' | 'cells'>('box');
  const [clearCells, setClearCells] = React.useState(true);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = React.useState(false);

  const run = async (file: File): Promise<void> => {
    if (file.name.toLowerCase().endsWith('.json')) {
      props.onOpenProject(file);
      props.onClose();
      return;
    }
    if (!isMeshFile(file.name)) {
      setPhase('error');
      setErr('只支持 STEP / STP / STL / GLB / GLTF / OBJ，或工程 .json');
      return;
    }
    setFileName(file.name);
    setPhase('parsing');
    setErr('');
    setStage('读取文件');
    setElapsed(0);
    try {
      const parsed = await parseMeshFile(file, (s, sec) => {
        setStage(s === 'parsing' ? 'B-rep 拓扑解析' : s);
        if (sec) setElapsed(sec);
      });
      const rep = analyzeMeshes(parsed.meshes);
      setMeshes(parsed.meshes);
      setReport(rep);
      setMode(rep.cells ? 'cells' : 'box');
      setPhase('ready');
    } catch (e) {
      setPhase('error');
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const apply = (): void => {
    if (!report || !meshes) return;
    // CAD 里长边常沿 X，我们约定 X=厚度、Z=宽：长边在 X 时整体绕 Y 转 90°
    const swap = report.bbox.size[0] > report.bbox.size[2] * 1.05;
    const obj = meshesToObject(meshes);
    if (swap) obj.rotation.y = Math.PI / 2;
    const info = props.onObject(obj, fileName);
    const size = info?.size ?? report.bbox.size;
    const bx = swap ? { w: report.box.d, h: report.box.h, d: report.box.w } : report.box;
    if (mode === 'box') {
      commit((d) => {
        d.enclosure.w = Math.round(bx.w);
        d.enclosure.h = Math.round(bx.h);
        d.enclosure.d = Math.round(bx.d);
        d.enclosure.shell.enabled = true;
        if (clearCells) {
          for (const pk of d.packs) pk.cells = [];
        }
      }, `已按导入模型外廓建箱：${Math.round(bx.w)}×${Math.round(bx.h)}×${Math.round(bx.d)}`);
      props.onToast(
        `导入成功：${fileName} · 外廓 ${size.map((v) => v.toFixed(0)).join('×')} mm，内腔已设为 ${Math.round(bx.w)}×${Math.round(bx.h)}×${Math.round(bx.d)}${clearCells ? '（电芯已清空，可用「生成布局」重排）' : ''}`,
      );
    } else if (mode === 'cells' && report.cells) {
      const g = report.cells;
      commit((d) => {
        const id = newId('ct');
        const dia = g.d ?? g.t;
        d.library.push({
          id,
          form: g.shape === 'cyl' ? 'cylinder' : 'prism',
          brand: '导入',
          model: `${Math.round(dia)}×${Math.round(g.h)}`,
          t: Math.round(g.t * 10) / 10,
          w: Math.round(g.w * 10) / 10,
          h: Math.round(g.h * 10) / 10,
          capAh: 0,
          volt: 2.7,
          weight: 0,
          termShape: 'round',
          termSize: [Math.max(4, Math.round(dia * 0.35)), 0],
          termGap: 0,
          termLayout: 'same-end',
          color: '#7fb2e6',
        });
        const type = d.library[d.library.length - 1]!;
        const pitchX = g.pitch[0] || g.t + 3;
        const pitchZ = g.pitch[2] || g.w + 3;
        const pack = createPack(type, {
          cols: Math.max(1, g.cols),
          rows: Math.max(1, g.rows),
          gap: Math.max(0, Math.round(Math.min(pitchX - g.t, pitchZ - g.w))),
          name: '导入模组',
        });
        d.packs.push(pack);
        d.activeId = pack.id;
      }, `已按识别尺寸生成 ${g.cols}×${g.rows} 电芯阵列`);
      props.onToast(`导入成功：识别 ${g.count} 颗单体，已生成 ${g.cols}×${g.rows} 阵列`);
    } else {
      props.onToast(`导入成功：${fileName} 已作为参考模型叠加`);
    }
    props.onApplied();
    props.onClose();
  };

  const box = report ? report.box : null;
  const topClusters = report ? report.clusters.slice(0, 4) : [];

  return (
    <div className="modal-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className="modal-box">
        <div className="modal-head">
          <b>导入模型</b>
          <span className="modal-sub">STEP / STP / STL / GLB / OBJ，或工程 .json</span>
          <span className="spacer" />
          <button type="button" className="numpan-x" onClick={props.onClose}>×</button>
        </div>
        <div className="modal-body">
          {phase === 'pick' || phase === 'error' ? (
            <>
              <div
                className={dragOver ? 'drop-zone over' : 'drop-zone'}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void run(f);
                }}
                onClick={() => inputRef.current?.click()}
              >
                <b>拖入文件</b>
                <span>或点这里选择（STEP 大文件约需 1 分钟，界面不会卡）</span>
              </div>
              {phase === 'error' ? <div className="imp-err">{err}</div> : null}
            </>
          ) : null}

          {phase === 'parsing' ? (
            <div className="imp-parse">
              <div className="imp-file">{fileName}</div>
              <div className="imp-bar"><i /></div>
              <div className="imp-stage">
                {stage} · 已用 {elapsed.toFixed(0)}s
              </div>
              <div className="dlg-note">STEP 走独立线程解析，可以继续拖动画布；解析完成后这里会出测量报告。</div>
            </div>
          ) : null}

          {phase === 'ready' && report ? (
            <>
              <div className="imp-file">{fileName}</div>
              <div className="imp-grid">
                <div><span>零件</span><b>{report.meshCount}</b></div>
                <div><span>三角面</span><b>{report.triCount >= 1000 ? `${(report.triCount / 1000).toFixed(0)}k` : report.triCount}</b></div>
                <div><span>外廓</span><b>{report.bbox.size.map((v) => v.toFixed(0)).join('×')} mm</b></div>
                <div><span>电芯</span><b>{report.cells ? `${report.cells.count} 颗` : '未识别'}</b></div>
              </div>

              <div className="dlg-sub">主要同尺寸零件</div>
              <div className="imp-cluster">
                {topClusters.map((c) => (
                  <span key={c.size.join('x')}>
                    {c.count} × {c.size.map((v) => v.toFixed(1)).join('×')}
                  </span>
                ))}
              </div>

              <div className="dlg-sub">落地方式</div>
              <div className="imp-modes">
                <button
                  type="button"
                  className={mode === 'box' ? 'imp-mode on' : 'imp-mode'}
                  onClick={() => setMode('box')}
                >
                  <b>按外廓生成箱体</b>
                  <em>{box ? `内腔 ${box.w.toFixed(0)}×${box.h.toFixed(0)}×${box.d.toFixed(0)}` : ''}</em>
                </button>
                <button
                  type="button"
                  className={mode === 'ref' ? 'imp-mode on' : 'imp-mode'}
                  onClick={() => setMode('ref')}
                >
                  <b>仅叠加参考模型</b>
                  <em>不改现有设计</em>
                </button>
                <button
                  type="button"
                  className={mode === 'cells' ? 'imp-mode on' : 'imp-mode'}
                  onClick={() => report.cells && setMode('cells')}
                  disabled={!report.cells}
                >
                  <b>生成电芯阵列</b>
                  <em>
                    {report.cells
                      ? `${report.cells.shape === 'cyl' ? '圆柱' : '方形'} · ${report.cells.cols}×${report.cells.rows}`
                      : '未识别到单体'}
                  </em>
                </button>
              </div>
              {mode === 'box' ? (
                <label className="imp-check">
                  <input type="checkbox" checked={clearCells} onChange={(e) => setClearCells(e.target.checked)} />
                  同时清空现有电芯（按新模组从空箱开始）
                </label>
              ) : null}
              <div className="dlg-note">
                {report.cells
                  ? `识别到 ${report.cells.count} 颗同尺寸单体，截面 ${(report.cells.d ?? report.cells.t).toFixed(1)} mm、轴向 ${report.cells.h.toFixed(1)} mm，节距 ${report.cells.pitch.map((v) => v.toFixed(1)).join('/')}。`
                  : '这个文件里没有成阵列的同尺寸单体（更像是结构件/钣金套料），所以最高只能按外廓建箱。'}
              </div>
            </>
          ) : null}
        </div>
        <div className="modal-foot dlg-foot">
          <span className="dlg-note">导入后模型以半透明参考件显示，可用顶栏「参考件」调比例或移除</span>
          <span className="spacer" />
          <Button onClick={props.onClose}>取消</Button>
          <Button kind="primary" onClick={apply}>{phase === 'ready' ? '导入' : '等待解析'}</Button>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".step,.stp,.stl,.glb,.gltf,.obj,.json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void run(f);
          }}
        />
      </div>
    </div>
  );
}
