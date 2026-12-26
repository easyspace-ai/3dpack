// 场景：我的工程 —— 存方案 / 列表 / 复制 / 打开
export default async (t) => {
  await t.eval(`(async () => {
    localStorage.clear();
    const dbs = await indexedDB.databases();
    for (const d of dbs) if (d.name) indexedDB.deleteDatabase(d.name);
    return 1;
  })()`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  await t.eval(`document.querySelector('.proj-lib')?.click()`);
  await t.sleep(600);
  const empty = await t.eval(`document.querySelector('.proj-empty')?.textContent?.trim().slice(0, 40)`);
  // 存为方案
  await t.eval(`(() => {
    const b = [...document.querySelectorAll('.proj-save button')][0];
    b?.click(); return b?.textContent;
  })()`);
  await t.sleep(900);
  const afterSave = await t.eval(`(() => ({
    rows: [...document.querySelectorAll('.proj-row .pr-main b')].map((e) => e.textContent),
    meta: document.querySelector('.proj-row .pr-main em')?.textContent,
    cur: document.querySelector('.proj-row.cur') ? 1 : 0,
  }))()`);
  // 复制一份
  await t.eval(`(() => {
    const rows = [...document.querySelectorAll('.proj-row')];
    const btn = rows[0] && [...rows[0].querySelectorAll('.pr-act button')].find((b) => b.textContent === '复制');
    btn?.click(); return !!btn;
  })()`);
  await t.sleep(900);
  const afterDup = await t.eval(`[...document.querySelectorAll('.proj-row .pr-main b')].map((e) => e.textContent)`);
  const shot = await t.shot('105-projects');
  return { empty, afterSave, afterDup, shot };
};
