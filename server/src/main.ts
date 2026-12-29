import { engine } from './agentProvider.ts';
import { z } from 'zod';
import { buildApp } from './app.ts';
import { connect } from './db.ts';
import { settings } from './identity.ts';

const config = settings.parse({ origin: process.env.APP_ORIGIN, secret: process.env.BETTER_AUTH_SECRET });
const port = z.coerce
  .number()
  .int()
  .min(1)
  .max(65535)
  .parse(process.env.PORT ?? 3000);
const pool = connect(process.env.DATABASE_URL ?? '');
try {
  let provider: ReturnType<typeof engine>;
  try {
    provider = engine(process.env);
  } catch {
    console.error('Paid inference disabled. Check model rates and platform budget.');
  }
  const app = await buildApp(pool, config, undefined, provider);
  const purge = () =>
    pool
      .query('SELECT purge_agent_memory(),purge_journeys(),purge_coupon_reviews()')
      .catch(() => console.error('Retention cleanup failed'));
  await purge();
  const cleanup = setInterval(purge, 60000);
  cleanup.unref();
  app.addHook('onClose', async () => {
    clearInterval(cleanup);
  });
  app.addHook('onClose', async () => pool.end());
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void app.close());
  await app.listen({ host: '127.0.0.1', port });
  console.log('ICON API listening on loopback', port);
} catch {
  await pool.end();
  console.error('Startup failed. Check credentials, migrations and runtime role.');
  process.exitCode = 1;
}
