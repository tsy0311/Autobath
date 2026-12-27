# Migrations

Each filename starts with the version recorded in the live project's
`supabase_migrations.schema_migrations`. `supabase db push` compares versions only, so files with
these versions count as already applied. Do not rename or edit an applied migration; add a new one.

On 2026-12-25 the repo files were renamed to the live versions, with their contents unchanged, and the
missing booking-guard migration was added. The live history was not changed.

| Old repo name | File now | Live version | Live name |
| --- | --- | --- | --- |
| `0001_init.sql` | `20261220125225_0001_init.sql` | `20261220125225` | `0001_init` |
| (missing) | `20261220132658_0002_booking_guard_my_bookings.sql` | `20261220132658` | `0002_booking_guard_my_bookings` |
| `0002_shopee_catalogue_sync.sql` | `20261220141441_shopee_catalogue_sync_columns.sql` | `20261220141441` | `shopee_catalogue_sync_columns` |
| `0003_order_stock_on_confirm.sql` | `20261225093432_0003_order_stock_on_confirm.sql` | `20261225093432` | `0003_order_stock_on_confirm` |
| `20261225101500_0004_booking_overlap_definer.sql` | `20261225101708_0004_booking_overlap_definer.sql` | `20261225101708` | `0004_booking_overlap_definer` |

- **Two migrations were called 0002.** The live `0002` is the booking guard. The repo's old `0002` was
  the Shopee sync. A comment in the `0003` file that mentions "the Shopee sync (0002)" means the latter.
- **The Shopee file holds more than the live record.** The live migration only adds the `shopee_*`
  columns to `products`. The repo file adds the same columns and also contains the catalogue data
  updates and inserts, which the live history does not record.
- **The booking-guard file is historical.** It is the exact SQL recorded live, including
  `my_bookings(text)`, an email lookup that anyone could call. `0003` drops that function, so a replay
  in order ends without it. The overlap trigger `bookings_check_overlap` is still in use, but
  `0004_booking_overlap_definer` replaces its function (visitors could double-book with the old one).
  Do not run this file on its own against the live project.

## 0005 draft — booking hold expiry, visitor throttles

Public pending bookings created after deployment reserve the bay for the lesser of 24 hours and
time remaining until the appointment begins (Kuala Lumpur time). Public dates are today through
today + 60 calendar days inclusive. Requests cannot supply their own creation or expiry timestamp.
Confirmed/completed bookings retain normal overlap behaviour. Existing pending rows are not changed
by this migration; reconcile them individually with the owner. The calendar omits newly expired
holds immediately; a subsequent booking attempt materializes expired holds as cancelled under the
same date lock before testing the exclusion constraint. A service-only `expire_booking_holds()`
RPC can perform periodic cleanup after separately approved scheduling. Expired rows are retained.
Admin list displays expired pending holds as cancelled even before materialization.

Contact messages and reviews each have a three-per-normalized-mailbox/hour, thirty-sitewide/ten-
minute limit on visitor submissions, with server-owned creation timestamps. No new access grants.
If the managed `rls_auto_enable()` procedure exists, visitor EXECUTE is revoked without removing
the function or event trigger. Verify its signature and owner before applying.

Before applying: owner backup, check existing pending bookings, check actual function definitions
and ensure browser production build runs updated UI. Apply and verify only with owner authorization;
do not schedule cleanup without approval. Reverting the migration requires restoring previous
booking trigger/policy and booked_slots definitions, dropping expiry guard/columns and throttle
functions/triggers/indexes. Already cancelled rows must be reviewed individually, never blindly
restored. No order or stock migration is involved.

## 0006 draft: email alerts for new inquiries and orders

A `pg_cron` job (`send-email-alerts`, every minute) finds `contact_messages` and `orders` rows with no
sent alert and posts to the edge function `email-alert` through `pg_net`. The function sends the email
with Resend. It holds each row's type and date, the count and the admin link only. The two customer
tables get no trigger and no other change, so an alert problem cannot slow or reject a submission.
Rows that exist when the migration runs get no alert.

- A normal alert is posted within about a minute of the row.
- One email is outstanding at a time. An unsent one is posted again every 5 minutes until it is sent;
  newer rows wait for the next email. Within Resend's 24-hour idempotency window a repeat sends nothing
  new. After that, a lost response can, rarely, give a second copy.
- Pace: after 40 emails in 24 hours, at most one per 30 minutes, so no 24 hours holds more than 88
  (under 3,000 a month). One email covers up to 500 waiting rows. Nothing is dropped; during a flood a
  real alert can take about 30 minutes. Other mail sent by the same Resend account shares its quota.
- `cron.job_run_details` gains about 1,440 rows a day. A second job, `email-alerts-history-cleanup`,
  runs daily at 03:17 UTC and deletes the send job's own runs older than 7 days, and no other job's.
- The function reads the database with the project's secret key named `default` (from
  `SUPABASE_SECRET_KEYS`, sent in the `apikey` header only). It does not use the legacy
  `service_role` key. Without that key it answers `not configured` and sends nothing.

Without a verified domain, Resend delivers from `onboarding@resend.dev` only to the Resend account
owner's own address.

### Go live (each step needs the owner's approval)

1. Create a Resend account with the address that should receive the alerts, and an API key that can
   only send.
2. Generate a long random value (`openssl rand -hex 32`). It is the shared secret in steps 3 and 6.
3. Set the edge function secrets (Dashboard, Edge Functions, Secrets): `RESEND_API_KEY`,
   `EMAIL_ALERT_TO` (the Resend account address), `EMAIL_ALERT_SECRET`, `ADMIN_URL` (the live
   `https://.../admin/dev` address). Supabase provides `SUPABASE_URL` and `SUPABASE_SECRET_KEYS`.
   Check that the project has a secret key named `default`: Dashboard, Settings, API Keys, tab
   "Publishable and secret API keys", lists it under secret keys (create the keys there if the project
   has none; the legacy keys keep working). Functions receive it in `SUPABASE_SECRET_KEYS` by default;
   the Secrets page may not list it, and the test in step 4 checks it. Do not copy the key anywhere.
4. Deploy: `supabase functions deploy email-alert --no-verify-jwt`. Always keep that flag.
   Then test the configuration. This sends no email and prints no secret. Run it, paste the value
   from step 2 and press Enter (nothing is shown):

   ```sh
   read -rs S; printf 'x-alert-secret: %s' "$S" | curl -sS -H @- -d '{}' -w ' %{http_code}\n' \
     https://<project-ref>.supabase.co/functions/v1/email-alert; unset S
   ```

   `bad request 400` is the pass: the secret matches and every setting the function needs is present.
   `not configured 500` means a setting or the `default` secret key is missing (the function's logs
   name it). `unauthorised 401` means the pasted value does not match `EMAIL_ALERT_SECRET`, or that
   secret is not set. Do not run step 7 until you see the pass.
5. Enable the `pg_cron` and `pg_net` extensions (both required), then run the access check below.
6. In Vault, create `email_alert_url` (`https://<project-ref>.supabase.co/functions/v1/email-alert`)
   and `email_alert_secret` (the value from step 2).
7. Back up, then run `20261227140000_0006_email_alerts.sql` in the SQL editor. This is the go-live
   moment: the job starts now. Then record it in the migration history, from the repository root with
   the CLI linked to the project (`supabase link --project-ref <project-ref>`):
   `supabase migration repair --status applied 20261227140000 --remote`
   (CLI 3.x: without `--remote` it repairs only the local database; it asks for confirmation.) This
   only writes the history; it runs no SQL from the file. Do not use a plain `supabase db push`
   without first checking that it would not also apply 0005 or another pending file.
8. Run the access check again, send one test inquiry, check the inbox (and spam), then run the
   health query.

To undo: run `supabase/rollbacks/20261227140000_0006_email_alerts.sql` (it also removes both
jobs), then mark the migration as not applied, from the linked repository root:
`supabase migration repair --status reverted 20261227140000 --remote`
Then delete the function and the two Vault secrets.

### Access check

Both must hold, or do not go live (after step 7: run the rollback).

1. Dashboard, API settings, exposed schemas: `net`, `vault` and `cron` are not listed. The queued
   request holds the shared secret, and this list is what keeps API users away from it.
2. This returns no row for `vault`, `cron` or `email_alerts`. Rows for `net` can appear because of
   `pg_net`'s own default grants; they are not reachable through the API while check 1 holds.

```sql
select r.role, c.oid::regclass as reachable
from pg_class c join pg_namespace n on n.oid = c.relnamespace
cross join (values ('anon'), ('authenticated')) r(role)
where (n.nspname in ('net', 'vault', 'cron') or c.oid = to_regclass('public.email_alerts'))
  and c.relkind in ('r', 'v', 'm', 'p', 'f')
  and has_schema_privilege(r.role, n.oid, 'usage')
  and has_any_column_privilege(r.role, c.oid, 'select, insert, update');
```

### Health query: unsent alerts and failed job runs

No rows means healthy. A row under 5 minutes old can be normal. In a flood (more than 40 emails in 24
hours) `waiting` rows can be about 30 minutes old and still be normal. A wrong secret or a provider refusal
shows as `unsent`, not as a failed run: see the function's logs.

```sql
select 'unsent' as problem, kind || ' ' || row_id as detail, created_at as at
  from public.email_alerts where sent_at is null
union all
select 'waiting', 'inquiry ' || c.id, c.created_at from public.contact_messages c
  where not exists (select 1 from public.email_alerts a where a.kind = 'inquiry' and a.row_id = c.id::text)
union all
select 'waiting', 'order ' || o.id, o.created_at from public.orders o
  where not exists (select 1 from public.email_alerts a where a.kind = 'order' and a.row_id = o.id)
union all
select 'job failed', d.return_message, d.start_time
  from cron.job_run_details d join cron.job j using (jobid)
  where j.jobname = 'send-email-alerts' and d.status = 'failed' and d.start_time > now() - interval '1 day'
order by at;
```
