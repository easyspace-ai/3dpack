// v4.3 工件投影开孔：门板工件 → 贴面 → 开孔 → 展开图确认孔进了钣金
export default async (t) => {
  await t.eval(`localStorage.removeItem('packforge.doc.v3')`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  await t.eval(`(async () => {
    const inp = [...document.querySelectorAll('input[type=file]')].pop();
    const blob = await (await fetch('/samples/door-panel.obj')).blob();
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'door-panel.obj', { type: 'application/octet-stream' }));
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await t.sleep(5000);
  await t.eval(`document.querySelector('.ref-align')?.click()`);
  await t.sleep(400);
  await t.eval(`(() => {
    const sel = document.querySelector('.rp-cut select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, 'front');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await t.sleep(300);
  await t.eval(`[...document.querySelectorAll('.rp-cut button')].find((b)=>/贴面/.test(b.textContent))?.click()`);
  await t.sleep(900);
  await t.eval(`[...document.querySelectorAll('.rp-cut button')].find((b)=>/按投影开孔/.test(b.textContent))?.click()`);
  await t.sleep(2600);
  const toast = await t.eval(`document.querySelector('.toast')?.textContent || ''`);
  const info = await t.eval(`(() => {
    const d = JSON.parse(localStorage.getItem('packforge.doc.v3') || '{}');
    const c = (d.doc?.enclosure?.cutouts ?? []).find((x)=>x.src==='ref');
    return c ? { w: c.w, h: c.h, uv: c.uv, pts: c.poly.length } : null;
  })()`);
  // 关掉浮层，看设计页的展开图入口
  await t.eval(`document.querySelector('.ref-align')?.click()`);
  await t.sleep(300);
  await t.eval(`[...document.querySelectorAll('.rp-tab, .tab')].find((b)=>/设计/.test(b.textContent))?.click()`);
  await t.sleep(600);
  const s3 = await t.shot('186-refcut-design');
  const flatInfo = await t.eval(`(() => {
    const rows = [...document.querySelectorAll('.kv, .kv-row, .row')].map((r)=>r.textContent.trim()).filter(Boolean);
    return rows.filter((r)=>/展开|孔|折弯/.test(r)).slice(0,4);
  })()`);
  return { toast, info, flatInfo, s3 };
};
