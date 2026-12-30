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
  // What a visitor searched for ends with the visit, or after the days the mall chose. The bare row of a question
  // stays 400 days, because reports reach back 366.
  agent_memory: 'select purge_agent_memory()',
  journey: 'select purge_journeys()',
  coupon_review: 'select purge_coupon_reviews()',
  // The operations log and the tickets stay. A notification only points at them.
  notification: `delete from notification where at<now()-case when read_at is null then interval '90 days' else interval '30 days' end`,
  // Reports reach back 366 days.
  report_event: `delete from report_event where at<now()-interval '400 days'`,
  report_word: `delete from report_word where at<now()-interval '400 days'`,
  // The daily totals stay with the campaign.
  campaign_hit: `delete from campaign_hit where at<now()-interval '400 days'`,
  agent_turn: `delete from agent_turn where created_at<now()-interval '400 days'`,
  agent_alert: `delete from agent_alert where bucket like 'session:%' and created_at<now()-interval '2 days'`,
  agent_meter: `delete from agent_meter m where bucket like 'session:%' and held=0
    and not exists(select from agent_alert a where a.bucket=m.bucket)
    and not exists(select from guest_session g where g.id=split_part(m.bucket,':',3)::uuid and g.expires_at>now())`,
  guest_session: `delete from guest_session g where expires_at<now()-interval '1 day'
    and not exists(select from agent_turn t where t.mall_id=g.mall_id and t.session_id=g.id)
    and not exists(select from agent_thread t where t.mall_id=g.mall_id and t.session_id=g.id)
    and not exists(select from agent_preference t where t.mall_id=g.mall_id and t.session_id=g.id)
    and not exists(select from agent_proof t where t.mall_id=g.mall_id and t.session_id=g.id)
    and not exists(select from journey_proposal t where t.mall_id=g.mall_id and t.session_id=g.id)
    and not exists(select from coupon_review t where t.mall_id=g.mall_id and t.session_id=g.id)
    and not exists(select from journey_receipt t where t.mall_id=g.mall_id and t.session_id=g.id)`,
};
export async function cleanup(pool: pg.Pool) {
  const removed: Record<string, number> = {};
  for (const [table, statement] of Object.entries(jobs))
    removed[table] = (await pool.query(statement)).rowCount ?? 0;
  removed.reminded = (await pool.query('select remind_ending() as n')).rows[0].n;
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
