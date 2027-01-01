import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const demo = mode === 'demo';
  const source = loadEnv(mode, '.', 'VITE_').VITE_DATA_SOURCE ?? 'mock';
  if (demo && source !== 'mock' && source !== 'isolated') throw new Error('Unavailable data source: ' + source);
  return {
    base: './',
    plugins: [
      react(),
      demo && {
        name: 'icon-demo',
        transformIndexHtml: {
          order: 'pre',
          handler: (html) => html.replace('/src/main.tsx', '/src/demo.tsx'),
        },
      },
    ],
    server: !demo ? { proxy: { '/v1': 'http://127.0.0.1:3000' } } : undefined,
    build: {
      outDir: demo ? 'dist-demo' : 'dist',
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
