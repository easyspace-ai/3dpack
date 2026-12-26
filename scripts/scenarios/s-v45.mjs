// v4.5 工作站验收：七步主线 + 快设卡 + 阵列 / 走线 / 保护板就近 / 按间距扩箱 / 上盖开孔
export default async (t) => {
  const out = {};
  await t.eval(`localStorage.removeItem('packforge.doc.v3')`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);

  out.entry = await t.eval(`(() => {
    const b = document.querySelector('button.ws-open');
    if (!b) return 'none';
    b.click();
    return 'ok';
  })()`);
  await t.sleep(1000);
  out.head = await t.eval(`document.querySelector('.ws-head b') ? document.querySelector('.ws-head b').textContent : 'none'`);
  out.steps = await t.eval(`[...document.querySelectorAll('.ws-step-head .ws-t')].map((x) => x.textContent)`);
  out.dock = await t.eval(`!!document.querySelector('.dock')`);
  out.dockTabs = await t.eval(`[...document.querySelectorAll('.dock-tabs button')].map((b) => b.textContent)`);
  const s1 = await t.shot('200-ws-overview');

  // 排布：4×1×3 阵列 + 按复制顺序重排
  out.arr = await t.eval(`(() => {
    const o = [...document.querySelectorAll('.ws-step-head')].find((h) => /排布与编号/.test(h.textContent));
    o && o.click();
    return !!o;
  })()`);
  await t.sleep(500);
  out.chip = await t.eval(`(() => {
    const b = [...document.querySelectorAll('.ws-chip')].find((x) => x.textContent.trim() === '4×1×3');
    if (!b) return 'none';
    b.click();
    return 'ok';
  })()`);
  await t.sleep(400);
  out.renum = await t.eval(`(() => {
    const b = [...document.querySelectorAll('.ws-step button')].find((x) => x.textContent.trim() === '按复制顺序');
    if (!b) return 'none';
    b.click();
    return 'ok';
  })()`);
  await t.sleep(1400);
  out.cells = await t.eval(`(() => {
    const d = JSON.parse(localStorage.getItem('packforge.doc.v3') || '{}');
    const ps = (d.doc && d.doc.packs) || [];
    return ps.map((p) => ({ n: p.cells.length, first: p.cells.slice(0, 3).map((c) => c.no) }));
  })()`);
  out.alarm = await t.eval(`document.querySelector('.ws-alert') ? document.querySelector('.ws-alert').textContent : ''`);
  const s2 = await t.shot('201-ws-array');

  // 走线 + 保护板就近总正总负
  await t.eval(`(() => {
    const o = [...document.querySelectorAll('.ws-step-head')].find((h) => /走线与保护板/.test(h.textContent));
    o && o.click();
  })()`);
  await t.sleep(400);
  out.wire = await t.eval(`(() => {
    const bs = [...document.querySelectorAll('.ws-step button')];
    const a = bs.find((x) => x.textContent.trim() === '生成走线');
    a && a.click();
    const b = bs.find((x) => /贴总正/.test(x.textContent));
    b && b.click();
    return [!!a, !!b];
  })()`);
  await t.sleep(1500);
  out.bms = await t.eval(`(() => {
    const p = document.querySelector('.ws-note');
    return p ? p.textContent.replace(/\\s+/g, ' ').trim().slice(0, 90) : '';
  })()`);
  out.toast = await t.eval(`document.querySelector('.toast') ? document.querySelector('.toast').textContent : ''`);
  const s3 = await t.shot('202-ws-wire');

  // 合箱：按间距扩箱
  await t.eval(`(() => {
    const o = [...document.querySelectorAll('.ws-step-head')].find((h) => /包板贴棉合箱|合箱/.test(h.textContent));
    o && o.click();
  })()`);
  await t.sleep(400);
  out.grow = await t.eval(`(() => {
    const b = [...document.querySelectorAll('.ws-step button')].find((x) => x.textContent.trim() === '按间距扩箱');
    if (!b) return 'none';
    b.click();
    return 'ok';
  })()`);
  await t.sleep(1400);
  out.enc = await t.eval(`(() => {
    const d = JSON.parse(localStorage.getItem('packforge.doc.v3') || '{}');
    const e = d.doc.enclosure;
    return { w: e.w, h: e.h, d: e.d };
  })()`);
  const s4 = await t.shot('203-ws-grow');

  // 出图：上盖开孔
  await t.eval(`(() => {
    const o = [...document.querySelectorAll('.ws-step-head')].find((h) => /出图/.test(h.textContent));
    o && o.click();
  })()`);
  await t.sleep(400);
  out.cover = await t.eval(`(() => {
    const b = [...document.querySelectorAll('.ws-step button')].find((x) => x.textContent.trim() === '加上盖开孔');
    if (!b) return 'none';
    b.click();
    return 'ok';
  })()`);
  await t.sleep(1400);
  out.topHoles = await t.eval(`(() => {
    const d = JSON.parse(localStorage.getItem('packforge.doc.v3') || '{}');
    return d.doc.enclosure.cutouts.filter((c) => c.panel === 'top').map((c) => ({ k: c.kind, w: c.w, h: c.h }));
  })()`);
  const s5 = await t.shot('204-ws-draw');

  await t.eval('[...document.querySelectorAll(".tb")].find((b)=>b.textContent.trim()==="等轴")?.click()');
  await t.sleep(1200);
  const s6 = await t.shot('205-ws-iso');
  return { ...out, s1, s2, s3, s4, s5, s6 };
};
