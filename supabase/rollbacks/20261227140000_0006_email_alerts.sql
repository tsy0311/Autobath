-- Undoes 20261227140000_0006_email_alerts.sql. Inquiries and orders are not touched; pg_net stays installed.
-- If the optional retry job was scheduled, first run: select cron.unschedule('send-email-alerts');
begin;
drop trigger if exists contact_messages_email_alert on public.contact_messages;
drop trigger if exists orders_email_alert on public.orders;
drop function if exists public.email_alert_on_insert();
drop function if exists public.send_email_alerts();
drop function if exists public.claim_email_alert(text, text);
drop function if exists public.mark_email_alert_sent(text, text);
drop table if exists public.email_alerts;
commit;
