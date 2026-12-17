-- Business Telecom, migration 4 of 4: provider promotions + campaign links.
-- STATUS: APPLIED to the production Business Finance project on 2026-12-17 (admin-approved).
-- ADDITIVE ONLY: two new telecom_ tables with RLS. No existing table, column,
-- policy or function is altered, and nothing is deleted.
--
-- telecom_promotions: admin-editable provider promotions (e.g. the Rogers
--   CA$600 bill credit). Promotions are informational on quotes and never
--   change prices. Admins edit; any telecom user (admin or enabled agent) reads.
-- telecom_campaign_links: marks which existing Lead Gen campaigns are Bell or
--   Rogers campaigns, so telecom leads can show "Prepare & Send Quote".
--   campaign_id deliberately has no foreign key so no existing table is touched.

create table if not exists public.telecom_promotions (
  id text primary key,
  provider text not null check (provider in ('bell','rogers')),
  name text not null check (length(btrim(name)) > 0),
  kind text not null default 'bill_credit' check (kind = 'bill_credit'),
  amount_cents integer not null check (amount_cents > 0 and amount_cents <= 1000000),
  provinces text[] not null default '{}',
  plan_ids text[] not null default '{}',
  starts_on date,
  expires_on date,
  eligibility text not null check (length(btrim(eligibility)) > 0),
  eligibility_confirmed boolean not null default false,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  check (expires_on is null or starts_on is null or expires_on >= starts_on),
  check (provinces <@ array['ON','AB','BC','QC']::text[])
);

alter table public.telecom_promotions enable row level security;
create policy "telecom_promotions_admin_all" on public.telecom_promotions for all
  using (public.telecom_user_level(auth.uid()) = 'admin') with check (public.telecom_user_level(auth.uid()) = 'admin');
create policy "telecom_promotions_user_select" on public.telecom_promotions for select
  using (public.telecom_user_level(auth.uid()) is not null);

-- The Rogers CA$600 bill credit. Ontario only and eligibility UNCONFIRMED until
-- an admin sets the details Rogers confirms. Not offered for Bell.
insert into public.telecom_promotions (id, provider, name, amount_cents, provinces, plan_ids, eligibility, eligibility_confirmed, active)
values ('rogers-600-bill-credit', 'rogers', 'Rogers CA$600 bill credit', 60000, array['ON'], '{}',
  'Eligibility, applicable plans and the date the credit appears on the bill are set by Rogers and must be confirmed by Rogers before the customer is told they qualify.', false, true)
on conflict (id) do nothing;

create table if not exists public.telecom_campaign_links (
  campaign_id uuid primary key,
  provider text not null check (provider in ('bell','rogers')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.telecom_campaign_links enable row level security;
create policy "telecom_campaign_links_admin_all" on public.telecom_campaign_links for all
  using (public.telecom_user_level(auth.uid()) = 'admin') with check (public.telecom_user_level(auth.uid()) = 'admin');
create policy "telecom_campaign_links_user_select" on public.telecom_campaign_links for select
  using (public.telecom_user_level(auth.uid()) is not null);
