// v4.2 合规组：体检面板出现「安全」组，且每项带判据原文
export default async (t) => {
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  // 清掉本机草稿 → 首屏就是默认示例工程（顶空 14mm），确认默认配置下安全组全绿
  await t.eval(`localStorage.removeItem('packforge.doc.v3')`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  await t.eval(`document.querySelector('.st-chip.lb')?.click()`);
  await t.sleep(700);
  const opened = await t.eval(`!!document.querySelector('.insp-body')`);
  const groups = await t.eval(`[...document.querySelectorAll('.insp-group')].map((g)=>({
    name: g.querySelector('.insp-gname')?.textContent || '',
    rows: [...g.querySelectorAll('.insp-row')].map((r)=>r.textContent.slice(0,150)),
  }))`);
  const shot = await t.shot('171-safety-group');
  return { groups, shot };
};
