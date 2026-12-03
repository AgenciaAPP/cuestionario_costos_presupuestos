import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({
  // Backend secrets are loaded by Node only, never by the frontend build server.
  envDir: false,
  plugins: [react(), tailwindcss()],
  optimizeDeps: { include: ['leaflet', 'react-leaflet'] },
  server: { proxy: { '/api': 'http://127.0.0.1:3001' } },
  build: { rollupOptions: { output: { manualChunks: { map: ['leaflet', 'react-leaflet'] } } } },
});
