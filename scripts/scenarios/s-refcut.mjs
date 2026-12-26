// v4.3 工件投影开孔：导入 STEP 工件 → 平移 → 按投影在箱壁上开多边形孔 → 清除
export default async (t) => {
  await t.eval(`localStorage.removeItem('packforge.doc.v3')`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);

  // 1) 用页面内 DataTransfer 塞一个 STEP 进参考件文件框
  const loaded = await t.eval(`(async () => {
    const inp = document.querySelector('input[type=file][accept*="step"], input[type=file][accept*="stp"]')
      || [...document.querySelectorAll('input[type=file]')].pop();
    if (!inp) return 'no-input';
    const res = await fetch('/samples/door-panel.obj');
    const blob = await res.blob();
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'door-panel.obj', { type: 'application/octet-stream' }));
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return 'sent';
  })()`);
  await t.sleep(6000);
  const refName = await t.eval(`document.querySelector('.ref-chip em')?.textContent || ''`);

  // 2) 打开对位浮层
  await t.eval(`document.querySelector('.ref-align')?.click()`);
  await t.sleep(500);
  const rows = await t.eval(`[...document.querySelectorAll('.ref-pop .rp-k')].map((e)=>e.textContent)`);

  // 3) 开孔面选 front，余量 1，点「按投影开孔」
  await t.eval(`(async () => {
    const sel = document.querySelector('.rp-cut select');
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    set.call(sel, 'front');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  // 先把工件贴到该面居中，再按投影开孔
  await t.eval(`[...document.querySelectorAll('.rp-cut button')].find((b)=>/贴面/.test(b.textContent))?.click()`);
  await t.sleep(900);
  const stickPos = await t.eval(`(() => [...document.querySelectorAll('.rp-pos input')].map((i)=>Number(i.value)))()`);
  await t.eval(`[...document.querySelectorAll('.rp-cut button')].find((b)=>/按投影开孔/.test(b.textContent))?.click()`);
  await t.sleep(2600);

  const after = await t.eval(`(() => {
    const d = JSON.parse(localStorage.getItem('packforge.doc.v3') || '{}');
    const cs = (d.doc?.enclosure?.cutouts ?? []).filter((c) => c.src === 'ref');
    return {
      n: cs.length,
      label: cs[0]?.label,
      panel: cs[0]?.panel,
      kind: cs[0]?.kind,
      w: cs[0]?.w,
      h: cs[0]?.h,
      pts: cs[0]?.poly?.length,
      uv: cs[0]?.uv,
      toast: document.querySelector('.toast')?.textContent || '',
    };
  })()`);
  const s1 = await t.shot('181-refcut-done');

  const s2 = await t.shot('185-refcut-front');
  // 4) 清除
  await t.eval(`[...document.querySelectorAll('.rp-cut button')].find((b)=>/清除/.test(b.textContent))?.click()`);
  await t.sleep(2600);
  const cleared = await t.eval(`(() => {
    const d = JSON.parse(localStorage.getItem('packforge.doc.v3') || '{}');
    return (d.doc?.enclosure?.cutouts ?? []).filter((c) => c.src === 'ref').length;
  })()`);
  return { loaded, refName, rows, stickPos, after, cleared, s1, s2 };
};
