// v4.1 产品族：勾 1P/2P/3P → 预览表 → 生成 3 份工程 → 工程库能看到
export default async (t) => {
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  await t.eval(`document.querySelector('.tb.more-btn')?.click()`);
  await t.sleep(400);
  await t.eval(`[...document.querySelectorAll('.more-pop button')].find((b)=>/产品族/.test(b.textContent))?.click()`);
  await t.sleep(700);
  const rows = await t.eval(`[...document.querySelectorAll('.fam-row:not(.fam-head)')].map((r)=>r.textContent)`);
  const s1 = await t.shot('161-family-preview');

  await t.eval(`[...document.querySelectorAll('.modal-foot button')].find((b)=>/生成 /.test(b.textContent))?.click()`);
  await t.sleep(3200);
  const toast = await t.eval(`document.querySelector('.toast')?.textContent || ''`);
  const docName = await t.eval(`document.querySelector('.title-inp')?.value || ''`);
  await t.eval(`document.querySelector('.proj-lib')?.click()`);
  await t.sleep(900);
  const lib = await t.eval(`[...document.querySelectorAll('.proj-item .pi-name, .proj-item b, .pj-name')].map((e)=>e.textContent).slice(0,8)`);
  const s2 = await t.shot('162-family-lib');
  return { rows, toast, docName, lib, s1, s2 };
};
