-- Fix: anonymous visitors could double-book a slot.
-- bookings_check_overlap ran with the caller's rights. Visitors cannot read bookings (RLS), so the check
-- saw an empty table and accepted every slot. It now runs as the owner, still only as a trigger, and an
-- exclusion constraint enforces the same rule in the table itself.
--
-- The rule is unchanged: the shop has one bay, so two bookings on the same date that are not cancelled
-- must be at least 15 minutes apart. Bookings are compared within one date, as in the booking calendar.
--
-- The constraint fails to install if overlapping bookings already exist; the whole migration then rolls back.
-- Rollback: alter table public.bookings drop constraint bookings_no_overlap;
--           then re-run the bookings_check_overlap() definition from 0002 (this brings the bug back).

create or replace function public.bookings_check_overlap() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s int; e int;
begin
  if new.status = 'cancelled' then return new; end if;
  if new.time_slot !~ '^[0-2][0-9]:[0-5][0-9]$' then raise exception 'Invalid time slot' using errcode = 'P0001'; end if;
  if extract(dow from new.date) = 2 then raise exception 'Closed on Tuesdays' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('booking:' || new.date::text));
  s := split_part(new.time_slot, ':', 1)::int * 60 + split_part(new.time_slot, ':', 2)::int;
  e := s + new.duration_minutes;
  -- Existence only: the error says nothing about the other booking.
  if exists (
    select 1
    from public.bookings b
    cross join lateral (select split_part(b.time_slot, ':', 1)::int * 60 + split_part(b.time_slot, ':', 2)::int as start_min) t
    where b.date = new.date and b.status <> 'cancelled' and b.id is distinct from new.id
      and s < t.start_min + b.duration_minutes + 15
      and t.start_min < e + 15
  ) then
    raise exception 'Time slot not available' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.bookings_check_overlap() from public, anon, authenticated;

-- btree_gist lets the constraint combine "same date" with "overlapping minutes".
create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;

-- Each booking covers [start, end + 15) in minutes of its date.
alter table public.bookings add constraint bookings_no_overlap exclude using gist (
  date with =,
  int4range(
    split_part(time_slot, ':', 1)::int * 60 + split_part(time_slot, ':', 2)::int,
    split_part(time_slot, ':', 1)::int * 60 + split_part(time_slot, ':', 2)::int + duration_minutes + 15
  ) with &&
) where (status <> 'cancelled');
