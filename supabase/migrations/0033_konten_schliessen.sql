-- =====================================================================
-- Trick2 · 0033 · Konto schliessen, Lizenz für eine neue Person
-- =====================================================================
-- Arbeitet jemand nicht mehr in der Firma, schliesst der Firmen-Admin das Konto (Schalter «Zugang aktiv»):
--   * die Person kann sich nicht mehr anmelden und sieht keine Daten mehr (das galt schon: alle Regeln
--     prüfen profiles.active, 0001);
--   * neu: ihre Anmeldungen auf allen Geräten enden sofort, die App meldet sie ab;
--   * das Konto belegt keine Lizenz mehr (wie bisher, enforce_license zählt nur aktive Konten):
--     der Admin legt mit dieser Lizenz eine neue Person an;
--   * das Konto wird nie gelöscht: Zeiten, Rapporte, Spesen, Dokumente und Protokoll bleiben erhalten.
--     Kommt die Person zurück, schaltet der Admin das Konto wieder ein (sofern eine Lizenz frei ist).
-- profiles.closed_at hält fest, seit wann das Konto geschlossen ist (nur Trigger, nicht von Hand).
-- Mehrfach ausführbar.

alter table public.profiles add column if not exists closed_at timestamptz;

-- Bereits geschlossene Konten: Datum aus dem Protokoll, sonst leer
update public.profiles p set closed_at = (
  select max(a.created_at) from public.audit_log a
   where a.company_id is not distinct from p.company_id and a.action = 'Benutzer deaktiviert: ' || p.full_name)
where not p.active and p.closed_at is null;

create or replace function public.profile_closed() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.closed_at := case when new.active then null else now() end;
  elsif new.active is distinct from old.active then
    new.closed_at := case when new.active then null else now() end;
  else
    new.closed_at := old.closed_at;
  end if;
  return new;
end $$;
drop trigger if exists profiles_closed on public.profiles;
create trigger profiles_closed before insert or update on public.profiles
  for each row execute function public.profile_closed();

-- Geschlossen: alle Anmeldungen der Person beenden (Geräte erhalten keinen neuen Zugangsschlüssel mehr).
-- Gelingt das nicht, bleibt das Schliessen trotzdem gültig: ohne aktives Konto liefern alle Regeln keine Daten.
create or replace function public.profile_signout() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.active and not new.active then
    begin
      delete from auth.sessions where user_id = new.id;
    exception when others then
      null;
    end;
  end if;
  return null;
end $$;
revoke all on function public.profile_signout() from public, anon, authenticated;
drop trigger if exists profiles_signout on public.profiles;
create trigger profiles_signout after update of active on public.profiles
  for each row execute function public.profile_signout();

-- Konten von Mitarbeitenden werden nie gelöscht, nur geschlossen: daran hängen Zeiten, Spesen, Dokumente und
-- Lohnbelege (einige davon würden beim Löschen mit entfernt). Aus der App heraus (auch als Superadmin) ist Löschen
-- darum gesperrt. Die Service-Rolle bleibt frei, etwa zum Zurückrollen eines misslungenen Anlegens.
create or replace function public.profile_keep() returns trigger
language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and old.role <> 'superadmin' then
    raise exception 'Konten werden nicht gelöscht, nur geschlossen («Zugang aktiv» ausschalten). So bleiben Zeiten, Rapporte und Dokumente erhalten.';
  end if;
  return old;
end $$;
drop trigger if exists profiles_no_delete on public.profiles;
create trigger profiles_no_delete before delete on public.profiles
  for each row execute function public.profile_keep();
