// v3.4 分享链接：导出复制 → 带 hash 打开 → 横幅 → 打开方案
export default async (t) => {
  await t.eval(`navigator.clipboard && navigator.clipboard.writeText ? 1 : 0`);
  await t.send('Browser.grantPermissions', { origin: 'http://127.0.0.1:5178', permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }).catch(() => {});
  await t.sleep(400);
  // 先把工程改个名，便于确认「对方打开」真的换了方案
  const nm = await t.eval(`(() => {
    const el = document.querySelector('.title-inp');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(el, '分享测试 16S2P');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value;
  })()`);
  await t.sleep(500);
  // 打开导出面板 → 点分享链接
  await t.eval(`[...document.querySelectorAll('.tb')].find((b)=>b.textContent.includes('导出'))?.click()`);
  await t.sleep(500);
  await t.eval(`[...document.querySelectorAll('.imp-mode')].find((b)=>b.textContent.includes('分享链接'))?.click()`);
  await t.sleep(900);
  const st = await t.eval(`(() => {
    const out = document.querySelector('.share-bar.out .sb-inp');
    return { nm: document.querySelector('.title-inp')?.value, toast: document.querySelector('.toast')?.textContent || '',
      outLen: out ? out.value.length : 0, outHead: out ? out.value.slice(-40) : '' };
  })()`);
  const shot1 = await t.shot('116-share-out');
  // 把链接塞到地址栏再重载，模拟对方打开
  const hash = await t.eval(`(() => { const el = document.querySelector('.share-bar.out .sb-inp'); return el ? el.value.slice(el.value.indexOf('#')) : ''; })()`);
  if (!hash) return { st, shot1, note: '没拿到链接' };
  // 换 query 逼一次完整加载（同 URL 只改 hash 不会重新执行脚本）
  await t.send('Page.navigate', { url: 'http://127.0.0.1:5178/?peer=1' + hash });
  await t.sleep(5200);
  const bar = await t.eval(`(() => {
    const b = document.querySelector('.share-bar:not(.out)');
    return b ? { txt: b.textContent, name: b.querySelector('.sb-nm')?.textContent } : null;
  })()`);
  const shot2 = await t.shot('117-share-in');
  // 改名后打开，确认 HUD 与工程名跟着变
  await t.eval(`(() => {
    const b = [...document.querySelectorAll('.share-bar button')].find((e)=>e.textContent.trim()==='打开'); b?.click();
  })()`);
  await t.sleep(900);
  const after = await t.eval(`(() => ({
    bar: !!document.querySelector('.share-bar:not(.out)'),
    title: document.querySelector('.title-inp')?.value,
    hud: document.querySelector('.hud')?.textContent?.replace(/\\s+/g,' ').trim(),
    hash: location.hash,
  }))()`);
  const shot3 = await t.shot('118-share-opened');
  return { st, bar, after, shot1, shot2, shot3, hashLen: hash.length };
};
