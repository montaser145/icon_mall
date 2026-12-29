import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const source = loadEnv(mode, '.', 'VITE_').VITE_DATA_SOURCE ?? 'mock';
  if (source !== 'mock' && source !== 'isolated') throw new Error('Unavailable data source: ' + source);
  return {
    base: './',
    plugins: [react()],
    build: {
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
