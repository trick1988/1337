-- =====================================================================
-- Trick2 · Dateien nur mit dem passenden Modul und Recht
-- Nach 0001–0025 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Bisher durfte jede Person der Firma alle Dateien im gemeinsamen Ordner ({firma}/shared/…) lesen und löschen, auch ohne
-- das Modul, zu dem die Datei gehört (in der App war sie ohne Modul nicht erreichbar, über die Schnittstelle schon).
-- Jetzt gilt für Dateien dasselbe wie für die Daten:
--   Lesen     Die Datei gehört zu einem Datensatz, den die Person sieht (Kundendokument, Monitoringplan und Fotos, Fahrzeug-
--             und Maschinenausweis, Firmenlogo, persönliches Dokument, Fotos einer Anfrage, Bild einer Offerte, Tankbeleg,
--             Ausgabe, Spesenbeleg). Die Regeln dieser Tabellen prüfen Modul und Rechte (0025).
--             Dazu: Die hochladende Person sieht ihre Datei einen Tag lang (Vorschau, bevor der Datensatz gespeichert ist).
--             Eine Datei ohne Datensatz (zum Aufräumen nach dem Löschen) sieht nur, wer den Ordner sehen durfte wie bisher.
--   Löschen   Wie bisher, aber eine Datei, zu der noch ein Datensatz gehört, löscht man nur über diesen (Tankbelege und
--             Ausgaben behalten ihre eigenen Regeln aus 0009, 0015 und 0018). Ausnahme: die eigene, frisch hochgeladene Datei.
-- Hochladen bleibt wie bisher. Die Dateien selbst bleiben gespeichert.
-- =====================================================================

-- Gehört die Datei zu einem Datensatz, den die angemeldete Person sieht? Läuft mit den Rechten der Person (security invoker),
-- damit die Regeln der Tabellen gelten.
create or replace function public.file_visible(p text) returns boolean
language sql stable security invoker set search_path = public as $$
  select p is not null and (
       exists (select 1 from public.customer_documents x where x.file_path = p)
    or exists (select 1 from public.plans x where x.file_path = p)
    or exists (select 1 from public.plan_item_photos x where x.file_path = p)
    or exists (select 1 from public.vehicles x where x.doc_path = p)
    or exists (select 1 from public.machines x where x.doc_path = p)
    or exists (select 1 from public.company_settings x where x.logo_path = p)
    or exists (select 1 from public.documents x where x.file_path = p)
    or exists (select 1 from public.leads x where p = any(x.photos))
    or exists (select 1 from public.invoices x where x.layout is not null and strpos(x.layout::text, p) > 0)
    or exists (select 1 from public.vehicle_receipts x where x.file_path = p)
    or exists (select 1 from public.expenses x where x.file_path = p)
    or exists (select 1 from public.expense_claims x where x.file_path = p))
$$;
revoke all on function public.file_visible(text) from public, anon;
grant execute on function public.file_visible(text) to authenticated;

-- Gehört die Datei überhaupt zu einem Datensatz der eigenen Firma (ohne Rücksicht auf die Rechte)?
create or replace function public.file_in_use(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select p is not null and (
       exists (select 1 from customer_documents x where x.file_path = p)
    or exists (select 1 from plans x where x.file_path = p)
    or exists (select 1 from plan_item_photos x where x.file_path = p)
    or exists (select 1 from vehicles x where x.doc_path = p)
    or exists (select 1 from machines x where x.doc_path = p)
    or exists (select 1 from company_settings x where x.logo_path = p)
    or exists (select 1 from documents x where x.file_path = p)
    or exists (select 1 from leads x where p = any(x.photos))
    or exists (select 1 from invoices x where x.layout is not null and strpos(x.layout::text, p) > 0)
    or exists (select 1 from vehicle_receipts x where x.file_path = p)
    or exists (select 1 from expenses x where x.file_path = p)
    or exists (select 1 from expense_claims x where x.file_path = p))
$$;
revoke all on function public.file_in_use(text) from public, anon;
grant execute on function public.file_in_use(text) to authenticated;

-- Lesen
drop policy if exists files_read on storage.objects;
create policy files_read on storage.objects for select to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text
  and (public.file_visible(name)
    or ((owner_id = auth.uid()::text and created_at > now() - interval '1 day'
         or not public.file_in_use(name))
      and ((storage.foldername(name))[2] = 'shared'
        or ((storage.foldername(name))[2] = 'personal'
          and ((storage.foldername(name))[3] = auth.uid()::text
            or public.can_person('mitarbeiterbereich', public.try_uuid((storage.foldername(name))[3]))))))));

-- Löschen
drop policy if exists files_delete on storage.objects;
create policy files_delete on storage.objects for delete to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text
  and ((storage.foldername(name))[2] = 'shared'
    or ((storage.foldername(name))[2] = 'personal'
      and ((storage.foldername(name))[3] = auth.uid()::text
        or public.can_person('mitarbeiterbereich', public.try_uuid((storage.foldername(name))[3]), 'loeschen'))))
  and (public.is_company_admin(public.my_company())
    or not exists (select 1 from public.company_settings s where s.logo_path = storage.objects.name))
  and not public.claim_file_locked(name)
  and ((owner_id = auth.uid()::text and created_at > now() - interval '1 day') or not public.file_in_use(name)));
