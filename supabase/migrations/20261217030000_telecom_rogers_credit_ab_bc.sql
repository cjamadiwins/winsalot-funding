-- Business Telecom, migration 7: open the Rogers CA$600 bill credit to Alberta and BC.
-- STATUS: NOT APPLIED. Review, then apply with admin approval (no paid branch).
-- DATA-ONLY, one row, idempotent: no table, column, policy or function changes.
--
-- Rogers Business Internet is now quoted in Alberta and British Columbia at the
-- Ontario pricing (code catalogue). The CA$600 credit is an admin-editable row in
-- telecom_promotions that currently lists Ontario only, so quotes for AB/BC would
-- show the Rogers plan without its credit. This extends that one row to
-- ON, AB and BC.
--
-- Safe by construction: it only touches the row that still has the ORIGINAL
-- seeded province list ({ON}). If an admin already edited the provinces (via
-- Telecom > Promotions), the row is left exactly as the admin set it. Eligibility
-- stays UNCONFIRMED (the customer wording is unchanged) and no amount, date, plan
-- or active flag changes.

update public.telecom_promotions
   set provinces = array['ON','AB','BC'], updated_at = now()
 where id = 'rogers-600-bill-credit'
   and provinces = array['ON']::text[];
