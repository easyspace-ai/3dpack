// 场景：命令面板 —— Ctrl/⌘+K 打开、搜「贴合」执行、再搜「体检」打开
const modKey = async (t, k, code, vk, modifiers) => {
  await t.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await t.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await t.sleep(220);
};

const typeIn = async (t, q) => {
  await t.eval(`(() => {
    const el = document.querySelector('.cmd-in');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(el, ${JSON.stringify(q)}); el.dispatchEvent(new Event('input', { bubbles: true }));
    return 1;
  })()`);
  await t.sleep(350);
};

export default async (t) => {
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const size = () => t.eval(`document.querySelector('.hud')?.textContent?.replace(/\\s+/g,' ').match(/[\\d.]+×[\\d.]+×[\\d.]+/)?.[0]`);
  const before = await size();
  await modKey(t, 'k', 'KeyK', 75, 4);
  const open = await t.eval(`!!document.querySelector('.cmd-box')`);
  await typeIn(t, '贴合');
  const rows = await t.eval(`[...document.querySelectorAll('.cmd-row .cmd-t')].map((e) => e.textContent)`);
  const shot1 = await t.shot('109-cmd');
  await modKey(t, 'Enter', 'Enter', 13, 0);
  await t.sleep(1500);
  const after = await size();
  await modKey(t, 'k', 'KeyK', 75, 4);
  await typeIn(t, '体检');
  await modKey(t, 'Enter', 'Enter', 13, 0);
  await t.sleep(900);
  const insp = await t.eval(`document.querySelector('.insp-count')?.textContent?.trim()`);
  const shot2 = await t.shot('110-cmd-insp');
  return { before, open, rows, after, insp, shot1, shot2 };
};
