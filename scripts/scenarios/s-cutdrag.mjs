// v4.7 附：3D 里直接拖动开孔位置（外壳开槽可挪）—— 拖 → 取消/确定条 → Enter 落库
export default async (t) => {
  const out = {};
  const readCutUV = `(() => {
    const card = [...document.querySelectorAll('.cut-card')].pop();
    if (!card) return null;
    const nums = [...card.querySelectorAll('input')].map((i) => i.value);
    return nums.slice(-2);
  })()`;
  const hint = `(() => document.body.innerText.split('\\n').filter((s) => /开孔|元器件/.test(s))[0] || '')()`;

  await t.eval(`localStorage.removeItem('packforge.doc.v3')`);
  await t.eval('location.reload()');
  await t.sleep(5200);
  await t.eval(`[...document.querySelectorAll('.ptab')].find((b)=>/设计/.test(b.textContent))?.click()`);
  await t.sleep(500);
  // 前面加一个 60×40 的孔（落在板中心）
  out.add = await t.eval(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '前面+');
    if (!b) return 'none';
    b.click();
    return 'ok';
  })()`);
  await t.sleep(1200);
  await t.eval(`[...document.querySelectorAll('.tb')].find((b)=>b.textContent.trim()==='前')?.click()`);
  await t.sleep(1600);
  out.uvBefore = await t.eval(readCutUV);
  out.shotBefore = await t.shot('510-cut-before');

  // 悬停看光标是否变成 move（可拖）
  await t.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 482, y: 432, button: 'none' });
  await t.sleep(300);
  out.cursor = await t.eval(`document.querySelector('canvas').style.cursor`);

  // 拖到左下
  await t.drag([482, 432], [400, 520], 14);
  out.bar = await t.eval(`(() => { const d = document.querySelector('.dragbar'); return d ? d.innerText.replace(/\\n/g, ' ') : null; })()`);
  out.hintPending = await t.eval(hint);
  out.shotPending = await t.shot('511-cut-pending');

  await t.key('Enter', 'Enter', 13);
  await t.sleep(700);
  out.uvAfter = await t.eval(readCutUV);
  out.barAfter = await t.eval(`!!document.querySelector('.dragbar')`);
  out.shotAfter = await t.shot('512-cut-moved');
  return out;
};
