import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const identity = mode === 'identity';
  const source = loadEnv(mode, '.', 'VITE_').VITE_DATA_SOURCE ?? 'mock';
  if (source !== 'mock' && source !== 'isolated') throw new Error('Unavailable data source: ' + source);
  return {
    base: './',
    plugins: [
      react(),
      identity && {
        name: 'icon-identity',
        transformIndexHtml: {
          order: 'pre',
          handler(html) {
            return html
              .replace('/src/main.tsx', '/src/identity/main.tsx')
              .replace(/<meta name="claude:search".*?>/, '');
          },
        },
      },
    ],
    server: identity ? { proxy: { '/v1': 'http://127.0.0.1:3000' } } : undefined,
    build: {
      outDir: identity ? 'dist-identity' : 'dist',
      target: 'es2022',
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/node_modules/three/build/three.core.js')) return 'three-core';
          },
        },
      },
    },
  };
});
