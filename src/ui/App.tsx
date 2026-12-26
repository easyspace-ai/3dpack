import React from 'react';
import { useStore } from '../doc/store';
import { useDerived, derive } from '../doc/derive';
import { Viewport, type GizmoDir } from '../view/Viewport';
import { CellPicker } from './CellPicker';
import { RightPanel } from './RightPanel';
import { PreviewDialog } from './PreviewDialog';
import { TypeDialog } from './TypeDialog';
import { flatsToDxf } from '../io/dxf';
import { download, fromProject, toProject } from '../io/project';

const SHORTCUTS = '拖绿/蓝/红箭头阵列复制 · 拖琥珀角点拉伸行列 · 拖电芯移动 · 滚轮缩放 · 右键平移 · Del 删除 · Ctrl+Z 撤销 · W 接线模式';

const DOC_KEY = 'packforge.doc.v3';

export function App(): React.ReactElement {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const vpRef = React.useRef<Viewport | null>(null);
  const [wallBox, setWallBox] = React.useState(false);
  const [dims, setDims] = React.useState(true);
  const fileRef = React.useRef<HTMLInputElement | null>(null);
  const refFileRef = React.useRef<HTMLInputElement | null>(null);
  const [refInfo, setRefInfo] = React.useState<{ name: string; scale: number; size: [number, number, number] } | null>(null);
  const doc = useStore((s) => s.doc);
  const der = useDerived();
  const selection = useStore((s) => s.selected);
  const hint = useStore((s) => s.hint);
  const mode = useStore((s) => s.mode);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const deleteSelected = useStore((s) => s.deleteSelected);
  const past = useStore((s) => s.past.length);
  const future = useStore((s) => s.future.length);
  const [preview, setPreview] = React.useState(false);
  const [compact, setCompact] = React.useState(() => window.innerWidth < 1180);
  const [showPanel, setShowPanel] = React.useState(() => window.innerWidth >= 1180);
  const fitted = React.useRef(false);
  const [typeDlg, setTypeDlg] = React.useState(false);
  const [immersive, setImmersive] = React.useState(false);
  const [toast, setToast] = React.useState('');
  const dragType = React.useRef<string | null>(null);
  const lastHint = React.useRef('');

  const say = React.useCallback((s: string) => {
    setToast(s);
    window.setTimeout(() => setToast((cur) => (cur === s ? '' : cur)), 2400);
  }, []);

  // 视口初始化
  React.useEffect(() => {
    if (!hostRef.current) return;
    const vp = new Viewport(hostRef.current, {
      onSelect: (ids) => useStore.getState().select(ids),
      onMove: (ids, delta) => {
        useStore.getState().commit((d) => {
          const set2 = new Set(ids);
          for (const p of d.packs) {
            for (const c of p.cells) {
              if (!set2.has(c.id)) continue;
              c.pos[0] += delta[0];
              c.pos[1] += delta[1];
              c.pos[2] += delta[2];
            }
          }
        }, '移动电芯');
      },
      onArray: (dir: GizmoDir, n) => {
        const st = useStore.getState();
        if (dir === 'y+') {
          st.arrayUp(n);
          // 叠层会让内高剧变，重新构图一次
          setTimeout(() => vpRef.current?.fitView(), 80);
        } else {
          st.duplicateAlong(dir[0] as 'x' | 'z', n, dir[1] === '-' ? -1 : 1);
        }
      },
      onArrayGrid: (cols, rows) => useStore.getState().resizeGrid(cols, rows),
      onBmsDrag: (phase, patch) => {
        if (phase !== 'commit' || !patch) return;
        // 手拖过就退出自动贴壁，记住这次选的壁与偏移
        useStore.getState().setBms({ auto: false, panel: patch.panel, uv: patch.uv }, '拖动保护板');
      },
      onHint: (s) => {
        if (lastHint.current === s) return;
        lastHint.current = s;
        useStore.getState().setHint(s);
      },
      onPickPole: (ref) => {
        const st = useStore.getState();
        if (!st.wireFrom) {
          st.setWireFrom(ref);
          st.setHint('已选一个端子，再点另一颗电芯的端子完成连接（点空白处的铜排可删除）');
          return;
        }
        if (st.wireFrom.cellId === ref.cellId) {
          st.setWireFrom(null);
          st.setHint('已取消接线');
          return;
        }
        st.addManualEdge(st.wireFrom, ref);
        st.setWireFrom(null);
        st.setHint('已手动建立一条连接');
      },
      onWallDrag: (phase, patch) => {
        const st = useStore.getState();
        if (phase === 'begin') st.beginEncDrag();
        else if (phase === 'preview') st.previewEnc(patch ?? {});
        else st.endEncDrag(patch ?? {});
      },
      onDeleteBar: (barId) => {
        useStore.getState().removeBar(barId);
        useStore.getState().setHint('已删除该连接片（可在面板恢复全部走线）');
      },
    });
    vpRef.current = vp;
    const st = useStore.getState();
    vp.setDoc(st.doc, derive(st.doc));
    vp.setSelection(st.selected);
    window.setTimeout(() => vp.fitView(), 60);
    fitted.current = true;
    vp.setWireMode(st.mode === 'wire');
    lastHint.current = st.hint;

    try {
      const saved = localStorage.getItem(DOC_KEY);
      if (saved) {
        const loaded = fromProject(saved);
        useStore.setState({ doc: loaded, rev: st.rev + 1 });
        say('已恢复上次编辑');
      }
    } catch {
      /* 忽略损坏的本地缓存 */
    }

    const unsub = useStore.subscribe((s, prev) => {
      const v = vpRef.current;
      if (!v) return;
      if (s.doc !== prev.doc) {
        v.setDoc(s.doc, derive(s.doc));
        v.setExplode(s.doc.view.explode);
        if (s.doc.packs.length !== prev.doc.packs.length) v.fitView();
      }
      if (s.selected !== prev.selected) v.setSelection(s.selected);
      if (s.mode !== prev.mode) v.setWireMode(s.mode === 'wire');
      if (s.wireFrom !== prev.wireFrom) v.setWireFrom(s.wireFrom);
    });

    const ro = new ResizeObserver(() => {
      vp.resize();
      if (!fitted.current) {
        vp.fitView();
        fitted.current = true;
      }
    });
    ro.observe(hostRef.current);

    const onResize = (): void => {
      const isCompact = window.innerWidth < 1180;
      setCompact(isCompact);
      if (!isCompact) setShowPanel(true);
    };
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('resize', onResize);
      ro.disconnect();
      unsub();
      vp.dispose();
      vpRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 自动保存
  React.useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        localStorage.setItem(DOC_KEY, toProject(doc));
      } catch {
        /* 配额溢出忽略 */
      }
    }, 600);
    return () => window.clearTimeout(id);
  }, [doc]);

  // 快捷键
  React.useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      const el = ev.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && ev.key.toLowerCase() === 'y') {
        ev.preventDefault();
        redo();
        return;
      }
      if (ev.key === 'Delete' || ev.key === 'Backspace') {
        ev.preventDefault();
        deleteSelected();
        return;
      }
      if (ev.key === 'Escape') {
        const st = useStore.getState();
        st.setMode('select');
        st.setWireFrom(null);
        setPreview(false);
        return;
      }
      if (ev.key === 'f' || ev.key === 'F') {
        vpRef.current?.fitView();
        return;
      }
      if (ev.key === 'w' || ev.key === 'W') {
        const st = useStore.getState();
        st.setMode(st.mode === 'wire' ? 'select' : 'wire');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, deleteSelected]);

  const onExportDxf = (): void => {
    download(`${doc.name || 'pack'}-展开图.dxf`, flatsToDxf(der.flats, doc.name || 'PACKFORGE'), 'application/dxf');
    say('DXF 已导出（R12 / mm）');
  };

  const onSave = (): void => {
    download(`${doc.name || 'pack'}.packproj.json`, toProject(doc), 'application/json');
    say('项目已保存到本地');
  };

  const onOpenFile = (f: File): void => {
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const d = fromProject(String(fr.result));
        useStore.getState().replaceDoc(d);
        say(`已打开「${d.name}」`);
      } catch (e) {
        say(`打开失败：${(e as Error).message}`);
      }
    };
    fr.readAsText(f);
  };

  const onShot = (): void => {
    const url = vpRef.current?.capture();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `${doc.name || 'pack'}-视图.png`;
    a.click();
    say('截图已保存');
  };

  const onRefFile = (file: File): void => {
    const vp = vpRef.current;
    if (!vp) return;
    void vp.loadReference(file).then((r) => {
      if (!r) {
        say('参考件解析失败（支持 glb / gltf / stl / obj / step）');
        return;
      }
      setRefInfo({ name: r.name, scale: 1, size: r.size });
      const [sx, sy, sz] = r.size;
      say(`参考件已载入：${r.name}　${Math.round(sx)}×${Math.round(sy)}×${Math.round(sz)} mm`);
    });
  };

  const onRecord = (): void => {
    const vp = vpRef.current;
    if (!vp) return;
    say('正在录制装配动画…');
    void vp.recordAssembly(2800).then((blob) => {
      if (!blob) {
        say('当前浏览器不支持录制，可直接录屏');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      a.download = `${doc.name || 'pack'}-装配动画.${ext}`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 3000);
      say(`装配动画已导出（${(blob.size / 1024).toFixed(0)} KB）`);
    });
  };

  const onGif = (): void => {
    const vp = vpRef.current;
    if (!vp) return;
    say('正在生成 GIF（约 2.4s / 20fps）…');
    void vp.recordGif(2400, 20).then((blob) => {
      if (!blob) {
        say('GIF 生成失败');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${doc.name || 'pack'}-装配动画.gif`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 3000);
      say(`GIF 已导出（${(blob.size / 1024).toFixed(0)} KB）`);
    });
  };

  const onDrop = (ev: React.DragEvent): void => {
    ev.preventDefault();
    const typeId = dragType.current ?? ev.dataTransfer.getData('text/plain');
    dragType.current = null;
    if (!typeId || !vpRef.current) return;
    const p = vpRef.current.screenToGround(ev.clientX, ev.clientY);
    if (!p) return;
    useStore.getState().setTypeId(typeId);
    window.setTimeout(() => {
      useStore.getState().addCellAt(p[0], p[1]);
    }, 30);
  };

  return (
    <div className={`app${immersive ? ' immersive' : ''}`}>
      <header className="top">
        <div className="brand">
          <span className="logo" />
          <b>PACKFORGE</b>
          <em>电池包结构设计</em>
        </div>
        <input
          className="title-inp"
          value={doc.name}
          onChange={(e) => useStore.getState().rename(e.target.value)}
          spellCheck={false}
        />
        <div className="spacer" />
        <div className="tb-group">
          <button type="button" className="tb" disabled={past === 0} onClick={undo}>撤销</button>
          <button type="button" className="tb" disabled={future === 0} onClick={redo}>重做</button>
        </div>
        <div className="tb-group">
          <button type="button" className="tb" onClick={() => vpRef.current?.setView('iso')}>等轴</button>
          <button type="button" className="tb" onClick={() => vpRef.current?.setView('front')}>前</button>
          <button type="button" className="tb" onClick={() => vpRef.current?.setView('top')}>顶</button>
          <button type="button" className="tb" onClick={() => vpRef.current?.setView('right')}>右</button>
          <button type="button" className="tb" onClick={() => vpRef.current?.fitView()}>适合</button>
          <button
            type="button"
            className={wallBox ? 'tb on' : 'tb'}
            title="拖绿色手柄直接改箱体内腔尺寸"
            onClick={() => {
              const v = !wallBox;
              setWallBox(v);
              vpRef.current?.setWallHandles(v);
              setToast(v ? '箱体编辑：拖面中心绿色手柄改内腔尺寸' : '箱体编辑已关闭');
            }}
          >箱体</button>
          <button
            type="button"
            className={dims ? 'tb on' : 'tb'}
            title="显示箱体三向尺寸标注"
            onClick={() => {
              const v = !dims;
              setDims(v);
              vpRef.current?.setDims(v);
            }}
          >标注</button>
        </div>
        <div className="tb-group">
          <button type="button" className="tb" onClick={onShot}>截图</button>
          <button type="button" className="tb" onClick={() => fileRef.current?.click()}>打开</button>
          <button type="button" className="tb" onClick={onSave}>保存</button>
          <button type="button" className="tb" onClick={() => { if (window.confirm('新建将清空当前编辑，确定？')) useStore.getState().loadDemo(); }}>新建</button>
          <button type="button" className={`tb${mode === 'wire' ? ' on' : ''}`} onClick={() => useStore.getState().setMode(mode === 'wire' ? 'select' : 'wire')}>
            {mode === 'wire' ? '接线中' : '接线'}
          </button>
          <button type="button" className="tb" onClick={() => refFileRef.current?.click()}>参考件</button>
          {refInfo ? (
            <span className="ref-chip">
              <em title={refInfo.name}>{refInfo.name}</em>
              <input
                type="number"
                step={0.1}
                min={0.01}
                value={refInfo.scale}
                onChange={(e) => {
                  const k = Number(e.target.value) || 1;
                  setRefInfo({ ...refInfo, scale: k });
                  vpRef.current?.setReferenceScale(k);
                }}
              />
              <i>×</i>
              <button type="button" onClick={() => { vpRef.current?.clearReference(); setRefInfo(null); }}>移除</button>
            </span>
          ) : null}
          <button type="button" className="tb acc" onClick={() => setImmersive((v) => !v)}>
            {immersive ? '退出沉浸' : '沉浸'}
          </button>
        </div>
        <input
          ref={refFileRef}
          type="file"
          accept=".glb,.gltf,.stl,.obj,.step,.stp"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onRefFile(f);
            e.target.value = '';
          }}
        />
        <input
          ref={fileRef}
          type="file"
          accept=".json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onOpenFile(f);
            e.target.value = '';
          }}
        />
      </header>

      <main className={`stage${compact ? ' compact' : ''}${showPanel ? '' : ' no-panel'}`}>
        <div
          className="vp"
          ref={hostRef}
          onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
          onDrop={onDrop}
        />
        <button className="panel-tg" type="button" onClick={() => setShowPanel((v) => !v)}>
          {showPanel ? '收起面板' : '展开面板'}
        </button>
        <CellPicker
          compact={compact}
          onDragType={(id) => { dragType.current = id; }}
          onCreateType={() => setTypeDlg(true)}
        />
        <RightPanel
          der={der}
          onPreview={() => setPreview(true)}
          onExportDxf={onExportDxf}
          onToast={say}
          onExplode={(v) => vpRef.current?.setExplode(v)}
          onPlay={() => vpRef.current?.playAssembly()}
          onRecord={onRecord}
          onGif={onGif}
          onIssue={(ids) => {
            vpRef.current?.showIssues(ids);
            if (ids.length > 0) vpRef.current?.focusCells(ids);
            useStore.getState().select(ids);
          }}
        />
        <div className="hintbar">
          <span className="dot" style={{ background: mode === 'wire' ? '#ffb057' : '#37e08a' }} />
          <span>{hint || SHORTCUTS}</span>
        </div>
        <div className="badge">
          {der.elec.cellCount} 颗电芯 · {der.packs.length} 包
          {selection.length > 0 ? ` · 已选 ${selection.length}` : ''}
        </div>
        {toast ? <div className="toast">{toast}</div> : null}
      </main>

      {preview ? (
        <PreviewDialog
          flats={der.flats}
          title={`${doc.name || '未命名'} · 箱体展开图`}
          onClose={() => setPreview(false)}
          onExportDxf={onExportDxf}
        />
      ) : null}
      {typeDlg ? <TypeDialog onClose={() => setTypeDlg(false)} onToast={say} /> : null}
    </div>
  );
}
