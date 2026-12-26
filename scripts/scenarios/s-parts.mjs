// 场景：分件 ZIP 导出——落盘到 /tmp/pf-dl，供 unzip 校验
export default async (t) => {
  await t.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: '/tmp/pf-dl' });
  await t.eval(`localStorage.clear()`);
  await t.eval(`location.reload()`);
  await t.sleep(5000);
  await t.clickText('导出', 'button');
  await t.sleep(600);
  await t.eval(`(() => { const b=[...document.querySelectorAll('button.imp-mode')].find(e=>e.textContent.includes('分件')); if(b) b.click(); return !!b; })()`);
  await t.sleep(3500);
  const toast = await t.eval(`(() => (document.querySelector('.toast')?.textContent || '').trim())()`);
  const shot = await t.shot('70-parts');
  return { toast, shot };
};
