import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 4100,
    host: '0.0.0.0',
    proxy: {
      '/api': {
        target: 'http://localhost:4101',
        changeOrigin: true,
      },
      '/v1': {
        target: 'http://localhost:4101',
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 4100,
    host: '0.0.0.0',
    proxy: {
      '/api': {
        target: 'http://localhost:4101',
        changeOrigin: true,
      },
      '/v1': {
        target: 'http://localhost:4101',
        changeOrigin: true,
      },
    },
  },
});
