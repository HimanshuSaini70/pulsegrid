import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (
              id.includes('/react/') ||
              id.includes('/react-dom/') ||
              id.includes('/react-router') ||
              id.includes('/scheduler/')
            ) {
              return 'react-vendor';
            }
            if (id.includes('/recharts/') || id.includes('/d3-') || id.includes('/lodash/')) {
              return 'charts-vendor';
            }
            if (id.includes('/lucide-react/')) {
              return 'icons-vendor';
            }
          }
          if (id.includes('/src/pages/docs/')) {
            return 'docs';
          }
          return undefined;
        },
      },
    },
  },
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
