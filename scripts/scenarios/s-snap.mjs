// 场景：三点标定（顶面斜视 → 屏幕像素与 u/v 是仿射关系）→ 精确拖到面板中心 → 验证吸附成 0/0
const solve3 = (rows, rhs) => {
  // 3×3 高斯消元
  const m = rows.map((r, i) => [...r, rhs[i]]);
  for (let c = 0; c < 3; c++) {
    let piv = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
    [m[c], m[piv]] = [m[piv], m[c]];
    const d = m[c][c];
    for (let k = c; k < 4; k++) m[c][k] /= d;
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = m[r][c];
      for (let k = c; k < 4; k++) m[r][k] -= f * m[c][k];
    }
  }
  return [m[0][3], m[1][3], m[2][3]];
};

export default async (t) => {
  await t.eval(`localStorage.clear()`);
  await t.eval(`location.reload()`);
  await t.sleep(4500);

  await t.clickText('设计', 'button');
  await t.clickText('显示屏+', 'button');
  await t.eval(`(() => {
    const card = [...document.querySelectorAll('.part-card')].pop();
    const sel = card.querySelector('select');
    const opt = [...sel.options].find((o) => o.textContent.includes('顶面'));
    sel.value = opt.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await t.sleep(600);

  const readBar = `(() => {
    const d = document.querySelector('.dragbar');
    if (!d) return null;
    const m = d.innerText.match(/u\\s*(-?[\\d.]+)\\s*·\\s*v\\s*(-?[\\d.]+)/);
    return m ? [Number(m[1]), Number(m[2])] : d.innerText;
  })()`;

  const grab = [600, 272];
  const probes = [[578, 282], [622, 282], [600, 296]];
  const readings = [];
  for (const p of probes) {
    await t.drag(grab, p, 8);
    const uv = await t.eval(readBar);
    await t.key('Escape', 'Escape', 27);
    if (!Array.isArray(uv)) return { err: 'bar 没读到', p, uv };
    readings.push({ p, uv });
  }

  const rows = readings.map((r) => [r.p[0], r.p[1], 1]);
  const us = solve3(rows, readings.map((r) => r.uv[0]));
  const vs = solve3(rows, readings.map((r) => r.uv[1]));
  // u = us·[x,y,1] = 0, v = vs·[x,y,1] = 0 → 解 2×2
  const a1 = us[0], b1 = us[1], c1 = us[2];
  const a2 = vs[0], b2 = vs[1], c2 = vs[2];
  const det = a1 * b2 - a2 * b1;
  const cx = (-c1 * b2 + c2 * b1) / det;
  const cy = (-a1 * c2 + a2 * c1) / det;

  await t.drag(grab, [cx, cy], 10);
  const uvCenter = await t.eval(readBar);
  const shot = await t.shot('30-snap-center');
  await t.key('Enter', 'Enter', 13);
  await t.sleep(900);
  const committed = await t.eval(`(() => {
    const j = JSON.parse(localStorage.getItem('packforge.doc.v3'));
    const parts = (j.state || j).doc.enclosure.parts;
    return JSON.stringify(parts.map((p) => [p.label, p.panel, p.uv.map((n) => Math.round(n * 10) / 10)]));
  })()`);
  const shot2 = await t.shot('31-snap-committed');

  return { readings, center: [Math.round(cx), Math.round(cy)], uvCenter, shot, committed, shot2 };
};
