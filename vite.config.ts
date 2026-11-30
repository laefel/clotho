import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The web app lives in ./web and is served by the Node server in production.
// In development Vite proxies API and auth calls to the server on :3000.
export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/auth': 'http://127.0.0.1:3000',
    },
  },
});
