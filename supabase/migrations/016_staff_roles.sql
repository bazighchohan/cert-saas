-- =============================================================================
-- 016_staff_roles.sql — Role-Based Access Control (owner, admin, editor,
-- viewer, scanner), per-user permission overrides, scanner event scoping,
-- single-use 72h staff invites, failed-login lockout, max_staff entitlements,
-- last-owner protection trigger, and role-aware RLS policies.
-- Idempotent and safe to re-run.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Extend public.organization_members for staff roles & lifecycle
-- -----------------------------------------------------------------------------
alter table public.organization_members
  drop constraint if exists organization_members_role_check;

alter table public.organization_members
  add constraint organization_members_role_check
  check (role in ('owner', 'admin', 'editor', 'viewer', 'scanner'));

alter table public.organization_members
  add column if not exists id                   uuid        not null default gen_random_uuid(),
  add column if not exists display_name         text,
  add column if not exists username             text,
  add column if not exists internal_email       text,
  add column if not exists permissions_override jsonb       not null default '{}'::jsonb,
  add column if not exists event_ids            uuid[],
  add column if not exists disabled             boolean     not null default false,
  add column if not exists disabled_at          timestamptz,
  add column if not exists must_change_password boolean     not null default false,
  add column if not exists invite_token_hash    text,
  add column if not exists invite_expires_at    timestamptz,
  add column if not exists invite_used_at       timestamptz,
  add column if not exists failed_login_count   int         not null default 0 check (failed_login_count >= 0),
  add column if not exists locked_until         timestamptz,
  add column if not exists created_by           uuid,
  add column if not exists updated_at           timestamptz not null default now();

create unique index if not exists organization_members_id_uidx
  on public.organization_members (id);

create unique index if not exists organization_members_org_username_uidx
  on public.organization_members (org_id, lower(username))
  where username is not null;

create unique index if not exists organization_members_internal_email_uidx
  on public.organization_members (lower(internal_email))
  where internal_email is not null;

create unique index if not exists organization_members_invite_token_hash_uidx
  on public.organization_members (invite_token_hash)
  where invite_token_hash is not null;

create index if not exists organization_members_org_disabled_idx
  on public.organization_members (org_id, disabled);

drop trigger if exists organization_members_set_updated_at on public.organization_members;
create trigger organization_members_set_updated_at
  before update on public.organization_members
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. Protect the last active owner from deletion, demotion, or disabling
--    (still allows full organization deletion cascade)
-- -----------------------------------------------------------------------------
create or replace function public.protect_last_active_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_exists  boolean;
  v_other_owner boolean;
begin
  if old.role <> 'owner' or old.disabled = true then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'UPDATE' and new.role = 'owner' and new.disabled = false then
    return new;
  end if;

  -- Allow cascading delete when the parent organization itself is being deleted
  if tg_op = 'DELETE' then
    select exists (
      select 1 from public.organizations o where o.id = old.org_id
    ) into v_org_exists;
    if not v_org_exists then
      return old;
    end if;
  end if;

  select exists (
    select 1
      from public.organization_members m
     where m.org_id = old.org_id
       and m.user_id <> old.user_id
       and m.role = 'owner'
       and m.disabled = false
  ) into v_other_owner;

  if not v_other_owner then
    raise exception 'LAST_OWNER_PROTECTED: Cannot remove, demote, or disable the last active owner of an organization.'
      using errcode = '23514';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke execute on function public.protect_last_active_owner() from public, anon, authenticated;

drop trigger if exists organization_members_protect_last_owner on public.organization_members;
create trigger organization_members_protect_last_owner
  before update or delete on public.organization_members
  for each row execute function public.protect_last_active_owner();

-- -----------------------------------------------------------------------------
-- 3. Add max_staff entitlement to plans and purchases
-- -----------------------------------------------------------------------------
alter table public.plans
  add column if not exists max_staff int not null default 5 check (max_staff >= 1);

update public.plans
   set max_staff = case
     when kind = 'pro' then 15
     when kind = 'multi' then 5
     when kind = 'single' then 3
     else 5
   end;

alter table public.purchases
  add column if not exists max_staff int not null default 5 check (max_staff >= 1);

update public.purchases
   set max_staff = case
     when kind = 'pro' then 15
     when kind = 'multi' then 5
     when kind = 'single' then 3
     else greatest(3, least(25, events_total + 2))
   end;

-- -----------------------------------------------------------------------------
-- 4. Role-aware & disabled-aware RLS helper functions
-- -----------------------------------------------------------------------------
create or replace function public.is_org_member(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.organization_members m
     where m.org_id = p_org_id
       and m.user_id = (select auth.uid())
       and m.disabled = false
  );
$$;

create or replace function public.is_org_owner(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.organization_members m
     where m.org_id = p_org_id
       and m.user_id = (select auth.uid())
       and m.role = 'owner'
       and m.disabled = false
  );
$$;

create or replace function public.is_org_non_scanner(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.organization_members m
     where m.org_id = p_org_id
       and m.user_id = (select auth.uid())
       and m.disabled = false
       and m.role in ('owner', 'admin', 'editor', 'viewer')
  );
$$;

create or replace function public.is_org_editor_or_above(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.organization_members m
     where m.org_id = p_org_id
       and m.user_id = (select auth.uid())
       and m.disabled = false
       and m.role in ('owner', 'admin', 'editor')
  );
$$;

create or replace function public.can_access_org_event(p_org_id uuid, p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.organization_members m
     where m.org_id = p_org_id
       and m.user_id = (select auth.uid())
       and m.disabled = false
       and (
         m.role in ('owner', 'admin', 'editor', 'viewer')
         or (
           m.role = 'scanner'
           and (m.event_ids is null or p_event_id = any(m.event_ids))
         )
       )
  );
$$;

create or replace function public.is_org_writable(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    public.is_org_editor_or_above(p_org_id)
    and exists (
      select 1
        from public.organizations o
       where o.id = p_org_id
         and o.status = 'active'
    )
    and exists (
      select 1
        from public.purchases p
       where p.org_id = p_org_id
         and p.status = 'active'
         and (p.expires_at is null or p.expires_at > now())
    );
$$;

revoke execute on function public.is_org_non_scanner(uuid) from public, anon;
revoke execute on function public.is_org_editor_or_above(uuid) from public, anon;
revoke execute on function public.can_access_org_event(uuid, uuid) from public, anon;
grant  execute on function public.is_org_non_scanner(uuid) to authenticated, service_role;
grant  execute on function public.is_org_editor_or_above(uuid) to authenticated, service_role;
grant  execute on function public.can_access_org_event(uuid, uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Tighten RLS policies for scanner isolation & viewer read-only enforcement
-- -----------------------------------------------------------------------------

-- events: non-scanners see all org events; scanners see only their scoped event_ids (or all if null)
drop policy if exists rls_events_select on public.events;
drop policy if exists events_select on public.events;
create policy rls_events_select on public.events
  for select to authenticated
  using (public.can_access_org_event(org_id, id));

-- attendees: scanners CANNOT list attendees
drop policy if exists rls_attendees_select on public.attendees;
drop policy if exists attendees_select on public.attendees;
create policy rls_attendees_select on public.attendees
  for select to authenticated
  using (public.is_org_non_scanner(org_id));

-- attendee_certificates: scanners CANNOT list attendee certificates directly
drop policy if exists rls_attendee_certificates_select on public.attendee_certificates;
drop policy if exists attendee_certificates_select on public.attendee_certificates;
create policy rls_attendee_certificates_select on public.attendee_certificates
  for select to authenticated
  using (public.is_org_non_scanner(org_id));

-- download_log: scanners CANNOT read download logs directly
drop policy if exists rls_download_log_select on public.download_log;
drop policy if exists download_log_select on public.download_log;
create policy rls_download_log_select on public.download_log
  for select to authenticated
  using (public.is_org_non_scanner(org_id));

-- organizations: only owner/admin/editor can update org name (viewers/scanners/disabled blocked)
drop policy if exists rls_organizations_update on public.organizations;
drop policy if exists organizations_update on public.organizations;
create policy rls_organizations_update on public.organizations
  for update to authenticated
  using (public.is_org_editor_or_above(id) and status = 'active')
  with check (public.is_org_editor_or_above(id) and status = 'active');

-- -----------------------------------------------------------------------------
-- 6. Update get_my_access_gate_status() to expose role, disabled & must_change_password
-- -----------------------------------------------------------------------------
drop function if exists public.get_my_access_gate_status();

create or replace function public.get_my_access_gate_status()
returns table (
  is_super_admin       boolean,
  has_org              boolean,
  org_id               uuid,
  org_status           text,
  member_role          text,
  member_disabled      boolean,
  must_change_password boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select (select auth.uid()) as uid
  ),
  sa as (
    select exists (
      select 1
        from public.super_admins s, me
       where s.user_id = me.uid
    ) as is_sa
  ),
  mem as (
    select
      o.id,
      o.status,
      m.role,
      m.disabled,
      m.must_change_password
      from public.organization_members m
      join public.organizations o on o.id = m.org_id
      join me on m.user_id = me.uid
     order by m.disabled asc, m.created_at asc
     limit 1
  )
  select
    sa.is_sa                                      as is_super_admin,
    (select id is not null from mem)              as has_org,
    (select id from mem)                          as org_id,
    (select status from mem)                      as org_status,
    (select role from mem)                        as member_role,
    coalesce((select disabled from mem), false)   as member_disabled,
    coalesce((select must_change_password from mem), false) as must_change_password
  from sa;
$$;

revoke execute on function public.get_my_access_gate_status() from public, anon;
grant  execute on function public.get_my_access_gate_status() to authenticated, service_role;

commit;
