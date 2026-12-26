// 场景：清掉已持久化的参考件后，真实测量 STEP 解析耗时与尺寸
export default async (t) => {
  await t.eval(`(async () => {
    localStorage.clear();
    const dbs = await indexedDB.databases();
    for (const d of dbs) if (d.name) indexedDB.deleteDatabase(d.name);
    return dbs.length;
  })()`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const hasChip0 = await t.eval(`!!document.querySelector('.ref-chip')`);
  const doc = await t.send('DOM.getDocument', { depth: 1 });
  const sel = await t.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[accept*=".step"]' });
  const t0 = Date.now();
  await t.send('DOM.setFileInputFiles', {
    nodeId: sel.nodeId,
    files: ['/Users/leven/space/llm/bb3d/钜恒超容32S模组套料.step'],
  });
  let ms = 0;
  for (let i = 0; i < 90; i += 1) {
    await t.sleep(500);
    const ok = await t.eval(`!!document.querySelector('.ref-chip')`);
    if (ok) { ms = Date.now() - t0; break; }
  }
  const info = await t.eval(`(() => ({
    chip: document.querySelector('.ref-chip')?.textContent?.replace(/\\s+/g,' ').trim(),
    note: document.querySelector('.rp-note')?.textContent?.trim() || null,
  }))()`);
  const shot = await t.shot('104-step-worker');
  return { hasChip0, ms, info, shot };
};
