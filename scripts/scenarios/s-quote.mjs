// v3.8 报价单：导出面板 → 报表价单 → 填两个价 → 合计变化 → 导出 HTML 落盘
const setInp = (sel, val) => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return 'no-el';
  const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  d.set.call(el, ${JSON.stringify(String(val))});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return el.value;
})()`;

export default async (t) => {
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  await t.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: '/tmp/pf-dl' });

  await t.eval(`document.querySelector('.tb.acc')?.click()`);
  await t.sleep(600);
  const items = await t.eval(`[...document.querySelectorAll('.modal-box .imp-mode b')].map((e)=>e.textContent)`);
  const s1 = await t.shot('131-quote-entry');

  await t.eval(`[...document.querySelectorAll('.modal-box .imp-mode')].find((b)=>/报价单/.test(b.textContent))?.click()`);
  await t.sleep(800);
  const rows = await t.eval(`document.querySelectorAll('.quote-tbl .qt-row:not(.qt-head)').length`);
  const s2 = await t.shot('132-quote-dialog');

  const before = await t.eval(`document.querySelector('.qs-r')?.textContent || ''`);

  // 前两行填价：电芯 100/颗、第二行 3/单位
  const r1 = await t.eval(setInp('.qt-row:not(.qt-head) .qt-inp', 100));
  await t.sleep(300);
  const inputs = await t.eval(`[...document.querySelectorAll('.qt-row:not(.qt-head)')].map((r)=>({ item: r.children[0].textContent, key: r.children[1].textContent })).slice(0,4)`);
  await t.eval(`(() => {
    const rows = [...document.querySelectorAll('.qt-row:not(.qt-head)')];
    const el = rows[1]?.querySelector('.qt-inp');
    if (!el) return 'no';
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    d.set.call(el, '25'); el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
    return el.value;
  })()`);
  await t.sleep(400);
  const after = await t.eval(`document.querySelector('.qs-r')?.textContent || ''`);
  const s3 = await t.shot('133-quote-filled');

  await t.eval(`[...document.querySelectorAll('.modal-box button, .quote-box button')].find((b)=>/导出报价单/.test(b.textContent))?.click()`);
  await t.sleep(1200);
  const toast = await t.eval(`document.querySelector('.toast, .st-hint')?.textContent || ''`);
  const s4 = await t.shot('134-quote-out');
  return { items, rows, first: r1, inputs, before, after, toast, s1, s2, s3, s4 };
};
