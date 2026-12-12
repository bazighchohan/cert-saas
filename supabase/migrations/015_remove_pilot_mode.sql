-- =============================================================================
-- 015_remove_pilot_mode.sql — Drop purchases.is_pilot and remove pilot payment
-- method while keeping all existing organizations and purchases valid.
-- Idempotent and safe to re-run.
-- =============================================================================

begin;

-- 1. Convert any historical 'pilot' payment_method values to 'manual' before
--    tightening the CHECK constraint so existing purchases remain valid.
update public.purchases
   set payment_method = 'manual'
 where payment_method = 'pilot';

alter table public.purchases
  drop constraint if exists purchases_payment_method_check;

alter table public.purchases
  add constraint purchases_payment_method_check
  check (
    payment_method is null
    or payment_method in ('bank', 'jazzcash', 'easypaisa', 'manual', 'safepay')
  );

-- 2. Update public.review_purchase_request to stop referencing purchases.is_pilot
create or replace function public.review_purchase_request(
  p_purchase_id uuid,
  p_decision    text, -- 'active' | 'approved' | 'rejected'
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
  if p_decision in ('approved', 'active') then
    v_target_status := 'active';
  elsif p_decision = 'rejected' then
    v_target_status := 'rejected';
  else
    raise exception 'Invalid decision "%" (expected approved or rejected)', p_decision;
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
       set plan_id            = coalesce(v_pur.plan_id, o.plan_id),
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

-- 3. Update public.signup_pending_organization to omit is_pilot
create or replace function public.signup_pending_organization(
  p_user_id          uuid,
  p_email            text,
  p_org_name         text,
  p_contact_name     text,
  p_whatsapp_number  text,
  p_plan_id          text,
  p_kind             text,
  p_events_total     int,
  p_certs_per_event  int,
  p_months           int,
  p_list_price_pkr   int,
  p_discount_pkr     int,
  p_final_price_pkr  int,
  p_price_snapshot   jsonb default '{}'::jsonb,
  p_idempotency_key  text  default null
)
returns table (
  org_id          uuid,
  org_name        text,
  org_slug        text,
  org_status      text,
  purchase_id     uuid,
  purchase_status text,
  already_existed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing_org    public.organizations%rowtype;
  v_existing_pur    public.purchases%rowtype;
  v_clean_org_name  text;
  v_clean_contact   text;
  v_clean_email     text;
  v_clean_whatsapp  text;
  v_base_slug       text;
  v_slug            text;
  v_attempt         int := 0;
  v_new_org_id      uuid;
  v_new_purchase_id uuid;
  v_idem_key        text;
  v_snapshot        jsonb;
begin
  if p_user_id is null then
    raise exception 'p_user_id is required';
  end if;

  if p_kind not in ('single', 'multi', 'pro', 'custom') then
    raise exception 'Invalid package kind: %', p_kind;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('signup_pending_org:' || p_user_id::text, 0));

  v_idem_key := coalesce(nullif(btrim(coalesce(p_idempotency_key, '')), ''), 'signup:' || p_user_id::text);

  select o.*
    into v_existing_org
    from public.organization_members m
    join public.organizations o on o.id = m.org_id
   where m.user_id = p_user_id
   order by m.created_at asc
   limit 1;

  if v_existing_org.id is not null then
    select p.*
      into v_existing_pur
      from public.purchases p
     where p.org_id = v_existing_org.id
     order by p.created_at asc
     limit 1;

    if v_existing_pur.id is not null then
      return query select
        v_existing_org.id,
        v_existing_org.name,
        v_existing_org.slug,
        v_existing_org.status,
        v_existing_pur.id,
        v_existing_pur.status,
        true;
      return;
    end if;

    v_snapshot := case
      when p_price_snapshot is null or p_price_snapshot = '{}'::jsonb then
        jsonb_build_object(
          'events', p_events_total,
          'certs_per_event', p_certs_per_event,
          'months', p_months,
          'list_price_pkr', p_list_price_pkr,
          'discount_pkr', p_discount_pkr,
          'final_price_pkr', p_final_price_pkr,
          'currency', 'PKR'
        )
      else p_price_snapshot
    end;

    insert into public.purchases (
      org_id, requested_by, plan_id, kind, events_total, events_used, certs_per_event,
      months, list_price_pkr, discount_pkr, final_price_pkr, price_snapshot,
      payment_method, status, signup_idempotency_key
    )
    values (
      v_existing_org.id, p_user_id, nullif(btrim(coalesce(p_plan_id, '')), ''), p_kind,
      p_events_total, 0, p_certs_per_event, p_months,
      p_list_price_pkr, p_discount_pkr, p_final_price_pkr, v_snapshot,
      'manual', 'pending', v_idem_key
    )
    on conflict (signup_idempotency_key) do update
      set updated_at = public.purchases.updated_at
    returning id into v_new_purchase_id;

    return query select
      v_existing_org.id,
      v_existing_org.name,
      v_existing_org.slug,
      v_existing_org.status,
      v_new_purchase_id,
      'pending'::text,
      true;
    return;
  end if;

  v_clean_org_name := left(btrim(coalesce(p_org_name, '')), 200);
  if length(v_clean_org_name) < 2 then
    raise exception 'Organization name must be at least 2 characters.';
  end if;

  v_clean_contact  := left(btrim(coalesce(p_contact_name, '')), 200);
  v_clean_email    := lower(left(btrim(coalesce(p_email, '')), 254));
  v_clean_whatsapp := left(btrim(coalesce(p_whatsapp_number, '')), 40);

  if length(v_clean_contact) < 2 then
    raise exception 'Contact person name is required.';
  end if;
  if length(v_clean_whatsapp) < 5 then
    raise exception 'WhatsApp number is required.';
  end if;

  v_base_slug := lower(regexp_replace(v_clean_org_name, '[^a-zA-Z0-9]+', '-', 'g'));
  v_base_slug := regexp_replace(v_base_slug, '(^-+|-+$)', '', 'g');
  v_base_slug := substr(v_base_slug, 1, 50);
  v_base_slug := regexp_replace(v_base_slug, '-+$', '', 'g');
  if length(v_base_slug) < 2 then
    v_base_slug := 'org-' || substr(replace(p_user_id::text, '-', ''), 1, 8);
  end if;

  v_slug := v_base_slug;

  loop
    v_attempt := v_attempt + 1;
    begin
      insert into public.organizations (
        name,
        slug,
        plan_id,
        status,
        contact_name,
        contact_email,
        whatsapp_number
      )
      values (
        v_clean_org_name,
        v_slug,
        nullif(btrim(coalesce(p_plan_id, '')), ''),
        'pending',
        v_clean_contact,
        v_clean_email,
        v_clean_whatsapp
      )
      returning id into v_new_org_id;
      exit;
    exception when unique_violation then
      if v_attempt >= 10 then
        raise exception 'Could not allocate a unique organization slug for "%"', v_clean_org_name;
      end if;
      v_slug := v_base_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
    end;
  end loop;

  insert into public.organization_members (org_id, user_id, role)
  values (v_new_org_id, p_user_id, 'owner');

  v_snapshot := case
    when p_price_snapshot is null or p_price_snapshot = '{}'::jsonb then
      jsonb_build_object(
        'events', p_events_total,
        'certs_per_event', p_certs_per_event,
        'months', p_months,
        'list_price_pkr', p_list_price_pkr,
        'discount_pkr', p_discount_pkr,
        'final_price_pkr', p_final_price_pkr,
        'currency', 'PKR'
      )
    else p_price_snapshot
  end;

  insert into public.purchases (
    org_id,
    requested_by,
    plan_id,
    kind,
    events_total,
    events_used,
    certs_per_event,
    months,
    list_price_pkr,
    discount_pkr,
    final_price_pkr,
    price_snapshot,
    payment_method,
    status,
    signup_idempotency_key
  )
  values (
    v_new_org_id,
    p_user_id,
    nullif(btrim(coalesce(p_plan_id, '')), ''),
    p_kind,
    p_events_total,
    0,
    p_certs_per_event,
    p_months,
    p_list_price_pkr,
    p_discount_pkr,
    p_final_price_pkr,
    v_snapshot,
    'manual',
    'pending',
    v_idem_key
  )
  returning id into v_new_purchase_id;

  insert into public.audit_log (org_id, user_id, action, details)
  values (
    v_new_org_id,
    p_user_id,
    'signup.pending_created',
    jsonb_build_object(
      'org_name', v_clean_org_name,
      'contact_name', v_clean_contact,
      'contact_email', v_clean_email,
      'whatsapp_number', v_clean_whatsapp,
      'purchase_id', v_new_purchase_id,
      'plan_id', nullif(btrim(coalesce(p_plan_id, '')), ''),
      'kind', p_kind,
      'events_total', p_events_total,
      'certs_per_event', p_certs_per_event,
      'months', p_months,
      'list_price_pkr', p_list_price_pkr,
      'final_price_pkr', p_final_price_pkr
    )
  );

  return query select
    v_new_org_id,
    v_clean_org_name,
    v_slug,
    'pending'::text,
    v_new_purchase_id,
    'pending'::text,
    false;
end;
$$;

revoke execute on function public.signup_pending_organization(
  uuid, text, text, text, text, text, text, int, int, int, int, int, int, jsonb, text
) from public, anon, authenticated;
grant execute on function public.signup_pending_organization(
  uuid, text, text, text, text, text, text, int, int, int, int, int, int, jsonb, text
) to service_role;

-- 4. Replace public.activate_purchase_and_organization without p_is_pilot / is_pilot
drop function if exists public.activate_purchase_and_organization(uuid, boolean, text, uuid, text, text);

create or replace function public.activate_purchase_and_organization(
  p_purchase_id    uuid,
  p_payment_note   text default null,
  p_actor_user_id  uuid default null,
  p_actor_label    text default 'super_admin',
  p_payment_method text default null
)
returns table (
  org_id            uuid,
  purchase_id       uuid,
  org_status        text,
  purchase_status   text,
  discount_pkr      int,
  final_price_pkr   int,
  starts_at         timestamptz,
  expires_at        timestamptz,
  already_processed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pur          public.purchases%rowtype;
  v_org          public.organizations%rowtype;
  v_method       text;
  v_max_exp      timestamptz;
  v_audit_action text;
begin
  if p_purchase_id is null then
    raise exception 'p_purchase_id is required';
  end if;

  select *
    into v_pur
    from public.purchases p
   where p.id = p_purchase_id
   for update;

  if v_pur.id is null then
    raise exception 'PURCHASE_NOT_FOUND: Purchase not found.';
  end if;

  select *
    into v_org
    from public.organizations o
   where o.id = v_pur.org_id
   for update;

  if v_org.id is null then
    raise exception 'ORG_NOT_FOUND: Organization not found.';
  end if;

  if v_org.status = 'suspended' then
    raise exception 'ORG_SUSPENDED: Cannot activate a suspended organization.';
  end if;

  -- Idempotency: if already active, return existing state without extending expiry or duplicating logs
  if v_pur.status = 'active' and v_org.status = 'active' then
    return query select
      v_org.id,
      v_pur.id,
      v_org.status,
      v_pur.status,
      v_pur.discount_pkr,
      v_pur.final_price_pkr,
      v_pur.starts_at,
      v_pur.expires_at,
      true;
    return;
  end if;

  if v_pur.status = 'rejected' then
    raise exception 'PURCHASE_REJECTED: Purchase has already been rejected.';
  end if;

  if v_pur.status = 'expired' then
    raise exception 'PURCHASE_EXPIRED: Purchase has already expired.';
  end if;

  v_method := coalesce(
    nullif(btrim(coalesce(p_payment_method, '')), ''),
    v_pur.payment_method,
    'manual'
  );
  v_audit_action := case
    when v_method = 'safepay' then 'payment.webhook_activated'
    else 'superadmin.request_approved_paid'
  end;

  update public.purchases p
     set status          = 'active',
         payment_method  = v_method,
         payment_note    = coalesce(nullif(btrim(coalesce(p_payment_note, '')), ''), p.payment_note),
         starts_at       = now(),
         expires_at      = now() + make_interval(months => p.months),
         reviewed_by     = coalesce(nullif(btrim(coalesce(p_actor_label, '')), ''), 'super_admin'),
         reviewed_at     = now()
   where p.id = p_purchase_id
  returning * into v_pur;

  select max(p2.expires_at)
    into v_max_exp
    from public.purchases p2
   where p2.org_id = v_org.id
     and p2.status = 'active';

  update public.organizations o
     set status             = 'active',
         rejection_reason   = null,
         approved_at        = coalesce(o.approved_at, now()),
         approved_by        = coalesce(o.approved_by, nullif(btrim(coalesce(p_actor_label, '')), '')),
         plan_id            = coalesce(v_pur.plan_id, o.plan_id),
         plan_expires_at    = v_max_exp,
         plan_expiring_soon = false,
         expiry_flagged_at  = null
   where o.id = v_org.id
  returning * into v_org;

  insert into public.audit_log (org_id, user_id, action, details)
  values (
    v_org.id,
    coalesce(p_actor_user_id, v_pur.requested_by),
    v_audit_action,
    jsonb_build_object(
      'purchase_id', v_pur.id,
      'kind', v_pur.kind,
      'plan_id', v_pur.plan_id,
      'events_total', v_pur.events_total,
      'certs_per_event', v_pur.certs_per_event,
      'months', v_pur.months,
      'list_price_pkr', v_pur.list_price_pkr,
      'discount_pkr', v_pur.discount_pkr,
      'final_price_pkr', v_pur.final_price_pkr,
      'payment_method', v_pur.payment_method,
      'payment_note', v_pur.payment_note,
      'starts_at', v_pur.starts_at,
      'expires_at', v_pur.expires_at,
      'reviewed_by', v_pur.reviewed_by
    )
  );

  return query select
    v_org.id,
    v_pur.id,
    v_org.status,
    v_pur.status,
    v_pur.discount_pkr,
    v_pur.final_price_pkr,
    v_pur.starts_at,
    v_pur.expires_at,
    false;
end;
$$;

revoke execute on function public.activate_purchase_and_organization(uuid, text, uuid, text, text) from public, anon, authenticated;
grant  execute on function public.activate_purchase_and_organization(uuid, text, uuid, text, text) to service_role;

-- 5. Update public.process_payment_webhook to call the 5-arg activate_purchase_and_organization
create or replace function public.process_payment_webhook(
  p_provider         text,
  p_provider_ref     text,
  p_event_status     text,
  p_webhook_amount   int,
  p_webhook_currency text,
  p_raw_event        jsonb default '{}'::jsonb
)
returns table (
  ok                boolean,
  code              text,
  http_status       int,
  already_processed boolean,
  org_id            uuid,
  purchase_id       uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pay               public.payments%rowtype;
  v_pur               public.purchases%rowtype;
  v_expected_amount   int;
  v_expected_currency text;
  v_act               record;
begin
  if p_provider is null or p_provider_ref is null then
    return query select false, 'INVALID_PARAMETERS'::text, 400, false, null::uuid, null::uuid;
    return;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('payment_webhook:' || p_provider || ':' || p_provider_ref, 0)
  );

  select *
    into v_pay
    from public.payments pm
   where pm.provider     = p_provider
     and pm.provider_ref = p_provider_ref
   for update;

  if v_pay.id is null then
    return query select false, 'PAYMENT_NOT_FOUND'::text, 404, false, null::uuid, null::uuid;
    return;
  end if;

  select *
    into v_pur
    from public.purchases p
   where p.id     = v_pay.purchase_id
     and p.org_id = v_pay.org_id
   for update;

  if v_pur.id is null then
    return query select false, 'PURCHASE_NOT_FOUND'::text, 404, false, v_pay.org_id, v_pay.purchase_id;
    return;
  end if;

  if v_pay.status = 'paid' and p_event_status = 'paid' then
    return query select true, 'ALREADY_PROCESSED'::text, 200, true, v_pay.org_id, v_pay.purchase_id;
    return;
  end if;

  v_expected_amount := coalesce(
    nullif(v_pur.price_snapshot->>'final_price_pkr', '')::int,
    v_pur.final_price_pkr
  );
  v_expected_currency := upper(coalesce(
    nullif(v_pur.price_snapshot->>'currency', ''),
    v_pay.currency,
    'PKR'
  ));

  if p_webhook_amount is distinct from v_expected_amount
     or v_pay.amount is distinct from v_expected_amount
     or upper(coalesce(p_webhook_currency, '')) is distinct from v_expected_currency
  then
    insert into public.audit_log (org_id, user_id, action, details)
    values (
      v_pay.org_id,
      null,
      'payment.webhook_amount_mismatch',
      jsonb_build_object(
        'payment_id', v_pay.id,
        'purchase_id', v_pur.id,
        'provider', p_provider,
        'provider_ref', p_provider_ref,
        'expected_amount', v_expected_amount,
        'webhook_amount', p_webhook_amount,
        'expected_currency', v_expected_currency,
        'webhook_currency', p_webhook_currency
      )
    );

    return query select false, 'AMOUNT_MISMATCH'::text, 400, false, v_pay.org_id, v_pay.purchase_id;
    return;
  end if;

  if p_event_status = 'paid' then
    update public.payments pm
       set status    = 'paid',
           paid_at   = coalesce(pm.paid_at, now()),
           raw_event = coalesce(p_raw_event, '{}'::jsonb)
     where pm.id = v_pay.id;

    select *
      into v_act
      from public.activate_purchase_and_organization(
        v_pur.id,
        'Paid via ' || p_provider || ' (' || p_provider_ref || ')',
        null,
        'webhook:' || p_provider,
        p_provider
      );

    return query select
      true,
      'ACTIVATED'::text,
      200,
      coalesce(v_act.already_processed, false),
      v_pay.org_id,
      v_pay.purchase_id;
    return;
  elsif p_event_status in ('failed', 'refunded') then
    if v_pay.status = p_event_status then
      return query select true, 'ALREADY_PROCESSED'::text, 200, true, v_pay.org_id, v_pay.purchase_id;
      return;
    end if;

    update public.payments pm
       set status    = p_event_status,
           raw_event = coalesce(p_raw_event, '{}'::jsonb)
     where pm.id = v_pay.id;

    insert into public.audit_log (org_id, user_id, action, details)
    values (
      v_pay.org_id,
      null,
      'payment.webhook_' || p_event_status,
      jsonb_build_object(
        'payment_id', v_pay.id,
        'purchase_id', v_pur.id,
        'provider', p_provider,
        'provider_ref', p_provider_ref
      )
    );

    return query select true, upper(p_event_status)::text, 200, false, v_pay.org_id, v_pay.purchase_id;
    return;
  else
    return query select false, 'UNSUPPORTED_EVENT_STATUS'::text, 400, false, v_pay.org_id, v_pay.purchase_id;
    return;
  end if;
end;
$$;

revoke execute on function public.process_payment_webhook(text, text, text, int, text, jsonb) from public, anon, authenticated;
grant  execute on function public.process_payment_webhook(text, text, text, int, text, jsonb) to service_role;

-- 6. Drop the is_pilot column now that all functions and data are clean
alter table public.purchases
  drop column if exists is_pilot;

commit;
