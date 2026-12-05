-- =====================================================================
-- Trick2 · Offerte frei gestalten: Seiten mit Abschnitten (Titel, Text, Bilder, Preise)
-- Nach 0001–0011 im SQL Editor ausführen. Darf mehrmals laufen.
--
--   invoices.layout   null = wie bisher (eine Seite mit den Positionen), sonst
--     {"pages":[{"id":"…","sections":[
--        {"id":"…","kind":"text","title":"…","text":"…","images":[{"path":"<firma>/shared/…","w":1600,"h":1200}],"cols":2},
--        {"id":"…","kind":"total"}]}]}
--   «total» ist der Block «Positionen und Total» (genau einmal, frei verschiebbar).
--   Die Preise eines Abschnitts stehen als Positionen in invoices.lines mit "sec": <Abschnitt-id>,
--   damit Total, MWST, Liste, Export und Provision ohne Sonderfall stimmen.
--   Die Bilder liegen im Speicher «files» unter <firma>/shared/ (lesbar für die Firma wie Logo und Plan-Fotos).
--
-- Prüfung (wie in der App): nur Offerten, 1–20 Seiten, höchstens 60 Abschnitte, 12 Bilder pro Abschnitt und
-- 60 pro Offerte, Titel bis 200 und Text bis 5000 Zeichen, Bilder nur aus dem eigenen Firmenordner.
-- =====================================================================
alter table public.invoices add column if not exists layout jsonb;

create or replace function public.invoice_layout_guard() returns trigger
language plpgsql set search_path = public as $$
declare
  pg jsonb; s jsonb; im jsonb; p text; ids text[] := '{}';
  n_pages int; n_sec int := 0; n_tot int := 0; n_img int := 0;
begin
  if new.layout is null or jsonb_typeof(new.layout) = 'null' then new.layout := null; return new; end if;
  -- Unverändert (z. B. nur Status oder Zahlung): nicht nochmals prüfen
  if tg_op = 'UPDATE' and new.layout is not distinct from old.layout and new.kind = old.kind and new.company_id = old.company_id then return new; end if;
  if new.kind <> 'offerte' then raise exception 'Nur Offerten lassen sich frei gestalten.'; end if;
  if jsonb_typeof(new.layout) <> 'object' or jsonb_typeof(new.layout->'pages') is distinct from 'array' then raise exception 'Ungültige Gestaltung der Offerte.'; end if;
  if octet_length(new.layout::text) > 400000 then raise exception 'Die Gestaltung der Offerte ist zu umfangreich.'; end if;
  n_pages := jsonb_array_length(new.layout->'pages');
  if n_pages < 1 or n_pages > 20 then raise exception 'Eine Offerte hat 1 bis 20 Seiten.'; end if;
  for pg in select value from jsonb_array_elements(new.layout->'pages') loop
    if jsonb_typeof(pg) <> 'object' or jsonb_typeof(pg->'sections') is distinct from 'array' then raise exception 'Ungültige Seite in der Offerte.'; end if;
    for s in select value from jsonb_array_elements(pg->'sections') loop
      if jsonb_typeof(s) <> 'object' or coalesce(s->>'kind', '') not in ('text', 'total')
        or coalesce(s->>'id', '') !~ '^[A-Za-z0-9_-]{1,40}$' or (s->>'id') = any(ids) then
        raise exception 'Ungültiger Abschnitt in der Offerte.';
      end if;
      ids := ids || (s->>'id');
      if s->>'kind' = 'total' then n_tot := n_tot + 1; continue; end if;
      n_sec := n_sec + 1;
      if s ? 'title' and (jsonb_typeof(s->'title') <> 'string' or length(s->>'title') > 200) then
        raise exception 'Der Titel eines Abschnitts ist zu lang (höchstens 200 Zeichen).';
      end if;
      if s ? 'text' and (jsonb_typeof(s->'text') <> 'string' or length(s->>'text') > 5000) then
        raise exception 'Der Text eines Abschnitts ist zu lang (höchstens 5000 Zeichen).';
      end if;
      if s ? 'cols' and (jsonb_typeof(s->'cols') <> 'number' or (s->>'cols') not in ('1', '2', '3')) then
        raise exception 'Ungültige Anordnung der Bilder.';
      end if;
      if s ? 'images' then
        if jsonb_typeof(s->'images') <> 'array' then raise exception 'Ungültige Bilder in der Offerte.'; end if;
        if jsonb_array_length(s->'images') > 12 then raise exception 'Höchstens 12 Bilder pro Abschnitt.'; end if;
        for im in select value from jsonb_array_elements(s->'images') loop
          p := case when jsonb_typeof(im) = 'object' then im->>'path' end;
          if p is null or length(p) > 300 or p not like new.company_id::text || '/shared/%' or p like '%..%'
            or (case when jsonb_typeof(im->'w') = 'number' and jsonb_typeof(im->'h') = 'number'
                     then (im->>'w')::numeric <= 0 or (im->>'h')::numeric <= 0 or (im->>'w')::numeric > 20000 or (im->>'h')::numeric > 20000
                     else true end) then
            raise exception 'Ungültiges Bild in der Offerte.';
          end if;
          n_img := n_img + 1;
        end loop;
      end if;
    end loop;
  end loop;
  if n_tot <> 1 then raise exception 'Der Block «Positionen und Total» fehlt oder ist doppelt.'; end if;
  if n_sec > 60 then raise exception 'Höchstens 60 Abschnitte pro Offerte.'; end if;
  if n_img > 60 then raise exception 'Höchstens 60 Bilder pro Offerte.'; end if;
  return new;
end $$;

drop trigger if exists invoice_layout_guard on public.invoices;
create trigger invoice_layout_guard before insert or update on public.invoices
  for each row execute function public.invoice_layout_guard();

notify pgrst, 'reload schema';
