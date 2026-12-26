// v3.6 新建工程：空白 / 示例 两种起手式
const setInp = (sel, val) => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(el, ${JSON.stringify(val)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return el.value;
})()`;

export default async (t) => {
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const top = await t.eval(`!!document.querySelector('.tb.new-btn')`);

  // 点「新建」→ 弹窗
  await t.eval(`document.querySelector('.tb.new-btn')?.click()`);
  await t.sleep(500);
  const dlg = await t.eval(`(() => {
    const b = document.querySelector('.modal-box.newdoc');
    return b ? { title: b.querySelector('.modal-head b')?.textContent,
      modes: [...b.querySelectorAll('.imp-mode b')].map((e)=>e.textContent),
      name: b.querySelector('.newdoc-row .inp')?.value,
      note: b.querySelector('.dlg-note')?.textContent } : null;
  })()`);
  const s1 = await t.shot('122-newdoc');

  // 空白：0 芯
  await t.eval(`(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const el = document.querySelector('.newdoc-row .inp');
    set.call(el, '空白测试');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    [...document.querySelectorAll('.modal-box.newdoc button')].find((b)=>b.textContent.trim()==='创建')?.click();
  })()`);
  await t.sleep(1200);
  const blank = await t.eval(`(() => ({
    title: document.querySelector('.title-inp')?.value,
    hud: document.querySelector('.hud-cell .hud-v')?.textContent?.trim(),
    empty: !!document.querySelector('.cv-empty'),
    emptyTxt: document.querySelector('.cv-empty h4')?.textContent,
    cells: document.querySelector('.st-hint')?.textContent || '',
    dialogGone: !document.querySelector('.modal-box.newdoc'),
  }))()`);
  const s2 = await t.shot('123-newdoc-blank');

  // 再新建，选示例
  await t.eval(`document.querySelector('.tb.new-btn')?.click()`);
  await t.sleep(400);
  await t.eval(`[...document.querySelectorAll('.modal-box.newdoc .imp-mode')].find((b)=>b.textContent.includes('示例工程'))?.click()`);
  await t.sleep(300);
  const noteDemo = await t.eval(`document.querySelector('.modal-box.newdoc .dlg-note')?.textContent`);
  await t.eval(`[...document.querySelectorAll('.modal-box.newdoc button')].find((b)=>b.textContent.trim()==='创建')?.click()`);
  await t.sleep(1400);
  const demo = await t.eval(`(() => ({
    title: document.querySelector('.title-inp')?.value,
    hud: document.querySelector('.hud-cell .hud-v')?.textContent?.trim(),
    empty: !!document.querySelector('.cv-empty'),
  }))()`);
  const s3 = await t.shot('124-newdoc-demo');

  // ⋯ 菜单里的入口也要能开
  await t.eval(`document.querySelector('.more-btn')?.click()`);
  await t.sleep(300);
  await t.eval(`[...document.querySelectorAll('.more-pop button')].find((b)=>b.textContent.includes('新建项目'))?.click()`);
  await t.sleep(400);
  const fromMore = await t.eval(`!!document.querySelector('.modal-box.newdoc')`);
  await t.eval(`document.querySelector('.modal-box.newdoc .numpan-x')?.click()`);
  return { top, dlg, blank, noteDemo, demo, fromMore, s1, s2, s3 };
};
