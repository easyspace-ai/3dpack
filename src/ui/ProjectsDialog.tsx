import React from 'react';
import type { Doc } from '../doc/types';
import { toProject } from '../io/project';
import { Button } from './fields';
import {
  deleteProject,
  getProject,
  listProjects,
  newProjectId,
  putProject,
  uniqueName,
  type ProjectMeta,
} from '../io/projectStore';

/**
 * 我的工程：本机多方案存档（IndexedDB），支持新建 / 保存 / 另存 / 切换 / 重命名 / 删除。
 * 不上传任何数据；导出的 .json 仍可发给别人。
 */
export function ProjectsDialog(props: {
  onClose: () => void;
  doc: Doc;
  /** 当前关联的方案 id（null = 还没存过） */
  currentId: string | null;
  onOpen: (doc: Doc, id: string) => void;
  onSaved: (id: string) => void;
  onSay: (s: string) => void;
}): React.ReactElement {
  const [list, setList] = React.useState<ProjectMeta[] | null>(null);
  const [name, setName] = React.useState(props.doc.name || '未命名项目');
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [renameTo, setRenameTo] = React.useState('');

  const refresh = React.useCallback((): void => {
    void listProjects().then(setList).catch(() => setList([]));
  }, []);
  React.useEffect(refresh, [refresh]);

  const summary = (): { packs: number; cells: number; series: number; parallel: number } => {
    const packs = props.doc.packs.length;
    const cells = props.doc.packs.reduce((s, p) => s + p.cells.length, 0);
    const p0 = props.doc.packs[0];
    return { packs, cells, series: p0?.cells.length ?? 0, parallel: p0?.parallel ?? 1 };
  };

  /** 保存当前工程：有关联 id 就覆盖，没有就新建（同名自动加序号） */
  const saveCurrent = async (asNew: boolean): Promise<void> => {
    const base = summary();
    const isNew = asNew || !props.currentId;
    const id = isNew ? newProjectId() : (props.currentId as string);
    let nm = (name || '未命名项目').trim();
    if (isNew) {
      nm = uniqueName(nm, (list ?? []).map((p) => p.name));
      setName(nm);
    }
    try {
      await putProject({
        id,
        name: nm,
        updatedAt: Date.now(),
        packs: base.packs,
        cells: base.cells,
        series: base.series,
        parallel: base.parallel,
        json: toProject({ ...props.doc, name: nm }),
      });
      props.onSaved(id);
      refresh();
      props.onSay(isNew ? `已存为新方案「${nm}」` : `已保存「${nm}」`);
    } catch (e) {
      props.onSay(`保存失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const openRec = async (id: string): Promise<void> => {
    const rec = await getProject(id);
    if (!rec) return;
    try {
      const { fromProject } = await import('../io/project');
      props.onOpen(fromProject(rec.json), id);
      props.onClose();
    } catch (e) {
      props.onSay(`打开失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const duplicate = async (id: string): Promise<void> => {
    const rec = await getProject(id);
    if (!rec) return;
    const nid = newProjectId();
    await putProject({ ...rec, id: nid, name: `${rec.name} 副本`, updatedAt: Date.now() });
    refresh();
    props.onSay(`已复制「${rec.name}」`);
  };

  const rename = async (id: string): Promise<void> => {
    const rec = await getProject(id);
    const nm = renameTo.trim();
    if (!rec || !nm) { setRenaming(null); return; }
    await putProject({ ...rec, name: nm, updatedAt: rec.updatedAt });
    setRenaming(null);
    refresh();
    if (id === props.currentId) props.onSay(`已重命名为「${nm}」`);
  };

  const remove = async (id: string): Promise<void> => {
    await deleteProject(id);
    refresh();
    props.onSay('已删除该方案');
  };

  const fmt = (ms: number): string => {
    const d = new Date(ms);
    const p = (n: number): string => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  return (
    <div className="modal-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className="modal-box proj-box">
        <div className="modal-head">
          <b>我的工程</b>
          <span className="modal-sub">存在本机浏览器（IndexedDB），不上传</span>
          <span className="spacer" />
          <button type="button" className="numpan-x" onClick={props.onClose}>×</button>
        </div>

        <div className="proj-save">
          <input
            className="proj-name"
            value={name}
            placeholder="方案名称"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void saveCurrent(!props.currentId); }}
          />
          <Button kind="primary" onClick={() => void saveCurrent(false)}>
            {props.currentId ? '保存当前' : '存为本机方案'}
          </Button>
          {props.currentId ? (
            <Button kind="ghost" onClick={() => void saveCurrent(true)}>另存为</Button>
          ) : null}
        </div>
        <p className="tip proj-tip">
          编辑中的工程会自动留一份草稿（刷新不丢）；这里是手动存档，用来放多个方案反复切换。
        </p>

        <div className="proj-list">
          {list === null ? (
            <div className="proj-empty">正在读取本机方案…</div>
          ) : list.length === 0 ? (
            <div className="proj-empty">
              本机还没有存档方案。点上面「存为本机方案」，之后可以在这里一键切回来。
            </div>
          ) : (
            list.map((it) => (
              <div key={it.id} className={`proj-row${it.id === props.currentId ? ' cur' : ''}`}>
                <div className="pr-main">
                  {renaming === it.id ? (
                    <input
                      className="pr-rename"
                      autoFocus
                      value={renameTo}
                      onChange={(e) => setRenameTo(e.target.value)}
                      onBlur={() => void rename(it.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void rename(it.id);
                        if (e.key === 'Escape') setRenaming(null);
                      }}
                    />
                  ) : (
                    <b title={it.name}>{it.name}</b>
                  )}
                  <em>
                    {fmt(it.updatedAt)} · {it.packs} 包 · {it.cells} 芯
                    {it.series > 0 ? ` · ${it.series}S${it.parallel}P` : ''}
                    {it.id === props.currentId ? ' · 当前' : ''}
                  </em>
                </div>
                <div className="pr-act">
                  <button type="button" className="pr-open" onClick={() => void openRec(it.id)}>打开</button>
                  <button
                    type="button"
                    onClick={() => { setRenaming(it.id); setRenameTo(it.name); }}
                  >改名</button>
                  <button type="button" onClick={() => void duplicate(it.id)}>复制</button>
                  <button type="button" className="pr-del" onClick={() => void remove(it.id)}>删除</button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="proj-foot">
          <span>离线也能用：方案存在本机，清浏览器数据会一起清掉，重要方案请「导出 → 工程文件 .json」留底。</span>
        </div>
      </div>
    </div>
  );
}
