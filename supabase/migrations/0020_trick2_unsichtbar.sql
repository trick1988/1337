-- =====================================================================
-- Trick2 – 0020: Trick2 (Superadmin) ist für die Firmen unsichtbar
-- Was ein Superadmin an einer Firma ändert (Lizenzen, Status, Mitarbeitende, Rechte, Passwörter,
-- Lizenz-Anfragen …), steht weiterhin im Protokoll, sehen kann es aber nur Trick2.
-- Die Firmen sehen im Protokoll nur, was in der Firma selbst geschah, und nie den Namen eines Superadmins.
-- Nach 0019 ausführen. Das Skript darf mehrmals laufen.
-- =====================================================================

-- 1) Protokoll: Einträge eines Superadmins markieren
alter table public.audit_log add column if not exists by_owner boolean not null default false;

-- Gilt für jeden Weg ins Protokoll (Trigger, Funktionen, Edge Function mit Service-Rolle):
-- entscheidend ist, wer gehandelt hat (actor_id), nicht was der Aufrufer mitschickt.
create or replace function public.audit_mark_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.by_owner := coalesce(new.by_owner, false)
    or exists (select 1 from profiles p where p.id = coalesce(new.actor_id, auth.uid()) and p.role = 'superadmin');
  return new;
end $$;
drop trigger if exists audit_owner on public.audit_log;
create trigger audit_owner before insert on public.audit_log
  for each row execute function public.audit_mark_owner();

-- Bisherige Einträge eines Superadmins nachträglich ausblenden
update public.audit_log a set by_owner = true
 where not a.by_owner
   and exists (select 1 from public.profiles p where p.id = a.actor_id and p.role = 'superadmin');

-- Lesen: Superadmin alles, Firmen-Admin die eigene Firma ohne die Einträge von Trick2
drop policy if exists audit_read on public.audit_log;
create policy audit_read on public.audit_log for select to authenticated
  using (public.is_superadmin() or (public.is_company_admin(company_id) and not by_owner));

-- 2) Lizenz-Anfragen: die Firma sieht «Trick2», nie den Namen des Superadmins
create or replace function public.license_request_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.handled_by_name is not null and public.is_superadmin() then
    new.handled_by_name := 'Trick2';
  end if;
  return new;
end $$;
drop trigger if exists license_requests_owner on public.license_requests;
create trigger license_requests_owner before insert or update on public.license_requests
  for each row execute function public.license_request_owner();

update public.license_requests set handled_by_name = 'Trick2'
 where status in ('freigeschaltet', 'abgelehnt') and handled_by_name is distinct from 'Trick2';

revoke all on function public.audit_mark_owner() from public, anon, authenticated;
revoke all on function public.license_request_owner() from public, anon, authenticated;
