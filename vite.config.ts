import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ command }) => ({
  // dev 走根路径（http://127.0.0.1:5178），build 用相对路径，
  // 这样 dist 丢到任何子目录（如 GitHub Pages 的 /3dpack/）都能直接跑
  base: command === 'build' ? './' : '/',
  plugins: [react(), tailwindcss()],
  server: { port: 5178, host: '127.0.0.1' },
  // STEP 解析 Worker 内部动态 import occt，需要 ES 格式才能分包
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: {
        main: new URL('./index.html', import.meta.url).pathname,
        dock: new URL('./dock.html', import.meta.url).pathname,
        bob: new URL('./bob.html', import.meta.url).pathname,
      },
    },
  },
}));
