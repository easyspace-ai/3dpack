import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { cellAssetsEnabled, preloadCellAssets } from './geo/cellAsset';
import './styles.css';

// 把运行期异常留在页面上，便于排查（不影响功能）
declare global {
  interface Window {
    __errs?: string[];
  }
}
window.__errs = [];
(window as unknown as { __boot?: string }).__boot = 'boot-2026-12-26-a';
window.addEventListener('error', (e) => {
  window.__errs?.push(`error: ${e.message} @${e.filename}:${e.lineno}`);
});
window.addEventListener('unhandledrejection', (e) => {
  window.__errs?.push(`rejection: ${String(e.reason)}`);
});

/** PWA：生产环境注册离线缓存（dev 下不注册，免得缓存挡住热更新） */
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
      .catch(() => undefined);
  });
}

const el = document.getElementById('root');
if (el) {
  // 用 StrictMode 时 effect 会双跑，3D 视口会被创建两次；
  // 这里去掉以保持单个 WebGL 上下文。
  const boot = async (): Promise<void> => {
    // ?cell=glb 时才等 Blender 资产加载完再起界面，保证首帧就是实体模型
    if (cellAssetsEnabled()) {
      const base = import.meta.env.BASE_URL;
      // 只等首屏那两个型号；其余型号在视口里按需懒加载（26 种全量约 5.5MB）
      await preloadCellAssets([
        { id: 'eve-280', url: `${base}models/cells/eve-280.glb` },
        { id: 'cyl-21700', url: `${base}models/cells/cyl-21700.glb` },
      ]);
    }
    createRoot(el).render(<App />);
  };
  void boot();
}
