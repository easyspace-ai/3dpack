export default async (t) => {
  await t.eval(`localStorage.clear()`);
  await t.eval(`location.reload()`);
  await t.sleep(4800);
  await t.eval(`(() => {
    const k = 'packforge.doc.v3';
    const f = JSON.parse(localStorage.getItem(k));
    const p = f.doc.packs[0];
    p.bms.auto = false; p.bms.panel = 'top'; p.bms.uv = [-40, 0]; p.bms.rotate = 90;
    localStorage.setItem(k, JSON.stringify(f));
    location.reload();
  })()`);
  await t.sleep(4800);
  await t.clickText('显示', 'button');
  await t.sleep(300);
  await t.clickText('剖切一半', 'button');
  await t.sleep(800);
  // 等轴
  await t.clickText('等轴', 'button');
  await t.sleep(700);
  const shot0 = await t.shot('60-bms-iso-cut');
  return { shot0 };
};
