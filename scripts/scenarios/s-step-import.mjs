// 场景：把真实 STEP（钜重超容 32S 模组套料）作为参考件导入，检查耗时与尺寸
export default async (t) => {
  await t.eval(`localStorage.clear()`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const doc = await t.send('DOM.getDocument', { depth: 1 });
  // 第一个 accept 里带 .step 的 input 就是参考件
  const sel = await t.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[accept*=".step"]' });
  const t0 = Date.now();
  await t.send('DOM.setFileInputFiles', {
    nodeId: sel.nodeId,
    files: ['/Users/leven/space/llm/bb3d/钜恒超容32S模组套料.step'],
  });
  // 等参考件加载完（顶部出现 ref-chip）
  let info = null;
  for (let i = 0; i < 60; i += 1) {
    await t.sleep(1000);
    info = await t.eval(`(() => {
      const c = document.querySelector('.ref-chip');
      const toast = document.querySelector('.toast')?.textContent || '';
      return c ? { chip: c.textContent.replace(/\\s+/g, ' ').trim(), toast } : { chip: null, toast };
    })()`);
    if (info.chip) break;
  }
  const ms = Date.now() - t0;
  const shot = await t.shot('95-step-ref');
  return { ms, info, shot };
};
