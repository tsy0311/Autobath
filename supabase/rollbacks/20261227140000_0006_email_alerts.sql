-- Undo 20261227140000_0006_email_alerts.sql. Customer rows are not touched. pg_net and pg_cron stay.
begin;
select cron.unschedule(jobid) from cron.job where jobname in ('send-email-alerts', 'email-alerts-history-cleanup');
drop function if exists public.send_email_alerts();
drop function if exists public.get_email_alert_batch(uuid);
drop function if exists public.mark_email_alert_batch_sent(uuid);
drop table if exists public.email_alerts;
commit;
