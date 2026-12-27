// Local-only Postgres (PGlite, WASM) with minimal Supabase stubs, for testing Autobath migrations.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const REPO = new URL('../..', import.meta.url).pathname;
export const ADMIN = '00000000-0000-0000-0000-00000000a001';

// SQL for the next day the shop takes bookings: tomorrow, or the day after if that is a Tuesday (closed).
export const OPEN_DAY = `(current_date + case when extract(dow from current_date + 1) = 2 then 2 else 1 end)`;

export const PRELUDE = `
create extension if not exists pgcrypto;
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now());
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant all on storage.objects to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
-- Stand-ins for Vault, pg_net and pg_cron, with their real signatures.
create schema vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);
create schema net;
create table net.requests (id bigserial primary key, url text, body jsonb, headers jsonb);
create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
    headers jsonb default '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds int default 5000)
  returns bigint language sql as
  'insert into net.requests (url, body, headers) values ($1, $2, $4) returning id';
create schema cron;
create table cron.job (jobid bigserial primary key, schedule text, command text, jobname text unique);
create table cron.job_run_details (jobid bigint, runid bigserial, command text, status text, return_message text,
  start_time timestamptz, end_time timestamptz);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as
  'insert into cron.job (jobname, schedule, command) values ($1, $2, $3) returning jobid';
create function cron.unschedule(job_id bigint) returns boolean language sql as
  'with d as (delete from cron.job where jobid = $1 returning 1) select exists (select 1 from d)';
`;

// Every migration, in the order `supabase db push` replays them (by version prefix).
export const MIGRATIONS = readdirSync(join(REPO, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();

export function migration(name) {
  return readFileSync(join(REPO, 'supabase/migrations', name), 'utf8');
}

export async function freshDb({ upTo = Infinity } = {}) {
  const db = new PGlite({ extensions: { pgcrypto, btree_gist } });
  await db.exec(PRELUDE);
  for (const [i, f] of MIGRATIONS.entries()) {
    if (i + 1 > upTo) break;
    await db.exec(migration(f));
  }
  await db.exec(`insert into auth.users values ('${ADMIN}'); insert into public.admins (user_id) values ('${ADMIN}');`);
  return db;
}

// Run fn's SQL as a Supabase role inside one transaction, then return to superuser.
export async function as(db, role, sql, params = []) {
  await db.exec('begin');
  try {
    await db.exec(`set local role ${role}`);
    if (role === 'authenticated') await db.exec(`select set_config('request.jwt.claim.sub', '${ADMIN}', true)`);
    const r = await db.query(sql, params);
    await db.exec('commit');
    return r;
  } catch (e) {
    await db.exec('rollback');
    throw e;
  }
}
