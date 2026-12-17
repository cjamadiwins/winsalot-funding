-- TELUS quotations (Alberta / British Columbia).
-- Widens ONE check constraint so a saved quotation may have mode 'telus'.
-- No data is touched, no table/column/policy is added or removed, and existing
-- rows ('bell', 'rogers', 'compare') all still satisfy the new constraint.
-- Referrals, orders, commissions and campaign links are intentionally NOT
-- widened: TELUS has no confirmed partner, so those flows stay blocked for it.
alter table public.telecom_quotes drop constraint if exists telecom_quotes_mode_check;
alter table public.telecom_quotes
  add constraint telecom_quotes_mode_check check (mode in ('bell', 'rogers', 'telus', 'compare'));
