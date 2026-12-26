// 场景：工程库切换 —— A(12S1P) 存档 → 排成 16S2P 存为新方案 → 打开 A 应回到 12 芯
export default async (t) => {
  await t.eval(`(async () => {
    localStorage.clear();
    const dbs = await indexedDB.databases();
    for (const d of dbs) if (d.name) indexedDB.deleteDatabase(d.name);
    return 1;
  })()`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const hud = () => t.eval(`document.querySelector('.hud')?.textContent?.replace(/\\s+/g,' ').trim().slice(0,40)`);
  const openLib = async () => { await t.eval(`document.querySelector('.proj-lib')?.click()`); await t.sleep(600); };
  // 1) 存 A
  await openLib();
  await t.eval(`(() => { const b = [...document.querySelectorAll('.proj-save button')][0]; b?.click(); return !!b; })()`);
  await t.sleep(800);
  await t.eval(`document.querySelector('.numpan-x')?.click()`);
  await t.sleep(400);
  // 2) 排成 16S2P
  await t.eval(`(() => {
    const ins = [...document.querySelectorAll('.auto-arr .aa-in')];
    const set = (el, v) => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; s.call(el, v); el.dispatchEvent(new Event('input',{bubbles:true})); };
    set(ins[0], 16); set(ins[1], 2);
  })()`);
  await t.sleep(300);
  await t.eval(`document.querySelector('.aa-go')?.click()`);
  await t.sleep(1500);
  const hud32 = await hud();
  // 3) 另存为 B
  await openLib();
  await t.eval(`(() => { const bs=[...document.querySelectorAll('.proj-save button')]; const b=bs.find(x=>x.textContent==='另存为'); b?.click(); return !!b; })()`);
  await t.sleep(900);
  const rows = await t.eval(`[...document.querySelectorAll('.proj-row .pr-main b')].map((e)=>e.textContent)`);
  // 4) 打开 A（12S1P 那条）
  await t.eval(`(() => {
    const rows=[...document.querySelectorAll('.proj-row')];
    const a=rows.find(r=>r.querySelector('.pr-main em')?.textContent.includes('12 芯'));
    const b=a && [...a.querySelectorAll('.pr-act button')].find(x=>x.textContent==='打开');
    b?.click(); return !!b;
  })()`);
  await t.sleep(1800);
  const hudA = await hud();
  const shot = await t.shot('106-projects-switch');
  return { hud32, rows, hudA, shot };
};
