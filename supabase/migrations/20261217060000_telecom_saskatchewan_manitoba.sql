-- Rogers Western Canada: activate Saskatchewan (SK) and Manitoba (MB).
-- Review before applying (no paid branch). Two check constraints are widened and
-- one data row is extended; no table, column, policy or function is added/removed
-- and no existing row changes unless it still has the exact original province list.
--
-- 1. telecom_quotes.province may now be SK or MB (existing rows ON/AB/BC/QC still pass).
-- 2. telecom_promotions.provinces may now contain SK or MB.
-- 3. The Rogers CA$600 bill credit row is extended from {ON,AB,BC} to {ON,AB,BC,SK,MB}
--    ONLY if an admin has not already changed it. Eligibility stays UNCONFIRMED,
--    amount/dates/plans/active flag are untouched.

alter table public.telecom_quotes drop constraint if exists telecom_quotes_province_check;
alter table public.telecom_quotes
  add constraint telecom_quotes_province_check check (province in ('ON','AB','BC','SK','MB','QC'));

alter table public.telecom_promotions drop constraint if exists telecom_promotions_provinces_check;
alter table public.telecom_promotions
  add constraint telecom_promotions_provinces_check check (provinces <@ array['ON','AB','BC','SK','MB','QC']::text[]);

update public.telecom_promotions
   set provinces = array['ON','AB','BC','SK','MB'], updated_at = now()
 where id = 'rogers-600-bill-credit'
   and provinces = array['ON','AB','BC']::text[];
