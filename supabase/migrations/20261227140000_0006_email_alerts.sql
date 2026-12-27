-- Email alerts to the owner for new contact messages and orders.
-- pg_cron job (every minute) -> send_email_alerts() -> pg_net -> edge function email-alert -> Resend.
-- contact_messages and orders get no trigger and no other change: the job reads them.
-- Nothing is sent until the Vault secrets email_alert_url and email_alert_secret exist.
-- Draft for local review. Apply to the live project only after the owner approves it.
begin;

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
  if to_regnamespace('net') is null or to_regnamespace('cron') is null then
    raise exception 'email alerts need the pg_net and pg_cron extensions';
  end if;
end $$;

-- One line per customer row that an email covers (or that existed before go-live).
create table public.email_alerts (
  kind text not null check (kind in ('inquiry', 'order')),
  row_id text not null,
  created_at timestamptz not null, -- of the customer row
  batch_id uuid,                   -- the email that covers it; null: existed before go-live
  posted_at timestamptz,
  sent_at timestamptz,
  primary key (kind, row_id)
);
create index email_alerts_unsent_idx on public.email_alerts (batch_id) where sent_at is null;
alter table public.email_alerts enable row level security;
revoke all on public.email_alerts from anon, authenticated;

-- Rows that exist now get no alert.
insert into public.email_alerts (kind, row_id, created_at, sent_at)
  select 'inquiry', id::text, created_at, now() from public.contact_messages
  union all
  select 'order', id, created_at, now() from public.orders;

-- One email at a time. An unsent one is posted again every 5 minutes until it is sent, and new
-- rows wait for the next one. Pace: after 40 emails in 24 hours, at most one per 30 minutes, so
-- no 24 hours can hold more than 88. One email covers up to 500 waiting rows, oldest first.
create or replace function public.send_email_alerts() returns int
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text; v_batch uuid; v_posted timestamptz; v_recent int; v_last timestamptz;
begin
  -- A run that overlaps another does nothing, without waiting.
  if not pg_try_advisory_xact_lock(hashtext('public.send_email_alerts')) then return 0; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'email_alert_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'email_alert_secret';
  if v_url is null or v_secret is null then return 0; end if;

  select batch_id, posted_at into v_batch, v_posted from public.email_alerts where sent_at is null limit 1;
  if v_batch is not null then
    if v_posted > now() - interval '5 minutes' then return 0; end if;
    update public.email_alerts set posted_at = now() where batch_id = v_batch;
  else
    select count(distinct batch_id), max(sent_at) into v_recent, v_last
      from public.email_alerts where batch_id is not null and sent_at > now() - interval '24 hours';
    if v_recent >= 40 and v_last > now() - interval '30 minutes' then return 0; end if;
    v_batch := gen_random_uuid();
    -- ponytail: scans both tables each minute; add a created_at watermark if they grow large.
    insert into public.email_alerts (kind, row_id, created_at, batch_id, posted_at)
      select w.kind, w.row_id, w.created_at, v_batch, now() from (
        select 'inquiry' as kind, c.id::text as row_id, c.created_at from public.contact_messages c
          where not exists (select 1 from public.email_alerts a where a.kind = 'inquiry' and a.row_id = c.id::text)
        union all
        select 'order', o.id, o.created_at from public.orders o
          where not exists (select 1 from public.email_alerts a where a.kind = 'order' and a.row_id = o.id)
        order by 3 limit 500
      ) w;
    if not found then return 0; end if;
  end if;

  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('batch', v_batch),
    headers := jsonb_build_object('content-type', 'application/json', 'x-alert-secret', v_secret),
    timeout_milliseconds := 10000);
  return 1;
end $$;

-- The unsent rows of one email; null once it is sent.
create or replace function public.get_email_alert_batch(p_batch uuid) returns jsonb
language sql security definer set search_path = '' as $$
  select jsonb_agg(jsonb_build_object('kind', kind, 'created_at', created_at) order by created_at, kind, row_id)
    from public.email_alerts where batch_id = p_batch and sent_at is null
$$;

create or replace function public.mark_email_alert_batch_sent(p_batch uuid) returns void
language sql security definer set search_path = '' as $$
  update public.email_alerts set sent_at = now() where batch_id = p_batch and sent_at is null
$$;

revoke all on function public.send_email_alerts() from public, anon, authenticated;
revoke all on function public.get_email_alert_batch(uuid) from public, anon, authenticated;
revoke all on function public.mark_email_alert_batch_sent(uuid) from public, anon, authenticated;
grant execute on function public.get_email_alert_batch(uuid) to service_role;
grant execute on function public.mark_email_alert_batch_sent(uuid) to service_role;

select cron.schedule('send-email-alerts', '* * * * *', 'select public.send_email_alerts()');
-- pg_cron never cleans its run history: drop the send job's own runs after 7 days.
select cron.schedule('email-alerts-history-cleanup', '17 3 * * *', $$
  delete from cron.job_run_details
    where jobid in (select jobid from cron.job where jobname = 'send-email-alerts')
      and coalesce(end_time, start_time) < now() - interval '7 days'
$$);

commit;
