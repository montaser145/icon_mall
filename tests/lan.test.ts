import { afterEach, expect, test, vi } from 'vitest';
import { uuid } from '../src/identity/api';
import { lanGate } from '../vite.config';

afterEach(() => vi.unstubAllGlobals());
test('ids are valid without a secure context', () => {
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  vi.stubGlobal('crypto', { getRandomValues });
  const ids = Array.from({ length: 200 }, uuid);
  for (const id of ids)
    expect(id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  expect(new Set(ids).size).toBe(200);
});

const main = 'http://127.0.0.1:5173',
  lan = 'http://192.168.1.5:5174';
function pass(url: string, origin?: string, remoteAddress = '192.168.1.20') {
  const req = {
    url,
    headers: { origin },
    socket: { remoteAddress, localAddress: '::ffff:192.168.1.5', localPort: 5174 },
  };
  const res = { statusCode: 200, setHeader() {}, end() {} };
  let passed = false;
  lanGate(main)(req as never, res as never, () => (passed = true));
  return { passed, status: res.statusCode, origin: req.headers.origin };
}
test('a phone on the local network may visit, and only visit', () => {
  const visit = '/v1/visitor/7b0c/session';
  expect(pass(visit, lan)).toEqual({ passed: true, status: 200, origin: main });
  // Another site, or a name that was pointed at this computer, keeps its own origin and is refused by the API.
  for (const origin of ['http://evil.example', 'http://192.168.1.5:80', undefined])
    expect(pass(visit, origin).origin).toBe(origin);
  for (const url of [
    '/v1/commands/auth/password',
    '/v1/session',
    '/v1/visitor/../commands/manage',
    '/v1/visitor/%2e%2e/session',
  ])
    expect(pass(url, lan)).toMatchObject({ passed: false, status: 403 });
  expect(pass('/src/main.tsx', lan).passed).toBe(true);
  // The computer itself is not limited.
  expect(pass('/v1/commands/auth/password', main, '127.0.0.1')).toEqual({
    passed: true,
    status: 200,
    origin: main,
  });
});
