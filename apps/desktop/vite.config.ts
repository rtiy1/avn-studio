import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Tauri 期望固定端口；Web 模式同样使用
  server: {
    port: 5173,
    strictPort: true,
    fs: {
      // 允许读取 monorepo 根（workspace 包 dist 与 examples/demo 模板数据）
      allow: [fileURLToPath(new URL('../..', import.meta.url))],
    },
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
});
