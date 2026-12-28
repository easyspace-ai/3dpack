import React from 'react';
import { useStore } from '../doc/store';
import { useDerived, derive } from '../doc/derive';
import { Viewport, type GizmoDir } from '../view/Viewport';
import { CellPicker } from './CellPicker';
import { QuickDock } from './QuickDock';
import { RightPanel } from './RightPanel';
import { PreviewDialog } from './PreviewDialog';
import { TypeDialog } from './TypeDialog';
import { NumPanel } from './NumPanel';
import { ImportDialog } from './ImportDialog';
import { nearestPanel, outlineOf, ringToCutout, trisToPanelUV } from '../domain/silhouette';
import { PANEL_LABEL } from '../domain/enclosure';
import { cutoutOverflow } from '../domain/parts';
import { newId } from '../domain/layout';
import { ExportDialog, type ExportKind } from './ExportDialog';
import { NewDocDialog } from './NewDocDialog';
import { QuoteDialog } from './QuoteDialog';
import { FitDialog } from './FitDialog';
import { FamilyDialog } from './FamilyDialog';
import { buildQuote, quoteTotals, toQuoteLines } from '../io/quote';
import { loadPrices, priceKey, priceSheet } from '../io/priceStore';
import { saveRef, loadRef, clearRef } from '../io/refStore';
import { bomToCsv } from '../domain/bom';
import { flatsToDxf } from '../io/dxf';
import { buildReport } from '../io/report';
import { ProjectsDialog } from './ProjectsDialog';
import { InspectDialog } from './InspectDialog';
import { CommandPalette } from './CommandPalette';
import type { Cmd } from './commands';
import { buildInspection } from '../domain/inspect';
import { download, downloadBlob, fromProject, toProject } from '../io/project';
import { copyText, packShare, readShare, shareHref, shareTooLong, unpackShare } from '../io/shareLink';
import { loadLibrary } from '../io/libStore';
import { makeZip } from '../io/zip';
import { barsToSvg } from '../io/svg';
import { wiringSvg } from '../io/wiringSheet';
import { barsPrintSheet } from '../io/printSheet';
import { pathLength } from '../geo/bar';
import { buildDeliveryKit } from '../io/deliveryKit';
import { partsToStep } from '../io/stepWrite';
import { geomToStl } from '../domain/holder';
import type { PanelKey } from '../doc/types';

const SHORTCUTS = 'Ctrl+K 搜动作 · 拖箭头阵列 · 拖角点拉伸 · 滚轮缩放 · 右键平移 · Del 删除 · Ctrl+Z 撤销 · W 接线';

const DOC_KEY = 'packforge.doc.v3';

export function App(): React.ReactElement {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const vpRef = React.useRef<Viewport | null>(null);
  const fileRef = React.useRef<HTMLInputElement | null>(null);
  const refFileRef = React.useRef<HTMLInputElement | null>(null);
  const [refInfo, setRefInfo] = React.useState<{ name: string; scale: number; size: [number, number, number] } | null>(null);
  const [refPop, setRefPop] = React.useState(false);
  /** v4.3 参考件投影开孔：开孔面（auto = 取离工件最近的一面）+ 轮廓余量 */
  const [refFace, setRefFace] = React.useState<'auto' | PanelKey>('auto');
  const [refGrow, setRefGrow] = React.useState(1);
  /** 参考件平移量 mm（原点 = 箱体底面中心），用于把工件挪到要开孔的那面墙前 */
  const [refPos, setRefPos] = React.useState<[number, number, number]>([0, 0, 0]);
  /** 离线状态（PWA 缓存后仍可继续编辑） */
  const [online, setOnline] = React.useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [refViz, setRefViz] = React.useState<{ mode: 'shade' | 'wire' | 'hidden'; rot: number }>({ mode: 'shade', rot: 0 });
  const doc = useStore((s) => s.doc);
  // 箱体线框 / 尺寸标注属于显示偏好，跟工程一起存档（刷新后不再自己弹回来）
  const wallBox = !!doc.view.wallBox;
  const dims = doc.view.showDims !== false;
  /** 视图类开关（showAids/showCuts/showNumbers…）只改 doc.view 不换 doc 引用，靠 rev 触发存档 */
  const docRev = useStore((s) => s.rev);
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
  const [sheetFull, setSheetFull] = React.useState(false);
  const [showPanel, setShowPanel] = React.useState(() => window.innerWidth >= 1180);
  const fitted = React.useRef(false);
  const [typeDlg, setTypeDlg] = React.useState(false);
  /** 工作站：点四种入口时递增，让选型浮层打开并切到对应方式 */
  const [pickerReq, setPickerReq] = React.useState<{ n: number; entry: 'brand' | 'spec' | 'keyword' }>({ n: 0, entry: 'brand' });
  const [dockOpen, setDockOpen] = React.useState(false);
  const [wsTick, setWsTick] = React.useState(0);
  const openWorkstation = (): void => {
    setShowPanel(true);
    setDockOpen(true);
    setWsTick((t) => t + 1);
    setToast('工作站：左侧快设改箱体/阵列，右侧七步走完就能出图');
  };
  const [immersive, setImmersive] = React.useState(false);
  const [toast, setToast] = React.useState('');
  /** 长任务进度文字（STEP 解析等），非空时画布顶部显示进度条 */
  const [busy, setBusy] = React.useState('');
  /** 正在解析大模型时给个「取消」——46MB 的 STEP 在 OCCT 里要 2 分半，没有中断点只能 terminate */
  const [busyCancelable, setBusyCancelable] = React.useState(false);
  const refImportId = React.useRef(0);
  /** 取消解析时要清掉计时器（否则每秒 tick 还在把 busy 文案写回来） */
  const refImportStop = React.useRef<(() => void) | null>(null);
  /** 我的工程（本机方案库） */
  const [projOpen, setProjOpen] = React.useState(false);
  const [newOpen, setNewOpen] = React.useState(false);
  const [inspOpen, setInspOpen] = React.useState(false);
  const [projId, setProjId] = React.useState<string | null>(null);
  const dragType = React.useRef<string | null>(null);
  const lastHint = React.useRef('');
  const [keysOpen, setKeysOpen] = React.useState(false);
  const [cmdOpen, setCmdOpen] = React.useState(false);
  /** 体检：错误 + 提醒的条数（严重项都算待处理） */
  const insp = React.useMemo(() => buildInspection(der, doc), [der, doc]);
  const inspBad = insp.filter((i) => i.level !== 'ok').length;
  /** 板面拖动的「待确认」条：松手后浮在画布底部，确定才落库 */
  const [dragBar, setDragBar] = React.useState<
    { kind: 'cut' | 'part'; label: string; uv: [number, number] } | null
  >(null);
  const [more, setMore] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);
  /** 空包引导卡：可关。关了就别再自己弹回来，让用户按自己的节奏去拖电芯 */
  const [emptyCardOpen, setEmptyCardOpen] = React.useState(true);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [quoteOpen, setQuoteOpen] = React.useState(false);
  const [fitOpen, setFitOpen] = React.useState(false);
  const [famOpen, setFamOpen] = React.useState(false);
  /** 只读查看（别人发来的分享方案）：锁编辑、锁草稿，别把别人的方案写成本机草稿 */
  const [readOnly, setReadOnlyState] = React.useState(false);
  const roRef = React.useRef(false);
  const onSaveRef = React.useRef<() => void>(() => undefined);
  const setReadOnly = React.useCallback((v: boolean) => {
    roRef.current = v;
    setReadOnlyState(v);
    vpRef.current?.setReadOnly(v);
  }, []);
  const viewRef = React.useRef<'iso' | 'front' | 'top' | 'bottom' | 'right'>('iso');
  const [savedAt, setSavedAt] = React.useState<number | null>(null);
  /** 从分享链接进来的方案（等用户点「打开」） */
  const [shared, setShared] = React.useState<{ payload: string; name: string } | null>(null);
  /** 剪贴板不可用时的兜底：把链接摊在顶部让人手选 */
  const [shareOut, setShareOut] = React.useState<string | null>(null);
  const [, setViewTick] = React.useState(0);

  const say = React.useCallback((s: string) => {
    setToast(s);
    window.setTimeout(() => setToast((cur) => (cur === s ? '' : cur)), 2400);
  }, []);

  /** v4.3 按导入工件在箱壁上的投影开孔：凹形也贴合，余量可调，重开即替换 */
  const refCut = (): void => {
    const vp = vpRef.current;
    if (!vp || !refInfo) return;
    const tris = vp.sampleReferenceTriangles(120000);
    if (tris.length === 0) {
      say('参考件还没挂上，先导入或等一下再试');
      return;
    }
    const enc = doc.enclosure;
    const panel: PanelKey = refFace === 'auto' ? nearestPanel(tris, enc) : refFace;
    const rings = outlineOf(trisToPanelUV(tris, panel, enc.h), { cell: 2, grow: refGrow, tol: 1 });
    if (rings.length === 0) {
      say(`工件没落在${PANEL_LABEL[panel]}上，把「开孔面」改一下再试`);
      return;
    }
    const cut = ringToCutout(rings[0]);
    const short = refInfo.name.replace(/\.[a-z0-9]+$/i, '');
    useStore.getState().commit((d) => {
      // 同一个工件只留最新一版孔：改完位置重开不会堆一串旧孔
      d.enclosure.cutouts = d.enclosure.cutouts.filter((x) => x.src !== 'ref');
      d.enclosure.cutouts.push({
        id: newId('cut'),
        panel,
        kind: 'poly',
        w: cut.w,
        h: cut.h,
        r: 0,
        poly: cut.poly,
        uv: cut.uv,
        label: `工件开孔·${short}`,
        src: 'ref',
      });
    }, '按工件投影开孔');
    // 实体件贴在壁外会挡住刚开的孔，自动切线框方便查看（可手动切回）
    vp.setReferenceViz({ mode: 'wire' });
    setRefViz((v) => ({ ...v, mode: 'wire' }));
    vp.setView(panel);
    const over = cutoutOverflow(enc, {
      id: 'tmp', panel, kind: 'poly', w: cut.w, h: cut.h, r: 0, poly: cut.poly, uv: cut.uv, label: '',
    });
    say(
      over > 0
        ? `${PANEL_LABEL[panel]}已开孔 ${cut.w}×${cut.h} mm，但超出壁面 ${over.toFixed(0)} mm（工件比这个面大，先缩放或换面）`
        : `${PANEL_LABEL[panel]}已开孔 ${cut.w}×${cut.h} mm · ${cut.poly.length} 个顶点 · 余量 ${refGrow} mm`,
    );
  };

  /** 清除所有由工件投影生成的开孔 */
  const clearRefCut = (): void => {
    const n = doc.enclosure.cutouts.filter((x) => x.src === 'ref').length;
    if (n === 0) {
      say('当前没有工件开孔');
      return;
    }
    useStore.getState().commit((d) => {
      d.enclosure.cutouts = d.enclosure.cutouts.filter((x) => x.src !== 'ref');
    }, '清除工件开孔');
    say(`已清除 ${n} 个工件开孔`);
  };

  /** v4.3 把工件挪到选定面上：投影中心对准面中心，再贴到该面外侧 */
  const refStick = (): void => {
    const vp = vpRef.current;
    if (!vp || !refInfo) return;
    const tris = vp.sampleReferenceTriangles(120000);
    if (tris.length === 0) {
      say('参考件还没挂上，先导入或等一下再试');
      return;
    }
    const enc = doc.enclosure;
    const panel: PanelKey = refFace === 'auto' ? nearestPanel(tris, enc) : refFace;
    const p2 = trisToPanelUV(tris, panel, enc.h);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [a, b, c] of tris) {
      for (const q of [a, b, c]) {
        x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]);
        y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]);
        z0 = Math.min(z0, q[2]); z1 = Math.max(z1, q[2]);
      }
    }
    for (const tri of p2) {
      for (const q of tri) {
        u0 = Math.min(u0, q[0]); u1 = Math.max(u1, q[0]);
        v0 = Math.min(v0, q[1]); v1 = Math.max(v1, q[1]);
      }
    }
    const AX: Record<PanelKey, { u: [number, number, number]; v: [number, number, number] }> = {
      front: { u: [1, 0, 0], v: [0, 1, 0] },
      back: { u: [-1, 0, 0], v: [0, 1, 0] },
      right: { u: [0, 0, 1], v: [0, 1, 0] },
      left: { u: [0, 0, -1], v: [0, 1, 0] },
      top: { u: [1, 0, 0], v: [0, 0, 1] },
      bottom: { u: [1, 0, 0], v: [0, 0, 1] },
    };
    const ax = AX[panel];
    const cu = (u0 + u1) / 2;
    const cv = (v0 + v1) / 2;
    const p3 = [...vp.getReferencePos()] as [number, number, number];
    for (let i = 0; i < 3; i += 1) p3[i] += ax.u[i]! * -cu + ax.v[i]! * -cv;
    // 贴到面外侧，留 0.6mm 避免与壁面共面闪烁
    const g = 0.6;
    const w2 = enc.w / 2;
    const d2 = enc.d / 2;
    // front 面在 z=+d/2（正视朝观察者），back 在 -d/2
    if (panel === 'front') p3[2] += d2 + g - z0;
    else if (panel === 'back') p3[2] += -d2 - g - z1;
    else if (panel === 'right') p3[0] += w2 + g - x0;
    else if (panel === 'left') p3[0] += -w2 - g - x1;
    else if (panel === 'top') p3[1] += enc.h + g - y0;
    else p3[1] += -g - y1;
    vp.setReferencePos(p3);
    vp.setView(panel); // 贴完直接切到该面正视图，开孔看得见
    setRefPos(p3.map((v) => Math.round(v * 10) / 10) as [number, number, number]);
    say(`工件已贴到${PANEL_LABEL[panel]}外侧并居中`);
  };

  /** 把本机存过的自定义型号并进当前工程（换工程后型号不丢） */
  const mergeMyLibrary = React.useCallback(() => {
    const mine = loadLibrary();
    if (mine.length === 0) return;
    useStore.getState().mergeLibrary(mine);
  }, []);

  // 首次加载与每次换工程后都并一次
  React.useEffect(() => {
    mergeMyLibrary();
  }, [mergeMyLibrary, doc.packs.length === 0]);

  // 从分享链接进来：解出方案名，等用户确认再打开（不覆盖正在编辑的工程）
  React.useEffect(() => {
    const ref = readShare(window.location.hash);
    if (!ref) return;
    const p = ref.payload;
    let alive = true;
    void (async () => {
      try {
        const json = await unpackShare(p);
        const d = fromProject(json);
        if (!alive) return;
        if (ref.view) {
          // 只读链接：直接摆出来看，不弹确认条（对方的意思就是"你看看"）
          useStore.getState().replaceDoc(d);
          setReadOnly(true);
          say(`只读查看「${d.name || '未命名项目'}」· 想改就点右上「存到我的工程」`);
          window.setTimeout(() => vpRef.current?.fitView(), 200);
          window.setTimeout(() => vpRef.current?.fitView(), 600);
          return;
        }
        setShared({ payload: p, name: d.name || '未命名项目' });
      } catch {
        if (alive) say('链接里的方案读不出来，可能要对方重发');
      }
    })();
    return () => {
      alive = false;
    };
    // 只跑一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 首帧后移除骨架屏（index.html 里内联的那块）
  React.useEffect(() => {
    document.getElementById('splash')?.remove();
  }, []);

  // 视口初始化
  React.useEffect(() => {
    if (!hostRef.current) return;
    const vp = new Viewport(hostRef.current, {
      onSelect: (ids) => useStore.getState().select(ids),
      onMove: (ids, delta) => {
        if (roRef.current) return;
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
        if (roRef.current) return;
        const st = useStore.getState();
        if (dir === 'y+') {
          st.arrayUp(n);
          // 叠层会让内高剧变，重新构图一次
          setTimeout(() => vpRef.current?.fitView(), 80);
        } else {
          st.duplicateAlong(dir[0] as 'x' | 'z', n, dir[1] === '-' ? -1 : 1);
        }
      },
      onArrayGrid: (cols, rows) => {
        if (roRef.current) return;
        useStore.getState().resizeGrid(cols, rows);
      },
      onBmsDrag: (phase, patch) => {
        if (roRef.current) return;
        if (phase !== 'commit' || !patch) return;
        // 手拖过就退出自动贴壁，记住这次选的壁与偏移
        useStore.getState().setBms({ auto: false, panel: patch.panel, uv: patch.uv }, '拖动保护板');
      },
      onPanelDrag: (phase, patch) => {
        if (roRef.current) return;
        if (!patch) return;
        if (phase === 'pending') {
          const st = useStore.getState();
          const label =
            patch.kind === 'cut'
              ? st.doc.enclosure.cutouts.find((c) => c.id === patch.id)?.label || '开孔'
              : st.doc.enclosure.parts.find((p) => p.id === patch.id)?.label || '元器件';
          setDragBar({ kind: patch.kind, label, uv: patch.uv });
          return;
        }
        if (phase === 'cancel') {
          setDragBar(null);
          return;
        }
        if (phase !== 'commit') return;
        setDragBar(null);
        const st = useStore.getState();
        if (patch.kind === 'cut') st.updateCutout(patch.id, { uv: patch.uv }, '移动开孔');
        else st.updatePart(patch.id, { uv: patch.uv }, '移动元器件');
      },
      onHint: (s) => {
        if (lastHint.current === s) return;
        lastHint.current = s;
        useStore.getState().setHint(s);
      },
      onPickPole: (ref) => {
        if (roRef.current) return;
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
        if (roRef.current) return;
        const st = useStore.getState();
        if (phase === 'begin') st.beginEncDrag();
        else if (phase === 'preview') st.previewEnc(patch ?? {});
        else st.endEncDrag(patch ?? {});
      },
      onMeasure: (mm) => {
        useStore.getState().setHint(`测量距离 ${mm} mm`);
      },
      onDeleteBar: (barId) => {
        if (roRef.current) return;
        useStore.getState().removeBar(barId);
        useStore.getState().setHint('已删除该连接片（可在面板恢复全部走线）');
      },
    });
    vpRef.current = vp;
    const st = useStore.getState();
    // 视口默认「辅助全开」，但工程里可能存着上次关掉的状态；
    // 首屏必须按 doc 同步一次，否则刷新后就是「开关灰着、画布还亮着」
    const syncViewFlags = (d: typeof st.doc): void => {
      vp.setShowCutFrames(d.view.showCuts !== false);
      vp.setShowAids(d.view.showAids !== false);
    };
    vp.setDoc(st.doc, derive(st.doc));
    syncViewFlags(st.doc);
    vp.setSelection(st.selected);
    window.setTimeout(() => vp.fitView(), 60);
    fitted.current = true;
    vp.setWireMode(st.mode === 'wire');
    vp.setMeasureMode(st.mode === 'measure');
    lastHint.current = st.hint;

    try {
      const saved = localStorage.getItem(DOC_KEY);
      if (saved) {
        const loaded = fromProject(saved);
        useStore.setState({ doc: loaded, rev: st.rev + 1 });
        // 恢复发生在 subscribe 之前，必须手动同步一次视口，否则画布会停在默认文档
        vp.setDoc(loaded, derive(loaded));
        syncViewFlags(loaded);
        vp.setExplode(loaded.view.explode);
        window.setTimeout(() => vp.fitView(), 120);
        say('已恢复上次编辑');
      }
    } catch {
      /* 忽略损坏的本地缓存 */
    }

    // 参考件（导入的 STEP/STL/GLB）单独存 IndexedDB：刷新后自动挂回，不用重新解析
    void loadRef()
      .then(async (rec) => {
        if (!rec) return;
        const v2 = vpRef.current;
        if (!v2) return;
        const r = await v2.importReferenceGLB(rec.glb, rec.meta.name);
        if (!r) return;
        v2.setReferenceScale(rec.meta.scale || 1);
        setRefInfo({ name: r.name, scale: rec.meta.scale || 1, size: r.size });
      })
      .catch(() => undefined);

    const unsub = useStore.subscribe((s, prev) => {
      const v = vpRef.current;
      if (!v) return;
      if (s.doc !== prev.doc) {
        v.setDoc(s.doc, derive(s.doc));
        v.setExplode(s.doc.view.explode);
        v.setShowCutFrames(s.doc.view.showCuts !== false);
        v.setShowAids(s.doc.view.showAids !== false);
        if (s.doc.packs.length !== prev.doc.packs.length) v.fitView();
      }
      if (s.selected !== prev.selected) v.setSelection(s.selected);
      if (s.mode !== prev.mode) {
        v.setWireMode(s.mode === 'wire');
        v.setMeasureMode(s.mode === 'measure');
      }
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
    if (readOnly) return; // 只看别人的方案，不要覆盖本机草稿
    const id = window.setTimeout(() => {
      try {
        localStorage.setItem(DOC_KEY, toProject(doc));
      } catch {
        /* 配额溢出忽略 */
      }
    }, 600);
    return () => window.clearTimeout(id);
  }, [doc, docRev, readOnly]);

  // 右栏「箱体线框 / 尺寸标注」开关必须落到视口：
  // 原来这两项只改 React 状态，3D 里雷打不动（点关了标注还在）。
  // 顶栏「箱 / 注」按钮与面板共用同一份状态，两边都走这里同步。
  React.useEffect(() => {
    vpRef.current?.setDims(dims);
  }, [dims]);
  React.useEffect(() => {
    vpRef.current?.setWallHandles(wallBox);
  }, [wallBox]);

  // 快捷键
  React.useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      const el = ev.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        setCmdOpen((v) => !v);
        return;
      }
      if (mod && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (roRef.current) return;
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
        if (roRef.current) return;
        deleteSelected();
        return;
      }
      if (ev.key === 'Enter') {
        // 拖动待确认：Enter = 确定
        if (vpRef.current?.confirmPanelDrag()) {
          ev.preventDefault();
          return;
        }
      }
      if (ev.key === 'Escape') {
        // 拖动中按 Esc：只取消这次拖动，位置回退，不动文档
        if (vpRef.current?.cancelPanelDrag()) return;
        const st = useStore.getState();
        st.setMode('select');
        st.setWireFrom(null);
        setPreview(false);
        setImmersive(false);
        return;
      }
      // 常见心智：⌘/Ctrl+S 存工程、⌘/Ctrl+E 打开导出
      if (mod && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        if (!roRef.current) onSaveRef.current();
        return;
      }
      if (mod && ev.key.toLowerCase() === 'e') {
        ev.preventDefault();
        setExportOpen(true);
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
      if (ev.key === 'm' || ev.key === 'M') {
        const st = useStore.getState();
        st.setMode(st.mode === 'measure' ? 'select' : 'measure');
      }
      if (ev.key === 'h' || ev.key === 'H') {
        // 编辑辅助（箭头 / 手柄 / 孔框）一键收放，看外观、截图时好用
        const st = useStore.getState();
        st.setView({ showAids: st.doc.view.showAids === false });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, deleteSelected]);

  React.useEffect(() => {
    const up = (): void => setOnline(true);
    const down = (): void => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  const onExportDxf = (): void => {
    download(`${doc.name || 'pack'}-展开图.dxf`, flatsToDxf(der.flats, doc.name || 'PACKFORGE'), 'application/dxf');
    say('DXF 已导出（R12 / mm）');
  };

  const onExportBom = (): void => {
    download(`${doc.name || 'pack'}-BOM.csv`, `\ufeff${bomToCsv(der.bom)}`, 'text/csv');
    say('BOM 已导出');
  };

  /** 分件 ZIP：每件一个 STL + 展开图 + BOM + 工程 + 说明，直接发钣金/激光/切片 */
  const onExportParts = (): void => {
    const vp = vpRef.current;
    if (!vp) {
      say('视口还没准备好');
      return;
    }
    const parts = vp.collectParts();
    if (parts.length === 0) {
      say('当前没有可导出的模型');
      return;
    }
    const enc = new TextEncoder();
    const entries: { name: string; data: Uint8Array<ArrayBuffer> }[] = parts.map((p) => ({
      name: `stl/${p.name}.stl`,
      data: geomToStl(p.geom),
    }));
    entries.push({
      name: '展开图.dxf',
      data: enc.encode(flatsToDxf(der.flats, doc.name || 'PACKFORGE')),
    });
    entries.push({ name: 'BOM.csv', data: enc.encode(`\ufeff${bomToCsv(der.bom)}`) });
    entries.push({ name: '工程.packproj.json', data: enc.encode(toProject(doc)) });
    const lines = [
      'PackForge 分件导出包',
      `工程：${doc.name || '未命名'}`,
      `件数：${parts.length}`,
      '',
      'stl/ 下每件一个二进制 STL，单位 mm，已按世界坐标摆好：',
      ...parts.map((p) => `  · ${p.name}.stl`),
      '',
      '展开图.dxf：箱体折弯展开（R12 / mm），给钣金 / 激光。',
      'BOM.csv：物料清单（UTF-8 带 BOM，Excel 直接开）。',
      '工程.packproj.json：可再导入继续改。',
    ];
    entries.push({ name: '说明.txt', data: enc.encode(lines.join('\n')) });
    downloadBlob(`${doc.name || 'pack'}-分件.zip`, makeZip(entries));
    say(`已导出分件 ZIP：${parts.length} 件`);
  };

  /** 报告用的校验 8 项（报告 / 出车间包共用同一份判断） */
  const reportChecks = (): { label: string; value: string; ok: boolean }[] => {
    const pd = der.active;
    return [
      {
        label: '拓扑自检',
        value: pd.check.ok ? '通过' : `${pd.check.problems.length} 项异常`,
        ok: pd.check.ok,
      },
      { label: '电芯干涉', value: der.collisions.length === 0 ? '无' : `${der.collisions.length} 对`, ok: der.collisions.length === 0 },
      {
        label: '容纳检查',
        value: Math.min(pd.clearance.left, pd.clearance.right, pd.clearance.front, pd.clearance.back, pd.clearance.top, pd.clearance.bottom) >= 0 ? '在仓内' : '越界',
        ok: Math.min(pd.clearance.left, pd.clearance.right, pd.clearance.front, pd.clearance.back, pd.clearance.top, pd.clearance.bottom) >= 0,
      },
      { label: '串并一致性', value: der.elecWarn ? '与各包不一致' : '一致', ok: !der.elecWarn },
      { label: '电芯极柱号', value: `+${pd.stats.plusNo} / −${pd.stats.minusNo}`, ok: true },
      { label: '焊点数', value: `${pd.stats.contacts} 处`, ok: true },
      { label: '跨接数', value: `${pd.stats.transitions} 处`, ok: true },
      { label: '自检问题', value: der.problems.length === 0 ? '无' : `${der.problems.length} 项`, ok: der.problems.length === 0 },
    ];
  };

  /** 工程报告 HTML（A4 单页，打印即 PDF） */
  const reportHtmlOf = (): string => {
    const pd = der.active;
    return buildReport({
      project: doc.name || '未命名项目',
      packName: pd.pack.name || '电池包 A',
      savedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      elec: {
        cellCount: pd.elec.cellCount,
        series: pd.elec.series,
        parallel: pd.elec.parallel,
        voltage: pd.elec.voltage,
        capacityAh: pd.elec.capacityAh,
        energyKwh: pd.elec.energyKwh,
        weightKg: pd.elec.weightKg,
      },
      size: [der.size.x, der.size.y, der.size.z],
      enc: {
        w: doc.enclosure.w,
        h: doc.enclosure.h,
        d: doc.enclosure.d,
        wall: doc.enclosure.wall,
        shell: doc.enclosure.shell.enabled,
        bendR: doc.enclosure.bend.r,
        k: doc.enclosure.bend.k,
      },
      bms: {
        enabled: pd.pack.bms.enabled,
        thickness: pd.pack.bms.thickness,
        rotate: pd.pack.bms.rotate,
        insulator: pd.pack.bms.insulator.enabled,
        standoff: pd.pack.bms.standoff.enabled,
      },
      clearance: pd.clearance,
      collisions: der.collisions.length,
      bars: { count: pd.bars.length, totalLength: pd.barLength, width: pd.pack.barW },
      cables: { count: pd.cables.length, length: Math.round(pd.cables.reduce((s, c) => s + c.length, 0)) },
      balance: { wires: pd.balance.wires, length: Math.round(pd.balance.length) },
      checks: reportChecks(),
      bom: der.bom,
      shot: vpRef.current?.capture(),
    });
  };

  /** 汇流排 1:1 纸样 HTML；没有汇流排返回 null */
  const printHtmlOf = (): string | null => {
    const pd = der.active;
    if (pd.bars.length === 0) return null;
    const svg = barsToSvg(pd.bars, pd.pack.barW, `${doc.name || 'Pack'} 汇流排 1:1`, { labels: false });
    return barsPrintSheet(svg, {
      project: doc.name || '未命名项目',
      packName: pd.pack.name || '电池包',
      barWidth: pd.pack.barW,
      bars: pd.bars.map((b, i) => ({ index: i + 1, kind: b.kind, length: pathLength(b.pts) })),
    });
  };

  /** 接线示意图 SVG；没有电芯返回 null */
  const wiringSvgOf = (): string | null => {
    const pd = der.active;
    if (pd.pack.cells.length === 0) return null;
    return wiringSvg({
      project: doc.name || '未命名项目',
      packName: pd.pack.name || '电池包',
      pack: pd.pack,
      type: pd.type,
      bars: pd.bars,
      barWidth: pd.pack.barW,
      plusNo: pd.stats.plusNo,
      minusNo: pd.stats.minusNo,
      elecText: `${pd.elec.series}S${pd.elec.parallel}P · ${Math.round(pd.elec.voltage * 10) / 10} V · ${Math.round(pd.elec.capacityAh * 10) / 10} Ah · ${pd.elec.cellCount} 颗`,
      at: new Date().toLocaleString('zh-CN', { hour12: false }),
    });
  };

  /** 接线示意图：俯视一张图，编号 + 极性 + 铜排走向，贴工位用 */
  const onExportWiring = (): void => {
    const pd = der.active;
    if (pd.pack.cells.length === 0) {
      say('还没有电芯');
      return;
    }
    try {
      const svg = wiringSvgOf()!;
      download(`${doc.name || 'pack'}-接线示意图.svg`, svg, 'image/svg+xml');
      say('接线示意图已导出（浏览器打开即可打印贴工位）');
    } catch (e) {
      say(`接线图生成失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const onExportReport = (): void => {
    download(`${doc.name || 'pack'}-工程报告.html`, reportHtmlOf(), 'text/html');
    say('工程报告已导出：浏览器打开 → 打印 → 另存为 PDF');
  };

  /** 出车间包：报告 + 图纸 + 纸样 + 分件 STL + BOM + 工程，一次打包给车间 */
  const onExportKit = (): void => {
    const vp = vpRef.current;
    if (!vp) {
      say('视口还没准备好');
      return;
    }
    const parts = vp.collectParts();
    if (parts.length === 0) {
      say('当前没有可导出的模型');
      return;
    }
    const pd = der.active;
    // 报价单：只带当前价格本算出来的那张，缺价的行在单子上标「待询价」
    let quoteHtml: string | null = null;
    try {
      quoteHtml = der.bom.length > 0 ? buildQuote(quoteInputOf()) : null;
    } catch {
      quoteHtml = null;
    }
    // 装配 STEP 一起塞进包里；超过 24MB 就跳过（说明.txt 会注明），免得 ZIP 打不开
    let stepText: string | null = null;
    try {
      const t = partsToStep(
        parts.map((p) => {
          const pos = p.geom.getAttribute('position');
          const idx = p.geom.getIndex();
          return {
            name: p.name,
            position: pos.array as unknown as Float32Array,
            index: idx ? (idx.array as unknown as Uint32Array) : null,
          };
        }),
        { title: doc.name || 'PACKFORGE' },
      );
      stepText = t.length > 0 && t.length <= 24 * 1024 * 1024 ? t : null;
    } catch {
      stepText = null;
    }
    const { blob, files } = buildDeliveryKit({
      project: doc.name || '未命名项目',
      at: new Date().toLocaleString('zh-CN', { hour12: false }),
      reportHtml: reportHtmlOf(),
      dxf: flatsToDxf(der.flats, doc.name || 'PACKFORGE'),
      printHtml: printHtmlOf(),
      wiringSvg: wiringSvgOf(),
      parts: parts.map((p) => ({ name: p.name, data: geomToStl(p.geom) })),
      step: stepText,
      quoteHtml,
      bomCsv: bomToCsv(der.bom),
      projectJson: toProject(doc),
      checks: reportChecks(),
      stat: {
        cells: pd.elec.cellCount,
        series: pd.elec.series,
        parallel: pd.elec.parallel,
        packCount: der.packs.length,
        bars: pd.bars.length,
        barLen: pd.barLength,
        cables: pd.cables.length,
        size: [der.size.x, der.size.y, der.size.z],
      },
    });
    downloadBlob(`${doc.name || 'pack'}-出车间包.zip`, blob);
    say(`出车间包已导出：${files} 个文件（报告 / 图纸 / 纸样 / ${parts.length} 件 STL / BOM / 工程）`);
  };

  /** 装配 STEP：每件一个 PRODUCT，丢进 SolidWorks / Fusion 就能量尺寸、做装配 */
  /** 报价单数据：BOM + 本机价格本（不填价的行按 0 计，单子上标「待询价」） */
  const quoteInputOf = (): Parameters<typeof buildQuote>[0] => {
    const pd = der.active;
    let prefs: { company: string; customer: string; qty: number; labor: number; scrapRate: number; marginRate: number; taxRate: number; validDays: number; note: string } = {
      company: '',
      customer: '',
      qty: 1,
      labor: 0,
      scrapRate: 3,
      marginRate: 25,
      taxRate: 0,
      validDays: 15,
      note: '',
    };
    try {
      const raw = localStorage.getItem('packforge.quote.v1');
      if (raw) prefs = { ...prefs, ...(JSON.parse(raw) as Partial<typeof prefs>) };
    } catch {
      /* 用默认值 */
    }
    return {
      project: doc.name || '未命名项目',
      packName: pd.pack.name || '电池包 A',
      at: new Date().toLocaleString('zh-CN', { hour12: false }),
      quoteNo: `PQ-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`,
      ...prefs,
      lines: toQuoteLines(der.bom, loadPrices(), priceKey),
      meta: {
        series: pd.elec.series,
        parallel: pd.elec.parallel,
        cellCount: pd.elec.cellCount,
        voltage: pd.elec.voltage,
        capacityAh: pd.elec.capacityAh,
        energyKwh: pd.elec.energyKwh,
        size: [der.size.x, der.size.y, der.size.z],
        weightKg: pd.elec.weightKg,
      },
    };
  };

  /** 报价单：打开弹窗填价（导出面板「报价单 .html」走这里） */
  const onExportQuote = (): void => {
    if (der.bom.length === 0) {
      say('还没有物料，先排几颗电芯');
      return;
    }
    setQuoteOpen(true);
  };

  const onExportStep = (): void => {
    const vp = vpRef.current;
    if (!vp) {
      say('视口还没准备好');
      return;
    }
    void (async () => {
      say('正在生成 STEP…');
      try {
        const r = await vp.exportStep(doc.name || 'PACKFORGE');
        if (!r) {
          say('当前没有可导出的模型');
          return;
        }
        downloadBlob(`${doc.name || 'pack'}.step`, r.blob);
        say(
          `STEP 已导出 · ${r.parts} 件 / ${(r.tris / 1000).toFixed(1)}k 三角 / ${(r.blob.size / 1024 / 1024).toFixed(2)} MB`,
        );
      } catch (e) {
        say(`STEP 生成失败：${e instanceof Error ? e.message : String(e)}`);
      }
    })();
  };

  const onExport = (kind: ExportKind): void | Promise<void> => {
    setExportOpen(false); // 点哪一项都先把面板收掉，免得新弹窗被压在下面
    if (kind === 'kit') onExportKit();
    else if (kind === 'wiring') onExportWiring();
    else if (kind === 'json') onSave();
    else if (kind === 'link') return onShare();
    else if (kind === 'linkro') return onShare(true);
    else if (kind === 'dxf') onExportDxf();
    else if (kind === 'bom') onExportBom();
    else if (kind === 'step') onExportStep();
    else if (kind === 'quote') onExportQuote();
    else if (kind === 'parts') onExportParts();
    else if (kind === 'report') onExportReport();
  };

  const onSave = (): void => {
    download(`${doc.name || 'pack'}.packproj.json`, toProject(doc), 'application/json');
    setSavedAt(Date.now());
    say('项目已保存到本地');
  };
  onSaveRef.current = onSave;

  /** 分享链接：整套方案压进网址，复制一条就能发出去 */
  const onShare = (readOnlyLink = false): void => {
    void (async () => {
      try {
        const payload = await packShare(toProject(doc));
        if (shareTooLong(payload)) {
          say(`方案太大（${Math.round(payload.length / 1024)} KB），建议发 .packproj.json 或出车间包`);
          return;
        }
        const href = shareHref(window.location.href, payload, { view: readOnlyLink });
        const ok = await copyText(href);
        if (ok)
          say(
            readOnlyLink
              ? '只读链接已复制 · 对方打开就是查看模式，改不动你的方案'
              : `分享链接已复制 · ${Math.round(href.length / 1000)} KB 级，微信/飞书直接发`,
          );
        else {
          setShareOut(href);
          say('复制被浏览器拦了，链接已摊在顶部，手动全选复制');
        }
      } catch (e) {
        say(`生成分享链接失败：${(e as Error).message}`);
      }
    })();
  };

  /** 打开分享链接里的方案（替换当前工程，会被草稿自动记一份） */
  const onOpenShared = (): void => {
    const p = shared?.payload;
    if (!p) return;
    void (async () => {
      try {
        const d = fromProject(await unpackShare(p));
        useStore.getState().replaceDoc(d);
        mergeMyLibrary();
        setShared(null);
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
        say(`已打开分享的「${d.name}」`);
        window.setTimeout(() => vpRef.current?.fitView(), 120);
      } catch (e) {
        say(`打开失败：${(e as Error).message}`);
      }
    })();
  };

  const onOpenFile = (f: File): void => {
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const d = fromProject(String(fr.result));
        useStore.getState().replaceDoc(d);
        mergeMyLibrary();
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

  /** 把当前参考件烘成 GLB 存进 IndexedDB，刷新后自动挂回 */
  const persistRef = (name: string, scale: number): void => {
    const vp = vpRef.current;
    if (!vp) return;
    void vp
      .exportReferenceGLB()
      .then((buf) => (buf ? saveRef(buf, { name, scale }) : null))
      .catch(() => undefined);
  };

  const onRefFile = (file: File): void => {
    const vp = vpRef.current;
    if (!vp) return;
    const mb = Math.max(0.1, file.size / 1024 / 1024);
    const step = /\.(step|stp)$/i.test(file.name);
    // 实测（OCCT + WASM，单线程）：11MB ≈ 32s，20MB ≈ 79s，46MB ≈ 2.5min。
    // 主要花在读 STEP 文本和建 B-rep 上，跟网格精度关系不大，所以先把预期说清楚。
    const est = !step ? '几秒' : mb > 40 ? '2–3 分钟' : mb > 18 ? '60–90 秒' : mb > 6 ? '20–40 秒' : '十几秒';
    const t0 = Date.now();
    const id = ++refImportId.current;
    const paint = (stage: string): void => {
      const sec = Math.round((Date.now() - t0) / 1000);
      setBusy(`${stage} ${file.name}（${mb.toFixed(1)} MB）· 已 ${sec}s · 预计 ${est}`);
    };
    paint('正在解析');
    setBusyCancelable(step && mb > 3);
    const tick = window.setInterval(() => paint('正在解析'), 1000);
    const stop = (): void => {
      window.clearInterval(tick);
      refImportStop.current = null;
      lastHint.current = '';
      useStore.getState().setHint(''); // 别让「OCCT 正在生成三角网格…」一直挂在状态栏
      setBusy('');
      setBusyCancelable(false);
    };
    refImportStop.current = stop;
    void vp.loadReference(file).then((r) => {
      if (id !== refImportId.current) return; // 已取消 / 又选了新文件
      stop();
      if (!r) {
        say('参考件解析失败（支持 glb / gltf / stl / obj / step）');
        return;
      }
      setRefInfo({ name: r.name, scale: 1, size: r.size });
      setRefViz({ mode: 'shade', rot: 0 });
      setRefPop(false);
      persistRef(r.name, 1);
      const [sx, sy, sz] = r.size;
      say(`参考件已载入：${r.name}　${Math.round(sx)}×${Math.round(sy)}×${Math.round(sz)} mm`);
    }).catch((e: unknown) => {
      if (id !== refImportId.current) return;
      stop();
      say(`参考件解析失败：${e instanceof Error ? e.message : String(e)}`);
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

  const cm = (v: number): string => String(Number((v / 10).toFixed(1)));
  const cycleView = (d: number): void => {
    const list = ['iso', 'front', 'top', 'bottom', 'right'] as const;
    const cur = list.indexOf(viewRef.current);
    const next = list[(cur + d + list.length) % list.length];
    viewRef.current = next;
    vpRef.current?.setView(next);
    setViewTick((t) => t + 1);
  };
  const kb = () => {
    const t = savedAt ? new Date(savedAt) : null;
    const hm = t ? `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}` : '';
    return hm ? `已保存 ${hm}` : '未保存';
  };
  /** 命令面板动作（Ctrl/⌘+K）：把高频入口收成一张可搜的清单 */
  const cmds = React.useMemo<Cmd[]>(() => {
    const go = (k: 'iso' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom'): void => {
      viewRef.current = (['iso', 'front', 'top', 'bottom', 'right'].includes(k) ? k : 'iso') as typeof viewRef.current;
      vpRef.current?.setView(k);
      setViewTick((t) => t + 1);
    };
    const st = useStore.getState;
    return [
      { id: 'v-iso', group: '视图', title: '等轴视图', kw: 'iso 3d', run: () => go('iso') },
      { id: 'v-front', group: '视图', title: '前视图', run: () => go('front') },
      { id: 'v-back', group: '视图', title: '后视图', run: () => go('back') },
      { id: 'v-left', group: '视图', title: '左视图', run: () => go('left') },
      { id: 'v-right', group: '视图', title: '右视图', run: () => go('right') },
      { id: 'v-top', group: '视图', title: '顶视图', run: () => go('top') },
      { id: 'v-bottom', group: '视图', title: '底视图（看箱底）', run: () => go('bottom') },
      { id: 'v-fit', group: '视图', title: '缩放到适合', keys: 'F', run: () => vpRef.current?.fitView() },
      { id: 'v-num', group: '视图', title: '显示 / 隐藏电芯编号', run: () => { const v = st().doc.view; st().setView({ showNumbers: !v.showNumbers }); } },
      { id: 'v-bars', group: '视图', title: '显示 / 隐藏汇流排', run: () => { const v = st().doc.view; st().setView({ showBars: !v.showBars }); } },
      { id: 'v-cuts', group: '视图', title: '显示 / 隐藏开孔框', kw: '孔框 蓝框 圆圈 kong', run: () => { const v = st().doc.view; st().setView({ showCuts: v.showCuts === false }); } },
      { id: 'v-aids', group: '视图', title: '显示 / 隐藏编辑辅助（箭头 / 手柄）', kw: '手柄 箭头 干净 shoubing', keys: 'H', run: () => { const v = st().doc.view; st().setView({ showAids: v.showAids === false }); } },
      { id: 'v-imm', group: '视图', title: '沉浸模式（只留画布）', run: () => setImmersive((v) => !v) },
      { id: 'm-wire', group: '接线', title: '接线模式（手画汇流排）', keys: 'W', run: () => { const m = st().mode; st().setMode(m === 'wire' ? 'select' : 'wire'); } },
      { id: 'm-measure', group: '接线', title: '测量尺（点两颗电芯看中心距）', keys: 'M', run: () => { const m = st().mode; st().setMode(m === 'measure' ? 'select' : 'measure'); } },
      { id: 'm-restore', group: '接线', title: '恢复自动汇流排（按串并重算）', run: () => st().restoreBars() },
      { id: 'e-autofit', group: '编辑', title: '箱体贴合电芯包', kw: '收缩 收紧', run: () => st().autoFit() },
      { id: 'e-balance', group: '编辑', title: '开启电压采样线（均衡线）', run: () => st().setBalance({ enabled: true }) },
      { id: 'e-undo', group: '编辑', title: '撤销', keys: 'Ctrl+Z', run: undo },
      { id: 'e-redo', group: '编辑', title: '重做', keys: 'Ctrl+Shift+Z', run: redo },
      { id: 'e-del', group: '编辑', title: '删除选中电芯', keys: 'Del', run: deleteSelected },
      { id: 'e-flip', group: '编辑', title: '翻转选中电芯极性', run: () => useStore.getState().flipSelected() },
      { id: 'e-rot', group: '编辑', title: '旋转选中电芯 90°', run: () => useStore.getState().rotateSelected() },
      { id: 'f-import', group: '文件', title: '导入（STEP / STL / GLB / 工程 JSON）', run: () => setImportOpen(true) },
      { id: 'f-export', group: '文件', title: '导出（面板）', run: () => setExportOpen(true) },
      { id: 'f-kit', group: '文件', title: '出车间包（报告+图纸+STL+STEP+BOM）', kw: 'zip 发货 车间', run: onExportKit },
      { id: 'f-step', group: '文件', title: '导出装配 STEP（SolidWorks / Fusion 能开）', kw: 'step cad sw 客户 模型', run: onExportStep },
      { id: 'f-wiring', group: '文件', title: '接线示意图（编号+极性+铜排）', kw: 'svG 工位 装配', run: onExportWiring },
      { id: 'f-report', group: '文件', title: '工程报告（A4，打印即 PDF）', run: onExportReport },
      { id: 'f-quote', group: '文件', title: '报价单（填单价 → 成本/毛利/总价）', kw: 'quote 报价 价格 成本 毛利 客户', run: onExportQuote },
      { id: 'f-json', group: '文件', title: '保存工程 .json 到本地', run: onSave },
      { id: 'f-proj', group: '文件', title: '工程库（本机多方案）', kw: '存档 切换 我的工程', run: () => setProjOpen(true) },
      { id: 'f-linkro', group: '文件', title: '只读分享链接（给客户看，改不动）', kw: 'link 只读 客户 分享 view', run: () => onShare(true) },
      { id: 'f-fit', group: '文件', title: '反推布局（给仓算芯 / 给度数算箱）', kw: 'fit 反推 空间 容量 能装多少 kwh 尺寸', run: () => setFitOpen(true) },
      { id: 'f-family', group: '文件', title: '产品族（一个平台生成 1P/2P/3P 多档）', kw: 'family 产品族 机型 档位 平台 系列', run: () => setFamOpen(true) },
      { id: 'c-insp', group: '检查', title: '体检（全部检查项）', kw: '自检 干涉 余量 压降', run: () => setInspOpen(true) },
    ];
  }, [undo, redo, deleteSelected, onExportKit, onExportWiring, onExportReport, onExportStep, onExportQuote, onSave, onShare]);

  const viewBtns = [
    { k: 'iso', label: '等轴' },
    { k: 'front', label: '前' },
    { k: 'top', label: '顶' },
    { k: 'bottom', label: '底' },
    { k: 'right', label: '右' },
  ] as const;

  return (
    <div className={`app${immersive ? ' immersive' : ''}${readOnly ? ' ro' : ''}`}>
      {shareOut ? (
        <div className="share-bar out" role="status">
          <b>分享链接</b>
          <input className="sb-inp" readOnly value={shareOut} onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className="sb-no" onClick={() => setShareOut(null)}>关闭</button>
        </div>
      ) : null}
      {shared ? (
        <div className="share-bar" role="status">
          <span className="sb-ico">⇢</span>
          <b>收到分享方案</b>
          <span className="sb-nm" title={shared.name}>{shared.name}</span>
          <button type="button" className="sb-go" onClick={onOpenShared}>打开</button>
          <button
            type="button"
            className="sb-no"
            onClick={() => {
              setShared(null);
              window.history.replaceState(null, '', window.location.pathname + window.location.search);
            }}
          >
            忽略
          </button>
        </div>
      ) : null}
      <header className="top">
        <div className="brand">
          <span className="logo" />
          <span className="brand-txt">
            <b>PACKFORGE</b>
            <em>Pack Structure Studio</em>
          </span>
        </div>
        <div className="proj">
          <input
            className="title-inp"
            value={doc.name}
            readOnly={readOnly}
            onChange={(e) => useStore.getState().rename(e.target.value)}
            spellCheck={false}
            title="点这里改工程名"
          />
          <span className="proj-meta">
            <span>{doc.packs.length} 包</span>
            <i className="sep" />
            <span>{der.elec.cellCount} 芯</span>
            <i className="sep" />
            <span>{der.elec.series}S{der.elec.parallel}P</span>
            <i className="sep" />
            <span>{kb()}</span>
          </span>
          <button
            type="button"
            className="proj-lib"
            title="我的工程：本机多方案存档与切换"
            onClick={() => setProjOpen(true)}
          ><span className="pl-ico">▤</span><span className="pl-txt">工程库</span></button>
        </div>
        <div className="spacer" />
        <button
          type="button"
          className="cmd-btn"
          title="命令面板：搜功能、搜参数（⌘K / Ctrl+K）"
          onClick={() => setCmdOpen(true)}
        >
          <span className="cmd-ico">⌕</span>
          <span className="cmd-txt">命令</span>
          <kbd className="cmd-kbd">⌘K</kbd>
        </button>
        <button
          type="button"
          className={`tb ws-open${dockOpen ? ' on' : ''}`}
          title="工作站：箱体 → 电芯 → 排布 → 走线 → 合箱 → 出图"
          onClick={openWorkstation}
        >工作站</button>
        <div className="seg" role="group" aria-label="视图">
          {viewBtns.map((v) => (
            <button
              key={v.k}
              type="button"
              className={viewRef.current === v.k ? 'tb on' : 'tb'}
              title={`${v.label}视图`}
              onClick={() => {
                viewRef.current = v.k;
                vpRef.current?.setView(v.k);
                setViewTick((t) => t + 1);
              }}
            >
              {v.label}
            </button>
          ))}
          <button type="button" className="tb fit" title="缩放到适合（F）" onClick={() => vpRef.current?.fitView()}>适配</button>
        </div>
        {/* 箱体显示：透视 / 实体 两个状态，一键切换（以前只在快捷浮窗的三态循环里，不好找） */}
        <div className="seg shell-seg" role="group" aria-label="箱体显示">
          <button
            type="button"
            className={`tb${doc.enclosure.visible && !doc.enclosure.shell.solid ? ' on' : ''}`}
            title="透视：箱壁半透明，能看到里面的电芯排布"
            onClick={() => {
              useStore.getState().commit((d) => {
                d.enclosure.visible = true;
                d.enclosure.shell.solid = false;
              }, '箱体回透视');
            }}
          >透视</button>
          <button
            type="button"
            className={`tb${doc.enclosure.visible && doc.enclosure.shell.solid ? ' on' : ''}`}
            title="实体：不透明钣金外观（边梁/立柱/加强筋/螺栓/散热网孔/铭牌）"
            onClick={() => {
              useStore.getState().commit((d) => {
                d.enclosure.visible = true;
                d.enclosure.shell.solid = true;
              }, '箱体切实体');
            }}
          >实体</button>
        </div>
        <div className="tb-group plain undo-group">
          <button type="button" className="ti" title="撤销（Ctrl+Z）" disabled={past === 0} onClick={undo}>↶</button>
          <button type="button" className="ti" title="重做（Ctrl+Shift+Z）" disabled={future === 0} onClick={redo}>↷</button>
        </div>
        <div className="tb-group edit-group">
          <button
            type="button"
            className={`ti text-ti${wallBox ? ' on' : ''}`}
            title="箱体编辑：拖绿色手柄直接改内腔尺寸"
            aria-label="箱体编辑"
            onClick={() => {
              const v = !wallBox;
              useStore.getState().setView({ wallBox: v });
              vpRef.current?.setWallHandles(v);
              setToast(v ? '箱体编辑：拖面中心绿色手柄改内腔尺寸' : '箱体编辑已关闭');
            }}
          >箱</button>
          <button
            type="button"
            className={`ti text-ti${dims ? ' on' : ''}`}
            title="尺寸标注：显示箱体三向内腔尺寸"
            aria-label="尺寸标注"
            onClick={() => {
              const v = !dims;
              useStore.getState().setView({ showDims: v });
              vpRef.current?.setDims(v);
            }}
          >注</button>
          <button
            type="button"
            className={`ti text-ti${mode === 'wire' ? ' on' : ''}`}
            title="接线模式（W）：点两颗极柱即连一根铜排"
            aria-label="接线模式"
            onClick={() => useStore.getState().setMode(mode === 'wire' ? 'select' : 'wire')}
          >线</button>
          <button
            type="button"
            className={`ti text-ti${mode === 'measure' ? ' on' : ''}`}
            title="测量尺（M）：点两颗电芯看表面距离"
            aria-label="测量尺"
            onClick={() => useStore.getState().setMode(mode === 'measure' ? 'select' : 'measure')}
          >测</button>
        </div>
        <div className="tb-group io-group">
          <button type="button" className="tb" title="保存工程到本地（⌘S / Ctrl+S）" onClick={onSave}>保存</button>
        </div>
        <div className="tb-group tail-group">
          <button type="button" className="ti more-btn" title="更多：新建 / 导入参考件 / 放大产品族 / 截图 / 沉浸模式" onClick={() => setMore((v) => !v)}>⋯</button>
          <button type="button" className="tb acc exp-btn" title="导出工程 / 展开图 / BOM / 模型（Ctrl+E）" onClick={() => setExportOpen(true)}>导出</button>
          {more ? (
            <div className="more-pop">
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  setNewOpen(true);
                }}
              >新建项目</button>
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  refFileRef.current?.click();
                }}
              >导入参考件</button>
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  setExportOpen(true);
                }}
              >导出…</button>
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  setImportOpen(true);
                }}
              >导入工程 / 模型…</button>
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  setFitOpen(true);
                }}
              >反推布局（按仓算芯 / 按度数算箱）…</button>
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  setFamOpen(true);
                }}
              >产品族（多档容量一次生成）…</button>
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  onSave();
                }}
              >保存工程 JSON</button>
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  viewRef.current = 'iso';
                  vpRef.current?.setView('iso');
                  vpRef.current?.fitView();
                  setViewTick((t) => t + 1);
                }}
              >视图复位（等轴 + 适配）</button>
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  onShot();
                }}
              >截图当前视图</button>
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  setImmersive(true);
                }}
              >沉浸模式</button>
            </div>
          ) : null}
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

      <main className={`stage${compact ? ' compact' : ''}${showPanel ? '' : ' no-panel'}${sheetFull ? ' sheet-full' : ''}`}>
        {readOnly ? (
        <div className="ro-bar" role="status">
          <span className="ro-tag">只读</span>
          <b className="ro-nm" title={doc.name}>{doc.name || '未命名项目'}</b>
          <span className="ro-sub">别人发来的方案 · 能转能看能导出，改不动</span>
          <span className="spacer" />
          <button
            type="button"
            className="ro-copy"
            onClick={() => {
              const d = structuredClone(doc);
              setReadOnly(false);
              useStore.getState().replaceDoc(d);
              window.history.replaceState(null, '', window.location.pathname + window.location.search);
              say('已存成我自己的工程，可以随便改了');
            }}
          >存到我的工程</button>
          <button
            type="button"
            className="ro-x"
            title="退出只读，回到我自己的工程"
            onClick={() => {
              setReadOnly(false);
              window.history.replaceState(null, '', window.location.pathname + window.location.search);
              try {
                const saved = localStorage.getItem(DOC_KEY);
                if (saved) useStore.getState().replaceDoc(fromProject(saved));
              } catch {
                /* 草稿坏了就保持现状 */
              }
              say('已退出只读');
            }}
          >×</button>
        </div>
        ) : null}


        <div
          className="vp"
          ref={hostRef}
          onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
          onDrop={onDrop}
        />
        {showPanel && !compact ? null : (
          <button className="panel-tg" type="button" onClick={() => setShowPanel((v) => !v)}>
            {compact ? (showPanel ? '收起面板' : '面板') : '展开面板'}
          </button>
        )}
        {der.elec.cellCount === 0 && !importOpen && emptyCardOpen ? (
          <div className="cv-empty" role="dialog" aria-label="空包引导">
            <button
              type="button"
              className="cv-x"
              title="关掉，自己动手拖电芯（随时可从底部状态栏「＋ 快速开始」再打开）"
              onClick={() => setEmptyCardOpen(false)}
            >✕</button>
            <h4>这个包还没有电芯</h4>
            <p>先从画布左下角的型号条拖一颗进来，或者直接按行列铺一版，再拖箭头做阵列、拉伸箱体。</p>
            <div className="cv-steps">
              <div className="cv-step"><i>1</i>选型号 → 拖进画布</div>
              <div className="cv-step"><i>2</i>「生成布局」按行列批量排布</div>
              <div className="cv-step"><i>3</i>拖绿 / 蓝 / 红箭头阵列复制</div>
            </div>
            <div className="cv-acts">
              <button type="button" className="btn primary" onClick={() => {
                  useStore.getState().resizeGrid(4, 3);
                  say('已生成 4 × 3 布局');
                  window.setTimeout(() => vpRef.current?.fitView(), 60);
                }}>
                生成 4 × 3
              </button>
              <button type="button" className="btn" onClick={() => setImportOpen(true)}>导入 STEP</button>
              <button type="button" className="btn" onClick={() => setNewOpen(true)}>示例工程</button>
            </div>
          </div>
        ) : null}
        {dragBar ? (
          <div className="dragbar" role="dialog" aria-label="拖动确认">
            <span className="dragbar-k">{dragBar.kind === 'cut' ? '开孔' : '元器件'}</span>
            <span className="dragbar-name">{dragBar.label}</span>
            <span className="dragbar-uv">
              u {dragBar.uv[0].toFixed(1)} · v {dragBar.uv[1].toFixed(1)} mm
            </span>
            <button
              type="button"
              className="btn"
              onClick={() => vpRef.current?.cancelPanelDrag()}
            >
              取消 <kbd>Esc</kbd>
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => vpRef.current?.confirmPanelDrag()}
            >
              确定 <kbd>Enter</kbd>
            </button>
          </div>
        ) : null}
        <div className="hud">
          <div className="hud-cell brand">
            <span className="hud-k">电芯</span>
            <span className="hud-v">
              {der.elec.cellCount}
              <small>颗</small>
            </span>
          </div>
          <div className="hud-cell">
            <span className="hud-k">串并 · 电压</span>
            <span className={der.elec.cellCount > 0 ? 'hud-v' : 'hud-v idle'}>
              {der.elec.cellCount > 0 ? `${der.elec.series}S${der.elec.parallel}P` : '—'}
              {der.elec.cellCount > 0 ? <small>{der.elec.voltage}V</small> : null}
            </span>
          </div>
          <div className="hud-cell">
            <span className="hud-k">容量 · 能量</span>
            <span className={der.elec.cellCount > 0 ? 'hud-v' : 'hud-v idle'}>
              {der.elec.cellCount > 0 ? der.elec.capacityAh : '—'}
              {der.elec.cellCount > 0 ? <small>Ah · {der.elec.energyKwh}kWh</small> : null}
            </span>
          </div>
          <div className="hud-cell">
            <span className="hud-k">{der.elec.cellCount > 0 ? '包体尺寸' : '内腔尺寸'}</span>
            <span className="hud-v">
              {der.elec.cellCount > 0
                ? `${der.size.x.toFixed(0)}×${der.size.y.toFixed(0)}×${der.size.z.toFixed(0)}`
                : `${doc.enclosure.w}×${doc.enclosure.h}×${doc.enclosure.d}`}
              <small>mm</small>
            </span>
          </div>
          <div className={`hud-cell ${der.elec.cellCount === 0 ? '' : der.collisions.length > 0 ? 'bad' : 'ok'}`}>
            <span className="hud-k">干涉</span>
            <span className={der.elec.cellCount === 0 ? 'hud-v idle' : 'hud-v'}>
              {der.elec.cellCount === 0 ? (
                '—'
              ) : der.collisions.length > 0 ? (
                <>
                  <i className="hud-dot bad" />
                  {der.collisions.length} 处
                </>
              ) : (
                <>
                  <i className="hud-dot ok" />
                  通过
                </>
              )}
            </span>
          </div>
          {der.holes.issues.length > 0 ? (
            <button
              type="button"
              className={`hud-cell act ${der.holes.badCount > 0 ? 'bad' : 'warn'}`}
              title={`${der.holes.issues.map((i) => i.text).join('\n')}\n\n点一下跳到开孔列表`}
              onClick={() => {
                const tab = [...document.querySelectorAll<HTMLButtonElement>('.ptab')]
                  .find((b) => /设计/.test(b.textContent ?? ''));
                tab?.click();
                window.setTimeout(() => {
                  document.querySelector('.cut-list')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
                }, 90);
              }}
            >
              <span className="hud-k">开孔</span>
              <span className="hud-v">
                <i className={`hud-dot ${der.holes.badCount > 0 ? 'bad' : 'warn'}`} />
                {der.holes.badCount > 0 ? `${der.holes.badCount} 处冲突` : `${der.holes.warnCount} 处告警`}
              </span>
            </button>
          ) : null}
        </div>
        <QuickDock
          der={der}
          open={dockOpen}
          onClose={() => setDockOpen(false)}
          onToast={say}
          onOpenWorkstation={openWorkstation}
        />
        <CellPicker
          compact={compact}
          onDragType={(id) => { dragType.current = id; }}
          onCreateType={() => setTypeDlg(true)}
          onToast={say}
          entryReq={pickerReq}
        />
        <RightPanel
          der={der}
          view={{ box: wallBox, dims, wire: mode === 'wire' }}
          onToggleBox={() => useStore.getState().setView({ wallBox: !wallBox })}
          onToggleDims={() => useStore.getState().setView({ showDims: !dims })}
          onToggleWire={() => useStore.getState().setMode(mode === 'wire' ? 'select' : 'wire')}
          onImmersive={() => setImmersive(true)}
          onShot={onShot}
          onExportParts={onExportParts}
          onExportReport={onExportReport}
          onClose={compact && showPanel ? () => setShowPanel(false) : undefined}
          onToggleSheet={compact ? () => setSheetFull((v) => !v) : undefined}
          onPreview={() => setPreview(true)}
          onExportDxf={onExportDxf}
          onToast={say}
          onExplode={(v) => vpRef.current?.setExplode(v)}
          onPlay={() => vpRef.current?.playAssembly()}
          onRecord={onRecord}
          onGif={onGif}
          openWs={wsTick}
          onPickCell={(entry) => setPickerReq((r) => ({ n: r.n + 1, entry }))}
          onManualCell={() => setTypeDlg(true)}
          onIssue={(ids) => {
            vpRef.current?.showIssues(ids);
            if (ids.length > 0) vpRef.current?.focusCells(ids);
            useStore.getState().select(ids);
          }}
        />
        <NumPanel
          count={der.elec.cellCount}
          onLocate={(no) => {
            for (const pd of der.packs) {
              const c = pd.pack.cells.find((x) => x.no === no);
              if (!c) continue;
              useStore.getState().select([c.id]);
              vpRef.current?.focusCells([c.id]);
              return;
            }
            setToast(`没有编号 ${no} 的电芯`);
          }}
        />
        <div className="view-nav">
          <button type="button" title="上一视角" onClick={() => cycleView(-1)}>‹</button>
          <button type="button" title="下一视角" onClick={() => cycleView(1)}>›</button>
        </div>
        <div className={`keys${keysOpen ? ' open' : ''}`}>
          <button type="button" className="keys-tg" onClick={() => setKeysOpen((v) => !v)} title="操作提示">
            {keysOpen ? '×' : '?'}
          </button>
          {keysOpen ? (
            <div className="keys-box">
              <div className="kb-row"><span>旋转 / 平移 / 缩放</span><i>左键 · 右键 · 滚轮</i></div>
              <div className="kb-row"><span>看底面包围</span><i>继续向下拖（360°）</i></div>
              <div className="kb-row"><span>选中 / 多选</span><i>单击 · Ctrl 单击</i></div>
              <div className="kb-row"><span>框选</span><i>Ctrl + 空白拖拽</i></div>
              <div className="kb-row"><span>移动电芯</span><i>拖拽</i></div>
              <div className="kb-row"><span>升降</span><i>Shift + 拖拽</i></div>
              <div className="kb-row"><span>阵列复制</span><i>拖绿 / 蓝 / 红箭头</i></div>
              <div className="kb-row"><span>复制 / 删除</span><i>Ctrl+D · Del</i></div>
              <div className="kb-row"><span>适配视图</span><i>F</i></div>
              <div className="kb-row"><span>接线模式</span><i>W</i></div>
              <div className="kb-row"><span>测量尺</span><i>M</i></div>
              <div className="kb-row"><span>命令面板（搜动作）</span><i>Ctrl / ⌘ + K</i></div>
            </div>
          ) : null}
        </div>
        {immersive ? (
          <button className="imm-exit" type="button" onClick={() => setImmersive(false)}>退出沉浸 · Esc</button>
        ) : null}
        {refInfo ? (
        <div className="ref-pill" title={`${refInfo.name}（${refInfo.size.map((v) => Math.round(v)).join('×')} mm，缩放 ${refInfo.scale}×）`}>
            <span className="ref-k">参考件</span>
            <em title={refInfo.name}>{refInfo.name.replace(/\.(step|stp|glb|gltf|stl|obj)$/i, '')}</em>
            <button
              type="button"
              className={`ref-align${refPop ? ' on' : ''}`}
              title="参考件对位：缩放 / 显示模式 / 旋转 / 按箱体尺寸对齐"
              onClick={() => setRefPop((v) => !v)}
            >对位</button>
            <button
              type="button"
              className="ref-x"
              title="移除参考件"
              onClick={() => { vpRef.current?.clearReference(); setRefInfo(null); setRefPop(false); void clearRef().catch(() => undefined); }}
            >✕</button>
            {refPop ? (
              <div className="ref-pop">
                <div className="rp-row">
                  <span className="rp-k">缩放</span>
                  <input
                    className="mini-inp"
                    type="number"
                    step={0.1}
                    min={0.01}
                    value={refInfo.scale}
                    onChange={(e) => {
                      const k = Number(e.target.value) || 1;
                      setRefInfo({ ...refInfo, scale: k });
                      vpRef.current?.setReferenceViz({ scale: k });
                    }}
                  />
                  <span className="rp-u">×</span>
                </div>
                <div className="rp-row">
                  <span className="rp-k">显示</span>
                  <div className="seg">
                    {([['shade', '实体'], ['wire', '线框'], ['hidden', '隐藏']] as const).map(([m, l]) => (
                      <button
                        type="button"
                        key={m}
                        className={refViz.mode === m ? 'on' : ''}
                        onClick={() => { setRefViz({ ...refViz, mode: m }); vpRef.current?.setReferenceViz({ mode: m }); }}
                      >{l}</button>
                    ))}
                  </div>
                </div>
                <div className="rp-row">
                  <span className="rp-k">旋转</span>
                  <div className="seg">
                    {[0, 90, 180, 270].map((r) => (
                      <button
                        type="button"
                        key={r}
                        className={refViz.rot === r ? 'on' : ''}
                        onClick={() => { setRefViz({ ...refViz, rot: r }); vpRef.current?.setReferenceViz({ rot: r }); }}
                      >{r}°</button>
                    ))}
                  </div>
                </div>
                <div className="rp-row">
                  <span className="rp-k">对齐</span>
                  <div className="rp-al">
                    {([['宽', 0, der.size.x], ['高', 1, der.size.y], ['深', 2, der.size.z]] as const).map(([l, ax, tgt]) => (
                      <button
                        type="button"
                        key={l}
                        title={`参考件${l}对齐到 ${tgt.toFixed(0)}mm`}
                        onClick={() => {
                          if (!vpRef.current || !refInfo) return;
                          const k = vpRef.current.alignReference(ax, tgt);
                          setRefInfo({ ...refInfo, scale: Math.round(k * 1000) / 1000 });
                        }}
                      >按{l} {tgt.toFixed(0)}</button>
                    ))}
                  </div>
                </div>
                <div className="rp-row">
                  <span className="rp-k">定位</span>
                  <div className="rp-pos">
                    {(['X', 'Y', 'Z'] as const).map((l, i) => (
                      <label key={l} className="cut-num">
                        {l}
                        <input
                          className="mini-inp"
                          type="number"
                          step={1}
                          value={refPos[i]}
                          onChange={(e) => {
                            const p3 = [...refPos] as [number, number, number];
                            p3[i] = Number(e.target.value) || 0;
                            setRefPos(p3);
                            vpRef.current?.setReferencePos(p3);
                          }}
                        />
                      </label>
                    ))}
                    <button
                      type="button"
                      className="mini"
                      title="平移归零"
                      onClick={() => { setRefPos([0, 0, 0]); vpRef.current?.setReferencePos([0, 0, 0]); }}
                    >归零</button>
                  </div>
                </div>
                <div className="rp-row">
                  <span className="rp-k">开孔</span>
                  <div className="rp-cut">
                    <select
                      className="mini-inp"
                      title="在哪个面上开孔"
                      value={refFace}
                      onChange={(e) => setRefFace(e.target.value as 'auto' | PanelKey)}
                    >
                      <option value="auto">自动（最近面）</option>
                      {(Object.keys(PANEL_LABEL) as PanelKey[]).map((k) => (
                        <option key={k} value={k}>{PANEL_LABEL[k]}</option>
                      ))}
                    </select>
                    <label className="cut-num" title="轮廓向外让出的量，抵消网格量化并留装配间隙">
                      余量
                      <input
                        className="mini-inp"
                        type="number"
                        step={0.5}
                        min={0}
                        value={refGrow}
                        onChange={(e) => setRefGrow(Math.max(0, Number(e.target.value) || 0))}
                      />
                    </label>
                    <button type="button" className="mini" title="把工件挪到所选面上、投影居中并贴在外侧，然后开孔" onClick={refStick}>贴面</button>
                    <button type="button" className="mini wide" title="按工件贴在这面上的轮廓开一个多边形孔" onClick={refCut}>按投影开孔</button>
                    <button type="button" className="mini" title="删除由工件生成的开孔" onClick={clearRefCut}>清除</button>
                  </div>
                </div>
                <div className="rp-note">
                  原始 {refInfo.size[0].toFixed(0)}×{refInfo.size[1].toFixed(0)}×{refInfo.size[2].toFixed(0)} mm
                  {vpRef.current?.getReferenceSize()
                    ? ` · 当前 ${(vpRef.current.getReferenceSize() as number[]).map((v) => v.toFixed(0)).join('×')} mm`
                    : ''}
                </div>
              </div>
            ) : null}
        </div>
      ) : null}
        {busy ? (
          <div className="busy-bar">
            <i />
            <span>{busy}</span>
            {busyCancelable ? (
              <button
                type="button"
                className="busy-cancel"
                title="停止解析（WASM 里没有中断点，只能直接杀掉解析线程）"
                onClick={() => {
                  refImportId.current += 1;
                  refImportStop.current?.();
                  void import('../io/meshIO').then((m) => m.cancelStepParse());
                  say('已取消参考件解析');
                }}
              >取消</button>
            ) : null}
          </div>
        ) : null}
        {toast ? <div className="toast">{toast}</div> : null}
      </main>

      <footer className="statusbar">
        <span className="dot" style={{ background: mode === 'wire' ? '#ffb057' : '#37e08a' }} />
        <span className="st-hint">
          {hint || (readOnly ? '只读查看 · 拖动旋转 · 滚轮缩放 · 右键平移 · 导出照常可用' : SHORTCUTS)}
        </span>
        <span className="spacer" />
        {der.elec.cellCount === 0 && !emptyCardOpen ? (
          <button
            type="button"
            className="st-chip go"
            title="重新打开空包引导（生成行列布局 / 导入 STEP / 示例工程）"
            onClick={() => setEmptyCardOpen(true)}
          >＋ 快速开始</button>
        ) : null}
        {selection.length > 0 ? <span className="st-chip on">已选 {selection.length}</span> : null}
        {online ? null : <span className="st-chip off" title="已离线：页面与工程都在本机，照常编辑和导出">离线可用</span>}
        <button
          type="button"
          className={`st-chip lb ${inspBad > 0 ? 'bad' : 'ok'}`}
          title="体检：装配 / 结构 / 电气 / 走线 / 出图 全部检查项"
          onClick={() => setInspOpen(true)}
        >
          {der.elec.cellCount === 0 ? '空工程' : der.collisions.length > 0 ? `${der.collisions.length} 处干涉` : '无干涉'}
          <em>
            {der.elec.cellCount === 0
              ? ' · 拖一颗电芯进来'
              : inspBad > 0
                ? ` · ${inspBad} 项待处理`
                : ' · 体检通过'}
          </em>
        </button>
        <span className="st-sep" />
        <span>{kb()}</span>
        <span className="st-sep" />
        <span><b>{der.elec.cellCount}</b> 节</span>
        <span className="st-sep" />
        {der.elec.cellCount > 0 ? (
          <span>{cm(der.size.x)}×{cm(der.size.y)}×{cm(der.size.z)} cm</span>
        ) : (
          <span title="电芯包为空，显示箱体内腔">
            内腔 {cm(doc.enclosure.w - doc.enclosure.wall * 2)}×{cm(doc.enclosure.h - doc.enclosure.wall * 2)}×{cm(doc.enclosure.d - doc.enclosure.wall * 2)} cm
          </span>
        )}
        <span className="st-sep" />
        <span><b>{der.elec.energyKwh}</b> kWh</span>
      </footer>

      {cmdOpen ? <CommandPalette cmds={cmds} onClose={() => setCmdOpen(false)} /> : null}

      {inspOpen ? (
        <InspectDialog doc={doc} der={der} onClose={() => setInspOpen(false)} onToast={say} />
      ) : null}

      {newOpen ? (
        <NewDocDialog
          onClose={() => setNewOpen(false)}
          onToast={say}
          onCreated={() => {
            setProjId(null);
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
            // 新建后包体与箱体尺寸都可能变，等 derive 推到视口再构图（两次保险，第二次覆盖动画尾巴）
            window.setTimeout(() => vpRef.current?.fitView(), 260);
            window.setTimeout(() => vpRef.current?.fitView(), 620);
          }}
        />
      ) : null}

      {projOpen ? (
        <ProjectsDialog
          doc={doc}
          currentId={projId}
          onClose={() => setProjOpen(false)}
          onOpen={(d, id) => {
            useStore.getState().replaceDoc(d);
            mergeMyLibrary();
            setProjId(id);
            setTimeout(() => vpRef.current?.fitView(), 120);
            say(`已打开「${d.name || '未命名'}」`);
          }}
          onSaved={(id) => setProjId(id)}
          onSay={say}
        />
      ) : null}

      {fitOpen ? <FitDialog onClose={() => setFitOpen(false)} onToast={say} /> : null}
      {famOpen ? <FamilyDialog onClose={() => setFamOpen(false)} onToast={say} /> : null}

      {quoteOpen ? (
        <QuoteDialog
          bom={der.bom}
          meta={{
            project: doc.name || '未命名项目',
            packName: der.active.pack.name || '电池包 A',
            series: der.active.elec.series,
            parallel: der.active.elec.parallel,
            cellCount: der.active.elec.cellCount,
            voltage: der.active.elec.voltage,
            capacityAh: der.active.elec.capacityAh,
            energyKwh: der.active.elec.energyKwh,
            size: [der.size.x, der.size.y, der.size.z],
            weightKg: der.active.elec.weightKg,
          }}
          onClose={() => setQuoteOpen(false)}
          onToast={say}
          onExport={(html) => {
            download(`${doc.name || 'pack'}-报价单.html`, html, 'text/html');
            say('报价单已导出：浏览器打开 → 打印 → 另存为 PDF');
          }}
        />
      ) : null}

      {preview ? (
        <PreviewDialog
          flats={der.flats}
          title={`${doc.name || '未命名'} · 箱体展开图`}
          onClose={() => setPreview(false)}
          onExportDxf={onExportDxf}
        />
      ) : null}
      {typeDlg ? <TypeDialog onClose={() => setTypeDlg(false)} onToast={say} /> : null}
      {importOpen ? (
        <ImportDialog
          onClose={() => setImportOpen(false)}
          onToast={say}
          onOpenProject={onOpenFile}
          onObject={(obj, name) => {
            const r = vpRef.current?.loadReferenceObject(obj, name) ?? null;
            if (r) {
              setRefInfo({ name: r.name, scale: 1, size: r.size });
              persistRef(r.name, 1);
            }
            return r;
          }}
          onApplied={() => {
            window.setTimeout(() => vpRef.current?.fitView(), 120);
          }}
        />
      ) : null}
      {exportOpen ? (
        <ExportDialog
          vp={vpRef.current}
          onClose={() => setExportOpen(false)}
          onToast={say}
          onExport={onExport}
        />
      ) : null}
    </div>
  );
}
