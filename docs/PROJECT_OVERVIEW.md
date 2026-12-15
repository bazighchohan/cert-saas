# cert-saas — Project Overview

> Read-only architectural reference generated directly from the codebase on **2026-12-15**. Where `README.md` disagrees with the real code, discrepancies are called out explicitly in Section 12.

---

## 1. Snapshot

| Field | Value |
|---|---|
| Repo / Package Name | `cert-saas` (`package.json` name: `e-certificate`, v`0.1.0`) |
| Git Branch | `main` |
| Latest Commit | `623d6db5669edbab18878b9b13b382118d6b4368` (2026-12-12) — *Prompt B: Multi-field template editor* |
| Framework / Runtime | Next.js `16.4.6` (App Router + `src/proxy.ts`), React `19.3.1`, TypeScript `6.0.3` |
| Node / Package Manager | Local Node `v25.4.0`, npm `11.7.0`; `package.json` `engines.node` pinned to `>=22.12.0 <23` |
| Deploy Target | Vercel (`vercel.json` cron configured; `outputFileTracingIncludes` bundles fonts + blank template) |
| Production URL | Configured via `NEXT_PUBLIC_APP_URL` (no production domain hard-coded; sitemap/robots fall back to `https://cert-saas.vercel.app`) |
| Snapshot Date | `2026-12-15` |

---

## 2. Folder Tree (Two Levels Deep)

```text
cert-saas/
├── docs/                           Project documentation
│   └── PROJECT_OVERVIEW.md         This architecture overview
├── public/                         Static assets served from /
│   ├── fonts/                      Embedded TTF fonts (Amiri, Georgia, GreatVibes, Lato, TimesNewRoman)
│   ├── samples/                    Bundled blank PDF template (blank-template.pdf)
│   └── pdf.worker.min.mjs          pdfjs-dist browser worker (ignored by ESLint)
├── scripts/                        Operational verification scripts
│   └── check-client-bundle-secrets.mjs  Greps .next/static for server secrets after build
├── src/                            Application source code
│   ├── proxy.ts                    Next.js 16 edge/node request proxy (CSRF + Auth refresh + approval/role gate)
│   ├── app/                        App Router pages, layouts, route handlers, and server actions
│   │   ├── api/                    REST route handlers (dashboard/, public/, superadmin/, cron/, webhooks/, admin/)
│   │   ├── auth/                   OAuth/email callback route + auth server actions
│   │   ├── dashboard/              Org workspace (events, templates, attendees, downloads, verifications, billing, settings, staff)
│   │   ├── e/                      Public attendee portal (/e/[slug])
│   │   ├── o/                      Org-scoped staff login (/o/[orgSlug]/login)
│   │   ├── scan/                   Scanner-only assigned events launcher (/scan)
│   │   ├── staff/                  Staff login, invite acceptance, first-login password change
│   │   ├── superadmin/             Platform operator console (overview, orgs, requests, payments, payment-settings)
│   │   ├── verify/                 Public QR verification page (/verify/[code])
│   │   └── (public pages)          /, /pricing, /help, /contact, /privacy, /terms, /login, /signup, /pending, /account-suspended, /forgot-password, /reset-password, /admin
│   ├── components/                 Shared React UI components
│   │   ├── marketing/              Navbar, Footer, CookieFreeAnalytics
│   │   ├── pricing/                Interactive PlanSelector / Build-Your-Own pricing calculator
│   │   └── ui/                     Button, Input, Modal, DataTable, EmptyState, ConfirmDialog, Toast
│   └── lib/                        Shared business logic, data loaders, security, and tests
│       ├── __tests__/              14 Node test suites covering RBAC, pricing, security, scanner, verifications, templates, etc.
│       ├── certificates/           PDF generator, font/template cache, QR stamper, serials, multi-field geometry, storage loader, generator.test.ts
│       ├── payments/               PaymentProvider interface, ManualProvider, SafepayProvider stub
│       ├── supabase/               @supabase/ssr browser & server cookie clients
│       └── *.ts                    Auth, permissions, pricing, plan enforcement, document labels, tabular import, analytics, rate limit, Zod schemas, etc.
├── supabase/                       Database migrations and SQL isolation tests
│   ├── migrations/                 20 ordered SQL migrations (001_core.sql .. 020_template_fields.sql)
│   └── tests/                      3 SQL RLS/isolation test suites (001_core_isolation.sql, isolation.sql, cross_org_every_resource.sql)
├── next.config.ts                  Security headers (CSP/HSTS/Permissions-Policy) & Vercel file tracing
├── vercel.json                     Daily Vercel Cron schedule
├── eslint.config.mjs               ESLint 9 flat config (Next.js 16 + React Compiler rules)
├── tsconfig.json                   Strict TypeScript config (includes tests)
├── package.json                    Scripts, dependencies, Node 22 LTS engine pin
├── .env.example                    Grouped env var template (no values)
├── AGENTS.md                       Next.js 16 agent rules reminder
├── schema.sql                      LEGACY single-event schema (reference only, do not run)
└── migration-add-source-note.sql   LEGACY single-event migration (unused)
```

---

## 3. Tech Stack & Key Dependencies

| Package | Version | Purpose |
|---|---|---|
| `next` | `^16.4.6` | App Router framework, Server Actions, Route Handlers, `src/proxy.ts` |
| `react` / `react-dom` | `^19.3.1` | UI runtime (React Compiler ESLint rules active) |
| `@supabase/supabase-js` | `^2.119.2` | Postgres, Storage, RPC, and Admin (service-role) client |
| `@supabase/ssr` | `^0.12.7` | Cookie-backed Supabase Auth sessions for SSR, Server Actions, and Proxy |
| `pdf-lib` + `@pdf-lib/fontkit` | `^1.17.1` / `^1.1.1` | Server-side PDF certificate/pass rendering with TTF subsetting & Urdu/Arabic support |
| `pdfjs-dist` | `^6.5.438` | Client-side PDF rendering for template canvas editor, student previews, and PNG pass export |
| `qrcode` | `^1.5.4` | Vector/raster QR code stamping on PDFs linking to `/verify/{code}` |
| `papaparse` | `^5.7.1` | Arbitrary CSV parsing with delimiter/encoding/BOM detection |
| `xlsx` (SheetJS) | `^0.18.5` | Server-side `.xlsx` import parsing and native Excel `.xlsx` exports |
| `recharts` | `^3.11.1` | Daily downloads chart & Super Admin monthly revenue chart |
| `zod` | `^4.6.7` | Input validation on every API route and Server Action |
| `@upstash/ratelimit` + `@upstash/redis` | `^2.2.3` / `^1.41.1` | Distributed rate limiting (Vercel KV / Upstash Redis, with dev in-memory fallback) |
| `tailwindcss` | `^4.3.5` | Styling (`@tailwindcss/postcss`) |
| `tsx` (dev) | `^4.23.15` | Runs `node:test` TypeScript unit test suites via `npm test` |
| `typescript` / `eslint` (dev) | `^6.0.3` / `^9.39.5` | Type checking (`tsc --noEmit`) and linting (`eslint-config-next` 16) |

---

## 4. Database Schema, Functions, Triggers, Storage & Migrations

### 4.1 Tables (16 public tables)

| Table | Key Columns (type, null/default) | PK / FK / Unique / Notable Indexes | RLS Summary |
|---|---|---|---|
| `plans` | `id` text PK, `name` text, `kind` text (`single`/`multi`/`pro`/`custom`), `events_included` int, `certs_per_event` int, `months` int, `max_events` int, `max_certificates_per_event` int, `max_certificates_total` int, `max_certificate_types_per_event` int, `max_staff` int default 5, `price_pkr` int (legacy), `active` bool, `sort_order` int | PK `id`; stores package presets (prices computed dynamically from `pricing_config`) | `SELECT` open to authenticated/anon for active presets; server-only writes |
| `pricing_config` | `id` int PK (`CHECK (id = 1)` single row), `event_fee_pkr` int default 500, `cert_rate_pkr` int default 5, `volume_discounts` jsonb, `duration_multipliers` jsonb, `rounding_pkr` int default 50, `min_events` 1, `max_events` 20, `min_certs_per_event` 25, `max_certs_per_event` 500, `certs_step` 25, `allowed_months` int[] `{3,6,12}` | Single-row constraint `id = 1` | `SELECT` public/authenticated; `UPDATE` restricted to `is_super_admin()` |
| `organizations` | `id` uuid PK, `name` text, `slug` text UNIQUE, `plan_id` text FK→`plans`, `status` text (`pending`/`active`/`rejected`/`suspended`), `contact_name` text, `whatsapp_number` text, `rejection_reason` text, `plan_expires_at` timestamptz, `expiring_flagged_at` timestamptz, `suspended_at` timestamptz, `suspended_reason` text | PK `id`; UNIQUE `slug`; FK `plan_id` | Members read own org (`is_org_member`); owners update (`is_org_owner` + `is_org_writable`); owners delete |
| `organization_members` | `id` uuid PK, `org_id` uuid FK→`organizations`, `user_id` uuid FK→`auth.users`, `role` text (`owner`/`admin`/`editor`/`viewer`/`scanner`), `display_name` text, `username` text, `permissions` jsonb default `'{}'`, `event_ids` uuid[] nullable, `disabled` bool default false, `must_change_password` bool default false, `invite_token_hash` text, `invite_expires_at` timestamptz, `invite_used_at` timestamptz, `failed_login_count` int, `locked_until` timestamptz | PK `id`; UNIQUE `(org_id, user_id)`; partial UNIQUE `(org_id, lower(username))`; index on `invite_token_hash` | Members read own org roster; owners manage rows (`is_org_owner`); trigger protects last active owner |
| `purchases` | `id` uuid PK, `org_id` uuid FK→`organizations`, `plan_id` text FK→`plans` nullable, `kind` text, `events_total` int, `events_used` int default 0, `certs_per_event` int, `max_staff` int default 5, `months` int, `list_price_pkr` int, `discount_pkr` int, `final_price_pkr` int, `price_snapshot` jsonb, `payment_method` text, `transaction_reference` text, `screenshot_path` text, `payment_note` text, `status` text (`pending`/`active`/`rejected`/`expired`), `starts_at` timestamptz, `expires_at` timestamptz, `reviewed_by` text, `reviewed_at` timestamptz | PK `id`; index `(org_id, status, expires_at)` | Org members `SELECT` own purchases; server-only writes (`service_role` / RPC) |
| `certificate_topups` | `id` uuid PK, `org_id` uuid FK→`organizations`, `event_id` uuid FK→`events`, `certs_added` int, `cert_rate_pkr` int, `amount_pkr` int, `payment_method` text, `transaction_reference` text, `screenshot_path` text, `payment_note` text, `status` text (`pending`/`approved`/`rejected`), `reviewed_by` text, `reviewed_at` timestamptz | PK `id`; FK `org_id`, `event_id` | Org members `SELECT` own top-ups; server-only writes |
| `payment_requests` | Legacy upgrade requests table (`id`, `org_id`, `plan_id`, `amount_pkr`, `payment_method`, `transaction_reference`, `screenshot_path`, `status`, `reviewer_note`, `reviewed_by`, `reviewed_at`) | PK `id`; FK `org_id`, `plan_id` | Org members read/insert own; superadmin reviews via RPC |
| `payment_settings` | Single-row (`id = 1`) bank/JazzCash/Easypaisa account details & instructions for `REQUIRE_PAYMENT_PROOF=true` | PK `id = 1` | Authenticated `SELECT`; `is_super_admin()` `UPDATE` |
| `payments` | `id` uuid PK, `purchase_id` uuid FK→`purchases`, `provider` text, `provider_ref` text UNIQUE, `amount` int, `currency` text default `'PKR'`, `status` text (`created`/`paid`/`failed`/`refunded`), `raw_event` jsonb, `paid_at` timestamptz | PK `id`; UNIQUE `provider_ref` | Org members `SELECT` via parent purchase; server-only writes |
| `super_admins` | `user_id` uuid PK FK→`auth.users`, `email` text, `created_at` timestamptz | PK `user_id` | Users can only read their own row (`auth.uid() = user_id`); service-role writes |
| `events` | `id` uuid PK, `org_id` uuid FK→`organizations`, `purchase_id` uuid FK→`purchases`, `title` text, `subtitle` text, `slug` text UNIQUE, `event_date` date, `contact_email` text, `contact_phone` text, `released` bool default false, `identifier_label` text, `uppercase_identifiers` bool default true, `require_name_match` bool default false, `download_limit` int nullable, `max_certificates` int, `retention_until` timestamptz, `show_qr` bool, `qr_position` text, `qr_size` int, `document_type` text (`certificate`/`entry_pass`/`ticket`/`custom`), `document_labels` jsonb default `'{}'` | PK `id`; UNIQUE `slug`; FK `org_id`, `purchase_id`; index `(org_id, created_at)` | `SELECT` gated by `can_access_org_event(org_id, id)`; writes require `is_org_editor_or_above` + `is_org_writable` |
| `certificate_types` | `id` uuid PK, `org_id` uuid FK→`organizations`, `event_id` uuid FK→`events`, `key` text, `label` text, `template_path` text, `template_mime` text, `page_width_pt` numeric, `page_height_pt` numeric, `page_count` int, `page_index` int, `name_x`/`name_y`/`max_name_width`/`name_size` numeric, `name_font`/`name_color`/`name_align` text, `name_bold` bool, `show_qr` bool default true, `qr_position` text, `qr_x`/`qr_y`/`qr_size` numeric, `fields` jsonb | PK `id`; UNIQUE `(event_id, key)`; FK `org_id`, `event_id` | Org members `SELECT`; writes require `is_org_editor_or_above` + `is_org_writable` |
| `attendees` | `id` uuid PK, `org_id` uuid FK→`organizations`, `event_id` uuid FK→`events`, `identifier` text, `full_name` text, `email` text, `note` text, `issue_note` text | PK `id`; UNIQUE `(event_id, lower(identifier))`; index `(org_id, event_id)` | Non-scanner org members `SELECT` (`is_org_non_scanner`); writes require `is_org_editor_or_above` + `is_org_writable` |
| `attendee_certificates` | `id` uuid PK, `org_id` uuid FK→`organizations`, `event_id` uuid FK→`events`, `attendee_id` uuid FK→`attendees`, `certificate_type_id` uuid FK→`certificate_types`, `verify_code` text UNIQUE (default 16-char random), `serial_number` text UNIQUE (`CERT-XXXX-XXXX`), `download_count` int default 0, `first_downloaded_at` timestamptz, `last_downloaded_at` timestamptz, `revoked_at` timestamptz, `revoked_reason` text, `checked_in_at` timestamptz, `checked_in_by` uuid FK→`auth.users` | PK `id`; UNIQUE `(attendee_id, certificate_type_id)`; UNIQUE `verify_code`; UNIQUE `serial_number` | Non-scanner org members `SELECT`; writes require `is_org_editor_or_above` + `is_org_writable` |
| `download_log` | `id` uuid PK, `org_id` uuid FK→`organizations`, `attendee_certificate_id` uuid FK→`attendee_certificates`, `ip_hash` text, `downloaded_at` timestamptz | PK `id`; index `(org_id, downloaded_at)` | Non-scanner org members `SELECT`; server-only writes |
| `scan_log` | `id` uuid PK, `org_id` uuid FK→`organizations`, `event_id` uuid FK→`events`, `attendee_certificate_id` uuid FK→`attendee_certificates` nullable, `mode` text (`verify`/`check_in`), `result` text (`valid`/`already_scanned`/`revoked`/`wrong_event`/`not_found`), `scanned_by` uuid FK→`auth.users`, `scanned_at` timestamptz | PK `id`; indexes `(org_id, event_id, scanned_at DESC)`, `(attendee_certificate_id)` | Non-scanner org members `SELECT` (`is_org_non_scanner`); server-only writes |
| `audit_log` | `id` uuid PK, `org_id` uuid FK→`organizations` nullable, `user_id` uuid, `action` text, `details` jsonb, `created_at` timestamptz | PK `id`; index `(org_id, created_at DESC)` | Org members `SELECT` own org logs; server-only writes |

### 4.2 SQL Functions / RPCs & Triggers

| Function / RPC | Args | Security | Purpose |
|---|---|---|---|
| `set_updated_at()` | trigger | INVOKER | Updates `updated_at = now()` on row updates (attached to 12 tables) |
| `protect_last_active_owner()` | trigger | DEFINER | Prevents deleting, demoting, or disabling an org's last active `owner` |
| `payment_requests_before_write()` / `_after_write()` | trigger | DEFINER | Legacy `payment_requests` status-guard and org plan-upgrade triggers |
| `is_org_member(p_org_id)` | uuid | DEFINER | True if `auth.uid()` is a non-disabled member of an active org |
| `is_org_owner(p_org_id)` | uuid | DEFINER | True if `auth.uid()` is a non-disabled `owner` of `p_org_id` |
| `is_org_non_scanner(p_org_id)` | uuid | DEFINER | True if active member with role ≠ `scanner` (blocks scanner RLS reads on attendee/log lists) |
| `is_org_editor_or_above(p_org_id)` | uuid | DEFINER | True if active member with role in `('owner','admin','editor')` |
| `can_access_org_event(p_org_id, p_event_id)` | uuid, uuid | DEFINER | Non-scanners: all org events; scanners: only `event_ids IS NULL OR p_event_id = ANY(event_ids)` |
| `is_org_writable(p_org_id)` | uuid | DEFINER | True if org is `active` and has an active, unexpired purchase |
| `is_event_purchase_active(p_org_id, p_event_id)` | uuid, uuid | DEFINER | True if event's linked purchase is active and unexpired |
| `is_super_admin()` | none | DEFINER | True if `auth.uid()` exists in `public.super_admins` |
| `event_org_id(p_event_id)` | uuid | DEFINER | Returns `org_id` for an event (used by RLS checks) |
| `can_access_template_object` / `can_access_payment_proof_object` | bucket, name | DEFINER | Validates Storage path prefix `{org_id}/...` against `is_org_member` |
| `get_my_access_gate_status()` | none | DEFINER | Single-roundtrip proxy helper returning `is_super_admin`, `has_org`, `org_status`, `member_role`, `member_disabled`, `must_change_password` |
| `signup_pending_organization(...)` | user, email, org, contact, whatsapp, package params | DEFINER | Idempotent transaction creating pending org + owner membership + pending purchase |
| `create_organization_for_user(...)` | user_id, org_name, initial_status | DEFINER | Legacy/fallback org provisioning RPC |
| `create_event_consuming_slot(...)` | org, user, event fields | DEFINER | Atomically locks soonest-expiring active purchase (`FOR UPDATE`), increments `events_used`, creates event with `max_certificates` |
| `bulk_import_event_attendees(...)` | org, user, event, mode, rows jsonb | DEFINER | Transactional batch upsert of attendees + `attendee_certificates` respecting `events.max_certificates` |
| `claim_certificate_download(...)` | org, event, cert_id, ip_hash | DEFINER | Atomic `UPDATE ... WHERE download_count < limit RETURNING` + inserts `download_log` + enforces suspension/release/retention |
| `activate_purchase_and_organization(...)` | purchase_id, payment_note, actor | DEFINER | Idempotent activation of pending purchase + org (`active`), sets `starts_at`/`expires_at`, logs to `audit_log` |
| `review_purchase_request(...)` / `review_certificate_topup(...)` / `review_payment_request(...)` | id, decision, note, actor | DEFINER | Super-admin approval/rejection RPCs (top-up raises `events.max_certificates`) |
| `reject_organization_signup_request(...)` | org_id, purchase_id, reason, actor | DEFINER | Marks org and pending purchase `rejected` with reason + audit log |
| `process_payment_webhook(...)` | provider, ref, status, amount, raw_event | DEFINER | Idempotent webhook processor verifying amount vs `price_snapshot` and calling `activate_purchase_and_organization` |
| `run_daily_purchases_cron(p_within_days)` | int (default 14) | DEFINER | Marks expired purchases `expired` and returns purchases expiring within N days |
| `flag_expiring_organizations(p_within_days)` | int (default 7) | DEFINER | Legacy cron helper flagging expiring `plan_expires_at` |
| `superadmin_get_org_members_auth(p_org_id)` | uuid nullable | DEFINER | Joins `organization_members` with `auth.users` email/last_sign_in_at for Super Admin |
| `generate_certificate_serial()` / `generate_verify_code()` | none | VOLATILE | Generates `CERT-XXXX-XXXX` (31-char unambiguous alphabet) and 16-char verify codes |

### 4.3 Storage Buckets & Cron Jobs

- **Storage buckets** (both **private**, `public = false`):
  - `templates` (5 MB max, `application/pdf`, `image/png`, `image/jpeg`; path `{org_id}/{event_id}/{filename}`)
  - `payment-proofs` (5 MB max, `image/png`, `image/jpeg`, `image/webp`, `application/pdf`; path `{org_id}/{request_id}/{filename}`)
- **Cron job** (`vercel.json`): `GET /api/cron/check-expiring-plans` daily at `02:00 UTC` (`0 2 * * *`), calling `run_daily_purchases_cron(14)`.

### 4.4 Migrations List

| # | File | One-Line Purpose |
|---|---|---|
| 001 | `001_core.sql` | Core multi-tenant tables, `set_updated_at()`, initial read RLS |
| 002 | `002_rls.sql` | Full tenant-isolation CRUD RLS policies + `is_org_member`/`is_org_owner` |
| 003 | `003_auth_signup.sql` | Transactional `create_organization_for_user` RPC |
| 004 | `004_storage_templates.sql` | Private `templates` bucket + storage RLS + template metadata columns |
| 005 | `005_name_placement_pts.sql` | PDF-point name placement columns (`name_x`, `name_y`, `max_name_width`, font/align) |
| 006 | `006_event_qr_settings.sql` | Event-level `show_qr`, `qr_position`, `qr_size` columns |
| 007 | `007_event_identifier_settings.sql` | Event `uppercase_identifiers` setting |
| 008 | `008_bulk_import_attendees.sql` | Transactional `bulk_import_event_attendees` RPC |
| 009 | `009_atomic_certificate_download.sql` | Atomic `claim_certificate_download` RPC enforcing `download_limit` |
| 010 | `010_attendee_issue_note.sql` | `attendees.issue_note` column for name-correction/issue tracking |
| 011 | `011_billing_and_plan_enforcement.sql` | `payment_requests`, `payment-proofs` bucket, `is_org_writable`, expiry cron |
| 012 | `012_super_admins.sql` | `super_admins` table, `is_super_admin()`, org suspension enforcement |
| 013 | `013_pricing_and_purchases.sql` | `pricing_config`, `purchases`, `certificate_topups`, slot consumption & retention |
| 014 | `014_pilot_approval_and_gateway.sql` | Approval-gated signup (`pending`/`rejected`), `payment_settings`, `payments`, webhook RPC |
| 015 | `015_remove_pilot_mode.sql` | Drops `purchases.is_pilot` and updates approval RPCs (keeps approval gate) |
| 016 | `016_staff_roles.sql` | 5 staff roles, per-user `permissions`, `event_ids`, invites, lockout, last-owner trigger |
| 017 | `017_serial_and_cert_type_qr.sql` | Unique `serial_number` (`CERT-XXXX-XXXX`), 16-char `verify_code`, per-type QR columns |
| 018 | `018_scanner_and_checkin.sql` | `revoked_at`/`revoked_reason`/`checked_in_at`/`checked_in_by` + `scan_log` with RLS |
| 019 | `019_document_types.sql` | `events.document_type` (`certificate`/`entry_pass`/`ticket`/`custom`) & `document_labels` |
| 020 | `020_template_fields.sql` | `certificate_types.fields` JSONB array + backfill from legacy `name_*` and `qr_*` |

---

## 5. Multi-Tenancy & Roles

- **Org scoping**: Every tenant table carries `org_id`. Server components and routes call `requireDashboardAuth()` / `requirePermission(perm, { eventId? })` (`src/lib/auth.ts`), which resolves `getCurrentOrg()` from `organization_members` (non-disabled, org `status = 'active'`) and filters all queries by `.eq("org_id", org.id)` plus Postgres RLS defense-in-depth.
- **Roles (5)**: `owner`, `admin`, `editor`, `viewer`, `scanner`. Per-user JSONB `permissions` overrides can grant/revoke individual permissions (an actor can never grant a permission they do not hold; only `owner` can manage `owner`/`admin`; the last active `owner` cannot be removed/disabled/demoted).

### 5.1 Default Permission Matrix (`src/lib/permissions.ts`)

| Permission | `owner` | `admin` | `editor` | `viewer` | `scanner` |
|---|:---:|:---:|:---:|:---:|:---:|
| `events.view` | ✅ | ✅ | ✅ | ✅ | ❌ |
| `events.edit` | ✅ | ✅ | ✅ | ❌ | ❌ |
| `templates.edit` | ✅ | ✅ | ✅ | ❌ | ❌ |
| `attendees.view` | ✅ | ✅ | ✅ | ✅ | ❌ |
| `attendees.edit` | ✅ | ✅ | ✅ | ❌ | ❌ |
| `downloads.view` | ✅ | ✅ | ✅ | ✅ | ❌ |
| `certificates.bulk_download` | ✅ | ✅ | ✅ | ❌ | ❌ |
| `certificates.revoke` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `scan.verify` | ✅ | ✅ | ✅ | ❌ | ✅ *(scoped to `event_ids`)* |
| `scan.view_log` | ✅ | ✅ | ✅ | ✅ | ❌ |
| `staff.manage` | ✅ | ✅ *(non-owner/admin)* | ❌ | ❌ | ❌ |
| `billing.view` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `billing.manage` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `org.delete` | ✅ | ❌ | ❌ | ❌ | ❌ |

### 5.2 Staff Creation, Event Scoping & Sign-In

- **Creation** (`/dashboard/settings/staff`, `createStaffMemberAction`): creates a Supabase Auth user with an internal sign-in email (`{username}.{orgSlug}@staff.cert-saas.local`), a strong temporary password, and a single-use 72-hour invite link (`/staff/invite/[token]`, stored as SHA-256 hash). Enforces `max_staff` from active purchases.
- **Event scoping**: `organization_members.event_ids` (`uuid[] | null`); `null` = all org events, array = restricted to listed events (enforced in `hasPermission` and `can_access_org_event` RLS).
- **Login & scan URLs**:
  - Generic staff login: `/staff/login`
  - Org-branded staff login: `/o/[orgSlug]/login`
  - Invite redemption: `/staff/invite/[token]`
  - Mandatory first-login password change: `/staff/change-password` (enforced by `src/proxy.ts` when `must_change_password = true`)
  - Scanner launcher: `/scan` → event scanner `/dashboard/events/[eventId]/scan` (scanners are redirected away from `/dashboard/*` to `/scan` and blocked from `/api/dashboard/*` except `/api/dashboard/events/[id]/scan`).
- **Lockout**: 5 consecutive failed staff logins lock the account (`locked_until`, 15 minutes).
- **Reserved slugs** (`RESERVED_EVENT_SLUGS` in `src/lib/event-validation.ts`, 32 words): `admin`, `api`, `dashboard`, `login`, `signup`, `e`, `auth`, `forgot-password`, `reset-password`, `settings`, `billing`, `help`, `events`, `public`, `samples`, `fonts`, `verify`, `pricing`, `about`, `contact`, `support`, `terms`, `privacy`, `pending`, `superadmin`, `sample-event`, `static`, `_next`, `favicon.ico`, `new`, `edit`, `delete`. *(Note: org slugs are auto-generated with random suffix on signup and are not checked against a separate reserved-org-slug list; `/o/[orgSlug]/login` avoids root collisions via the `/o/` prefix.)*

---

## 6. Routes, Handlers & Server Actions

### 6.1 Pages (`src/app/**/page.tsx`)

| Path | Auth Guard | Role / Gate | Notes |
|---|---|---|---|
| `/`, `/pricing`, `/help`, `/contact`, `/privacy`, `/terms` | Public | None | Marketing, pricing calculator, guides, legal |
| `/e/[slug]` | Public | Active org + released + unexpired retention | Attendee lookup, preview, PDF/PNG download |
| `/verify/[code]` | Public | Active org + released | Public QR verification (`VALID` / `REVOKED` / `NOT FOUND`); rate-limited 25/min/IP |
| `/login`, `/signup`, `/forgot-password`, `/reset-password` | Public | Proxy redirects active logged-in users to `/dashboard` | Auth flows |
| `/staff/login`, `/o/[orgSlug]/login`, `/staff/invite/[token]` | Public | Staff auth | Username + org slug login & 72h invite redemption |
| `/staff/change-password` | Session | `must_change_password` | Forced first-login password change |
| `/pending`, `/account-suspended` | Session | `pending`/`rejected`/`suspended` | Approval gate & suspension screens |
| `/scan` | Session | Active member with `scan.verify` | Assigned events list for scanners |
| `/dashboard` | Session | Proxy + `requireDashboardAuth()` (non-scanner) | Org events list & create modal |
| `/dashboard/events/[eventId]` | Session | `requireDashboardAuth()` + `org_id` | Event workspace (Overview, Template, Attendees, Downloads, Verifications, Settings) |
| `/dashboard/events/[eventId]/scan` | Session | `requirePermission("scan.verify", { eventId })` | Camera + manual QR/serial scanner |
| `/dashboard/billing` | Session | `requireDashboardAuth()` | Packages, usage meters, top-ups, payment requests |
| `/dashboard/settings` | Session | `requireDashboardAuth()` | Org profile, password, org deletion |
| `/dashboard/settings/staff` | Session | `requirePermission("staff.manage")` | Staff roster, roles, invites, disable/reset/remove |
| `/dashboard/help` | Session | `requireDashboardAuth()` | Organizer in-app help |
| `/dashboard/legacy`, `/admin` | Session / Legacy | Proxy protects `/admin` & `/dashboard/legacy` | Legacy redirect / retired seminar notice |
| `/superadmin`, `/superadmin/organizations`, `/superadmin/organizations/[orgId]`, `/superadmin/requests`, `/superadmin/payments`, `/superadmin/payment-settings` | Session | `requireSuperAdmin()` (`public.super_admins` table) | Platform operator console |

### 6.2 API Route Handlers (`src/app/api/**/route.ts`)

| Route | Method | Auth / Role Guard | Org/Event Scope | CSRF | Zod | Rate Limit |
|---|---|---|---|---|---|---|
| `/api/dashboard/billing/purchases` | `POST` | `billing.manage` | `org.id` | ✅ | ✅ | — |
| `/api/dashboard/billing/topups` | `POST` | `billing.manage` | `org.id` + `eventId` | ✅ | ✅ | — |
| `/api/dashboard/billing/payment-requests` | `POST` | `billing.manage` | `org.id` | ✅ | ✅ | — |
| `/api/dashboard/billing/payment-requests/[requestId]/screenshot` | `GET` | `billing.view` OR `super_admins` | `org.id` (unless superadmin) | — | ✅ | — |
| `/api/dashboard/events/[eventId]/attendees` | `GET` | `attendees.view` | `org.id` + `eventId` | — | ✅ | — |
| `/api/dashboard/events/[eventId]/import/parse` | `POST` | `attendees.edit` | `org.id` + `eventId` | ✅ | ✅ | — |
| `/api/dashboard/events/[eventId]/import/preview` | `POST` | `attendees.edit` | `org.id` + `eventId` | ✅ | ✅ | — |
| `/api/dashboard/events/[eventId]/import/confirm` | `POST` | `attendees.edit` | `org.id` + `eventId` | ✅ | ✅ | — |
| `/api/dashboard/events/[eventId]/import/sample-csv` | `GET` | `attendees.view` | `org.id` + `eventId` | — | ✅ | — |
| `/api/dashboard/events/[eventId]/templates/upload` | `POST` | `templates.edit` | `org.id` + `eventId` | ✅ | ✅ | — |
| `/api/dashboard/templates/[certTypeId]/preview` | `GET` | `events.view` | `org.id` + `certTypeId` | — | ✅ | — |
| `/api/dashboard/templates/[certTypeId]/test-pdf` | `POST` | `templates.edit` | `org.id` + `certTypeId` | ✅ | ✅ | — |
| `/api/dashboard/events/[eventId]/downloads` | `GET` | `downloads.view` | `org.id` + `eventId` | — | ✅ | — |
| `/api/dashboard/events/[eventId]/downloads/export` | `GET` | `downloads.view` | `org.id` + `eventId` | — | ✅ | — |
| `/api/dashboard/events/[eventId]/downloads/history/[attendeeId]` | `GET` | `downloads.view` | `org.id` + `eventId` | — | ✅ | — |
| `/api/dashboard/events/[eventId]/scan` | `POST` | `scan.verify` (event-scoped) | `org.id` + `eventId` | ✅ | ✅ | 120/min IP, 60/min user+event |
| `/api/dashboard/events/[eventId]/verifications` | `GET` | `scan.view_log` | `org.id` + `eventId` | — | ✅ | — |
| `/api/dashboard/events/[eventId]/verifications/export` | `GET` | `scan.view_log` | `org.id` + `eventId` | — | ✅ | — |
| `/api/superadmin/payment-requests/[requestId]/screenshot` | `GET` | `super_admins` | Platform | — | ✅ | — |
| `/api/public/e/[slug]/lookup` | `POST` | Public (released event) | `slug` → `org_id` | — | ✅ | 12/min IP, 6/min slug+id |
| `/api/public/e/[slug]/preview` | `GET` | Public + signed lookup token | Token `orgId`/`eventId`/`attendeeId` | — | ✅ | 24/min IP, 16/min slug+id |
| `/api/public/e/[slug]/download` | `POST` | Public + signed lookup token | Token + atomic RPC | — | ✅ | 10/min IP, 6/min slug+id |
| `/api/public/verify/[code]` | `GET` | Public | `verify_code` | — | ✅ | 20/min IP |
| `/api/public/select-plan` | `GET` | Public (intentionally unguarded) | Sets HMAC-signed cookie | — | Query bounds | — |
| `/api/webhooks/safepay` | `POST` | Feature-flagged (`503` when off) + HMAC signature | `provider_ref` | — | Raw JSON | — |
| `/api/cron/check-expiring-plans` | `GET` | `Authorization: Bearer $CRON_SECRET` | Platform | — | — | — |
| `/api/admin/logout` | `POST` | Cookie clear (intentionally public) | Clears session | ✅ | — | — |
| `/auth/callback` | `GET` | Supabase PKCE code exchange | Auth callback | — | — | — |

> **Flagged routes without session auth**: `/api/public/*`, `/api/webhooks/safepay`, `/api/cron/check-expiring-plans`, `/api/admin/logout`, and `/auth/callback` are intentionally public/webhook/cron endpoints; all `/api/dashboard/*` and `/api/superadmin/*` routes enforce session + permission/superadmin guards plus proxy CSRF.

### 6.3 Server Actions (`"use server"`)

| File | Actions | Auth / Permission Guard | Zod | Rate Limit |
|---|---|---|---|---|
| `src/app/auth/actions.ts` | `signupAction`, `loginAction`, `retryProvisionOrganizationAction`, `logoutAction`, `forgotPasswordAction`, `resetPasswordAction` | Public / Session | ✅ | Signup 8/m IP; Login 10/m IP & 6/m email; Forgot 5/m IP & 3/m email; Reset 6/m IP |
| `src/app/staff/actions.ts` | `staffLoginAction`, `acceptStaffInviteAction`, `completeFirstLoginPasswordChangeAction` | Public / Session | ✅ | Login 20/15m IP & 10/15m user; Invite 15/15m IP |
| `src/app/dashboard/events/actions.ts` | `createEventAction`, `updateEventOverviewAction`, `updateEventSettingsAction`, `deleteEventDataAction`, `deleteEventAction` | `events.edit` + `assertWithinPlan` | ✅ | — |
| `src/app/dashboard/events/[eventId]/template-actions.ts` | `addCertificateTypeAction`, `renameCertificateTypeAction`, `selectTemplatePageAction`, `deleteCertificateTypeAction`, `saveNamePlacementAction` | `templates.edit` + `assertWithinPlan` | ✅ | — |
| `src/app/dashboard/events/[eventId]/attendee-actions.ts` | `addAttendeeAction`, `updateAttendeeAction`, `deleteAttendeeAction`, `bulkDeleteAttendeesAction`, `setAttendeeCertificateTypeAction`, `bulkSetCertificateTypeAction`, `saveAttendeeIssueNoteAction`, `resetAttendeeDownloadsAction` | `attendees.edit` (reset: `certificates.revoke`) | ✅ | — |
| `src/app/dashboard/events/[eventId]/verification-actions.ts` | `undoCertificateCheckInAction`, `setCertificateRevokedAction` | `scan.verify` / `certificates.revoke` | ✅ | — |
| `src/app/dashboard/settings/actions.ts` | `updateOrganizationNameAction`, `changePasswordAction`, `deleteOrganizationAction` | `events.edit` / Session / `org.delete` | ✅ | — |
| `src/app/dashboard/settings/staff/actions.ts` | `createStaffMemberAction`, `updateStaffMemberAction`, `resetStaffPasswordAction`, `toggleStaffDisabledAction`, `removeStaffMemberAction` | `staff.manage` + delegation rules | ✅ | — |
| `src/app/dashboard/billing/actions.ts` | `reviewPaymentRequestAction` | `getCurrentSuperAdmin()` | ✅ | — |
| `src/app/superadmin/actions.ts` | `setOrganizationSuspendedAction`, `superAdminGrantPackageAction`, `extendOrganizationExpiryAction`, `superAdminReviewPurchaseAction`, `superAdminReviewTopupAction`, `superAdminUpdatePricingConfigAction`, `superAdminReviewPaymentAction`, `superAdminApproveSignupRequestAction`, `superAdminRejectSignupRequestAction`, `superAdminUpdatePaymentSettingsAction` | `getCurrentSuperAdmin()` | ✅ | — |

---

## 7. Core Features & Implementation Status

| Feature | Status | Implementing Files & Details |
|---|---|---|
| Signup + approval gate | **DONE** | `src/app/signup/`, `src/app/pending/`, `src/app/auth/actions.ts`, `src/lib/signup-flow.ts`, `src/lib/access-gate.ts`, `src/proxy.ts` (`014`/`015` migrations; idempotent pending org + purchase, superadmin exempt) |
| `pricing_config` + packages + purchases + top-ups | **DONE** | `src/lib/pricing.ts` (`computePrice`), `src/lib/pricing-server.ts`, `src/lib/plan-enforcement.ts`, `src/app/api/dashboard/billing/{purchases,topups}/route.ts`, `013_pricing_and_purchases.sql` |
| Super Admin console | **DONE** | `src/app/superadmin/**`, `src/lib/superadmin.ts`, `src/lib/superadmin-data.ts`, `src/app/superadmin/actions.ts` (gated strictly by `super_admins` table; no impersonation) |
| Events + Document Types | **DONE** | `src/app/dashboard/EventsListClient.tsx`, `src/app/dashboard/events/[eventId]/EventWorkspaceClient.tsx`, `src/lib/document-labels.ts`, `019_document_types.sql` (`certificate`, `entry_pass`, `ticket`, `custom` + per-event label overrides) |
| Templates + multi-field layer editor | **DONE** | `src/app/dashboard/events/[eventId]/TemplateTabClient.tsx`, `NamePlacementEditor.tsx`, `src/lib/certificates/fields.ts`, `020_template_fields.sql`. **Layer types**: `name`, `identifier`, `serial`, `qr`, `custom` (add/delete custom text). Sticky top bar, unsaved indicator, layers, snap guides, arrow nudge, mobile bottom sheet, overflow/QR-overlap warnings |
| Certificate PDF generator | **DONE** | `src/lib/certificates/{generator,cache,qr,serial,fields,storage}.ts`, `src/lib/fonts.ts` (subsetted TTF fonts, Urdu/Arabic fallback via Amiri, auto-shrink, PDF metadata from `document-labels.ts`, < 300 KB) |
| CSV/XLSX import & column mapping | **DONE** | `src/lib/tabular-import.ts`, `src/app/api/dashboard/events/[eventId]/import/{parse,preview,confirm,sample-csv}/route.ts`, `src/app/dashboard/events/[eventId]/ImportWizardModal.tsx`. **Column roles**: `identifierCol`, `fullNameCol`, `emailCol`, `noteCol`, `certTypesCol`, `perTypeCols` (boolean per type), `defaultTypeIds`. Up to 5,000 rows, transactional RPC, downloadable error CSV |
| Serial number assignment | **DONE** | `src/lib/certificates/serial.ts`, `017_serial_and_cert_type_qr.sql` (`CERT-XXXX-XXXX`, 31-char unambiguous alphabet, unique index, backfilled, stamped beside QR) |
| Verify codes + QR | **DONE** | `src/lib/certificates/qr.ts`, `src/lib/public-verify.ts`, `src/app/verify/[code]/page.tsx`, `src/app/api/public/verify/[code]/route.ts` (≥16-char verify codes, min 2 cm / 57 pt QR, `VALID` / `REVOKED` / `NOT FOUND`) |
| Public download flow | **DONE** | `src/app/e/[slug]/page.tsx`, `PublicEventPortalClient.tsx`, `src/app/api/public/e/[slug]/{lookup,preview,download}/route.ts`, `009_atomic_certificate_download.sql` (atomic SQL limit, revoked block, retention expiry) |
| Downloads tab | **DONE** | `src/app/dashboard/events/[eventId]/DownloadsTabClient.tsx`, `src/lib/downloads-analytics.ts`, `src/app/api/dashboard/events/[eventId]/downloads/**` (KPIs, Recharts daily chart, filters, CSV/XLSX export, pending emails copy, download history, issue notes) |
| Roster / participants | **DONE** | `src/app/dashboard/events/[eventId]/AttendeesTabClient.tsx`, `attendee-actions.ts`, `src/app/api/dashboard/events/[eventId]/attendees/route.ts` (paginated 50/page, search, sort, bulk assign/delete, reset download) |
| Entry passes & bulk download | **PARTIAL** | **Entry passes DONE** (`document_type = 'entry_pass'`, unlimited default downloads, `"Download your pass"`, PDF + high-DPI PNG export in `PublicEventPortalClient.tsx`). **Bulk ZIP download MISSING** (`certificates.bulk_download` permission exists in `permissions.ts`, but no bulk-download ZIP route or UI button is implemented yet) |
| Scanner / check-in & Verifications tab | **DONE** | `src/app/dashboard/events/[eventId]/scan/**`, `src/app/api/dashboard/events/[eventId]/scan/route.ts`, `VerificationsTabClient.tsx`, `verification-actions.ts`, `src/lib/scanner.ts`, `src/lib/verifications-analytics.ts`, `018_scanner_and_checkin.sql` (camera + manual fallback, Verify/Check-in modes, debounce/beep/vibrate, undo check-in, revoke/restore, CSV/XLSX export) |
| Staff management UI | **DONE** | `src/app/dashboard/settings/staff/**`, `src/app/staff/**`, `src/app/o/[orgSlug]/login/page.tsx`, `src/lib/permissions.ts`, `src/lib/staff-crypto.ts`, `016_staff_roles.sql` |
| Billing & payments (manual + gateway stub) | **DONE** | `src/app/dashboard/billing/**`, `src/lib/payments/{index,manual-provider,safepay-provider}.ts`, `src/app/api/webhooks/safepay/route.ts` (Safepay stub off by default via `PAYMENT_GATEWAY_ENABLED=false`) |
| Marketing, sample demo & help pages | **DONE** | `/`, `/pricing`, `/help` (7 guides), `/contact`, `/privacy`, `/terms`, `/e/sample-event`, `sitemap.ts`, `robots.ts`, `opengraph-image.tsx` |
| Self-service data deletion | **DONE** | `src/lib/data-deletion.ts`, `deleteEventDataAction`, `deleteOrganizationAction` (typed slug/name confirmation removing attendees, storage files, and logs) |

---

## 8. Data Flow Summaries

- **Signup → approval → first event**: User picks a package on `/` or `/pricing` (stored via `/api/public/select-plan` HMAC cookie or query params) → submits `/signup` (`signupAction`) → server recomputes price via `computePrice()`, calls `signup_pending_organization` RPC creating Auth user + `pending` org + `owner` member + `pending` purchase → proxy redirects user to `/pending` → Super Admin approves in `/superadmin/requests` (`activate_purchase_and_organization` sets org & purchase `active`, `starts_at`/`expires_at`) → user logs into `/dashboard` and creates an event via `create_event_consuming_slot` (locks soonest-expiring purchase, consumes 1 slot, copies `max_certificates`).
- **Import → mapping → serials**: Admin uploads `.csv`/`.xlsx` to `/api/dashboard/events/[eventId]/import/parse` (detects BOM/delimiter, returns headers + 10 sample rows) → maps columns (`identifierCol`, `fullNameCol`, `emailCol`, `noteCol`, `certTypesCol`, `perTypeCols`) → `/import/preview` validates all rows, checks duplicates and `events.max_certificates`, returns downloadable error CSV → `/import/confirm` runs `bulk_import_event_attendees` RPC in batches, inserting `attendees` and `attendee_certificates` whose column defaults auto-assign unique `serial_number` (`CERT-XXXX-XXXX`) and 16-char `verify_code`.
- **Template → layers → certificate PDF**: Admin uploads PDF/PNG/JPG to private `templates` bucket (`/templates/upload`, validated & dimensions extracted) → positions draggable `fields` (`name`, `identifier`, `serial`, `qr`, `custom`) in `NamePlacementEditor` → saves `fields` JSONB + synced legacy columns via `saveNamePlacementAction` → `generateCertificateDetailed()` loads cached normalized template, resolves `fields`, embeds subsetted TTF fonts (Amiri fallback for Urdu/Arabic), computes auto-shrink placement, draws each enabled field, stamps vector QR + serial, and embeds document-type-aware PDF metadata.
- **Student lookup → download**: Attendee visits `/e/[slug]` → submits identifier (+ full name if `require_name_match`) to `/api/public/e/[slug]/lookup` (rate-limited; case/space-insensitive match; generic error on miss) → receives short-lived HMAC-signed lookup token + certificate cards → cards render live preview thumbnails via `/preview` + `pdfjs-dist` → clicking Download posts to `/download`, which checks `revoked_at`, loads template bytes, atomically claims a slot via `claim_certificate_download`, logs IP hash to `download_log`, and streams the personalized PDF.
- **Entry pass generation**: Event created with `document_type = 'entry_pass'` automatically sets `download_limit = null` (unlimited) and switches all copy via `getDocumentLabels('entry_pass')` (e.g., `"Download your pass"`). On `/e/[slug]`, clicking **Download your pass** downloads the PDF, while **Download Entry Pass PNG** calls the same `/download` endpoint (preserving revocation & logging), renders page 1 onto a 1600px offscreen `<canvas>` via `pdfjs-dist`, and downloads a `.png` file.
- **Scan → check-in**: Staff/scanner opens `/dashboard/events/[eventId]/scan` (permission `scan.verify` + `event_ids` check) → camera (`BarcodeDetector`) or manual serial input posts `{ code, mode }` to `/api/dashboard/events/[eventId]/scan` (rate-limited) → server parses URL/verify_code/serial, looks up single record, enforces org/event/revoked/duplicate rules, sets `checked_in_at`/`checked_in_by` on first valid `check_in` scan, inserts `scan_log`, and returns only that single person's card + status banner (`VALID` / `ALREADY_SCANNED` / `REVOKED` / `WRONG_EVENT` / `NOT_FOUND`).

---

## 9. Environment Variables & Feature Flags

> Names only — no secret values.

| Variable Name | Req/Opt | Scope | Default | Where Read |
|---|---|---|---|---|
| `SUPABASE_URL` | Required | Server-only | — | `src/lib/supabase.ts`, `src/lib/supabase/server.ts`, `src/proxy.ts` |
| `SUPABASE_SERVICE_ROLE_KEY` | Required | Server-only | — | `src/lib/supabase.ts`, `src/lib/public-event.ts`, `src/proxy.ts`, `scripts/check-client-bundle-secrets.mjs` |
| `NEXT_PUBLIC_SUPABASE_URL` | Required | Public | — | `src/lib/supabase/{client,server}.ts`, `src/proxy.ts` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Required | Public | — | `src/lib/supabase/{client,server}.ts`, `src/proxy.ts` |
| `COOKIE_SIGNING_SECRET` | Required | Server-only | Fail-closed (throws/no cookie) | `src/lib/plan-selection-cookie.ts`, `scripts/check-client-bundle-secrets.mjs` |
| `CRON_SECRET` | Required (prod) | Server-only | — | `src/app/api/cron/check-expiring-plans/route.ts` |
| `NEXT_PUBLIC_APP_URL` | Recommended | Public | `http://localhost:3000` / origin | `src/app/layout.tsx`, `robots.ts`, `sitemap.ts`, `auth/actions.ts`, `staff/actions.ts`, download/preview routes |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | Prod recommended | Server-only | In-memory fallback (logs prod warning) | `src/lib/rate-limit.ts` |
| `KV_REST_API_URL` / `_TOKEN` | Prod recommended | Server-only | Alternative to Upstash Redis | `src/lib/rate-limit.ts` |
| `RESEND_API_KEY`, `EMAIL_FROM`, `SUPER_ADMIN_EMAIL` | Optional | Server-only | Unused when `EMAILS_ENABLED=false` | `src/lib/notifications.ts` |
| `SAFEPAY_API_KEY`, `SAFEPAY_SECRET_KEY`, `SAFEPAY_WEBHOOK_SECRET`, `SAFEPAY_BASE_URL` | Optional | Server-only | Unused when `PAYMENT_GATEWAY_ENABLED=false` | `src/lib/payments/safepay-provider.ts` |
| `NEXT_PUBLIC_ANALYTICS_SRC`, `NEXT_PUBLIC_ANALYTICS_DOMAIN` | Optional | Public | Plausible URL / `null` | `src/lib/feature-flags.ts`, `next.config.ts` |
| `NEXT_PUBLIC_SUPPORT_WHATSAPP`, `NEXT_PUBLIC_SUPPORT_EMAIL` | Optional | Public | `+92 300 1234567` / fallback | `src/lib/feature-flags.ts`, `src/app/contact/page.tsx` |
| `SEMINAR_TITLE`, `SEMINAR_SUBTITLE`, `FOOTER_HELP_TEXT`, `FOOTER_CREDIT_TEXT` | Legacy unused | Server-only | Hard-coded defaults | `src/lib/config.ts` (legacy leftover) |

### Feature Flags (`src/lib/feature-flags.ts`)

| Flag | Default | Effect When Enabled |
|---|---|---|
| `REQUIRE_PAYMENT_PROOF` | `false` | Enables screenshot upload, transaction ID, and `/superadmin/payment-settings` bank/JazzCash/Easypaisa details |
| `EMAILS_ENABLED` | `false` | Sends non-blocking Resend emails on new signup request, approval, rejection, and attendee issuance |
| `PAYMENT_GATEWAY_ENABLED` | `false` | Enables `SafepayProvider` checkout & `/api/webhooks/safepay` (returns `503` while `false`) |
| `ANALYTICS_ENABLED` / `NEXT_PUBLIC_ANALYTICS_ENABLED` | `false` | Injects cookie-free analytics script & allows its origin in CSP |

---

## 10. Config & Security Controls

- **HTTP security headers (`next.config.ts`, applied to `/(.*)`)**:
  - `Content-Security-Policy`: `default-src 'self'`; `script-src 'self' 'unsafe-inline'` (+ `'unsafe-eval'` in dev, optional analytics origin); `style-src 'self' 'unsafe-inline'`; `img-src 'self' blob: data:`; `font-src 'self' data:`; `worker-src 'self' blob:`; `connect-src 'self' https://*.supabase.co`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`; `frame-ancestors 'none'`; `upgrade-insecure-requests` (prod).
  - `Strict-Transport-Security`: `max-age=63072000; includeSubDomains; preload`
  - `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`, `poweredByHeader: false`.
  - `Permissions-Policy`: `camera=(self), microphone=(), geolocation=(), browsing-topics=()` *(enables camera exclusively for same-origin scanner)*.
- **Proxy (`src/proxy.ts`)**:
  - **Matcher**: `/pending`, `/scan`, `/scan/:path*`, `/staff/change-password`, `/dashboard`, `/dashboard/:path*`, `/superadmin`, `/superadmin/:path*`, `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/admin`, `/admin/:path*`, `/api/admin`, `/api/admin/:path*`, `/api/dashboard/:path*`, `/api/superadmin/:path*`.
  - **Enforces**: CSRF same-origin check on cookie-authenticated API mutations; Supabase session cookie refresh; `get_my_access_gate_status()` RPC check; redirects `pending`/`rejected`/`suspended` users to `/pending` (403 on `/api/dashboard/*`); redirects disabled members to `/login`; forces `must_change_password` users to `/staff/change-password`; confines `scanner` role to `/scan` and `/dashboard/events/[id]/scan`; exempts `super_admins`.
- **Rate limits (`src/lib/rate-limit.ts`, Upstash Redis / Vercel KV sliding window)**:
  - Signup: `8/min` IP | Login: `10/min` IP, `6/min` email | Forgot password: `5/min` IP, `3/min` email | Reset password: `6/min` IP
  - Staff login: `20/15min` IP, `10/15min` org+username (+ DB lockout after 5 fails) | Staff invite: `15/15min` IP
  - Public lookup: `12/min` IP, `6/min` slug+id | Public preview: `24/min` IP, `16/min` slug+id | Public download: `10/min` IP, `6/min` slug+id
  - Public `/verify/[code]` page: `25/min` IP | `/api/public/verify/[code]`: `20/min` IP
  - Scanner `/api/dashboard/events/[eventId]/scan`: `120/min` IP, `60/min` user+event
- **Signing secrets**:
  - `COOKIE_SIGNING_SECRET`: HMAC-SHA256 for plan-selection cookie (`src/lib/plan-selection-cookie.ts`, fail-closed).
  - `SUPABASE_SERVICE_ROLE_KEY`: HMAC-SHA256 for public lookup tokens and IP hashing (`src/lib/public-event.ts`).
  - `CRON_SECRET`: Bearer token for `/api/cron/check-expiring-plans`.
  - `SAFEPAY_WEBHOOK_SECRET`: Timing-safe HMAC-SHA256 webhook verification (`src/lib/payments/safepay-provider.ts`).
- **Cron (`vercel.json`)**: `0 2 * * *` → `/api/cron/check-expiring-plans`.

---

## 11. Scripts & Tests

- **npm scripts (`package.json`)**:
  - `dev`: `next dev` | `build`: `next build` | `start`: `next start`
  - `lint`: `eslint` | `typecheck`: `tsc --noEmit`
  - `check:secrets`: `node scripts/check-client-bundle-secrets.mjs` (scans `.next/static` for leaked service-role / signing secrets)
  - `test`: `tsx --test ...` across all 15 unit test files.
- **Unit test files (15 files, 72 tests total)**:
  1. `src/lib/certificates/__tests__/generator.test.ts` — PDF rendering, auto-shrink, diacritics, QR stamping, 2 cm min QR, serial/verify code format, <300 KB
  2. `src/lib/__tests__/tabular-import.test.ts` — messy 1,000-row CSV, BOM/delimiter, XLSX parsing, quota blocking
  3. `src/lib/__tests__/public-event.test.ts` — lookup normalization, safe filenames, HMAC lookup tokens
  4. `src/lib/__tests__/downloads-analytics.test.ts` — KPIs, filtering, 14-day chart series, CSV/XLSX round-trip
  5. `src/lib/__tests__/plan-enforcement.test.ts` — package enforcement, expiry, suspension, slot exhaustion
  6. `src/lib/__tests__/superadmin.test.ts` — monthly revenue series, org filtering, expiry extension
  7. `src/lib/__tests__/security-pass.test.ts` — CSRF, 413 body limit, Zod validation, error sanitization, Storage TTL, fail-closed cookie secret
  8. `src/lib/__tests__/pricing-and-purchases.test.ts` — `computePrice()` cases, stacking, concurrency, top-ups
  9. `src/lib/__tests__/approval-and-gateway.test.ts` — feature flags, proxy access gate, idempotent signup, Safepay webhook replay/signature/amount checks
  10. `src/lib/__tests__/marketing-and-deletion.test.ts` — plan selection cookie, sample event, help guides, SEO, data deletion
  11. `src/lib/__tests__/staff-roles.test.ts` — 14 permissions, 5 roles, scanner event scoping, delegation rules, disabled lockout
  12. `src/lib/__tests__/scanner-and-checkin.test.ts` — QR/serial extraction, Verify/Check-in state machine, scanner route isolation
  13. `src/lib/__tests__/verifications-and-revoke.test.ts` — check-in counters, per-scanner summary, CSV/XLSX export, `certificates.revoke` & `scan.view_log` RBAC
  14. `src/lib/__tests__/document-types.test.ts` — 4 document types, entry pass defaults, overrides, PDF metadata, email subjects
  15. `src/lib/__tests__/template-fields.test.ts` — multi-field preview-vs-PDF coordinate parity, legacy migration, center snap, overflow/QR overlap warnings, Urdu/Arabic auto-shrink
- **SQL test suites (`supabase/tests/`)**:
  - `001_core_isolation.sql` — baseline tenant isolation for migration 001
  - `isolation.sql` — comprehensive RLS isolation across all tables & all 5 staff roles (viewer/editor/scanner/admin/owner), last-owner trigger, `scan_log` isolation
  - `cross_org_every_resource.sql` — attempts cross-org read/write on every resource type across roles
- **E2E tests**: None (no Playwright/Cypress suite yet).

---

## 12. Known Gaps, Discrepancies & Verification Status

### 12.1 TODO / FIXME Comments in Code
1. `src/lib/payments/safepay-provider.ts:129` — `TODO(safepay-live)`: replace stub checkout endpoint path/payload with Safepay's live API.
2. `src/lib/payments/safepay-provider.ts:171` — `TODO(safepay-live)`: use Safepay's official hosted checkout host.
3. `src/lib/config.ts:2,4,25` — `TODO(saas)`: legacy single-event `SEMINAR_TITLE` / `SEMINAR_SUBTITLE` / local template leftovers.

### 12.2 README vs Code Discrepancies
- `README.md` says "Status: early SaaS conversion… Port data-access code to the new tables" unchecked in Phase 1 — **outdated**: all data-access code is fully ported to multi-tenant tables.
- `README.md` lists `001 through 015` in Local Setup and `001`–`002` in Infrastructure Setup — **outdated**: there are now **20 migrations (`001` through `020`)** covering staff roles, serials/QR, scanner/check-in, document types, and multi-field templates.
- `README.md` lists `src/lib/certificate.ts` and `src/lib/session.ts` in Project Layout — **outdated**: both files were deleted; PDF rendering lives in `src/lib/certificates/generator.ts` and sessions use `@supabase/ssr`.
- `README.md` says `src/proxy.ts` "protects `/admin` and `/api/admin`" — **incomplete**: it now enforces CSRF, auth refresh, org approval gate, mandatory password change, and scanner role confinement across 18 route patterns.
- `README.md` Phase 2 mentions "Free plan created in one transaction" — **removed** in migration 013 (Free plan removed; every org requires an approved purchase).
- `README.md` flags `public/fonts/TimesNewRoman-Bold.ttf` & `Georgia-Bold.ttf` as Microsoft fonts to replace with OFL equivalents (e.g. Tinos/Gelasio) before public launch — **still true**.

### 12.3 Dead / Legacy Code & Missing Features
- **Dead / legacy leftovers**: `src/lib/config.ts`, `src/lib/admin-auth.ts`, `src/app/CertificateForm.tsx`, `src/app/admin/page.tsx`, `src/app/dashboard/legacy/page.tsx`, `schema.sql`, `migration-add-source-note.sql`, and legacy `payment_requests` table/actions (superseded by `purchases` + `certificate_topups`, kept for backward compatibility).
- **Missing feature**: Bulk ZIP download of certificates (`certificates.bulk_download` permission is defined, no route/UI yet).
- **Migration-vs-code note**: `src/lib/public-event.ts` still derives its lookup-token/IP HMAC key from `SUPABASE_SERVICE_ROLE_KEY` rather than `COOKIE_SIGNING_SECRET` (unlike `plan-selection-cookie.ts`, which was migrated to `COOKIE_SIGNING_SECRET`). Also `018_scanner_and_checkin.sql` added `revoked_at`, while `claim_certificate_download` RPC in `013` doesn't itself check `revoked_at` (revocation is enforced in the TypeScript `/download` route right before calling the RPC).

### 12.4 Live Verification Results (2026-12-15)

| Check | Command | Result |
|---|---|---|
| Lint | `npm run lint` | **PASS** — 0 errors, 0 warnings |
| Typecheck | `npm run typecheck` (`tsc --noEmit`) | **PASS** — 0 errors |
| Unit Tests | `npm test` | **PASS** — **72 / 72 passed** (15 files, 23 suites, 0 failed) |
| Production Build | `npm run build` | **FAIL (env-specific)** — Next.js 16.4.6 Turbopack internal panic spawning PostCSS worker on local Windows + Node `v25.4.0` (`globals.css`: *node process exited before we could connect*); `package.json` pins Node `>=22.12.0 <23` for Linux/Vercel builds |

---

## 13. "If I Were Onboarding" — First 10 Files to Read (In Order)

1. `package.json` & `next.config.ts` — versions, scripts, Node 22 engine pin, CSP/security headers, and Vercel file tracing.
2. `src/proxy.ts` & `src/lib/access-gate.ts` — request lifecycle, CSRF check, approval gate, and scanner role routing.
3. `src/lib/permissions.ts` — all 5 roles, 14 canonical permissions, delegation rules, and event scoping.
4. `src/lib/auth.ts` — `getCurrentUser()`, `getCurrentOrg()`, `requirePermission()` used by every protected route/action.
5. `supabase/migrations/001_core.sql`, `013_pricing_and_purchases.sql`, `016_staff_roles.sql`, `018_scanner_and_checkin.sql`, `020_template_fields.sql` — the evolved multi-tenant data model and RLS helpers.
6. `src/lib/pricing.ts` & `src/lib/plan-enforcement.ts` — pure `computePrice()` formula, package slots, and `assertWithinPlan()`.
7. `src/lib/document-labels.ts` — central wording & behavior registry for `certificate`, `entry_pass`, `ticket`, and `custom`.
8. `src/lib/certificates/fields.ts` & `src/lib/certificates/generator.ts` — shared multi-field geometry, QR/serial stamping, Urdu/Arabic font fallback, and PDF rendering.
9. `src/app/dashboard/events/[eventId]/NamePlacementEditor.tsx` & `EventWorkspaceClient.tsx` — the core organizer workspace and visual template editor.
10. `src/app/e/[slug]/PublicEventPortalClient.tsx` & `src/app/api/public/e/[slug]/download/route.ts` — attendee lookup, atomic download enforcement, and PNG pass export.
