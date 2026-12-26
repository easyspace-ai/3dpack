// v4.8 仪表盘前脸改成整张贴图：远景可读、近景不闪（连拍三帧比对）
export default async (t) => {
  const out = {};
  await t.eval(`localStorage.removeItem('packforge.doc.v3')`);
  await t.eval('location.reload()');
  await t.sleep(5200);
  await t.eval(`[...document.querySelectorAll('.ptab')].find((b)=>/设计/.test(b.textContent))?.click()`);
  await t.sleep(600);
  out.kit = await t.eval(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '前门套件');
    if (!b) return 'none';
    b.click();
    return 'ok';
  })()`);
  await t.sleep(1800);
  await t.eval(`[...document.querySelectorAll('.tb')].find((b)=>b.textContent.trim()==='前')?.click()`);
  await t.sleep(1700);
  out.front = await t.shot('600-screen-front');

  // 拉近到仪表盘：target 对准屏心，相机沿 +z 走近
  await t.eval(`(() => {
    const p = window.__pf;
    const d = p.doc.enclosure;
    const pt = [...d.parts].find((q) => q.kind === 'display');
    const y = d.h / 2 + (pt ? pt.uv[1] : 24);
    const x = pt ? pt.uv[0] : 0;
    p.tween = null;
    p.controls.target.set(x, y, d.d / 2);
    p.camera.position.set(x + 6, y + 4, d.d / 2 + 190);
    p.controls.update();
  })()`);
  await t.sleep(900);
  out.close1 = await t.shot('601-screen-close-a');
  await t.sleep(450);
  out.close2 = await t.shot('602-screen-close-b');
  await t.sleep(450);
  out.close3 = await t.shot('603-screen-close-c');

  // 斜 30° 看，检查贴图面与面板边缘有没有穿插
  await t.eval(`(() => {
    const p = window.__pf;
    p.tween = null;
    const g = p.controls.target;
    p.camera.position.set(g.x + 130, g.y + 40, g.z + 150);
    p.controls.update();
  })()`);
  await t.sleep(800);
  out.tilt = await t.shot('604-screen-tilt');

  // 实体外壳 + 近景（实心模式下最考验深度）
  await t.eval(`document.querySelector('.ws-open')?.click()`);
  await t.sleep(700);
  await t.eval(`[...document.querySelectorAll('.dock-tg')].find((x)=>/箱体 · 透视/.test(x.textContent))?.click()`);
  await t.sleep(1200);
  await t.eval(`(() => {
    const p = window.__pf;
    p.tween = null;
    p.controls.target.set(0, 140, 290);
    p.camera.position.set(30, 170, 470);
    p.controls.update();
  })()`);
  await t.sleep(800);
  out.solidClose = await t.shot('605-screen-solid');
  return out;
};
