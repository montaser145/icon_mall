// Operator job, run daily with the migration login. Removes expired rows only. Never touches the audit log or guests.
import type pg from 'pg';
import { connect } from './db.ts';

const jobs = {
  session: `delete from "session" where "expiresAt"<now()`,
  verification: `delete from verification where "expiresAt"<now()`,
  login_challenge: 'delete from login_challenge where expires_at<now()',
  login_limit: 'delete from login_limit where until_at<now()',
  totp_used: `delete from totp_used where at<now()-interval '1 day'`,
  // Replay stops at 24 hours. Keep a margin so an old key is still refused instead of running again.
  command_result: `delete from command_result where at<now()-interval '7 days'`,
  guest_session: `delete from guest_session where expires_at<now()-interval '1 day'`,
};
export async function cleanup(pool: pg.Pool) {
  const removed: Record<string, number> = {};
  for (const [table, statement] of Object.entries(jobs))
    removed[table] = (await pool.query(statement)).rowCount ?? 0;
  return removed;
}
if (import.meta.main) {
  const pool = connect(process.env.MIGRATION_DATABASE_URL ?? '', 1, 0);
  try {
    console.log('Removed', JSON.stringify(await cleanup(pool)));
  } finally {
    await pool.end();
  }
}
