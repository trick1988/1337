-- =====================================================================
-- Trick2 · Superadmin anlegen (Softwareinhaber)
--
-- 1. Supabase → Authentication → Users → «Add user»: E-Mail und Passwort eingeben,
--    «Auto Confirm User» anhaken.
-- 2. Unten bei v_email und v_name Ihre Angaben eintragen.
-- 3. Alles in den SQL Editor kopieren → Run.
--
-- Das Skript darf mehrmals laufen. Es macht den Login zum aktiven Superadmin
-- (auch wenn er vorher deaktiviert war). Weitere Superadmins legen Sie danach
-- direkt in der App an: Alle Benutzer → «+ Superadmin».
-- Achtung: Ein Login, der schon zu einer Firma gehört, verliert dabei die Firma.
-- Verwenden Sie für den Superadmin deshalb eine eigene E-Mail-Adresse.
-- =====================================================================
do $$
declare
  v_email text := 'ihre@adresse.ch';  -- ← anpassen
  v_name  text := 'Ihr Name';         -- ← anpassen
  v_id    uuid;
begin
  select id into v_id from auth.users where lower(email) = lower(trim(v_email));
  if v_id is null then
    raise exception 'Kein Login mit der E-Mail % gefunden. Zuerst unter Authentication → Users → Add user anlegen.', v_email;
  end if;

  insert into public.profiles (id, role, company_id, full_name, email, job_title, active)
  values (v_id, 'superadmin', null, v_name, lower(trim(v_email)), 'Softwareinhaber', true)
  on conflict (id) do update
    set role = 'superadmin', company_id = null, active = true, full_name = excluded.full_name;

  -- Rechte aus einer früheren Firma entfernen (ein Superadmin braucht keine)
  delete from public.permissions where profile_id = v_id;

  insert into public.audit_log (company_id, actor_id, actor_name, action)
  values (null, v_id, v_name, 'Superadmin eingerichtet (SQL Editor): ' || v_name);

  raise notice 'Superadmin bereit: % (%)', v_name, v_email;
end $$;

-- Kontrolle: alle Superadmins
select full_name, email, active from public.profiles where role = 'superadmin' order by full_name;
