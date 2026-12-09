-- =====================================================================
-- Trick2 · Treuhand-Export
-- Nach 0001–0021 im SQL Editor ausführen. Darf mehrmals laufen.
--
--   company_settings.treuhand    Name und E-Mail der Treuhand, eigene Kontonummern für das Buchungsjournal
--                                {"name": "...", "email": "...", "accounts": {"bank": "1020", "ertrag": "3200", ...}}
--                                Gespeichert werden nur Nummern, die vom Schweizer KMU-Kontenrahmen abweichen.
-- Den Export selbst erstellt die App im Browser aus den Daten, die die Person sehen darf (Rechnungen, Zahlungen,
-- Ausgaben, Spesen, Löhne, Fahrzeugbelege). Ändern darf die Einstellungen wie alle Firmeneinstellungen nur der Admin
-- (Policy cs_write aus 0002_module.sql).
-- =====================================================================

create or replace function public.treuhand_ok(j jsonb) returns boolean
language sql immutable set search_path = public as $$
  select jsonb_typeof(j) = 'object'
    and not exists (select 1 from jsonb_object_keys(j) k where k not in ('name', 'email', 'accounts'))
    and (j->'name' is null or jsonb_typeof(j->'name') = 'null' or (jsonb_typeof(j->'name') = 'string' and length(j->>'name') <= 80))
    and (j->'email' is null or jsonb_typeof(j->'email') = 'null'
         or (jsonb_typeof(j->'email') = 'string' and length(j->>'email') <= 120 and j->>'email' ~ '^[^@\s]+@[^@\s]+\.[A-Za-z]{2,63}$'))
    and (j->'accounts' is null or jsonb_typeof(j->'accounts') = 'null'
         or (jsonb_typeof(j->'accounts') = 'object'
             and (select count(*) from jsonb_object_keys(j->'accounts')) <= 60
             and not exists (
               select 1 from jsonb_each(j->'accounts') a
               where length(a.key) > 40 or a.key !~ '^[a-z_]+$'
                  or jsonb_typeof(a.value) <> 'string' or (a.value #>> '{}') !~ '^[0-9A-Za-z.\-]{1,12}$')));
$$;
revoke all on function public.treuhand_ok(jsonb) from public, anon;
grant execute on function public.treuhand_ok(jsonb) to authenticated, service_role;

alter table public.company_settings add column if not exists treuhand jsonb not null default '{}';
alter table public.company_settings drop constraint if exists company_settings_treuhand_check;
alter table public.company_settings add constraint company_settings_treuhand_check check (public.treuhand_ok(treuhand));
