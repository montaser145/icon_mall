import { migrations } from './migrations.ts';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

export const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ });
export function connect(connectionString: string, max = 10, statementTimeout = 8000) {
  const pool = new pg.Pool({
    connectionString: databaseUrl.parse(connectionString),
    max,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    statement_timeout: statementTimeout,
    idle_in_transaction_session_timeout: 10000,
  });
  pool.on('error', () => console.error('Database connection interrupted'));
  return pool;
}
export const database = (pool: pg.Pool) => drizzle(pool);
export type DB = ReturnType<typeof database>;
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
export async function bind(
  tx: Tx,
  key: 'actor' | 'store' | 'mall' | 'staff' | 'scope' | 'subject' | 'sid' | 'visit',
  value: string | null,
) {
  await tx.execute(sql`select set_config(${'icon.' + key}, ${value ?? ''}, true)`);
}
export async function bindGuest(tx: Tx, mall: string, subject: string) {
  await tx.execute(
    sql`select set_config('icon.mall',${mall},true),set_config('icon.subject',${subject},true)`,
  );
}
// Keep an explicit inventory so a missing relation fails the same check as disabled RLS.
const scopedTables = [
  'report_event',
  'report_word',
  'campaign_tally',
  'billing_series',
  'catalog_image',
  'help_ticket',
  'help_reply',
  'notification',
  'operation_event',
  'campaign_gate',
  'campaign_store',
  'campaign',
  'campaign_hit',
  'coupon',
  'coupon_review',
  'coupon_attempt',
  'journey',
  'journey_stop',
  'journey_proposal',
  'journey_receipt',
  'agent_thread',
  'agent_preference',
  'agent_proof',
  'agent_fund',
  'agent_policy',
  'agent_turn',
  'agent_attempt',
  'agent_meter',
  'agent_alert',
  'store_plan',
  'billing_invoice',
  'billing_posting',
  'bank_reference',
  'catalog_item',
  'catalog_event',
  'catalog_grant',
  'mall_floor',
  'map_version',
  'directory_category',
  'mall_unit',
  'unit_shape',
  'listing',
  'occupancy',
  'map_node',
  'map_edge',
  'mall_qr',
  'principal',
  'auth_context',
  'mall',
  'store',
  'guest',
  'guest_session',
  'store_service',
  'membership',
  'access_log',
  'command_result',
];
// Sign-in belongs to a person, not to a mall. The authentication library reads these before any scope exists.
const accountTables = [
  'user',
  'account',
  'session',
  'verification',
  'twoFactor',
  'totp_used',
  'login_challenge',
  'login_limit',
  'icon_migrations',
];
let manifest: string | undefined;
export async function checkRuntime(pool: pg.Pool) {
  manifest ??= JSON.stringify(
    Object.fromEntries((await migrations()).map(({ file, digest }) => [file, digest])),
  );
  const { rows } = await pool.query(
    `
 SELECT current_user=session_user AND current_setting('transaction_read_only')='off' AND current_setting('row_security')='on'
 AND current_setting('server_version_num')::int>=150000 AND NOT pg_is_in_recovery()
 AND public.migration_matches($1::jsonb)
 AND NOT has_schema_privilege('public','CREATE')
 AND NOT EXISTS (SELECT FROM pg_roles r WHERE pg_has_role(r.oid,'MEMBER') AND
  (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolname IN
   ('pg_read_all_data','pg_write_all_data','pg_read_server_files','pg_write_server_files','pg_execute_server_program')))
 AND NOT EXISTS (
   SELECT FROM unnest($2::text[]) AS expected(tbl)
   LEFT JOIN pg_class t ON t.oid=to_regclass('public.'||tbl)
   WHERE t.oid IS NULL OR NOT t.relrowsecurity OR NOT t.relforcerowsecurity
     OR to_regclass(tbl) IS DISTINCT FROM t.oid OR pg_has_role(t.relowner,'MEMBER')
     OR has_table_privilege(t.oid,'TRUNCATE,TRIGGER') OR has_any_column_privilege(t.oid,'REFERENCES')
     OR NOT EXISTS (SELECT FROM pg_policy p WHERE p.polrelid=t.oid)
 )
 AND NOT EXISTS (
   -- A table added later without isolation must stop the server, not wait for someone to extend the list above.
   SELECT FROM pg_class t WHERE t.relnamespace='public'::regnamespace AND t.relkind IN ('r','p') AND NOT t.relname=ANY($2)
   AND NOT t.relname=ANY($3)
 )
 AND NOT EXISTS (SELECT FROM (VALUES
   ('report_event','SELECT,INSERT,UPDATE'),('operation_event','INSERT,UPDATE'),('help_reply','INSERT,UPDATE'),
   ('notification','INSERT'),('campaign_hit','INSERT,UPDATE'),('campaign_tally','SELECT,INSERT,UPDATE'),('report_word','SELECT,INSERT,UPDATE'),('coupon','INSERT,UPDATE'),
   ('coupon_attempt','INSERT,UPDATE'),('agent_attempt','INSERT,UPDATE'),('agent_meter','INSERT,UPDATE'),
   ('billing_posting','UPDATE'),('bank_reference','INSERT,UPDATE'),('principal','INSERT'),
   ('access_log','SELECT,UPDATE'),('catalog_event','UPDATE'),('icon_migrations','INSERT,UPDATE')
  ) AS forbidden(tbl,privs)
  WHERE has_any_column_privilege('public.'||tbl,privs) OR has_table_privilege('public.'||tbl,'DELETE'))
 AND NOT has_column_privilege('public.principal','platform_owner','UPDATE')
 AND NOT has_column_privilege('public.membership','role','UPDATE')
 AND NOT has_column_privilege('public.membership','mall_id','UPDATE')
 AND NOT has_column_privilege('public.membership','store_id','UPDATE')
 AND NOT has_column_privilege('public.membership','user_id','UPDATE')
 AND NOT has_function_privilege('public.usage_summary(uuid,timestamptz,timestamptz,text,boolean)','EXECUTE')
 AND NOT has_function_privilege('public.demand_summary(uuid,uuid,timestamptz,timestamptz)','EXECUTE')
 AND has_function_privilege('public.scoped_report(date,date,int,boolean)','EXECUTE')
 AND has_function_privilege('public.start_visit(uuid,text,text,uuid,text,text,text)','EXECUTE')
 AND has_function_privilege('public.lock_visit(uuid,text,text)','EXECUTE')
 AND has_function_privilege('public.open_question(text,text,uuid,int,int)','EXECUTE')
 AND has_function_privilege('public.save_question(uuid,uuid,int,int,jsonb,jsonb,jsonb)','EXECUTE')
 AND has_function_privilege('public.visitor_read(uuid,text,text,boolean)','EXECUTE')
 AND has_function_privilege('public.admin_step_required()','EXECUTE')
 AND has_function_privilege('public.purge_expired_access()','EXECUTE')
 AND has_function_privilege('public.purge_journeys()','EXECUTE')
 AND has_function_privilege('public.purge_agent_memory()','EXECUTE')
 AND has_function_privilege('public.purge_coupon_reviews()','EXECUTE')
 AND has_function_privilege('public.staff_schedule()','EXECUTE')
 AND has_column_privilege('public.guest_session','expires_at','UPDATE')
 AND has_function_privilege('public.pilot_snapshot()','EXECUTE')
 AND has_function_privilege('public.directory_entries(uuid,boolean)','EXECUTE')
 AND has_function_privilege('public.identity_choices()','EXECUTE')
 AND has_function_privilege('public.enroll_business(boolean,text,text,text,text,uuid)','EXECUTE')
 AND has_function_privilege('public.stock_snapshot(uuid,uuid)','EXECUTE')
 AND has_column_privilege('public.guest_session','entry_keys','UPDATE')
 AND has_function_privilege('public.coupon_action(text,uuid,text,text,text,integer)','EXECUTE')
 AND has_function_privilege('public.coupon_register(text,text,text,text)','EXECUTE')
 AND has_function_privilege('public.agent_reserve(uuid,int,text,bigint,bigint,int,int,bigint)','EXECUTE')
 AND has_table_privilege('public.principal','SELECT')
 AND has_table_privilege('public."session"','SELECT')
 AND has_table_privilege('public."session"','INSERT')
 AND has_table_privilege('public.access_log','INSERT')
 AS ok`,
    [manifest, scopedTables, accountTables],
  );
  if (!rows[0]?.ok) throw new Error('A restricted migrated application role is required');
}
