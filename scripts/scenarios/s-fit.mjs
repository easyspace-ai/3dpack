// v4.1 反推布局：给仓算芯 → 选二层方案 → 套用 → 芯数/串并/内腔跟着变
const setInp = (sel, val) => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return 'no-el';
  const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  d.set.call(el, ${JSON.stringify(String(val))});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return el.value;
})()`;

export default async (t) => {
  await t.eval(`location.reload()`);
  await t.sleep(5200);

  await t.eval(`[...document.querySelectorAll('.io-group .tb')].find((b)=>/反推/.test(b.textContent))?.click()`);
  await t.sleep(700);
  const cards = await t.eval(`[...document.querySelectorAll('.fit-card')].map((c)=>c.textContent)`);
  const s1 = await t.shot('151-fit-space');

  // 改成固定仓 600×460×400，看两层方案
  const ins = await t.eval(`document.querySelectorAll('.fit-row.three .inp').length`);
  await t.eval(setInp('.fit-row.three .inp:nth-of-type(1)', 600));
  await t.eval(`(() => {
    const list = [...document.querySelectorAll('.fit-row.three .inp')];
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    [[0,600],[1,460],[2,400]].forEach(([i,v]) => { if (list[i]) { d.set.call(list[i], String(v)); list[i].dispatchEvent(new Event('input',{bubbles:true})); } });
  })()`);
  await t.sleep(400);
  const cards2 = await t.eval(`[...document.querySelectorAll('.fit-card')].map((c)=>c.textContent)`);
  const s2 = await t.shot('152-fit-two-layers');

  // 选第二个方案（两层）并套用
  await t.eval(`document.querySelectorAll('.fit-card')[1]?.click()`);
  await t.sleep(300);
  const sum = await t.eval(`document.querySelector('.fit-sum')?.textContent || ''`);
  await t.eval(`[...document.querySelectorAll('.modal-foot button')].find((b)=>/套用到当前包/.test(b.textContent))?.click()`);
  await t.sleep(1500);
  const after = await t.eval(`document.querySelector('footer')?.textContent || ''`);
  const hud = await t.eval(`document.querySelector('.hud, .cards, .top .proj-meta')?.textContent || ''`);
  const s3 = await t.shot('153-fit-applied');
  return { ins, cards, cards2, sum, after: after.slice(0, 90), hud: hud.slice(0, 80), s1, s2, s3 };
};
