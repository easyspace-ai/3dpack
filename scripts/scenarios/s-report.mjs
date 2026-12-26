// 场景：导出工程报告（A4 单页）
export default async (t) => {
  await t.eval(`localStorage.clear()`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  await t.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: '/tmp/pf-dl' });
  await t.clickText('导出');
  await t.sleep(500);
  const open = await t.shot('98-export-panel');
  await t.eval(`(() => {
    const b = [...document.querySelectorAll('.imp-mode')].find((x) => x.textContent.includes('工程报告'));
    b?.click(); return !!b;
  })()`);
  await t.sleep(2500);
  return { open };
};
