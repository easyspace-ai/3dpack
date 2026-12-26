// 场景：导入大 STEP 时的进度条 + 首屏骨架消失
export default async (t) => {
  await t.eval(`localStorage.clear()`);
  await t.eval(`location.reload()`);
  await t.sleep(600);
  const splashAt600ms = await t.eval(`!!document.getElementById('splash')`);
  await t.sleep(4800);
  const splashAfter = await t.eval(`!!document.getElementById('splash')`);
  const doc = await t.send('DOM.getDocument', { depth: 1 });
  const sel = await t.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[accept*=".step"]' });
  await t.send('DOM.setFileInputFiles', {
    nodeId: sel.nodeId,
    files: ['/Users/leven/space/llm/bb3d/钜恒超容32S模组套料.step'],
  });
  await t.sleep(3500);
  const busy3s = await t.eval(`document.querySelector('.busy-bar')?.textContent?.trim() || null`);
  const shot = await t.shot('103-busy');
  for (let i = 0; i < 40; i += 1) {
    await t.sleep(1000);
    const still = await t.eval(`!!document.querySelector('.busy-bar')`);
    if (!still) break;
  }
  const busyAfter = await t.eval(`document.querySelector('.busy-bar')?.textContent?.trim() || null`);
  return { splashAt600ms, splashAfter, busy3s, busyAfter, shot };
};
