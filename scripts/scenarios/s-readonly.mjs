// v3.9 只读分享页：复制只读链接 → 打开 → 编辑入口关掉、拖电芯无效 → 存到我的工程
export default async (t) => {
  await t.eval(`location.reload()`);
  await t.sleep(5200);

  // 1. 生成只读链接
  await t.eval(`document.querySelector('.tb.acc')?.click()`);
  await t.sleep(500);
  await t.eval(`[...document.querySelectorAll('.modal-box .imp-mode')].find((b)=>/只读链接/.test(b.textContent))?.click()`);
  await t.sleep(1500);
  const href = await t.eval(`document.querySelector('.sb-inp')?.value || ''`);
  const s1 = await t.shot('141-ro-link');

  // 2. 打开该链接（换 query 强制重跑，hash 保留）
  const u = new URL(href);
  u.searchParams.set('ro', String(Date.now() % 100000)); // 换个 query 才会真正重载脚本
  await t.send('Page.navigate', { url: u.toString() });
  await t.sleep(6500);

  const bar = await t.eval(`document.querySelector('.ro-bar')?.textContent || ''`);
  const ioBtns = await t.eval(`[...document.querySelectorAll('.io-group .tb')].filter((b)=>b.offsetParent).map((b)=>b.textContent)`);
  const stat = () => t.eval(`document.querySelector('footer')?.textContent || ''`);
  const posBefore = await stat();
  const panelInp = await t.eval(`(() => { const i = document.querySelector('.panel input'); return i ? getComputedStyle(i).pointerEvents : 'no-input'; })()`);
  const s2 = await t.shot('142-ro-open');

  // 3. 视口里横向拖一下，看电芯有没有被挪
  await t.drag([640, 380], [780, 380]);
  await t.sleep(600);
  const posAfter = await stat();
  const gizmo = await t.eval(`document.querySelector('.hud-tip, .st-hint')?.textContent || ''`);

  // 4. 存到我的工程
  await t.eval(`document.querySelector('.ro-copy')?.click()`);
  await t.sleep(900);
  const barAfter = await t.eval(`document.querySelector('.ro-bar')?.textContent || ''`);
  const ioAfter = await t.eval(`[...document.querySelectorAll('.io-group .tb')].filter((b)=>b.offsetParent).map((b)=>b.textContent)`);
  const s3 = await t.shot('143-ro-saved');
  return { href: `${href.slice(0, 50)}… (${href.length})`, bar, ioBtns, panelInp, posBefore, posAfter, same: posBefore === posAfter, barAfter, ioAfter, s1, s2, s3 };
};
