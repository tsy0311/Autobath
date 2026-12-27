-- One email to the owner for each new contact message and order.
-- New row -> email_alerts (one per row) -> pg_net -> edge function email-alert -> Resend.
-- Nothing is sent until the Vault secrets email_alert_url and email_alert_secret exist.
-- Draft for local review. Apply to the live project only after the owner approves it.
begin;

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end $$;

create table public.email_alerts (
  kind text not null check (kind in ('inquiry', 'order')),
  row_id text not null,
  created_at timestamptz not null default now(),
  first_attempt_at timestamptz,
  claimed_at timestamptz,
  attempts int not null default 0,
  sent_at timestamptz,
  primary key (kind, row_id)
);
alter table public.email_alerts enable row level security;
revoke all on public.email_alerts from anon, authenticated;

-- Due: unsent, not tried in the last 5 minutes, and first tried under 23 hours ago
-- (Resend drops a repeated idempotency key for 24 hours; later a retry could send twice).
create or replace function public.send_email_alerts() returns int
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text; r record; n int := 0;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'email_alert_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'email_alert_secret';
  if v_url is null or v_secret is null then return 0; end if;
  for r in
    select kind, row_id from public.email_alerts
    where sent_at is null
      and (claimed_at is null or claimed_at < now() - interval '5 minutes')
      and (first_attempt_at is null or first_attempt_at > now() - interval '23 hours')
    order by attempts, created_at desc
    limit 5
  loop
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object('kind', r.kind, 'id', r.row_id),
      headers := jsonb_build_object('content-type', 'application/json', 'x-alert-secret', v_secret),
      timeout_milliseconds := 10000);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Atomic: only one caller gets the row's date; everyone else gets null.
create or replace function public.claim_email_alert(p_kind text, p_row_id text) returns timestamptz
language sql security definer set search_path = '' as $$
  update public.email_alerts
    set claimed_at = now(), first_attempt_at = coalesce(first_attempt_at, now()), attempts = attempts + 1
    where kind = p_kind and row_id = p_row_id and sent_at is null
      and (claimed_at is null or claimed_at < now() - interval '5 minutes')
      and (first_attempt_at is null or first_attempt_at > now() - interval '23 hours')
    returning created_at
$$;

create or replace function public.mark_email_alert_sent(p_kind text, p_row_id text) returns void
language sql security definer set search_path = '' as $$
  update public.email_alerts set sent_at = now() where kind = p_kind and row_id = p_row_id
$$;

-- Separate blocks: an alert problem must never undo the customer's row, and a failed post keeps the alert.
create or replace function public.email_alert_on_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    insert into public.email_alerts (kind, row_id) values (tg_argv[0], new.id::text) on conflict do nothing;
  exception when others then
    raise warning 'email alert not recorded (%)', sqlstate;
  end;
  begin
    perform public.send_email_alerts();
  exception when others then
    raise warning 'email alert not posted (%)', sqlstate;
  end;
  return null;
end $$;

revoke all on function public.email_alert_on_insert() from public, anon, authenticated;
revoke all on function public.send_email_alerts() from public, anon, authenticated;
revoke all on function public.claim_email_alert(text, text) from public, anon, authenticated;
revoke all on function public.mark_email_alert_sent(text, text) from public, anon, authenticated;
grant execute on function public.send_email_alerts() to service_role;
grant execute on function public.claim_email_alert(text, text) to service_role;
grant execute on function public.mark_email_alert_sent(text, text) to service_role;

create trigger contact_messages_email_alert after insert on public.contact_messages
  for each row execute function public.email_alert_on_insert('inquiry');
create trigger orders_email_alert after insert on public.orders
  for each row execute function public.email_alert_on_insert('order');

-- Optional, owner decision: retry failed alerts every 10 minutes (needs the pg_cron extension).
-- Without it a failed alert is retried only when the next inquiry or order arrives.
-- select cron.schedule('send-email-alerts', '*/10 * * * *', $$select public.send_email_alerts()$$);

commit;
