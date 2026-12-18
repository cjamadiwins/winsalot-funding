-- Rogers CA$600 bill credit: eligibility confirmed by the business owner for Rogers
-- Business Internet nationwide (ON, AB, BC, SK, MB).
-- Data only: no table, column, constraint or policy changes. The row is updated ONLY
-- while it is still unconfirmed, so an admin's later edit is never overwritten.
-- (Production was already updated with this exact statement on 2026-12-17; applying
-- this file there is a no-op that just records the migration.)

update public.telecom_promotions
   set eligibility_confirmed = true,
       eligibility = 'Rogers CA$600 bill credit eligibility confirmed for Rogers Business Internet nationwide: Ontario, Alberta, British Columbia, Saskatchewan and Manitoba. Final approval and billing remain subject to Rogers.',
       updated_at = now()
 where id = 'rogers-600-bill-credit'
   and eligibility_confirmed = false;
