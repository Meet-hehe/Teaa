import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@sonora/shared': path.resolve(import.meta.dirname, '../../packages/shared/src/index.ts')
    }
  },
  server: {
    port: Number(process.env.APP_PORT || 3002),
    proxy: {
      '/api': {
        target: `http://${process.env.API_HOST || '127.0.0.1'}:${process.env.API_PORT || 3101}`,
        changeOrigin: true
      },
      '/ws': {
        target: `ws://${process.env.API_HOST || '127.0.0.1'}:${process.env.API_PORT || 3101}`,
        ws: true
      }
    }
  }
});
