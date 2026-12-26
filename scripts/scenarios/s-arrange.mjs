// 场景：按串并自动排布（16S2P = 32 芯）
export default async (t) => {
  await t.eval(`localStorage.clear()`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const before = await t.eval(`document.querySelector('.hud')?.textContent?.replace(/\\s+/g,' ').trim().slice(0,60)`);
  // 面板在「参数」页，电池组段默认展开
  const set = (idx, v) => t.eval(`(() => {
    const ins = [...document.querySelectorAll('.auto-arr .aa-in')];
    const el = ins[${idx}];
    if (!el) return null;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, '${v}');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value;
  })()`);
  await set(0, 16);
  await set(1, 2);
  await t.sleep(300);
  const label = await t.eval(`document.querySelector('.aa-go')?.textContent?.trim()`);
  await t.eval(`document.querySelector('.aa-go')?.click()`);
  await t.sleep(1800);
  const after = await t.eval(`(() => ({
    hud: document.querySelector('.hud')?.textContent?.replace(/\\s+/g,' ').trim().slice(0,80),
    en: document.querySelector('.enc-badge')?.textContent?.trim() || null,
    interfer: [...document.querySelectorAll('.hud-cell')].map((e) => e.textContent.replace(/\\s+/g,' ').trim())[4] || null,
  }))()`);
  const shot = await t.shot('101-arrange');
  return { before, label, after, shot };
};
