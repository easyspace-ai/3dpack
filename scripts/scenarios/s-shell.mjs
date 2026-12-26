// v4.7 箱体外观三态 + 360° 看底部：透视 → 实体 → 隐藏，实体模式在「底」视图能看到真实底面
export default async (t) => {
  const out = {};
  const shellBtn = `(() => {
    const b = [...document.querySelectorAll('.dock-tg')].find((x) => /箱体 · |^箱体$|^实体$|^透视$/.test(x.textContent.trim()));
    return b ? b.textContent.replace(/\\s+/g, ' ').trim() : 'none';
  })()`;

  await t.eval(`localStorage.removeItem('packforge.doc.v3')`);
  await t.eval('location.reload()');
  await t.sleep(5200);
  // 展开工作站：左侧快设卡随之出现
  await t.eval(`document.querySelector('.ws-open')?.click()`);
  await t.sleep(900);

  out.label0 = await t.eval(shellBtn);

  // 1) 透视 + 底视图（对照：应能看到内部，看不到钣金底面）
  await t.eval(`[...document.querySelectorAll('.tb')].find((b)=>b.textContent.trim()==='底')?.click()`);
  await t.sleep(1500);
  out.xrayBottom = await t.shot('500-xray-bottom');

  // 2) 切实体
  await t.eval(`(() => {
    const b = [...document.querySelectorAll('.dock-tg')].find((x) => /箱体 · 透视/.test(x.textContent));
    b?.click();
  })()`);
  await t.sleep(1600);
  out.label1 = await t.eval(shellBtn);
  out.solidBottom = await t.shot('501-solid-bottom');

  // 3) 实体下的等轴（外观核对）
  await t.eval(`[...document.querySelectorAll('.tb')].find((b)=>b.textContent.trim()==='等轴')?.click()`);
  await t.sleep(1500);
  out.solidIso = await t.shot('502-solid-iso');

  // 4) 实心 + 斜下方（底部开孔可见性：给底面加一个孔）
  await t.eval(`(() => {
    const st = window.__pfStore;
    return !!st;
  })()`);
  await t.eval(`[...document.querySelectorAll('.tb')].find((b)=>b.textContent.trim()==='底')?.click()`);
  await t.sleep(1200);
  await t.eval('[...document.querySelectorAll(".ptab")].find((b)=>/设计/.test(b.textContent))?.click()');
  await t.sleep(500);
  // 底面加一个圆孔
  out.addBottomCut = await t.eval(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '底面+');
    if (!b) return 'none';
    b.click();
    return 'ok';
  })()`);
  await t.sleep(1400);
  out.solidBottomHole = await t.shot('503-solid-bottom-hole');

  // 5) 隐藏
  await t.eval(`(() => {
    const b = [...document.querySelectorAll('.dock-tg')].find((x) => /箱体 · 实体/.test(x.textContent));
    b?.click();
  })()`);
  await t.sleep(1400);
  out.label2 = await t.eval(shellBtn);
  out.hidden = await t.shot('504-hidden');

  // 6) 转一整圈看是否受限：把相机绕到正下方再到底部背面
  await t.eval(`(() => {
    const p = window.__pf, g = p.controls.target;
    p.camera.position.set(g.x, g.y - 850, g.z + 40);
    p.controls.update();
  })()`);
  await t.sleep(700);
  out.camPolar = await t.eval(`(() => {
    const p = window.__pf, c = p.camera.position, g = p.controls.target;
    const d = c.clone().sub(g);
    return +(Math.acos(d.y / d.length()) * 180 / Math.PI).toFixed(1);
  })()`);
  out.underShot = await t.shot('505-under-solid');
  return out;
};
