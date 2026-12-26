// 场景：导出接线示意图 SVG，落盘后用 Chrome 截图看效果
export default async (t) => {
  await t.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: '/tmp/pf-dl' });
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  // 命令面板：搜「接线示意图」→ Enter
  const modKey = async (k, code, vk, m) => {
    await t.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: m });
    await t.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: m });
    await t.sleep(200);
  };
  await modKey('k', 'KeyK', 75, 4);
  await t.eval(`(() => { const el = document.querySelector('.cmd-in');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(el, '接线示意图'); el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await t.sleep(300);
  const rows = await t.eval(`[...document.querySelectorAll('.cmd-row .cmd-t')].map((e) => e.textContent)`);
  await modKey('Enter', 'Enter', 13, 0);
  await t.sleep(1500);
  const toast = await t.eval(`document.querySelector('.toast')?.textContent`);
  return { rows, toast };
};
