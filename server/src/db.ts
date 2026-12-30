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
export async function checkRuntime(pool: pg.Pool) {
  const { rows } = await pool.query(`SELECT NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb
    OR has_schema_privilege('public','CREATE') OR pg_has_role(c.relowner,'MEMBER')
    OR has_table_privilege('report_event','SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('report_word','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('operation_event','INSERT,UPDATE,DELETE') OR has_table_privilege('help_reply','INSERT,UPDATE,DELETE')
    OR has_table_privilege('notification','INSERT,DELETE') OR has_table_privilege('campaign_hit','INSERT,UPDATE,DELETE') OR has_table_privilege('campaign_tally','INSERT,UPDATE,DELETE') OR has_table_privilege('coupon','INSERT,UPDATE,DELETE') OR has_table_privilege('coupon_attempt','INSERT,UPDATE,DELETE')
    OR has_table_privilege('agent_attempt','INSERT,UPDATE,DELETE') OR has_table_privilege('agent_meter','INSERT,UPDATE,DELETE')
    OR has_any_column_privilege('billing_posting','UPDATE') OR has_table_privilege('billing_posting','DELETE')
    OR has_table_privilege('bank_reference','INSERT') OR has_table_privilege('principal','INSERT') OR has_column_privilege('principal','platform_owner','UPDATE'))
    AND NOT EXISTS (SELECT FROM pg_class t WHERE t.oid IN
      ('report_event'::regclass,'report_word'::regclass,'help_ticket'::regclass,'help_reply'::regclass,'notification'::regclass,'operation_event'::regclass,'campaign_gate'::regclass,'campaign_store'::regclass,'campaign'::regclass,'campaign_hit'::regclass,'campaign_tally'::regclass,'coupon'::regclass,'coupon_review'::regclass,'coupon_attempt'::regclass,'journey'::regclass,'journey_stop'::regclass,'journey_proposal'::regclass,'journey_receipt'::regclass,
       'agent_thread'::regclass,'agent_preference'::regclass,'agent_proof'::regclass,'agent_fund'::regclass,'agent_policy'::regclass,'agent_turn'::regclass,'agent_attempt'::regclass,'agent_meter'::regclass,'agent_alert'::regclass,
       'public.billing_series'::regclass,'public.store_plan'::regclass,'public.billing_invoice'::regclass,'public.billing_posting'::regclass,'public.bank_reference'::regclass,
       'public.catalog_image'::regclass,'public.catalog_item'::regclass,'public.catalog_event'::regclass,'public.catalog_grant'::regclass,'public.mall_floor'::regclass,'public.map_version'::regclass,'public.directory_category'::regclass,
       'public.mall_unit'::regclass,'public.unit_shape'::regclass,'public.listing'::regclass,'public.occupancy'::regclass,
       'public.map_node'::regclass,'public.map_edge'::regclass,'public.mall_qr'::regclass,'public.principal'::regclass,'public.auth_context'::regclass,'public.mall'::regclass,'public.store'::regclass,'public.guest'::regclass,'public.guest_session'::regclass,
       'public.membership'::regclass,'public.access_log'::regclass,'public.command_result'::regclass)
      AND (NOT t.relrowsecurity OR NOT t.relforcerowsecurity OR pg_has_role(t.relowner,'MEMBER'))) AS ok
    FROM pg_roles JOIN pg_class c ON c.oid='public.membership'::regclass WHERE rolname=current_user`);
  if (!rows[0]?.ok) throw new Error('A restricted migrated application role is required');
}
