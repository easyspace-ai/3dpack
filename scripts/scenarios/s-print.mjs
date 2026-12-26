// 场景：设计页 → 确保「走线 / 汇流排」展开 → 点「1:1 打印纸样」
export default async (t) => {
  await t.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: '/tmp/pf-dl' });
  await t.eval(`localStorage.clear()`);
  await t.eval(`location.reload()`);
  await t.sleep(5000);
  await t.clickText('设计', 'button');
  await t.sleep(400);
  const ensure = await t.eval(`(() => {
    const has = () => [...document.querySelectorAll('button')].some((e) => e.textContent.includes('1:1 打印纸样'));
    if (has()) return 'already';
    const h = [...document.querySelectorAll('button.sec-head')].find((e) => /走线 ?\\/ ?汇流排/.test(e.textContent));
    if (!h) return 'no-head';
    h.click();
    return 'clicked';
  })()`);
  await t.sleep(700);
  const shot0 = await t.shot('80-print-bar');
  const clicked = await t.eval(`(() => {
    const b = [...document.querySelectorAll('button')].find((e) => e.textContent.includes('1:1 打印纸样'));
    if (!b) return false;
    b.click();
    return true;
  })()`);
  await t.sleep(2200);
  return { ensure, clicked, shot0 };
};
