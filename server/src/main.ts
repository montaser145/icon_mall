import { engine } from './agentProvider.ts';
import { z } from 'zod';
import { buildApp } from './app.ts';
import { connect } from './db.ts';
import { settings } from './identity.ts';

async function start() {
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
    let healthy = false;
    const app = await buildApp(
      pool,
      config,
      undefined,
      provider,
      () => healthy,
      process.env.ICON_PROXY === 'loopback-caddy',
    );
    const purge = async () => {
      await pool.query(
        'SELECT purge_expired_access(),purge_agent_memory(),purge_journeys(),purge_coupon_reviews()',
      );
      healthy = true;
    };
    await purge();
    await app.listen({ host: '127.0.0.1', port });
    const timer = setInterval(() => {
      void purge().catch(() => {
        healthy = false;
        console.error('Retention cleanup failed');
      });
    }, 60000);
    timer.unref();
    const shutdown = async () => {
      clearInterval(timer);
      await app.close();
      await pool.end();
    };
    let closing = false;
    for (const signal of ['SIGTERM', 'SIGINT'])
      process.once(signal, () => {
        if (closing) return;
        closing = true;
        void shutdown().catch(() => {
          console.error('Shutdown failed');
          process.exitCode = 1;
        });
      });
    console.log('ICON API listening on loopback', port);
  } catch (error) {
    await pool.end();
    throw error;
  }
}

start().catch(() => {
  console.error('Startup failed. Check configuration, migrations, and runtime role.');
  process.exitCode = 1;
});
