import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command }) => ({
  // dev 走根路径（http://127.0.0.1:5178），build 用相对路径，
  // 这样 dist 丢到任何子目录（如 GitHub Pages 的 /3dpack/）都能直接跑
  base: command === 'build' ? './' : '/',
  plugins: [react()],
  server: { port: 5178, host: '127.0.0.1' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
}));
