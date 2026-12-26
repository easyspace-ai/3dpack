// v4.4 前门操控件：一键加套件 → 前视图看仪表屏/急停/空开/充电座/警示贴
export default async (t) => {
  await t.eval(`localStorage.removeItem('packforge.doc.v3')`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  await t.eval('[...document.querySelectorAll(".ptab")].find((b)=>/设计/.test(b.textContent))?.click()');
  await t.sleep(600);
  const clicked = await t.eval(`(() => {
    const b = [...document.querySelectorAll('button')].find((x)=>/前门套件/.test(x.textContent));
    if (!b) return 'none';
    b.click();
    return 'ok';
  })()`);
  await t.sleep(1500);
  const parts = await t.eval(`(() => {
    const d = JSON.parse(localStorage.getItem('packforge.doc.v3') || '{}');
    const ps = d.doc && d.doc.enclosure ? d.doc.enclosure.parts : [];
    return ps.map((p)=>({ k: p.kind, uv: p.uv, s: p.size, cut: p.cut }));
  })()`);
  const toast = await t.eval(`document.querySelector('.toast') ? document.querySelector('.toast').textContent : ''`);
  await t.eval('[...document.querySelectorAll(".tb")].find((b)=>b.textContent.trim()==="前")?.click()');
  await t.sleep(1200);
  const s1 = await t.shot('190-front-kit');
  await t.eval('[...document.querySelectorAll(".tb")].find((b)=>b.textContent.trim()==="等轴")?.click()');
  await t.sleep(1200);
  const s2 = await t.shot('191-front-kit-iso');
  return { clicked, parts, toast, s1, s2 };
};
