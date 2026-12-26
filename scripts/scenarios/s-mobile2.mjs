// 手机抽屉两档高度：58vh / 90vh
export default async (t) => {
  await t.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await t.eval(`location.reload()`);
  await t.sleep(5600);
  await t.eval(`document.querySelector('.panel-tg')?.click()`);
  await t.sleep(600);
  const half = await t.eval(`Math.round(document.querySelector('.panel.right').getBoundingClientRect().height)`);
  const g = await t.shot('114-sheet-half');
  await t.eval(`document.querySelector('.sheet-grip')?.click()`);
  await t.sleep(600);
  const full = await t.eval(`Math.round(document.querySelector('.panel.right').getBoundingClientRect().height)`);
  const tgHidden = await t.eval(`getComputedStyle(document.querySelector('.panel-tg')).display`);
  const g2 = await t.shot('115-sheet-full');
  await t.eval(`document.querySelector('.panel.right .ptab')?.click()`);
  return { half, full, tgHidden, g, g2 };
};
