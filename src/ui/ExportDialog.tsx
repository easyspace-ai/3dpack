import React from 'react';
import type { Viewport } from '../view/Viewport';
import { Button } from './fields';

export type ExportKind =
  | 'kit'
  | 'json'
  | 'link'
  | 'linkro'
  | 'dxf'
  | 'bom'
  | 'quote'
  | 'stl'
  | 'glb'
  | 'step'
  | 'parts'
  | 'report'
  | 'wiring';

/**
 * 导出面板：工程 / 展开图 / BOM / 三角网格 / STEP。
 * STEP 由本项目自己写（面片曲面壳，每个零件一个 PRODUCT），SolidWorks / Fusion 直接能开。
 */
export function ExportDialog(props: {
  onClose: () => void;
  onExport: (kind: ExportKind) => void | Promise<void>;
  onToast: (s: string) => void;
  vp: Viewport | null;
}): React.ReactElement {
  const [busy, setBusy] = React.useState<ExportKind | null>(null);

  const run = async (kind: ExportKind): Promise<void> => {
    if (kind !== 'stl' && kind !== 'glb') {
      setBusy(kind);
      try {
        await props.onExport(kind);
      } finally {
        setBusy(null);
      }
      return;
    }
    if (!props.vp) {
      props.onToast('视口还没准备好');
      return;
    }
    setBusy(kind);
    try {
      const blob = await props.vp.exportMesh(kind);
      if (!blob) {
        props.onToast('当前没有可导出的模型');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `packforge.${kind}`;
      a.click();
      URL.revokeObjectURL(url);
      props.onToast(`已导出 ${kind.toUpperCase()} · ${(blob.size / 1024 / 1024).toFixed(2)} MB`);
      props.onClose();
    } catch (e) {
      props.onToast(`导出失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const items: Array<{ k: ExportKind; title: string; sub: string; rec?: boolean }> = [
    {
      k: 'kit',
      rec: true,
      title: '出车间包 .zip',
      sub: '一次全出：工程报告 + 展开图 DXF + 汇流排纸样 + 分件 STL + BOM + 工程 JSON + 说明，直接发车间',
    },
    { k: 'json', title: '工程文件 .json', sub: '含全部参数，可再导入继续编辑' },
    { k: 'link', title: '分享链接（复制即发）', sub: '整个方案压进网址，微信/飞书发一条，对方打开就是这套方案' },
    { k: 'linkro', title: '只读链接（给客户看）', sub: '对方打开是查看模式：能转能看能导出，改不动你的尺寸和料单' },
    { k: 'dxf', title: '展开图 .dxf', sub: '箱体折弯展开 + 电芯参考线，给钣金/激光' },
    { k: 'bom', title: 'BOM .csv', sub: '电芯 / 汇流排 / 结构件清单' },
    { k: 'quote', title: '报价单 .html', sub: '逐行填单价 → 成本 / 毛利 / 总价，A4 打印即 PDF 发客户' },
    {
      k: 'step',
      title: '装配 .step',
      sub: '每件一个实体的曲面壳，SolidWorks / Fusion / FreeCAD 直接打开量尺寸、做装配（给客户/钣金厂）',
    },
    { k: 'stl', title: '模型 .stl', sub: '电芯 + 箱体三角网格，可进任意 CAD' },
    { k: 'glb', title: '模型 .glb', sub: '带材质颜色，可进 Blender / 网页' },
    { k: 'parts', title: '分件 .zip', sub: '每件一个 STL + 展开图 + BOM + 工程，给钣金/激光/切片' },
    { k: 'wiring', title: '接线示意图 .svg', sub: '俯视一张：编号 + 极性 + 铜排走向 + B+/B−，打印贴工位' },
    { k: 'report', title: '工程报告 .html', sub: 'A4 单页：配置/尺寸/余量/BOM/校验 + 装配图，打印即 PDF' },
  ];

  return (
    <div className="modal-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className="modal-box">
        <div className="modal-head">
          <b>导出</b>
          <span className="modal-sub">当前工程 → 文件</span>
          <span className="spacer" />
          <button type="button" className="numpan-x" onClick={props.onClose}>×</button>
        </div>
        <div className="modal-body">
          <div className="imp-modes">
            {items.map((it) => (
              <button
                key={it.k}
                type="button"
                className={`imp-mode exp-mode${it.rec ? ' rec' : ''}`}
                onClick={() => void run(it.k)}
                disabled={busy !== null}
              >
                <b>{busy === it.k ? '导出中…' : it.title}{it.rec ? <i className="rec-tag">推荐</i> : null}</b>
                <em>{it.sub}</em>
              </button>
            ))}
          </div>
          <div className="dlg-note">
            需要「能进别人的 CAD」的文件选 <b>装配 .step</b>（每个零件一个实体，带中文零件名）；
            只需要看形状、切片或 3D 打印选 STL / GLB。STEP 由本机生成，不上传任何服务器。
          </div>
        </div>
        <div className="modal-foot dlg-foot">
          <span className="spacer" />
          <Button onClick={props.onClose}>关闭</Button>
        </div>
      </div>
    </div>
  );
}
