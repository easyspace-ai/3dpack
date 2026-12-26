// 场景：手机竖屏 390×844，看 Lite 布局
export default async (t) => {
  await t.send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
  });
  await t.eval(`localStorage.clear()`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const shot0 = await t.shot('90-mobile');
  const box = await t.eval(`(() => {
    const r = document.querySelector('.panel.right')?.getBoundingClientRect();
    const s = document.querySelector('.stage')?.getBoundingClientRect();
    return { panel: r ? [Math.round(r.x), Math.round(r.width)] : null, stage: s ? [Math.round(s.width)] : null,
             scrollW: document.documentElement.scrollWidth };
  })()`);
  return { shot0, box };
};
