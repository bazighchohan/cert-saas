-- =============================================================================
-- 018_scanner_and_checkin.sql
--
-- 1. Adds `revoked_at`, `revoked_reason`, `checked_in_at`, and `checked_in_by`
--    to `public.attendee_certificates` for revocation and first-scan check-in.
-- 2. Creates `public.scan_log` with org/event/certificate FKs, indexes, and
--    strict RLS (read-only for authenticated, scoped via can_access_org_event).
--
-- Idempotent and safe to re-run.
-- =============================================================================

begin;

alter table public.attendee_certificates
  add column if not exists revoked_at     timestamptz,
  add column if not exists revoked_reason text,
  add column if not exists checked_in_at  timestamptz,
  add column if not exists checked_in_by  uuid;

create index if not exists attendee_certificates_event_checked_in_idx
  on public.attendee_certificates (org_id, event_id, checked_in_at)
  where checked_in_at is not null;

create table if not exists public.scan_log (
  id                      uuid        primary key default gen_random_uuid(),
  org_id                  uuid        not null references public.organizations(id) on delete cascade,
  event_id                uuid        not null references public.events(id) on delete cascade,
  attendee_certificate_id uuid        references public.attendee_certificates(id) on delete set null,
  mode                    text        not null check (mode in ('verify', 'check_in')),
  result                  text        not null check (result in ('valid', 'already_scanned', 'revoked', 'wrong_event', 'not_found')),
  scanned_by              uuid        not null,
  scanned_at              timestamptz not null default now()
);

create index if not exists scan_log_org_event_scanned_idx
  on public.scan_log (org_id, event_id, scanned_at desc);

create index if not exists scan_log_event_idx
  on public.scan_log (event_id);

create index if not exists scan_log_attendee_certificate_idx
  on public.scan_log (attendee_certificate_id)
  where attendee_certificate_id is not null;

alter table public.scan_log enable row level security;

revoke all on public.scan_log from anon, authenticated;
grant select on public.scan_log to authenticated;
grant all    on public.scan_log to service_role;

drop policy if exists rls_scan_log_select on public.scan_log;
create policy rls_scan_log_select on public.scan_log
  for select to authenticated
  using (public.can_access_org_event(org_id, event_id));

commit;
