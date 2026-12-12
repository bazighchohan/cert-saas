-- =============================================================================
-- 017_serial_and_cert_type_qr.sql
--
-- 1. Adds a unique human-readable `serial_number` (e.g. CERT-7K3M-9QXA,
--    unambiguous Crockford-style alphabet: no 0/O/1/I/L) to
--    `public.attendee_certificates`, backfills existing rows, and adds a
--    unique index.
-- 2. Lengthens the default `verify_code` for new certificates to 16 random
--    characters while keeping all existing verify_code values valid.
-- 3. Moves QR settings (`show_qr`, `qr_position`, `qr_x`, `qr_y`, `qr_size`)
--    onto `public.certificate_types` with `show_qr = true` by default and a
--    2 cm minimum QR size (`>= 57` PDF points), backfilling existing types
--    from their parent event settings.
--
-- Idempotent and safe to re-run.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Unambiguous human-readable serial generator (e.g. CERT-7K3M-9QXA)
--    Alphabet: 23456789ABCDEFGHJKMNPQRSTUVWXYZ (31 chars, no 0/O/1/I/L)
-- -----------------------------------------------------------------------------
create or replace function public.generate_certificate_serial()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_alpha constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_hex   text := replace(gen_random_uuid()::text, '-', '');
  v_out   text := '';
  v_byte  int;
  v_i     int;
begin
  for v_i in 0..7 loop
    v_byte := ('x' || substr(v_hex, v_i * 2 + 1, 2))::bit(8)::int;
    v_out := v_out || substr(v_alpha, (v_byte % 31) + 1, 1);
  end loop;
  return 'CERT-' || substr(v_out, 1, 4) || '-' || substr(v_out, 5, 4);
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. 16-character random verify_code generator for new certificates
--    (keeps all existing shorter verify_code rows untouched and valid)
-- -----------------------------------------------------------------------------
create or replace function public.generate_verify_code()
returns text
language sql
volatile
set search_path = ''
as $$
  select upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));
$$;

revoke execute on function public.generate_certificate_serial() from public, anon;
revoke execute on function public.generate_verify_code() from public, anon;
grant  execute on function public.generate_certificate_serial() to authenticated, service_role;
grant  execute on function public.generate_verify_code() to authenticated, service_role;

-- Update default verify_code to >= 16 random chars for new rows
alter table public.attendee_certificates
  alter column verify_code set default public.generate_verify_code();

-- Add serial_number column, backfill existing rows uniquely, enforce NOT NULL + UNIQUE
alter table public.attendee_certificates
  add column if not exists serial_number text;

do $$
declare
  r_row       record;
  v_candidate text;
  v_tries     int;
begin
  for r_row in
    select id
      from public.attendee_certificates
     where serial_number is null
  loop
    v_tries := 0;
    loop
      v_tries := v_tries + 1;
      v_candidate := public.generate_certificate_serial();
      if not exists (
        select 1
          from public.attendee_certificates ac
         where ac.serial_number = v_candidate
      ) then
        update public.attendee_certificates
           set serial_number = v_candidate
         where id = r_row.id;
        exit;
      end if;
      if v_tries >= 20 then
        raise exception 'Could not allocate unique serial_number for certificate %', r_row.id;
      end if;
    end loop;
  end loop;
end $$;

alter table public.attendee_certificates
  alter column serial_number set default public.generate_certificate_serial(),
  alter column serial_number set not null;

create unique index if not exists attendee_certificates_serial_number_uidx
  on public.attendee_certificates (serial_number);

-- -----------------------------------------------------------------------------
-- 3. Move QR settings onto public.certificate_types
--    - show_qr defaults to TRUE for new certificate types
--    - qr_size has a 2 cm minimum (57 PDF points; 2 cm = 56.69 pt)
-- -----------------------------------------------------------------------------
do $$
declare
  v_had_show_qr boolean;
begin
  select exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'certificate_types'
       and column_name = 'show_qr'
  ) into v_had_show_qr;

  alter table public.certificate_types
    add column if not exists show_qr boolean not null default true,
    add column if not exists qr_position text not null default 'bottom-right'
      check (qr_position in ('bottom-right', 'bottom-left', 'top-right', 'top-left', 'custom')),
    add column if not exists qr_x numeric(8,2)
      check (qr_x is null or (qr_x >= 0 and qr_x <= 10000)),
    add column if not exists qr_y numeric(8,2)
      check (qr_y is null or (qr_y >= 0 and qr_y <= 10000)),
    add column if not exists qr_size numeric(5,2) not null default 64
      check (qr_size >= 57 and qr_size <= 200);

  -- One-time backfill of existing certificate_types from parent events
  if not v_had_show_qr then
    update public.certificate_types ct
       set show_qr     = e.show_qr,
           qr_position = coalesce(e.qr_position, 'bottom-right'),
           qr_x        = e.qr_x,
           qr_y        = e.qr_y,
           qr_size     = greatest(57, least(200, coalesce(e.qr_size, 64)))
      from public.events e
     where e.id = ct.event_id
       and e.org_id = ct.org_id;
  end if;
end $$;

commit;
