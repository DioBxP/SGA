import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// En desarrollo: /api va al gateway local y /api/lab al Stress Lab (en Docker lo hace NGINX).
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  preview: {
    port: 4173,
    proxy: {
      '/api/lab': { target: 'http://localhost:3100', rewrite: (p) => p.replace(/^\/api\/lab/, '/lab') },
      '/api': 'http://localhost:8080',
      '/docs': 'http://localhost:8080',
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api/lab': { target: 'http://localhost:3100', rewrite: (p) => p.replace(/^\/api\/lab/, '/lab') },
      '/api': 'http://localhost:8080',
      '/docs': 'http://localhost:8080',
    },
  },
});
