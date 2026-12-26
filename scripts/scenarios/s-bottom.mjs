// 底部可见性探针：底视图 / 手动绕到下方 / 底面与网格的关系
export default async (t) => {
  const out = {};
  await t.eval(`localStorage.removeItem('packforge.doc.v3')`);
  await t.eval('location.reload()');
  await t.sleep(5200);

  out.hasBottomBtn = await t.eval(
    `[...document.querySelectorAll('.tb')].map((b)=>b.textContent.trim())`,
  );

  await t.eval(`[...document.querySelectorAll('.tb')].find((b)=>b.textContent.trim()==='底')?.click()`);
  await t.sleep(1600);
  out.view1 = await t.shot('400-bottom-view');

  // 相机方位角/polar 记录
  const cam = `(() => {
    const p = window.__pf;
    if (!p) return null;
    const c = p.camera.position, g = p.controls.target;
    const d = c.clone().sub(g);
    return {
      polar: +(Math.acos(d.y / d.length()) * 180 / Math.PI).toFixed(1),
      azim: +(Math.atan2(d.x, d.z) * 180 / Math.PI).toFixed(1),
      dist: +d.length().toFixed(1),
      target: [g.x, g.y, g.z].map((v) => +v.toFixed(1)),
    };
  })()`;
  out.cam1 = await t.eval(cam);

  // 手动把相机压到正下方（polar ≈ 179°）
  await t.eval(`(() => {
    const p = window.__pf;
    const g = p.controls.target;
    p.camera.position.set(g.x + 60, g.y - 900, g.z + 120);
    p.controls.update();
  })()`);
  await t.sleep(800);
  out.view2 = await t.shot('401-under');
  out.cam2 = await t.eval(cam);

  // 俯角 120°（斜下后方）看底部是否有遮挡
  await t.eval(`(() => {
    const p = window.__pf;
    const g = p.controls.target;
    p.camera.position.set(g.x + 520, g.y - 620, g.z + 620);
    p.controls.update();
  })()`);
  await t.sleep(800);
  out.view3 = await t.shot('402-under-iso');
  out.cam3 = await t.eval(cam);
  return out;
};
