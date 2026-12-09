-- =====================================================================
-- Trick2 · Abgeschaltete Module gelten für alle in der Firma, auch für den Firmen-Admin
-- Nach 0001–0024 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Eine Firma nutzt nur die Module, die der Superadmin freischaltet (0024). Schaltet er ein Modul ab, sperrt die Datenbank es
-- für den Firmen-Admin genauso wie für alle Mitarbeitenden. Die Prüfung macht has_module(): Sie verlangt das gebuchte Modul
-- bei jeder Rolle; der Admin überspringt nur die Rechte pro Person.
--
-- Die Prüfung fehlte noch an diesen Stellen (Lesen war schon gesperrt, Schreiben teilweise nicht):
--   Nachrichten        Gruppen anlegen, umbenennen, löschen; Mitglieder hinzufügen und entfernen; eigene Nachricht löschen;
--                      «gelesen bis» setzen
--   Einsatzplanung     eigene Reihenfolge der Mitarbeitenden im Plan
--   Pauschalen         lesen und pflegen nur, wenn Einsatzplanung oder Buchhaltung gebucht ist
--   Mitarbeiterbereich eigene Lohnbelege, Lohnangaben und Ferien sehen die Mitarbeitenden dort, also nur mit diesem Modul
--                      (die Lohnbuchhaltung prüft can_payroll() mit Buchhaltung wie bisher)
-- Die Daten bleiben gespeichert. Schaltet der Superadmin das Modul wieder ein, ist alles wieder da.
-- =====================================================================

-- ---------- Nachrichten ----------
drop policy if exists ch_ins on public.channels;
create policy ch_ins on public.channels for insert to authenticated with check (company_id = my_company() and has_module('nachrichten')
  and kind <> 'direkt' and is_company_admin(company_id));
drop policy if exists ch_upd on public.channels;
create policy ch_upd on public.channels for update to authenticated
  using (company_id = my_company() and has_module('nachrichten') and kind <> 'direkt' and is_company_admin(company_id))
  with check (company_id = my_company() and has_module('nachrichten'));
drop policy if exists ch_del on public.channels;
create policy ch_del on public.channels for delete to authenticated
  using (company_id = my_company() and has_module('nachrichten') and kind <> 'direkt' and is_company_admin(company_id));

drop policy if exists cm_m_ins on public.channel_members;
create policy cm_m_ins on public.channel_members for insert to authenticated with check (company_id = my_company() and has_module('nachrichten')
  and in_my_company(profile_id) and channel_kind(channel_id) <> 'direkt' and is_company_admin(company_id));
drop policy if exists cm_m_upd on public.channel_members;
create policy cm_m_upd on public.channel_members for update to authenticated
  using (profile_id = auth.uid() and company_id = my_company() and has_module('nachrichten'))
  with check (profile_id = auth.uid() and company_id = my_company() and has_module('nachrichten'));
drop policy if exists cm_m_del on public.channel_members;
create policy cm_m_del on public.channel_members for delete to authenticated using (company_id = my_company() and has_module('nachrichten')
  and channel_kind(channel_id) <> 'direkt' and is_company_admin(company_id));

drop policy if exists msg_del on public.messages;
create policy msg_del on public.messages for delete to authenticated
  using (sender_id = auth.uid() and company_id = my_company() and has_module('nachrichten'));

-- ---------- Einsatzplanung: eigene Reihenfolge im Plan ----------
drop policy if exists planner_prefs_own on public.planner_prefs;
create policy planner_prefs_own on public.planner_prefs for all to authenticated
  using (profile_id = auth.uid() and company_id = public.my_company() and public.has_module('einsatzplanung'))
  with check (profile_id = auth.uid() and company_id = public.my_company() and public.has_module('einsatzplanung'));

-- ---------- Pauschalen: Teil von Einsatzplanung und Buchhaltung ----------
drop policy if exists flat_rates_read on public.flat_rates;
create policy flat_rates_read on public.flat_rates for select to authenticated
  using (company_id = my_company() and (has_module('einsatzplanung') or has_module('buchhaltung')));
drop policy if exists flat_rates_write on public.flat_rates;
create policy flat_rates_write on public.flat_rates for all to authenticated
  using (company_id = my_company() and is_company_admin(company_id) and (has_module('einsatzplanung') or has_module('buchhaltung')))
  with check (company_id = my_company() and is_company_admin(company_id) and (has_module('einsatzplanung') or has_module('buchhaltung')));

-- ---------- Mitarbeiterbereich: eigene Lohnangaben, Ferien und freigegebene Lohnbelege ----------
drop policy if exists pay_settings_read on public.pay_settings;
create policy pay_settings_read on public.pay_settings for select to authenticated
  using (company_id = my_company() and (can_payroll() or (profile_id = auth.uid() and has_module('mitarbeiterbereich'))));
drop policy if exists leave_read on public.leave_entries;
create policy leave_read on public.leave_entries for select to authenticated
  using (company_id = my_company() and (can_payroll() or (profile_id = auth.uid() and has_module('mitarbeiterbereich'))));
drop policy if exists payslips_read on public.payslips;
create policy payslips_read on public.payslips for select to authenticated
  using (company_id = my_company() and (can_payroll() or (profile_id = auth.uid() and status = 'freigegeben' and has_module('mitarbeiterbereich'))));
