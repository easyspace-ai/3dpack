// 场景：加一个元器件到顶面，截图定位它；用于手眼标定
export default async (t) => {
  await t.clickText('设计', 'button');
  await t.clickText('显示屏+', 'button');
  await t.sleep(500);
  // 把新元器件贴到顶面（盖板）
  const moved = await t.eval(`(() => {
    const cards = [...document.querySelectorAll('.part-card')];
    const card = cards[cards.length - 1];
    const sel = card.querySelector('select');
    const opt = [...sel.options].find((o) => o.textContent.includes('顶面'));
    sel.value = opt.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return opt.textContent;
  })()`);
  await t.sleep(600);
  const shot = await t.shot('10-part-on-top');
  const info = await t.eval(`(() => {
    const card = [...document.querySelectorAll('.part-card')].pop();
    const inputs = [...card.querySelectorAll('input')];
    return { label: inputs[0]?.value, nums: inputs.slice(1).map((i) => i.value) };
  })()`);
  return { moved, shot, info };
};
