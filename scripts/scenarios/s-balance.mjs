// 场景：看采样线渲染 + 校验里的六向余量；顺带关掉再开
export default async (t) => {
  await t.eval(`localStorage.clear()`);
  await t.eval(`location.reload()`);
  await t.sleep(4500);
  const shot0 = await t.shot('50-balance');
  await t.clickText('设计', 'button');
  const info = await t.eval(`(() => {
    const tip = [...document.querySelectorAll('.tip')].map((e) => e.textContent).find((s) => s && s.includes('芯'));
    return tip || null;
  })()`);
  // 校验页看余量
  await t.clickText('数据', 'button');
  const clr = await t.eval(`(() => [...document.querySelectorAll('.clr')].map((e) => e.textContent.trim()))()`);
  const shot1 = await t.shot('51-clearance');
  return { info, clr, shot0, shot1 };
};
