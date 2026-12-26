// 场景：出车间包 —— 点导出面板第一项，检查下载的 zip 目录结构
export default async (t) => {
  await t.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: '/tmp/pf-dl' });
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  await t.eval(`(() => { [...document.querySelectorAll('button')].find((b)=>b.textContent.trim()==='导出')?.click(); return 1; })()`);
  await t.sleep(600);
  const first = await t.eval(`document.querySelector('.imp-modes .exp-mode b')?.textContent`);
  await t.eval(`document.querySelector('.imp-modes .exp-mode')?.click()`);
  await t.sleep(3500);
  const toast = await t.eval(`document.querySelector('.toast')?.textContent`);
  const shot = await t.shot('107-kit');
  return { first, toast, shot };
};
