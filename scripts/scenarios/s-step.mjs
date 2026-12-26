// v3.7 装配 STEP 导出：导出面板点一下 → 下载 .step（零件数 / 三角数 / 体积）
export default async (t) => {
  await t.eval(`location.reload()`);
  await t.sleep(5200);

  // 下载目录
  await t.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: '/tmp/pf-dl' });

  // 打开导出面板
  await t.eval(`document.querySelector('.tb.acc')?.click()`);
  await t.sleep(600);
  const items = await t.eval(`[...document.querySelectorAll('.modal-box .imp-mode b')].map((e)=>e.textContent)`);
  const s1 = await t.shot('125-step-panel');

  // 点「装配 .step」
  await t.eval(`[...document.querySelectorAll('.modal-box .imp-mode')].find((b)=>/装配 \\.step/.test(b.textContent))?.click()`);
  await t.sleep(8000);

  const toast = await t.eval(`document.querySelector('.toast, .st-hint')?.textContent || ''`);
  const s2 = await t.shot('126-step-done');
  return { items, toast, s1, s2 };
};
