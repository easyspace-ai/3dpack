// 场景：导入真实 STEP → 对位（线框 / 旋转 90° / 按高对齐）
export default async (t) => {
  await t.eval(`localStorage.clear()`);
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const doc = await t.send('DOM.getDocument', { depth: 1 });
  const sel = await t.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[accept*=".step"]' });
  await t.send('DOM.setFileInputFiles', {
    nodeId: sel.nodeId,
    files: ['/Users/leven/space/llm/bb3d/钜恒超容32S模组套料.step'],
  });
  for (let i = 0; i < 40; i += 1) {
    await t.sleep(1000);
    const ok = await t.eval(`!!document.querySelector('.ref-chip')`);
    if (ok) break;
  }
  await t.clickText('对位');
  await t.sleep(400);
  const open = await t.shot('96-ref-pop');
  const note1 = await t.eval(`document.querySelector('.rp-note')?.textContent?.trim()`);
  // 线框 + 旋转 90°
  await t.eval(`(() => {
    const bs = [...document.querySelectorAll('.ref-pop .seg button, .ref-pop .rp-al button')];
    const hit = (t) => bs.find((b) => b.textContent.trim() === t);
    hit('线框')?.click(); hit('90°')?.click();
    return true;
  })()`);
  await t.sleep(500);
  const note2 = await t.eval(`document.querySelector('.rp-note')?.textContent?.trim()`);
  // 按高对齐
  await t.eval(`(() => {
    const b = [...document.querySelectorAll('.rp-al button')].find((x) => x.textContent.includes('按高'));
    b?.click(); return b?.textContent?.trim();
  })()`);
  await t.sleep(600);
  const note3 = await t.eval(`document.querySelector('.rp-note')?.textContent?.trim()`);
  const scale = await t.eval(`document.querySelector('.ref-chip input')?.value`);
  const shot = await t.shot('97-ref-aligned');
  return { open, note1, note2, note3, scale, shot };
};
