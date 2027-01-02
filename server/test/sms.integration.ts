import assert from 'node:assert/strict';
import { test } from 'node:test';
import { smsSender } from '../src/identity.ts';
test('optional SMS delivery stays on its configured private HTTPS relay', async () => {
  assert.equal(smsSender({}), undefined);
  const env = { SMS_WEBHOOK_URL: 'https://example.invalid/deliver', SMS_WEBHOOK_TOKEN: 'test-only' };
  assert.throws(() => smsSender({ ...env, SMS_WEBHOOK_URL: 'http://example.invalid' }));
  assert.throws(() => smsSender({ ...env, SMS_WEBHOOK_TOKEN: '' }));
  const msg = { phoneNumber: '0591234567', code: '012345' };
  const relay = smsSender(env, async (url, init) => {
    assert.equal(String(url), env.SMS_WEBHOOK_URL);
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-only');
    assert.deepEqual(JSON.parse(String(init?.body)), msg);
    return new Response(null, { status: 204 });
  });
  await relay!(msg);
  await assert.rejects(smsSender(env, async () => new Response(null, { status: 503 }))!(msg));
});
