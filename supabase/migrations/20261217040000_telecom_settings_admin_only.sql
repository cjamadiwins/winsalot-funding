-- Partner settings (partner emails, phone, notes, disclaimer) are admin-only.
-- Agents previously could SELECT telecom_settings at the database level. The
-- application only reads this table through the service-role client or on the
-- admin-only Settings page, so removing the agent read policy changes no
-- behaviour; it just closes the gap. telecom_settings_admin_all is unchanged.
drop policy if exists "telecom_settings_select_telecom_users" on public.telecom_settings;
