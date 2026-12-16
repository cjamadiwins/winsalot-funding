-- Business Telecom workspace - Phase 1 foundation.
-- PROPOSED, NOT APPLIED. Review and approval required before this is run on
-- any Supabase project. Purely additive: creates three new telecom_ tables and
-- one helper function; it does not alter, read from or backfill any existing
-- table, and nothing existing depends on it. The workspace stays invisible
-- until TELECOM_ENABLED=true is set.

-- ---------------------------------------------------------------------
-- telecom_access: per-person access for Lead Gen AGENTS. Lead Gen admins
-- always have telecom access via leadgen_users and need no row here.
-- Clients can never have access.
-- ---------------------------------------------------------------------
create table if not exists public.telecom_access (
  user_id uuid primary key references public.leadgen_users(id) on delete cascade,
  active boolean not null default true,
  granted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- security definer, same recursion-avoiding pattern as leadgen_user_role().
-- Returns 'admin' for an active Lead Gen admin, 'agent' for an active Lead Gen
-- agent holding an active telecom_access row, otherwise null.
create or replace function public.telecom_user_level(uid uuid)
returns text
language sql
security definer
set search_path = public
stable
as $$
  select case
    when public.leadgen_user_role(uid) = 'admin' then 'admin'
    when public.leadgen_user_role(uid) = 'agent'
      and exists (select 1 from public.telecom_access a where a.user_id = uid and a.active) then 'agent'
    else null
  end;
$$;

revoke execute on function public.telecom_user_level(uuid) from public, anon;
grant execute on function public.telecom_user_level(uuid) to authenticated;

alter table public.telecom_access enable row level security;

create policy "telecom_access_admin_all"
  on public.telecom_access for all
  using (public.telecom_user_level(auth.uid()) = 'admin')
  with check (public.telecom_user_level(auth.uid()) = 'admin');

create policy "telecom_access_select_self"
  on public.telecom_access for select
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- telecom_settings: single-row configuration (partner profile, disclaimer,
-- quote validity). Contact fields start empty on purpose - nothing is
-- assumed until an admin enters it.
-- ---------------------------------------------------------------------
create table if not exists public.telecom_settings (
  id boolean primary key default true check (id),
  campaign_owner text not null default 'Winsalot Corp.',
  partner_name text not null default 'Harsimran Singh',
  partner_email text,
  partner_phone text,
  partner_notes text,
  quote_validity_days integer check (quote_validity_days is null or quote_validity_days > 0),
  disclaimer_text text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

insert into public.telecom_settings (id) values (true) on conflict (id) do nothing;

alter table public.telecom_settings enable row level security;

create policy "telecom_settings_admin_all"
  on public.telecom_settings for all
  using (public.telecom_user_level(auth.uid()) = 'admin')
  with check (public.telecom_user_level(auth.uid()) = 'admin');

create policy "telecom_settings_select_telecom_users"
  on public.telecom_settings for select
  using (public.telecom_user_level(auth.uid()) in ('admin', 'agent'));

-- ---------------------------------------------------------------------
-- telecom_audit_log: append-only trail for pricing, quotations, approvals,
-- submissions and access changes (later phases write here too). Rows can be
-- inserted and read, never updated or deleted - enforced by trigger, not
-- only by policy.
-- ---------------------------------------------------------------------
create table if not exists public.telecom_audit_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  actor_id uuid references auth.users(id) on delete set null,
  actor_name text,
  entity_type text not null,
  entity_id text,
  action text not null,
  detail jsonb
);

create index if not exists telecom_audit_log_entity_idx on public.telecom_audit_log (entity_type, entity_id, created_at desc);
create index if not exists telecom_audit_log_created_idx on public.telecom_audit_log (created_at desc);

create or replace function public.telecom_audit_log_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'telecom_audit_log is append-only';
end;
$$;

create trigger telecom_audit_log_no_update
  before update or delete on public.telecom_audit_log
  for each row execute function public.telecom_audit_log_immutable();

alter table public.telecom_audit_log enable row level security;

create policy "telecom_audit_log_admin_select"
  on public.telecom_audit_log for select
  using (public.telecom_user_level(auth.uid()) = 'admin');

create policy "telecom_audit_log_telecom_insert"
  on public.telecom_audit_log for insert
  with check (public.telecom_user_level(auth.uid()) in ('admin', 'agent') and actor_id = auth.uid());
