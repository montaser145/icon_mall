// Operator commands, run with the migration login.
//   MIGRATION_DATABASE_URL=… npm run backup -- /safe/place/icon.dump
//   RESTORE_DATABASE_URL=…   npm run restore -- /safe/place/icon.dump     (an empty database)
// Row level security also applies to the owner of the tables. A plain pg_dump therefore stops, and with the option it
// suggests it can leave rows out without an error. These commands count every table and refuse an incomplete result.
import { execFile } from 'node:child_process';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import pg from 'pg';
import { connect } from './db.ts';

const run = promisify(execFile);
type Counts = Record<string, number>;
// The password travels in the environment. Arguments are visible to everyone on the machine.
function target(address: string) {
  const url = new URL(address);
  const password = decodeURIComponent(url.password);
  url.password = '';
  return { url: url.href, options: { env: { ...process.env, PGPASSWORD: password }, maxBuffer: 1e8 } };
}
async function count(db: pg.ClientBase): Promise<Counts> {
  const { rows } = await db.query<{ name: string }>(
    `select relname as name from pg_class where relnamespace='public'::regnamespace and relkind in ('r','p') order by 1`,
  );
  const counts: Counts = {};
  for (const { name } of rows)
    counts[name] = Number(
      (await db.query(`select count(*) as n from public.${pg.escapeIdentifier(name)}`)).rows[0].n,
    );
  return counts;
}
export async function backup(address: string, file: string) {
  const pool = connect(address, 1, 0);
  const db = await pool.connect();
  try {
    await db.query('begin isolation level repeatable read, read only');
    const { rows: hidden } = await db.query<{ name: string }>(
      `select t.relname as name from pg_class t where t.relnamespace='public'::regnamespace and t.relkind in ('r','p')
      and (t.relowner<>current_user::regrole or (t.relrowsecurity and not exists(select from pg_policy p where p.polrelid=t.oid
        and p.polpermissive and p.polcmd in ('*','r') and t.relowner=any(p.polroles)
        and (pg_get_expr(p.polqual,p.polrelid)='true' or p.polname='backup_read'))))`,
    );
    if (hidden.length)
      throw new Error('This login cannot read all of: ' + hidden.map((r) => r.name).join(', '));
    const { rows } = await db.query<{ id: string }>('select pg_export_snapshot() as id');
    const counts = await count(db);
    const { url, options } = target(address);
    // The file holds password digests and phone numbers. Close it before anything is written.
    await writeFile(file + '.part', '', { mode: 0o600 });
    // The snapshot makes the counts and the file describe the same moment, while visitors go on.
    await run(
      'pg_dump',
      [
        '--format=custom',
        '--enable-row-security',
        '--snapshot=' + rows[0].id,
        '--file=' + file + '.part',
        url,
      ],
      options,
    );
    await writeFile(file + '.json', JSON.stringify({ at: new Date().toISOString(), counts }), {
      mode: 0o600,
    });
    await rename(file + '.part', file);
    return counts;
  } finally {
    await rm(file + '.part', { force: true });
    db.release(true);
    await pool.end();
  }
}
export async function restore(address: string, file: string) {
  const { counts } = JSON.parse(await readFile(file + '.json', 'utf8')) as { counts: Counts };
  const pool = connect(address, 1, 0);
  try {
    const { rows } = await pool.query(
      `select count(*)::int as n from pg_class where relnamespace='public'::regnamespace and relkind='r'`,
    );
    if (rows[0].n) throw new Error('Restore into an empty database only');
    const { url, options } = target(address);
    // Create the schema's own objects only; an empty database already has the schema.
    const { stdout } = await run('pg_restore', ['--list', file], options);
    await writeFile(
      file + '.list',
      stdout
        .split('\n')
        .filter((line) => !/ (?:SCHEMA|COMMENT|ACL) - (?:SCHEMA )?public /.test(line))
        .join('\n'),
    );
    await run(
      'pg_restore',
      [
        '--enable-row-security',
        '--single-transaction',
        '--use-list=' + file + '.list',
        '--dbname=' + url,
        file,
      ],
      options,
    );
    const db = await pool.connect();
    try {
      const got = await count(db);
      const wrong = Object.keys({ ...counts, ...got }).filter((t) => counts[t] !== got[t]);
      if (wrong.length) throw new Error('Incomplete restore: ' + wrong.join(', '));
    } finally {
      db.release();
    }
    return counts;
  } finally {
    await rm(file + '.list', { force: true });
    await pool.end();
  }
}
if (import.meta.main) {
  const [op, file] = process.argv.slice(2);
  try {
    if (!file || !['backup', 'restore'].includes(op)) throw new Error('Name the file');
    const counts = await (op === 'backup'
      ? backup(process.env.MIGRATION_DATABASE_URL ?? '', file)
      : restore(process.env.RESTORE_DATABASE_URL ?? '', file));
    console.log(
      op,
      'complete:',
      Object.keys(counts).length,
      'tables,',
      Object.values(counts).reduce((a, b) => a + b, 0),
      'rows',
    );
  } catch (error) {
    // Command output may repeat the address. Say what failed, not how it was called.
    const e = error as Error & { stderr?: string };
    console.error(op, 'failed:', e.stderr?.split('\n')[0] ?? e.message);
    process.exitCode = 1;
  }
}
