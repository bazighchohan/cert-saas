-- =============================================================================
-- 021_reload_review_rpcs.sql — Idempotently re-create review_purchase_request
-- and review_certificate_topup with exact signatures matching TypeScript RPC
-- calls and reload the PostgREST schema cache.
-- =============================================================================

begin;

drop function if exists public.review_purchase_request(uuid, text, text, text);

create or replace function public.review_purchase_request(
  p_purchase_id uuid,
  p_action      text, -- 'approve' | 'approved' | 'active' | 'reject' | 'rejected'
  p_reviewer    text default 'super_admin',
  p_note        text default null
)
returns table (
  purchase_id uuid,
  org_id      uuid,
  new_status  text,
  starts_at   timestamptz,
  expires_at  timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target_status text;
  v_pur           public.purchases%rowtype;
  v_max_exp       timestamptz;
begin
  if p_action in ('approve', 'approved', 'active') then
    v_target_status := 'active';
  elsif p_action in ('reject', 'rejected') then
    v_target_status := 'rejected';
  else
    raise exception 'Invalid action "%" (expected approve/approved or reject/rejected)', p_action;
  end if;

  select *
    into v_pur
    from public.purchases p
   where p.id = p_purchase_id
   for update;

  if v_pur.id is null then
    raise exception 'Purchase request not found.';
  end if;

  if v_pur.status <> 'pending' then
    raise exception 'Purchase % is already % and cannot be reviewed again.', v_pur.id, v_pur.status;
  end if;

  if v_target_status = 'active' then
    update public.purchases p
       set status       = 'active',
           starts_at    = now(),
           expires_at   = now() + make_interval(months => p.months),
           reviewed_by  = coalesce(nullif(btrim(p_reviewer), ''), 'super_admin'),
           reviewed_at  = now(),
           payment_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), p.payment_note)
     where p.id = p_purchase_id
    returning * into v_pur;

    select max(p2.expires_at)
      into v_max_exp
      from public.purchases p2
     where p2.org_id = v_pur.org_id
       and p2.status = 'active';

    update public.organizations o
       set status             = case when o.status = 'pending' then 'active' else o.status end,
           plan_id            = coalesce(v_pur.plan_id, o.plan_id),
           plan_expires_at    = v_max_exp,
           plan_expiring_soon = false,
           expiry_flagged_at  = null
     where o.id = v_pur.org_id;

    insert into public.audit_log (org_id, user_id, action, details)
    values (
      v_pur.org_id,
      v_pur.requested_by,
      'billing.purchase_approved',
      jsonb_build_object(
        'purchase_id', v_pur.id,
        'kind', v_pur.kind,
        'plan_id', v_pur.plan_id,
        'events_total', v_pur.events_total,
        'certs_per_event', v_pur.certs_per_event,
        'months', v_pur.months,
        'final_price_pkr', v_pur.final_price_pkr,
        'expires_at', v_pur.expires_at,
        'reviewed_by', v_pur.reviewed_by
      )
    );
  else
    update public.purchases p
       set status       = 'rejected',
           reviewed_by  = coalesce(nullif(btrim(p_reviewer), ''), 'super_admin'),
           reviewed_at  = now(),
           payment_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), p.payment_note)
     where p.id = p_purchase_id
    returning * into v_pur;

    insert into public.audit_log (org_id, user_id, action, details)
    values (
      v_pur.org_id,
      v_pur.requested_by,
      'billing.purchase_rejected',
      jsonb_build_object(
        'purchase_id', v_pur.id,
        'kind', v_pur.kind,
        'final_price_pkr', v_pur.final_price_pkr,
        'payment_note', v_pur.payment_note,
        'reviewed_by', v_pur.reviewed_by
      )
    );
  end if;

  return query select v_pur.id, v_pur.org_id, v_pur.status, v_pur.starts_at, v_pur.expires_at;
end;
$$;

revoke execute on function public.review_purchase_request(uuid, text, text, text) from public, anon, authenticated;
grant  execute on function public.review_purchase_request(uuid, text, text, text) to service_role;

create or replace function public.review_certificate_topup(
  p_topup_id uuid,
  p_decision text, -- 'approved' | 'rejected'
  p_reviewer text default 'super_admin',
  p_note     text default null
)
returns table (
  topup_id             uuid,
  org_id               uuid,
  event_id             uuid,
  new_status           text,
  new_max_certificates int
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_top public.certificate_topups%rowtype;
  v_max int;
begin
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Invalid top-up decision "%"', p_decision;
  end if;

  select *
    into v_top
    from public.certificate_topups t
   where t.id = p_topup_id
   for update;

  if v_top.id is null then
    raise exception 'Certificate top-up request not found.';
  end if;

  if v_top.status <> 'pending' then
    raise exception 'Top-up % is already %.', v_top.id, v_top.status;
  end if;

  update public.certificate_topups t
     set status       = p_decision,
         reviewed_by  = coalesce(nullif(btrim(p_reviewer), ''), 'super_admin'),
         reviewed_at  = now(),
         payment_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), t.payment_note)
   where t.id = p_topup_id
  returning * into v_top;

  if p_decision = 'approved' then
    update public.events e
       set max_certificates = e.max_certificates + v_top.certs_added
     where e.id = v_top.event_id
       and e.org_id = v_top.org_id
    returning e.max_certificates into v_max;

    insert into public.audit_log (org_id, user_id, action, details)
    values (
      v_top.org_id,
      v_top.requested_by,
      'billing.topup_approved',
      jsonb_build_object(
        'topup_id', v_top.id,
        'event_id', v_top.event_id,
        'certs_added', v_top.certs_added,
        'amount_pkr', v_top.amount_pkr,
        'new_max_certificates', v_max,
        'reviewed_by', v_top.reviewed_by
      )
    );
  else
    select e.max_certificates
      into v_max
      from public.events e
     where e.id = v_top.event_id;

    insert into public.audit_log (org_id, user_id, action, details)
    values (
      v_top.org_id,
      v_top.requested_by,
      'billing.topup_rejected',
      jsonb_build_object(
        'topup_id', v_top.id,
        'event_id', v_top.event_id,
        'certs_added', v_top.certs_added,
        'payment_note', v_top.payment_note,
        'reviewed_by', v_top.reviewed_by
      )
    );
  end if;

  return query select v_top.id, v_top.org_id, v_top.event_id, v_top.status, coalesce(v_max, 0);
end;
$$;

revoke execute on function public.review_certificate_topup(uuid, text, text, text) from public, anon, authenticated;
grant  execute on function public.review_certificate_topup(uuid, text, text, text) to service_role;

commit;

-- Immediately reload PostgREST schema cache so RPC calls succeed without restart
notify pgrst, 'reload schema';
