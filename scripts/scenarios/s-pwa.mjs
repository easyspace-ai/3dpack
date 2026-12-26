// 场景：验证 PWA —— SW 注册、manifest、断网后仍能打开
export default async (t) => {
  await t.sleep(2500);
  const reg1 = await t.eval(`(async () => {
    const rs = await navigator.serviceWorker.getRegistrations();
    return rs.length;
  })()`);
  await t.sleep(2500);
  const caches0 = await t.eval(`(async () => {
    const ks = await caches.keys();
    const c = ks[0] ? await caches.open(ks[0]) : null;
    const keys = c ? (await c.keys()).map((r) => r.url.split('/').pop()) : [];
    return { ks, keys };
  })()`);
  const manifest = await t.eval(`(async () => {
    const r = await fetch('./manifest.webmanifest');
    const j = await r.json();
    return { name: j.name, icons: j.icons.length, display: j.display };
  })()`);
  // 断网重载
  await t.send('Network.enable');
  await t.send('Network.emulateNetworkConditions', {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  await t.eval(`location.reload()`);
  await t.sleep(6000);
  const offline = await t.eval(`(() => ({
    hud: !!document.querySelector('.hud'),
    cells: document.querySelector('.hud')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 40) || null,
    errs: (window.__errs || []).slice(0, 3),
  }))()`);
  const shot = await t.shot('100-pwa-offline');
  await t.send('Network.emulateNetworkConditions', {
    offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
  });
  return { reg1, caches0, manifest, offline, shot };
};
