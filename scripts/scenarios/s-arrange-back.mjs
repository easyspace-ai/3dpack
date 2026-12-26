// 场景：排到 16S2P 再排回 12S1P，确认原有 12S1P 视觉不变
export default async (t) => {
  await t.eval(`localStorage.clear()`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const setIn = (idx, v) => t.eval(`(() => {
    const el = [...document.querySelectorAll('.auto-arr .aa-in')][${idx}];
    if (!el) return null;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, '${v}');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value;
  })()`);
  const go = async (s, p) => {
    await setIn(0, s); await setIn(1, p); await t.sleep(250);
    await t.eval(`document.querySelector('.aa-go')?.click()`);
    await t.sleep(1500);
    return t.eval(`document.querySelector('.hud')?.textContent?.replace(/\\s+/g,' ').trim().slice(0,70)`);
  };
  const a = await go(16, 2);
  const b = await go(12, 1);
  const shot = await t.shot('102-arrange-back');
  return { a, b, shot };
};
