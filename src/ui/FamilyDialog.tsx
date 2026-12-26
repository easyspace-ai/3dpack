import React from 'react';
import { Button } from './fields';
import { useStore } from '../doc/store';
import { typeOf } from '../doc/defaults';
import { derive } from '../doc/derive';
import { familySpecs } from '../domain/templates';
import { listProjects, newProjectId, putProject, uniqueName } from '../io/projectStore';
import { toProject } from '../io/project';

/**
 * 模板与产品族：一个平台（固定串数的箱体），按并数切几档容量，
 * 一次生成 N 份工程存进本机工程库，命名 `平台-51.2V-1P`。
 *
 * 为什么不是"复制粘贴 3 次"：每档的颗数、内腔、BOM 都不一样，
 * 手动改必然漏一处（通常是内腔没跟着变，装不进去）。
 */
export function FamilyDialog(props: {
  onClose: () => void;
  onToast: (s: string) => void;
  /** 生成完通知外层刷新工程库计数 */
  onDone?: () => void;
}): React.ReactElement {
  const doc = useStore((s) => s.doc);
  const pack = doc.packs.find((p) => p.id === doc.activeId) ?? doc.packs[0]!;
  const [typeId, setTypeId] = React.useState(pack.typeId);
  const [platform, setPlatform] = React.useState('SET');
  const [series, setSeries] = React.useState(derive(doc).elec.series || 16);
  const [parallels, setParallels] = React.useState<number[]>([1, 2, 3]);
  const [busy, setBusy] = React.useState(false);
  /** 同一箱体平台：各档内腔取最大档，小档留空用垫块/假件填（储能机架常见做法） */
  const [unify, setUnify] = React.useState(true);

  const type = typeOf(doc, typeId);
  const specs = React.useMemo(
    () => familySpecs(type, platform, series, parallels, pack.gap),
    [type, platform, series, parallels, pack.gap],
  );

  /** 每个方向取所有档的最大值 —— 这样 1P/2P 都塞进 3P 的箱体 */
  const uniSpace = React.useMemo(() => {
    const w = Math.max(0, ...specs.map((x) => x.space.w));
    const h = Math.max(0, ...specs.map((x) => x.space.h));
    const d = Math.max(0, ...specs.map((x) => x.space.d));
    return { w, h, d };
  }, [specs]);

  const toggle = (p: number): void => {
    setParallels((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p].sort((a, b) => a - b)));
  };

  const generate = (): void => {
    if (specs.length === 0 || busy) return;
    setBusy(true);
    void (async () => {
      const st = useStore.getState();
      const before = st.doc;
      const exist = new Map((await listProjects()).map((x) => [x.name, x.id] as const));
      const used = new Set(exist.keys());
      const created: string[] = [];
      let covered = 0;
      try {
        for (const sp of specs) {
          st.loadBlank();
          st.setTypeId(typeId);
          st.arrangeTo(sp.series, sp.parallel);
          const sp3 = unify ? uniSpace : sp.space;
          if (sp3.w > 0) st.setEnc({ w: Math.round(sp3.w), h: Math.round(sp3.h), d: Math.round(sp3.d) });
          // 同名工程直接覆盖，避免反复生成攒出 "SET-…-1P 2 / 3" 这种垃圾条目
          const hit = exist.get(sp.name);
          const nm = hit ? sp.name : uniqueName(sp.name, used);
          if (hit) covered += 1;
          used.add(nm);
          st.rename(nm);
          const d = useStore.getState().doc;
          const der = derive(d);
          await putProject({
            id: hit ?? newProjectId(),
            name: nm,
            updatedAt: Date.now(),
            packs: d.packs.length,
            cells: der.elec.cellCount,
            series: der.elec.series,
            parallel: der.elec.parallel,
            json: toProject(d),
          });
          created.push(nm);
        }
        props.onToast(
          `已生成 ${created.length} 份工程：${created.join('、')}${covered ? `（${covered} 份覆盖了同名工程）` : ''}`,
        );
        props.onDone?.();
      } catch (e) {
        props.onToast(`生成失败：${(e as Error).message}`);
      } finally {
        // 回到用户原来那份，别把预览用的末尾一份留在画布上
        useStore.getState().replaceDoc(before);
        setBusy(false);
        props.onClose();
      }
    })();
  };

  return (
    <div className="modal-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className="modal-box fam-box">
        <div className="modal-head">
          <b>产品族</b>
          <span className="modal-sub">一个平台，几档容量，一次存好</span>
          <span className="spacer" />
          <button type="button" className="numpan-x" onClick={props.onClose}>×</button>
        </div>
        <div className="modal-body">
          <div className="fit-row sel">
            <label><span>电芯型号</span>
              <select className="inp" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                {doc.library.map((t) => (
                  <option key={t.id} value={t.id}>{t.brand} {t.model} · {t.capAh}Ah {t.volt}V</option>
                ))}
              </select>
            </label>
            <label><span>平台名</span>
              <input className="inp" value={platform} onChange={(e) => setPlatform(e.target.value)} placeholder="SET" />
            </label>
          </div>
          <div className="fit-row sel">
            <label><span>串数（同一平台固定）</span>
              <input className="inp" inputMode="decimal" value={series}
                onChange={(e) => setSeries(Math.max(1, Number(e.target.value) || 1))} />
            </label>
            <div className="fam-ps">
              <span>并数档位</span>
              <div className="seg">
                {[1, 2, 3, 4].map((p) => (
                  <button
                    type="button"
                    key={p}
                    className={parallels.includes(p) ? 'on' : ''}
                    onClick={() => toggle(p)}
                  >{p}P</button>
                ))}
              </div>
            </div>
          </div>

          <label className="fam-unify">
            <input type="checkbox" checked={unify} onChange={(e) => setUnify(e.target.checked)} />
            <span>同一箱体平台：各档内腔都取最大档（小档的空位按垫块 / 假件处理）</span>
          </label>

          <div className="fam-tbl">
            <div className="fam-row fam-head">
              <span>规格</span><span className="n">颗数</span><span className="n">电压</span>
              <span className="n">容量</span><span className="n">电量</span><span>推荐内腔 W×H×D</span>
            </div>
            {specs.map((sp) => (
              <div className="fam-row" key={sp.name}>
                <span className="nm">{sp.name}</span>
                <span className="n">{sp.count}</span>
                <span className="n">{sp.voltage}V</span>
                <span className="n">{sp.capacityAh}Ah</span>
                <span className="n">{sp.energyKwh} kWh</span>
                <span className="sz">
                  {(unify ? uniSpace : sp.space).w} × {(unify ? uniSpace : sp.space).h} × {(unify ? uniSpace : sp.space).d} mm
                </span>
              </div>
            ))}
            {specs.length === 0 ? <div className="qt-empty">至少勾一个并数档位</div> : null}
          </div>

          <div className="dlg-note">
            每一档都是独立工程（各自的内腔、BOM、报价），存在本机工程库；生成完会回到你现在这份。
            想改平台就重来一次，别在两份工程上各改一半。
          </div>
        </div>
        <div className="modal-foot dlg-foot">
          <span className="spacer" />
          <Button kind="ghost" onClick={props.onClose}>取消</Button>
          <Button kind="primary" onClick={generate} disabled={busy || specs.length === 0}>
            {busy ? '生成中…' : `生成 ${specs.length} 份工程`}
          </Button>
        </div>
      </div>
    </div>
  );
}
