-- Business Telecom, migration 6: per-recipient order notification tracking + test orders.
-- STATUS: APPLIED to Business Finance production on 2026-12-17 with admin approval (additive only).
-- ADDITIVE ONLY: adds nullable / defaulted columns to public.telecom_orders (created by
-- migration 5). No existing CRM table, column, policy or function is touched, and no
-- existing row changes meaning (every existing order is is_test = false).
--
--   is_test            test orders are never emailed to Sarsh Solutions and never block a
--                      real order (they take no duplicate-prevention keys).
--   forwarded_at / forwarded_by / forward_email_id   (already exist) = the order email to
--                      Sarsh Solutions was SENT; forward_error = last failed attempt.
--   admin_notified_at / admin_notify_email_id / admin_notify_error  = the Winsalot
--                      administrator email, tracked separately from the customer
--                      acknowledgement (ack_*) and the Sarsh Solutions email (forward_*).

alter table public.telecom_orders
  add column if not exists is_test boolean not null default false,
  add column if not exists forward_error text,
  add column if not exists admin_notified_at timestamptz,
  add column if not exists admin_notify_email_id uuid,
  add column if not exists admin_notify_error text;

create index if not exists telecom_orders_real_status_idx on public.telecom_orders (provider, status) where not is_test;
