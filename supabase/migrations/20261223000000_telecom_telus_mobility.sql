-- TELUS Business Mobility (nationwide).
-- Widens two CHECK constraints on telecom_quotes so a saved quotation may have mode
-- 'telusmobility' and any Canadian province or territory. No data is touched and no
-- table, column or policy is added or removed; every existing row still satisfies the
-- new constraints. Referrals, orders, commissions and campaign links are intentionally
-- NOT widened (no confirmed TELUS partner), exactly as for TELUS Internet.
alter table public.telecom_quotes drop constraint if exists telecom_quotes_mode_check;
alter table public.telecom_quotes
  add constraint telecom_quotes_mode_check check (mode in ('bell', 'rogers', 'telus', 'telusmobility', 'compare'));
alter table public.telecom_quotes drop constraint if exists telecom_quotes_province_check;
alter table public.telecom_quotes
  add constraint telecom_quotes_province_check check (province in ('ON','AB','BC','SK','MB','QC','NB','NL','NS','PE','YT','NT','NU'));
