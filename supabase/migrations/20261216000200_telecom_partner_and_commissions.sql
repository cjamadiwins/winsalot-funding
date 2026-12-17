-- Business Telecom workspace - partner contact and corporate partner commissions.
-- APPLIED to the production Business Finance project on 2026-12-17 (admin-approved).
-- Requires 20261216000000_telecom_foundation.sql. Additive: new columns on the
-- telecom_settings table that migration creates, and new telecom_ tables. It
-- touches no existing CRM table, payroll table or agent-incentive table.

-- ---------------------------------------------------------------------
-- Partner contact. Per-provider recipients: Rogers is left NULL on purpose
-- until an admin confirms the same person handles Rogers referrals.
-- ---------------------------------------------------------------------
alter table public.telecom_settings
  add column if not exists partner_company text,
  add column if not exists partner_email_bell text,
  add column if not exists partner_email_rogers text;

update public.telecom_settings
set partner_company = coalesce(partner_company, 'Sarsh Solutions'),
    partner_email_bell = coalesce(partner_email_bell, 'harsimran@sarshsolutions.ca')
where id = true;

-- ---------------------------------------------------------------------
-- Corporate partner commission - ADMIN ONLY. No policy grants agents or
-- clients any access, so they read zero rows even if they query the tables
-- directly. Sales are never deleted (cancel instead) and payments are never
-- deleted or edited after the fact, keeping a clean reconciliation trail.
-- ---------------------------------------------------------------------
create table if not exists public.telecom_commission_settings (
  provider text primary key check (provider in ('bell','rogers')),
  base_cents integer not null check (base_cents > 0),
  method text not null default 'retroactive' check (method in ('retroactive','marginal')),
  tiers jsonb not null,
  confirmed_by_partner boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

-- Bell seed from Winsalot's brief, flagged UNCONFIRMED. No Rogers row exists:
-- Bell's structure is never applied to Rogers.
insert into public.telecom_commission_settings (provider, base_cents, method, tiers, confirmed_by_partner)
values ('bell', 7500, 'retroactive',
  '[{"minSales":1,"multiplierBp":10000},{"minSales":11,"multiplierBp":15000},{"minSales":21,"multiplierBp":20000}]'::jsonb, false)
on conflict (provider) do nothing;

create table if not exists public.telecom_commission_sales (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('bell','rogers')),
  referral_id uuid references public.telecom_referrals(id),
  status text not null default 'pending' check (status in ('pending','confirmed','cancelled')),
  confirmed_on date,
  cancelled_on date,
  adjustment_cents integer not null default 0,
  adjustment_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  check (status <> 'confirmed' or confirmed_on is not null),
  check (status <> 'cancelled' or cancelled_on is not null)
);
create index if not exists telecom_commission_sales_month_idx on public.telecom_commission_sales (provider, confirmed_on);

create table if not exists public.telecom_commission_payments (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('bell','rogers')),
  received_on date not null,
  for_month text not null check (for_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount_cents integer not null check (amount_cents <> 0), -- negative = chargeback
  statement_ref text,
  note text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);
create index if not exists telecom_commission_payments_month_idx on public.telecom_commission_payments (provider, for_month);

alter table public.telecom_commission_settings enable row level security;
alter table public.telecom_commission_sales enable row level security;
alter table public.telecom_commission_payments enable row level security;

create policy "telecom_commission_settings_admin_all" on public.telecom_commission_settings for all
  using (public.telecom_user_level(auth.uid()) = 'admin') with check (public.telecom_user_level(auth.uid()) = 'admin');

-- sales: admin may read, add and edit; there is deliberately no delete policy.
create policy "telecom_commission_sales_admin_select" on public.telecom_commission_sales for select
  using (public.telecom_user_level(auth.uid()) = 'admin');
create policy "telecom_commission_sales_admin_insert" on public.telecom_commission_sales for insert
  with check (public.telecom_user_level(auth.uid()) = 'admin');
create policy "telecom_commission_sales_admin_update" on public.telecom_commission_sales for update
  using (public.telecom_user_level(auth.uid()) = 'admin') with check (public.telecom_user_level(auth.uid()) = 'admin');

-- payments: append-only (correct a mistake with an offsetting entry).
create policy "telecom_commission_payments_admin_select" on public.telecom_commission_payments for select
  using (public.telecom_user_level(auth.uid()) = 'admin');
create policy "telecom_commission_payments_admin_insert" on public.telecom_commission_payments for insert
  with check (public.telecom_user_level(auth.uid()) = 'admin');
