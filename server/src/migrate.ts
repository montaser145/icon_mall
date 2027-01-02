import { migrations } from './migrations.ts';
import pg from 'pg';
import { z } from 'zod';
import { connect } from './db.ts';

export async function migrate(pool: pg.Pool, runtime: string) {
  const role = pg.escapeIdentifier(
    z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,62}$/)
      .parse(runtime),
  );
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query("SELECT pg_advisory_xact_lock(hashtext('icon:migrations'))");
    const { rows } = await db.query(
      `SELECT 1 FROM pg_roles WHERE rolname=$1::name AND rolname<>current_user
      AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
       AND NOT pg_has_role(rolname,current_user,'MEMBER')
       AND NOT EXISTS (SELECT FROM pg_roles parent WHERE pg_has_role($1::name,parent.oid,'MEMBER')
       AND (parent.rolsuper OR parent.rolbypassrls OR parent.rolcreaterole OR parent.rolcreatedb OR parent.rolreplication
        OR parent.rolname IN ('pg_read_all_data','pg_write_all_data','pg_read_server_files','pg_write_server_files','pg_execute_server_program')))`,
      [runtime],
    );
    if (!rows.length) throw new Error('Create a dedicated restricted login first');
    await db.query('SET LOCAL search_path = public');
    // Building an index on a grown table can outlast the request timeout. Waiting for a lock must not.
    await db.query("SET LOCAL statement_timeout = 0; SET LOCAL lock_timeout = '10s'");
    await db.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await db.query(
      'CREATE TABLE IF NOT EXISTS icon_migrations (name text PRIMARY KEY, digest text NOT NULL, applied_at timestamptz DEFAULT now())',
    );
    const files = await migrations();
    const applied = (await db.query('SELECT * FROM icon_migrations ORDER BY name')).rows;
    if (applied.length > files.length) throw new Error('Database ahead of application');
    for (const [i, { file, source, digest }] of files.entries()) {
      if (applied[i]) {
        if (applied[i].digest !== digest || applied[i].name !== file)
          throw new Error('Migration history mismatch: ' + file);
        continue;
      }
      await db.query(source);
      await db.query('INSERT INTO icon_migrations(name,digest) VALUES ($1,$2)', [file, digest]);
    }
    await db.query(`
      GRANT USAGE ON SCHEMA public TO ${role};
      GRANT EXECUTE ON FUNCTION purge_expired_access(),migration_matches(jsonb),admin_step_required(),identity_choices(),may_manage_team(boolean),delivery_allowed(uuid,boolean) TO ${role};
      GRANT SELECT,INSERT,UPDATE,DELETE ON "user","account","session",verification,"twoFactor",login_challenge,login_limit,auth_context TO ${role};
      GRANT EXECUTE ON FUNCTION start_visit(uuid,text,text,uuid,text,text,text),lock_visit(uuid,text,text),open_question(text,text,uuid,int,int),save_question(uuid,uuid,int,int,jsonb,jsonb,jsonb) TO ${role};
      GRANT EXECUTE ON FUNCTION visitor_read(uuid,text,text,boolean),pilot_snapshot(),directory_access(boolean),directory_entries(uuid,boolean) TO ${role};
      GRANT SELECT ON mall_floor,directory_category,map_version,mall_unit,unit_shape,listing,occupancy,map_node,map_edge,mall_qr TO ${role};
      GRANT INSERT ON mall_qr,listing,occupancy,mall_unit,mall_floor,directory_category TO ${role};
      GRANT UPDATE(enabled) ON mall_qr TO ${role};
      GRANT UPDATE(name) ON mall_floor TO ${role};
      GRANT UPDATE(name,way,listed,category_id) ON listing TO ${role};
      GRANT UPDATE(ended_at) ON occupancy TO ${role};
      GRANT UPDATE(revision) ON map_version TO ${role};
      GRANT UPDATE(favorites) ON guest TO ${role};
      GRANT SELECT, INSERT, UPDATE ON store_service TO ${role};
      GRANT INSERT ON map_node,map_edge TO ${role};
      GRANT UPDATE(name,active) ON map_node TO ${role};
      GRANT EXECUTE ON FUNCTION vacant_units(),store_times(),enroll_business(boolean,text,text,text,text,uuid),
      unowned_stores(),reconcile_attempt(uuid,int,int),stock_snapshot(uuid,uuid),store_placed() TO ${role};
      GRANT UPDATE(qr_id,entry_keys) ON guest_session TO ${role};
      REVOKE EXECUTE ON FUNCTION published_catalog() FROM ${role};
      GRANT EXECUTE ON FUNCTION coupon_guest(),coupon_action(text,uuid,text,text,text,integer),
       coupon_register(text,text,text,text),coupon_summary(),purge_coupon_reviews(),shelf_catalog() TO ${role};
      GRANT SELECT ON coupon TO ${role};
      GRANT EXECUTE ON FUNCTION catalog_photo(uuid,uuid,text),catalog_fold(text) TO ${role};
      GRANT INSERT ON catalog_image TO ${role};
      GRANT EXECUTE ON FUNCTION catalog_access(text,boolean),catalog_next_change(),visitor_catalog() TO ${role};
      GRANT EXECUTE ON FUNCTION billing_access(text,boolean),billing_platform() TO ${role};
      GRANT UPDATE(annual_minor,billing_revision,saas_end,trial_enabled) ON mall TO ${role};
      GRANT SELECT,INSERT,UPDATE(name,months,price_minor,features,trial_days,remind_days,active,revision) ON store_plan TO ${role};
      GRANT SELECT,INSERT,UPDATE(state,reason,ends_at,revision) ON catalog_grant TO ${role};
      GRANT SELECT,INSERT,UPDATE(void_reason,void_at,void_by,revision) ON billing_invoice TO ${role};
      GRANT SELECT,INSERT ON billing_posting TO ${role};
      REVOKE EXECUTE ON FUNCTION capture_search(uuid,uuid[],uuid[],uuid[]) FROM ${role};
      GRANT EXECUTE ON FUNCTION agent_month_summary(),agent_may(boolean),scoped_report(date,date,int,boolean),capture_views(uuid[]),capture_demand(uuid,uuid[],uuid[],uuid[],boolean,boolean,text[]) TO ${role};
      GRANT EXECUTE ON FUNCTION ops_member(text,boolean),ops_caps(boolean),ops_self(),ticket_reply(uuid,int,text,boolean,boolean) TO ${role};
      GRANT SELECT ON help_ticket,help_reply,notification,operation_event TO ${role};
      GRANT INSERT(mall_id,store_id,sender,source,kind,subject,body,parent,nonce) ON help_ticket TO ${role};
      GRANT UPDATE(read_at) ON notification TO ${role};
      REVOKE EXECUTE ON FUNCTION qualified_inventory() FROM ${role};
      GRANT EXECUTE ON FUNCTION campaign_access(boolean),campaign_history(),campaign_counts(),campaign_offers(),visit_inventory(),campaign_pick(uuid,uuid[],boolean) TO ${role};
      GRANT SELECT,INSERT,UPDATE(enabled,revision) ON campaign_gate TO ${role};
      GRANT SELECT,INSERT,UPDATE(hidden,reason,revision) ON campaign_store TO ${role};
      GRANT SELECT,INSERT,UPDATE(state,paused,reason,starts,ends,note,revision,snapshot) ON campaign TO ${role};
      GRANT EXECUTE ON FUNCTION agent_admin(boolean),agent_counts(),agent_inventory(),agent_reserve(uuid,int,text,bigint,bigint,int,int,bigint),agent_settle(uuid,int,int) TO ${role};
      GRANT SELECT, INSERT, UPDATE(revision,allocation) ON agent_fund TO ${role};
      GRANT SELECT, INSERT, UPDATE(revision,enabled,monthly,daily,per_session,settings) ON agent_policy TO ${role};
      GRANT SELECT,INSERT,UPDATE ON agent_thread,agent_preference,agent_proof TO ${role};
      GRANT DELETE ON agent_preference TO ${role};
      GRANT UPDATE(active_thread) ON guest_session TO ${role};
      GRANT EXECUTE ON FUNCTION purge_agent_memory() TO ${role};
      GRANT SELECT,INSERT,DELETE ON journey,journey_stop,journey_proposal TO ${role};
      GRANT SELECT,INSERT ON journey_receipt TO ${role};
      GRANT UPDATE(arrived_node,arrived_map,arrived_revision) ON guest_session TO ${role};
      GRANT EXECUTE ON FUNCTION purge_journeys() TO ${role};
      GRANT SELECT, INSERT, UPDATE(decision) ON agent_turn TO ${role};
      GRANT SELECT ON agent_attempt,agent_meter,agent_alert TO ${role};
      GRANT SELECT,INSERT ON catalog_event,catalog_item TO ${role};
      GRANT UPDATE(candidate,approved,submitted_by,revision,state,pub,held,stock,units,updated_at) ON catalog_item TO ${role};
      GRANT SELECT,INSERT,DELETE ON totp_used TO ${role};
      GRANT SELECT ON principal,mall,store,membership TO ${role};
      GRANT UPDATE(contact_email,notify,revision) ON principal TO ${role};
      GRANT UPDATE(active,permissions,revision) ON membership TO ${role};
      GRANT INSERT ON access_log TO ${role};
      GRANT SELECT,INSERT,UPDATE(result) ON command_result TO ${role};
      GRANT SELECT,INSERT ON guest,guest_session TO ${role};
      GRANT EXECUTE ON FUNCTION staff_schedule() TO ${role};
      GRANT UPDATE(revoked_at,expires_at) ON guest_session TO ${role};
    `);
    await db.query('COMMIT');
    return files.length - applied.length;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
if (import.meta.main) {
  const pool = connect(process.env.MIGRATION_DATABASE_URL ?? '', 1);
  try {
    console.log('Applied', await migrate(pool, process.env.APP_DB_ROLE ?? ''));
  } finally {
    await pool.end();
  }
}
