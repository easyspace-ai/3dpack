// v3.5 本机电芯库：新建型号 → 存本机 → 换工程/reload 仍在 → 删除
const setInp = (sel, val) => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(el, ${JSON.stringify(val)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return el.value;
})()`;

export default async (t) => {
  await t.eval(`localStorage.removeItem('packforge.lib.v1')`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const before = await t.eval(`localStorage.getItem('packforge.lib.v1')`);

  // 打开型号库浮层 → 新建
  await t.eval(`document.querySelector('.mod-btn')?.click()`);
  await t.sleep(500);
  await t.eval(`document.querySelector('.lib-new')?.click()`);
  await t.sleep(500);
  const dlg = await t.eval(`!!document.querySelector('.modal-box.narrow')`);
  // 第 2 个 .inp 是「型号」
  await t.eval(`(() => {
    const inps = [...document.querySelectorAll('.modal-box.narrow .inp')];
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    inps[1].value = ''; set.call(inps[1], '测试电芯 T1');
    inps[1].dispatchEvent(new Event('input', { bubbles: true }));
    inps[2]; return inps.length;
  })()`);
  await t.sleep(300);
  await t.eval(`[...document.querySelectorAll('.modal-box.narrow button')].find((b)=>b.textContent.includes('创建并应用'))?.click()`);
  await t.sleep(900);
  const saved = await t.eval(`(() => {
    const raw = localStorage.getItem('packforge.lib.v1');
    const arr = raw ? JSON.parse(raw) : [];
    return { n: arr.length, models: arr.map((x)=>x.model), inBar: [...document.querySelectorAll('.lib-name')].map((e)=>e.textContent), cur: document.querySelector('.mod-name')?.textContent };
  })()`);
  const s1 = await t.shot('119-lib-saved');

  // reload：型号还在（从本机库并回）
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const after = await t.eval(`(() => ({
    n: (JSON.parse(localStorage.getItem('packforge.lib.v1')||'[]')).length,
    models: (JSON.parse(localStorage.getItem('packforge.lib.v1')||'[]')).map((x)=>x.model),
    hasInDoc: [...document.querySelectorAll('.lib-name')].some((e)=>e.textContent.includes('测试电芯 T1')),
  }))()`);
  await t.eval(`document.querySelector('.mod-btn')?.click()`);
  await t.sleep(500);
  const grid = await t.eval(`[...document.querySelectorAll('.lib-card .lib-name')].map((e)=>e.textContent)`);
  const s2 = await t.shot('120-lib-after-reload');

  // 删除：正在用 → 拒绝
  await t.eval(`(() => {
    const cell = [...document.querySelectorAll('.lib-cell')].find((c)=>c.textContent.includes('测试电芯 T1'));
    cell?.querySelector('.lib-del')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  })()`);
  await t.sleep(600);
  const deny = await t.eval(`document.querySelector('.toast')?.textContent || ''`);
  // 换回 LF280K 再删
  await t.eval(`[...document.querySelectorAll('.lib-name')].find((e)=>e.textContent.includes('LF280K'))?.closest('.lib-card')?.click()`);
  await t.sleep(900);
  await t.eval(`document.querySelector('.mod-btn')?.click()`);
  await t.sleep(400);
  await t.eval(`(() => {
    const cell = [...document.querySelectorAll('.lib-cell')].find((c)=>c.textContent.includes('测试电芯 T1'));
    cell?.querySelector('.lib-del')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  })()`);
  await t.sleep(700);
  const del = await t.eval(`(() => ({
    toast: document.querySelector('.toast')?.textContent || '',
    n: (JSON.parse(localStorage.getItem('packforge.lib.v1')||'[]')).length,
    models: (JSON.parse(localStorage.getItem('packforge.lib.v1')||'[]')).map((x)=>x.model),
  }))()`);
  const s3 = await t.shot('121-lib-deleted');
  return { before, dlg, saved, after, grid, deny, del, s1, s2, s3 };
};
