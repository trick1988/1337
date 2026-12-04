-- =====================================================================
-- Trick2 · Firmenlogo für Rechnungen, Offerten und Rapporte
-- Nach 0001, 0002 und 0003 im SQL Editor ausführen. Darf mehrmals laufen.
--
-- Das Logo liegt im Speicher «files» unter <firma>/shared/… und ist damit für
-- alle Personen der Firma lesbar (sie erstellen Rapporte und Rechnungen).
-- Ändern dürfen es nur Admins: company_settings schreibt nur, wer Admin der Firma ist.
-- =====================================================================
alter table public.company_settings add column if not exists logo_path text;

-- Nur ein Pfad im eigenen Firmenordner, keine fremden Dateien
alter table public.company_settings drop constraint if exists company_settings_logo_path_check;
alter table public.company_settings add constraint company_settings_logo_path_check
  check (logo_path is null or logo_path like company_id::text || '/shared/%');

-- Die Logo-Datei selbst darf nur ein Admin löschen (andere Dateien unter shared/ wie bisher alle der Firma)
drop policy if exists files_delete on storage.objects;
create policy files_delete on storage.objects for delete to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text
  and ((storage.foldername(name))[2] = 'shared'
    or ((storage.foldername(name))[3] = auth.uid()::text or public.has_module('mitarbeiterbereich', true)))
  and (public.is_company_admin(public.my_company())
    or not exists (select 1 from public.company_settings s where s.logo_path = storage.objects.name)));
