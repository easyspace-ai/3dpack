/**
 * 命令面板的动作清单与匹配（纯逻辑，便于单测）。
 *
 * 为什么要有：功能涨到 60+ 个入口以后，顶栏塞不下、面板要翻页，
 * 「按串并排布」「贴合箱体」「出车间包」这类动作每次都得先想它在哪个 tab 里。
 * Ctrl+K 直接打字找，键盘走完，不离开画布。
 */

export interface Cmd {
  id: string;
  title: string;
  group: '文件' | '视图' | '编辑' | '接线' | '检查';
  /** 右侧提示，通常写快捷键 */
  keys?: string;
  /** 搜索用的额外关键词（同义词、拼音首字母） */
  kw?: string;
  run: () => void;
}

/** 分词全部命中的模糊匹配：q 里每个词都要出现在 title/group/kw 拼成的串里 */
export function matchCommands(cmds: Cmd[], q: string): Cmd[] {
  const toks = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (toks.length === 0) return cmds;
  return cmds.filter((c) => {
    const hay = `${c.title} ${c.group} ${c.kw ?? ''}`.toLowerCase();
    return toks.every((t) => hay.includes(t));
  });
}

/** 上下移动选择（列表循环） */
export function moveIndex(i: number, d: number, len: number): number {
  if (len === 0) return 0;
  return (i + d + len) % len;
}
