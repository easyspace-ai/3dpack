// v4.6 开孔冲突检查：两个孔重叠 → 红框 + 面板报冲突；孔压元器件安装面 → 报冲突；删孔即恢复
export default async (t) => {
  const out = {};
  const readSum = () => t.eval(`(() => {
    const el = document.querySelector('.hole-sum');
    return el ? el.textContent.replace(/\\s+/g, ' ').trim() : '';
  })()`);
  const readIssues = () => t.eval(`[...document.querySelectorAll('.cut-issue span')].map((x) => x.textContent.replace(/\\s+/g, ' ').trim())`);
  const addFront = () => t.eval(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '前面+');
    if (!b) return 'none';
    b.click();
    return 'ok';
  })()`);

  await t.eval(`localStorage.removeItem('packforge.doc.v3')`);
  await t.eval('location.reload()');
  await t.sleep(5200);
  await t.eval('[...document.querySelectorAll(".ptab")].find((b)=>/设计/.test(b.textContent))?.click()');
  await t.sleep(600);

  // 1) 两个默认孔（都落在板中心 60×40）→ 必然重叠
  out.add1 = await addFront();
  await t.sleep(500);
  out.add2 = await addFront();
  await t.sleep(1500);
  await t.eval('[...document.querySelectorAll(".tb")].find((b)=>b.textContent.trim()==="前")?.click()');
  await t.eval(`document.querySelector('.cut-list')?.scrollIntoView({ block: 'center' })`);
  await t.sleep(900);
  out.hud = await t.eval(`(() => {
    const c = [...document.querySelectorAll('.hud-cell')].find((x) => /开孔/.test(x.textContent));
    return c ? c.textContent.replace(/\\s+/g, ' ').trim() : '';
  })()`);
  out.sum = await readSum();
  out.badCards = await t.eval(`document.querySelectorAll('.cut-card.bad').length`);
  out.issues = await readIssues();
  out.status = await t.eval(`(() => {
    const d = document.querySelector('.statusbar') || document.querySelector('.sbar');
    return d ? d.textContent.replace(/\\s+/g, ' ').trim().slice(0, 120) : '';
  })()`);
  const s1 = await t.shot('300-hole-conflict');

  // 2) 点「删掉这个孔」→ 冲突消失
  out.del = await t.eval(`(() => {
    const b = document.querySelector('.cut-issue button');
    if (!b) return 'none';
    b.click();
    return 'ok';
  })()`);
  await t.sleep(1500);
  out.sumAfterDel = await readSum();
  out.badCardsAfterDel = await t.eval(`document.querySelectorAll('.cut-card.bad').length`);

  // 3) 重新载入干净工程 → 加前门套件 → 在板中心开一个孔，压到显示屏和充电座
  await t.eval(`localStorage.removeItem('packforge.doc.v3')`);
  await t.eval('location.reload()');
  await t.sleep(5200);
  await t.eval('[...document.querySelectorAll(".ptab")].find((b)=>/设计/.test(b.textContent))?.click()');
  await t.sleep(600);
  out.kit = await t.eval(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '前门套件');
    if (!b) return 'none';
    b.click();
    return 'ok';
  })()`);
  await t.sleep(1600);
  out.add3 = await addFront();
  await t.sleep(1600);
  await t.eval('[...document.querySelectorAll(".tb")].find((b)=>b.textContent.trim()==="前")?.click()');
  await t.eval(`document.querySelector('.part-card.bad')?.scrollIntoView({ block: 'center' })`);
  await t.sleep(900);
  out.sum2 = await readSum();
  out.partBad = await t.eval(`document.querySelectorAll('.part-card.bad').length`);
  out.issues2 = await t.eval(`[...document.querySelectorAll('.part-card.bad .cut-issue span')].map((x) => x.textContent.replace(/\\s+/g, ' ').trim())`);
  const s2 = await t.shot('301-hole-part');
  await t.sleep(400);
  const s3 = await t.shot('302-hole-part-front');

  return { ...out, s1, s2, s3 };
};
