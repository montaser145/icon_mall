import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

type Request = {
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  socket: { remoteAddress?: string; localAddress?: string; localPort?: number };
};
type Response = {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body: string): unknown;
};
// Local trial only. The API accepts writes from one origin, the address of the main window. A phone on the same
// network opens this development server by its LAN address, so its own origin is exchanged here, and nothing else:
// the address must be the very one the request arrived at. A page on another site is still refused by the API.
// Staff passwords do not belong on plain HTTP, so other devices reach the visitor routes alone.
export function lanGate(api: string) {
  return (req: Request, res: Response, next: () => void) => {
    const url = req.url ?? '';
    const bare = (ip = '') => ip.replace(/^::ffff:/, '');
    const { remoteAddress, localAddress, localPort } = req.socket;
    if (!/^\/v1(?:[/?]|$)/.test(url) || /^(?:127\.|::1$)/.test(bare(remoteAddress))) return next();
    if (!/^\/v1\/visitor\//.test(url) || /\.\.|%|\\/.test(url.split('?')[0])) {
      res.statusCode = 403;
      res.setHeader('content-type', 'application/json');
      res.end('{"ok":false,"code":"forbidden"}');
      return;
    }
    const own = `http://${bare(localAddress)}:${localPort}`;
    if (req.headers.origin === own) req.headers.origin = api;
    next();
  };
}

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
        configureServer(server) {
          server.middlewares.use(
            lanGate(loadEnv(mode, '.', 'APP_ORIGIN').APP_ORIGIN ?? 'http://127.0.0.1:5173') as never,
          );
        },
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
    // Screens are loaded on demand. Without this the first visit to a screen finds a new package, restarts the
    // bundle and leaves the open page with files that no longer exist.
    optimizeDeps: identity ? { include: ['jsqr', 'qrcode-generator', 'three', 'three/addons/utils/BufferGeometryUtils.js'] } : undefined,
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
