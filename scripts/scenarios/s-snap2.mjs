// 场景：闭环寻位——反复小步拖动，读 bar 里的 u/v，逼近面板中心，验证吸附把 uv 吸成 0/0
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
  const log = [];
  let p = [560, 300];
  let prev = null;
  let best = null;

  for (let i = 0; i < 7; i++) {
    await t.drag(grab, p, 8);
    const uv = await t.eval(readBar);
    await t.key('Escape', 'Escape', 27);
    if (!Array.isArray(uv)) {
      log.push({ p, uv });
      break;
    }
    log.push({ p: p.map(Math.round), uv });
    const dist = Math.hypot(uv[0], uv[1]);
    if (!best || dist < best.dist) best = { p: [...p], uv, dist };
    if (dist === 0) break;

    if (prev) {
      // 用最近两点的差商估雅可比（2×2），再解一步到 (0,0)
      const dp = [p[0] - prev.p[0], p[1] - prev.p[1]];
      const du = [uv[0] - prev.uv[0], uv[1] - prev.uv[1]];
      const det = dp[0] * 0 - 0; // 占位，避免 lint
      void det;
      // J = [[a b],[c d]]，dp 只是一列，另需正交方向：用 40px 的垂直步进估第二列
      const q = [prev.p[0] + 40, prev.p[1]];
      await t.drag(grab, q, 6);
      const uvq = await t.eval(readBar);
      await t.key('Escape', 'Escape', 27);
      if (!Array.isArray(uvq)) break;
      const du2 = [uvq[0] - prev.uv[0], uvq[1] - prev.uv[1]];
      const J = [
        [du[0] / (dp[0] || 1e-6), du2[0] / 40],
        [du[1] / (dp[0] || 1e-6), du2[1] / 40],
      ];
      const det2 = J[0][0] * J[1][1] - J[0][1] * J[1][0];
      if (Math.abs(det2) < 1e-9) break;
      const inv = [
        [J[1][1] / det2, -J[0][1] / det2],
        [-J[1][0] / det2, J[0][0] / det2],
      ];
      const step = [
        -(inv[0][0] * uv[0] + inv[0][1] * uv[1]),
        -(inv[1][0] * uv[0] + inv[1][1] * uv[1]),
      ];
      const lim = 260;
      p = [
        p[0] + Math.max(-lim, Math.min(lim, step[0])),
        p[1] + Math.max(-lim, Math.min(lim, step[1])),
      ];
    } else {
      p = [p[0] - 30, p[1] + 10];
    }
    prev = { p, uv };
  }

  // 用最好的一次重新拖过去并截图 / 确定
  if (best) {
    await t.drag(grab, best.p, 10);
    const barShot = await t.shot('40-snap-try');
    const finalUv = await t.eval(readBar);
    await t.key('Enter', 'Enter', 13);
    await t.sleep(900);
    const committed = await t.eval(`(() => {
      const j = JSON.parse(localStorage.getItem('packforge.doc.v3'));
      const parts = (j.state || j).doc.enclosure.parts;
      return JSON.stringify(parts.map((p) => [p.label, p.panel, p.uv.map((n) => Math.round(n * 10) / 10)]));
    })()`);
    return { log, best, finalUv, barShot, committed };
  }
  return { log, best };
};
