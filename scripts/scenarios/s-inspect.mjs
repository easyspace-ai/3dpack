// 场景：体检中心 —— 打开、读条数、只看问题项、点「贴合」修复
export default async (t) => {
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const chip = await t.eval(`document.querySelector('.st-chip.lb')?.textContent?.trim()`);
  await t.eval(`document.querySelector('.st-chip.lb')?.click()`);
  await t.sleep(600);
  const head = await t.eval(`document.querySelector('.insp-count')?.textContent?.trim()`);
  const rows = await t.eval(`[...document.querySelectorAll('.insp-row')].map((r) => ({
    lv: r.className.replace('insp-row','').trim(),
    t: r.querySelector('b')?.textContent,
    fix: r.querySelector('.insp-fix')?.textContent || '',
  }))`);
  const shot1 = await t.shot('108-insp');
  await t.eval(`(() => { document.querySelector('.insp-toggle input').click(); return 1; })()`);
  await t.sleep(400);
  const onlyBad = await t.eval(`document.querySelectorAll('.insp-row').length`);
  return { chip, head, rows, onlyBad, shot1 };
};
