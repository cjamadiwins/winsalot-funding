-- Business Telecom workspace - quotations and partner referrals.
-- APPLIED to the production Business Finance project on 2026-12-17 (admin-approved).
-- Requires 20261216000000_telecom_foundation.sql first. Purely additive: new telecom_
-- tables only, no change to or foreign key into any existing CRM table
-- (email / lead links are plain uuid columns, deliberately unconstrained so
-- telecom can never block or be blocked by existing tables).

create sequence if not exists public.telecom_quote_seq;
create sequence if not exists public.telecom_referral_seq;

-- ---------------------------------------------------------------------
-- telecom_quotes: one row per issued quotation. `document` is the frozen
-- quote document (prices as quoted) so a later catalogue change never alters
-- what the customer was sent.
-- ---------------------------------------------------------------------
create table if not exists public.telecom_quotes (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('WQ-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.telecom_quote_seq')::text, 6, '0')),
  province text not null check (province in ('ON','AB','BC','QC')),
  mode text not null check (mode in ('bell','rogers','compare')),
  customer_email text not null,
  document jsonb not null,
  status text not null default 'draft' check (status in ('draft','sent','delivered','opened','accepted','declined','expired')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  valid_until date,
  follow_ups_done integer not null default 0 check (follow_ups_done >= 0),
  next_follow_up_on date,
  lead_id uuid,
  email_id uuid,
  updated_at timestamptz not null default now(),
  check (status = 'draft' or sent_at is not null)
);
create index if not exists telecom_quotes_status_idx on public.telecom_quotes (status, next_follow_up_on);
create index if not exists telecom_quotes_creator_idx on public.telecom_quotes (created_by, created_at desc);
create index if not exists telecom_quotes_lead_idx on public.telecom_quotes (lead_id) where lead_id is not null;

alter table public.telecom_quotes enable row level security;
create policy "telecom_quotes_admin_all" on public.telecom_quotes for all
  using (public.telecom_user_level(auth.uid()) = 'admin') with check (public.telecom_user_level(auth.uid()) = 'admin');
create policy "telecom_quotes_agent_select_own" on public.telecom_quotes for select
  using (public.telecom_user_level(auth.uid()) = 'agent' and created_by = auth.uid());
create policy "telecom_quotes_agent_insert_own" on public.telecom_quotes for insert
  with check (public.telecom_user_level(auth.uid()) = 'agent' and created_by = auth.uid() and status = 'draft');
-- Agents may edit their own DRAFTS only; sent/delivered/opened/accepted updates
-- come from the server (service role) and the email webhook.
create policy "telecom_quotes_agent_update_own_draft" on public.telecom_quotes for update
  using (public.telecom_user_level(auth.uid()) = 'agent' and created_by = auth.uid() and status = 'draft')
  with check (public.telecom_user_level(auth.uid()) = 'agent' and created_by = auth.uid() and status = 'draft');

-- ---------------------------------------------------------------------
-- telecom_referrals: agent -> admin approval -> partner, then milestones.
-- ---------------------------------------------------------------------
create table if not exists public.telecom_referrals (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('SUB-' || lpad(nextval('public.telecom_referral_seq')::text, 4, '0')),
  provider text not null check (provider in ('bell','rogers')),
  quote_id uuid not null references public.telecom_quotes(id),
  draft jsonb not null,
  status text not null default 'draft' check (status in ('draft','pending_approval','approved','sent','rejected','partner_responded')),
  consent_recorded_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  rejection_reason text,
  sent_at timestamptz,
  sent_by uuid references auth.users(id),
  email_id uuid,
  submitted_on date,
  sale_confirmed_on date,
  installed_on date,
  commission_paid_on date,
  partner_response text,
  updated_at timestamptz not null default now(),
  -- approval needs consent, and nothing is sent unapproved
  check (status in ('draft','pending_approval','rejected') or (consent_recorded_at is not null and approved_by is not null and approved_at is not null)),
  check (status not in ('sent','partner_responded') or sent_at is not null),
  -- milestones must be recorded in order
  check (sale_confirmed_on is null or submitted_on is not null),
  check (installed_on is null or sale_confirmed_on is not null),
  check (commission_paid_on is null or installed_on is not null),
  check (sale_confirmed_on is null or sale_confirmed_on >= submitted_on),
  check (installed_on is null or installed_on >= sale_confirmed_on),
  check (commission_paid_on is null or commission_paid_on >= installed_on)
);
create index if not exists telecom_referrals_status_idx on public.telecom_referrals (status, created_at desc);
create index if not exists telecom_referrals_creator_idx on public.telecom_referrals (created_by, created_at desc);

-- Duplicate prevention: one row per (provider, phone/email/address) key.
create table if not exists public.telecom_referral_keys (
  dedupe_key text primary key,
  referral_id uuid not null references public.telecom_referrals(id) on delete cascade
);

alter table public.telecom_referrals enable row level security;
alter table public.telecom_referral_keys enable row level security;

create policy "telecom_referrals_admin_all" on public.telecom_referrals for all
  using (public.telecom_user_level(auth.uid()) = 'admin') with check (public.telecom_user_level(auth.uid()) = 'admin');
create policy "telecom_referrals_agent_select_own" on public.telecom_referrals for select
  using (public.telecom_user_level(auth.uid()) = 'agent' and created_by = auth.uid());
-- Agents can only create/submit for approval; they can never approve or send.
create policy "telecom_referrals_agent_insert_own" on public.telecom_referrals for insert
  with check (public.telecom_user_level(auth.uid()) = 'agent' and created_by = auth.uid()
    and status in ('draft','pending_approval') and approved_by is null and sent_at is null);
create policy "telecom_referrals_agent_update_own_unapproved" on public.telecom_referrals for update
  using (public.telecom_user_level(auth.uid()) = 'agent' and created_by = auth.uid() and status in ('draft','pending_approval','rejected'))
  with check (public.telecom_user_level(auth.uid()) = 'agent' and created_by = auth.uid()
    and status in ('draft','pending_approval') and approved_by is null and sent_at is null);

create policy "telecom_referral_keys_admin_all" on public.telecom_referral_keys for all
  using (public.telecom_user_level(auth.uid()) = 'admin') with check (public.telecom_user_level(auth.uid()) = 'admin');
create policy "telecom_referral_keys_agent_insert" on public.telecom_referral_keys for insert
  with check (public.telecom_user_level(auth.uid()) = 'agent'
    and exists (select 1 from public.telecom_referrals r where r.id = referral_id and r.created_by = auth.uid()));
