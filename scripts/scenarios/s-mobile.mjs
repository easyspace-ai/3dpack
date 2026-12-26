// 场景：手机 390×844 —— 画布占满、抽屉开合、HUD 精简
export default async (t) => {
  await t.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await t.eval(`location.reload()`);
  await t.sleep(5600);
  const closed = await t.eval(`(() => {
    const vp = document.querySelector('.vp')?.getBoundingClientRect();
    const tg = document.querySelector('.panel-tg');
    return { vpW: Math.round(vp?.width||0), vpH: Math.round(vp?.height||0), tg: tg?.textContent?.trim(),
      tgRect: tg ? [Math.round(tg.getBoundingClientRect().left), Math.round(tg.getBoundingClientRect().bottom)] : null,
      hud: document.querySelectorAll('.hud-cell').length,
      hudVisible: [...document.querySelectorAll('.hud-cell')].filter((e)=>e.getBoundingClientRect().width>0).length,
      overflow: document.documentElement.scrollWidth };
  })()`);
  const shot1 = await t.shot('112-mobile-closed');
  await t.eval(`document.querySelector('.panel-tg')?.click()`);
  await t.sleep(700);
  const open = await t.eval(`(() => {
    const p = document.querySelector('.panel.right')?.getBoundingClientRect();
    const vp = document.querySelector('.vp')?.getBoundingClientRect();
    return { panel: p ? [Math.round(p.left), Math.round(p.top), Math.round(p.width), Math.round(p.height)] : null,
      vpH: Math.round(vp?.height||0), tg: document.querySelector('.panel-tg')?.textContent?.trim(),
      tabs: [...document.querySelectorAll('.panel.right .tabs button')].map((e)=>e.textContent) };
  })()`);
  const shot2 = await t.shot('113-mobile-open');
  await t.eval(`document.querySelector('.panel-tg')?.click()`);
  await t.sleep(500);
  const back = await t.eval(`document.querySelector('.panel-tg')?.textContent?.trim()`);
  return { closed, open, back, shot1, shot2 };
};
