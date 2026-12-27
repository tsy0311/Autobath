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

A new `contact_messages` or `orders` row adds one `email_alerts` row and posts its id through
`pg_net` to the edge function `email-alert`, which sends the alert with Resend. The email holds the
type, the date and the admin link only. Rows that exist before the migration get no alert.

If the send fails, the customer's row stays and the alert stays unsent. It is retried, at most once
per 5 minutes, when the next inquiry or order arrives (or every 10 minutes with the optional
`pg_cron` job at the end of the migration), for up to 23 hours. After that it is not retried: find
such rows with `select * from public.email_alerts where sent_at is null`.

Without a verified domain, Resend delivers from `onboarding@resend.dev` only to the Resend account
owner's own address.

### Go live (each step needs the owner's approval)

1. Create a Resend account with the address that should receive the alerts, and an API key that can
   only send.
2. Generate a long random value (`openssl rand -hex 32`). It is the shared secret in steps 3 and 5.
3. Set the edge function secrets (Dashboard, Edge Functions, Secrets): `RESEND_API_KEY`,
   `EMAIL_ALERT_TO` (the Resend account address), `EMAIL_ALERT_SECRET`, `ADMIN_URL` (the live
   `https://.../admin/dev` address). Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
4. Deploy: `supabase functions deploy email-alert --no-verify-jwt`. Always keep that flag.
5. In Vault, create `email_alert_url` (`https://<project-ref>.supabase.co/functions/v1/email-alert`)
   and `email_alert_secret` (the value from step 2).
6. Back up, then run `20261227140000_0006_email_alerts.sql` in the SQL editor and record it in the
   migration history. Do not use a plain `supabase db push` without first checking that it would not
   also apply 0005 or another pending file.
7. Send one test inquiry. Check the inbox (and spam), then `public.email_alerts.sent_at`.

To undo: run `supabase/rollbacks/20261227140000_0006_email_alerts.sql`, then delete the function.
