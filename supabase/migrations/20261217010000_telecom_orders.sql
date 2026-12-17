-- Business Telecom, migration 5: customer orders (Submit Order).
-- STATUS: NOT APPLIED. Verified locally (PGlite + RLS tests) and read-only against production schema; apply only with admin approval (no paid branch).
-- ADDITIVE ONLY: new telecom_ tables with RLS. No existing table, column, policy or
-- function is altered. Requires 20261216000000_telecom_foundation.sql and
-- 20261216000100_telecom_quotes_referrals.sql first.
--
-- telecom_orders: one row per submitted order. `details` is the order form,
--   `snapshot` the selected plan, monthly price, taxes and bill credits copied from the
--   FROZEN quotation at submission. Order status and commission are independent:
--   nothing here references the commission tables.
-- telecom_order_keys: duplicate prevention (one live order per quotation+provider and per
--   provider+site+plan). Released when an order is cancelled.
-- telecom_order_events: append-only status history.

create sequence if not exists public.telecom_order_seq;

create table if not exists public.telecom_orders (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('ORD-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.telecom_order_seq')::text, 6, '0')),
  provider text not null check (provider in ('bell','rogers')),
  quote_id uuid not null references public.telecom_quotes(id),
  lead_id uuid,
  customer_email text not null,
  details jsonb not null,
  snapshot jsonb not null,
  status text not null default 'order_submitted'
    check (status in ('order_submitted','pending_contract','contract_signed','installation_scheduled','service_activated','order_cancelled')),
  submitted_by uuid not null references auth.users(id),
  submitted_at timestamptz not null default now(),
  -- customer acknowledgement email (tracked through the existing email log)
  ack_email_id uuid,
  ack_sent_at timestamptz,
  ack_error text,
  -- forwarded to the partner (Sarsh Solutions)
  forwarded_at timestamptz,
  forwarded_by uuid references auth.users(id),
  forward_email_id uuid,
  cancelled_reason text,
  updated_at timestamptz not null default now(),
  check (status <> 'order_cancelled' or cancelled_reason is not null),
  check (forwarded_at is null or forwarded_by is not null)
);
create index if not exists telecom_orders_status_idx on public.telecom_orders (status, submitted_at desc);
create index if not exists telecom_orders_submitter_idx on public.telecom_orders (submitted_by, submitted_at desc);
create index if not exists telecom_orders_quote_idx on public.telecom_orders (quote_id);
create index if not exists telecom_orders_lead_idx on public.telecom_orders (lead_id) where lead_id is not null;

create table if not exists public.telecom_order_keys (
  dedupe_key text primary key,
  order_id uuid not null references public.telecom_orders(id) on delete cascade
);

create table if not exists public.telecom_order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.telecom_orders(id) on delete cascade,
  status text not null check (status in ('order_submitted','pending_contract','contract_signed','installation_scheduled','service_activated','order_cancelled')),
  note text,
  actor_id uuid references auth.users(id),
  actor_name text,
  created_at timestamptz not null default now()
);
create index if not exists telecom_order_events_order_idx on public.telecom_order_events (order_id, created_at);

alter table public.telecom_orders enable row level security;
alter table public.telecom_order_keys enable row level security;
alter table public.telecom_order_events enable row level security;

-- Admins: everything. Agents: read and create ONLY their own orders, always as
-- 'order_submitted' and never with forwarding fields; every later status change
-- and the partner forward come from the server (service role) after an admin check.
create policy "telecom_orders_admin_all" on public.telecom_orders for all
  using (public.telecom_user_level(auth.uid()) = 'admin') with check (public.telecom_user_level(auth.uid()) = 'admin');
create policy "telecom_orders_agent_select_own" on public.telecom_orders for select
  using (public.telecom_user_level(auth.uid()) = 'agent' and submitted_by = auth.uid());
create policy "telecom_orders_agent_insert_own" on public.telecom_orders for insert
  with check (public.telecom_user_level(auth.uid()) = 'agent' and submitted_by = auth.uid()
    and status = 'order_submitted' and forwarded_at is null and forwarded_by is null);

create policy "telecom_order_keys_admin_all" on public.telecom_order_keys for all
  using (public.telecom_user_level(auth.uid()) = 'admin') with check (public.telecom_user_level(auth.uid()) = 'admin');

-- Append-only: admins may read and add events, never edit or delete them.
create policy "telecom_order_events_admin_select" on public.telecom_order_events for select
  using (public.telecom_user_level(auth.uid()) = 'admin');
create policy "telecom_order_events_admin_insert" on public.telecom_order_events for insert
  with check (public.telecom_user_level(auth.uid()) = 'admin');
create policy "telecom_order_events_agent_select_own" on public.telecom_order_events for select
  using (public.telecom_user_level(auth.uid()) = 'agent'
    and exists (select 1 from public.telecom_orders o where o.id = order_id and o.submitted_by = auth.uid()));
