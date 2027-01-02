import { engine } from './agentProvider.ts';
import { z } from 'zod';
import { buildApp } from './app.ts';
import { connect } from './db.ts';
import { reason } from './access.ts';
import { smsSender, settings } from './identity.ts';

const config = settings.parse({
  origin: process.env.APP_ORIGIN,
  secret: process.env.BETTER_AUTH_SECRET,
  proxies: process.env.TRUSTED_PROXIES?.split(',').map((v) => v.trim()),
});
const port = z.coerce
  .number()
  .int()
  .min(1)
  .max(65535)
  .parse(process.env.PORT ?? 3000);
// Containers need HOST=0.0.0.0 on a private network. Never publish this port.
const host = z.union([z.ipv4(), z.ipv6()]).parse(process.env.HOST ?? '127.0.0.1');
const pool = connect(process.env.DATABASE_URL ?? '');
try {
  let provider: ReturnType<typeof engine>;
  try {
    provider = engine(process.env);
  } catch {
    console.error('Paid inference disabled. Check model rates and platform budget.');
  }
  let upkeep = true;
  const app = await buildApp(pool, config, smsSender(process.env), provider, () => upkeep);
  // Housekeeping must never keep the mall offline. Each job stands alone, and a failure is reported and tried again.
  const purge = async () => {
    let ok = true;
    for (const job of [
      'purge_expired_access',
      'purge_agent_memory',
      'purge_journeys',
      'purge_coupon_reviews',
    ])
      await pool.query(`SELECT ${job}()`).catch((error) => {
        ok = false;
        console.error('Retention cleanup failed', job, reason(error));
      });
    upkeep = ok;
  };
  void purge();
  const cleanup = setInterval(purge, 60000);
  cleanup.unref();
  app.addHook('onClose', async () => {
    clearInterval(cleanup);
  });
  app.addHook('onClose', async () => pool.end());
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void app.close());
  await app.listen({ host, port });
  console.log('ICON API listening on', host, port);
} catch (error) {
  await pool.end();
  console.error('Startup failed. Check credentials, migrations and runtime role.', reason(error));
  process.exitCode = 1;
}
