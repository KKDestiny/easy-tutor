import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // 绑所有网卡：127.0.0.1、localhost 与局域网 IP 都能访问，方便用手机平板测孩子端。
    // 只监听 localhost 时 macOS 会绑到 IPv6 的 ::1，127.0.0.1 反而连不上。
    host: true,
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.API_TARGET || 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
  build: { outDir: 'dist', sourcemap: false },
});
