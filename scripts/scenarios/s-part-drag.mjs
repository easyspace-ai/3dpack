// 场景：拖动元器件 → 出现「取消 / 确定」条 → Enter 落库；再拖一次 → Esc 取消
export default async (t) => {
  await t.clickText('设计', 'button');
  await t.clickText('显示屏+', 'button');
  await t.eval(`(() => {
    const card = [...document.querySelectorAll('.part-card')].pop();
    const sel = card.querySelector('select');
    const opt = [...sel.options].find((o) => o.textContent.includes('顶面'));
    sel.value = opt.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await t.sleep(600);

  const readUV = `(() => {
    const card = [...document.querySelectorAll('.part-card')].pop();
    const nums = [...card.querySelectorAll('input')].slice(4, 6).map((i) => i.value);
    return nums;
  })()`;

  const before = await t.eval(readUV);

  // 抓住顶面上的显示屏往左下拖
  await t.drag([600, 272], [430, 350], 12);
  const bar = await t.eval(`(() => { const d = document.querySelector('.dragbar'); return d ? d.innerText.replace(/\\n/g, ' ') : null; })()`);
  const hintPending = await t.eval(`(() => document.querySelector('footer').innerText.split('\\n')[0])()`);
  const shotPending = await t.shot('20-pending');

  await t.key('Enter', 'Enter', 13);
  const afterEnter = await t.eval(readUV);
  const barAfterEnter = await t.eval(`(() => !!document.querySelector('.dragbar'))()`);
  const hintCommitted = await t.eval(`(() => document.querySelector('footer').innerText.split('\\n')[0])()`);
  const shotCommitted = await t.shot('21-committed');

  // 第二次：拖完按 Esc 应该回到原位
  await t.drag([430, 350], [560, 240], 12);
  const bar2 = await t.eval(`(() => !!document.querySelector('.dragbar'))()`);
  await t.key('Escape', 'Escape', 27);
  const afterEsc = await t.eval(readUV);
  const barAfterEsc = await t.eval(`(() => !!document.querySelector('.dragbar'))()`);

  return { before, bar, hintPending, shotPending, afterEnter, barAfterEnter, hintCommitted, shotCommitted, bar2, afterEsc, barAfterEsc };
};
