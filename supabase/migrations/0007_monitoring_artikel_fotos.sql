-- =====================================================================
-- Trick2 · Monitoring: eigene Artikel pro Firma und Fotos pro Falle (mit Datum, als Verlauf)
-- Nach 0001–0006 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- plan_articles     Was sich im Plan setzen lässt (Köderboxen, Fallen, Monitore, Leuchten, …).
--                   Jede Firma startet mit den 6 bisherigen Artikeln und kann beliebig viele eigene anlegen.
--                   plan_items.article verweist auf plan_articles.key (die bisherigen Schlüssel kbk, kbm, … bleiben gültig).
-- plan_item_photos  Beliebig viele Fotos pro Falle, je mit Aufnahmedatum. Die Dateien liegen privat
--                   im Speicher «files» unter <Firma>/shared/… (Regeln aus 0002/0004).
-- Die Lage der Beschriftung (plan_items.lx/ly) gab es schon; sie darf jetzt auch ausserhalb des Plans liegen.
-- =====================================================================

-- ---------- Artikel ----------
create table if not exists public.plan_articles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  key text not null default ('a' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  name text not null,
  prefix text not null,
  color text not null default '#2563EB',
  shape text not null default 'square',
  sort int not null default 100,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint plan_articles_key unique (company_id, key),
  constraint plan_articles_prefix unique (company_id, prefix),
  constraint plan_articles_key_ok check (key ~ '^[a-z0-9_-]{1,40}$'),
  constraint plan_articles_name_ok check (length(btrim(name)) between 1 and 60),
  constraint plan_articles_prefix_ok check (prefix ~ '^[A-Z0-9]{1,5}$'),
  constraint plan_articles_color_ok check (color ~ '^#[0-9A-Fa-f]{6}$'),
  constraint plan_articles_shape_ok check (shape in ('square','circle','diamond','triangle','hexagon','star','cross'))
);
create unique index if not exists plan_articles_name_uq on public.plan_articles (company_id, lower(btrim(name)));

-- Die 6 bisherigen Artikel für eine Firma anlegen (fehlende nachtragen, bestehende nicht ändern)
create or replace function public.plan_articles_seed(c uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.plan_articles (company_id, key, name, prefix, color, shape, sort) values
    (c, 'kbk', 'Köderbox klein', 'KBK', '#2563EB', 'square', 10),
    (c, 'kbm', 'Köderbox mittel', 'KBM', '#1d4ed8', 'square', 20),
    (c, 'kbg', 'Köderbox gross', 'KBG', '#12294A', 'square', 30),
    (c, 'tunnel', 'Tunnelfalle', 'TF', '#0e7490', 'diamond', 40),
    (c, 'trexk', 'T-Rex klein', 'TRK', '#c2410c', 'circle', 50),
    (c, 'trexg', 'T-Rex gross', 'TRG', '#9a3412', 'circle', 60)
  on conflict do nothing
$$;
revoke all on function public.plan_articles_seed(uuid) from public, anon, authenticated;

select public.plan_articles_seed(id) from public.companies;

-- Neue Firmen bekommen die Artikel automatisch
create or replace function public.companies_articles() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.plan_articles_seed(new.id);
  return new;
end $$;
drop trigger if exists companies_articles on public.companies;
create trigger companies_articles after insert on public.companies for each row execute function public.companies_articles();

-- Schlüssel und Firma bleiben fest; Kürzel in Grossbuchstaben, Name ohne Leerzeichen am Rand
create or replace function public.plan_articles_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.key := old.key; new.company_id := old.company_id;
  end if;
  new.name := btrim(new.name);
  new.prefix := upper(btrim(new.prefix));
  return new;
end $$;
drop trigger if exists plan_articles_guard on public.plan_articles;
create trigger plan_articles_guard before insert or update on public.plan_articles for each row execute function public.plan_articles_guard();

-- Ein Artikel, der in Plänen steht, lässt sich nicht löschen (nur ausblenden). Beim Löschen der ganzen Firma gilt das nicht.
create or replace function public.plan_articles_keep() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from companies where id = old.company_id)
     and exists (select 1 from plan_items where company_id = old.company_id and article = old.key) then
    raise exception 'Dieser Artikel ist in Plänen eingetragen. Blenden Sie ihn stattdessen aus.';
  end if;
  return old;
end $$;
drop trigger if exists plan_articles_keep on public.plan_articles;
create trigger plan_articles_keep before delete on public.plan_articles for each row execute function public.plan_articles_keep();

alter table public.plan_articles enable row level security;
grant select, insert, update, delete on public.plan_articles to authenticated;
drop policy if exists art_read on public.plan_articles;
drop policy if exists art_write on public.plan_articles;
-- Lesen auch für die Einsatzplanung (Rapport nennt die Artikel)
create policy art_read on public.plan_articles for select to authenticated using (company_id = my_company() and (has_module('monitoring') or has_module('einsatzplanung')));
create policy art_write on public.plan_articles for all to authenticated using (company_id = my_company() and has_module('monitoring', true))
  with check (company_id = my_company() and has_module('monitoring', true));

-- ---------- Fallen im Plan: Plan und Artikel müssen zur eigenen Firma gehören ----------
create or replace function public.plan_items_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.plan_id is distinct from old.plan_id then
    if not exists (select 1 from plans where id = new.plan_id and company_id = new.company_id) then
      raise exception 'Plan nicht gefunden.';
    end if;
  end if;
  if tg_op = 'INSERT' or new.article is distinct from old.article then
    if not exists (select 1 from plan_articles where company_id = new.company_id and key = new.article) then
      raise exception 'Unbekannter Artikel.';
    end if;
  end if;
  -- Beschriftung: frei, auch ausserhalb des Plans, aber nicht beliebig weit weg
  if abs(new.lx) > 20000 or abs(new.ly) > 20000 then
    raise exception 'Die Beschriftung liegt zu weit vom Plan entfernt.';
  end if;
  return new;
end $$;
drop trigger if exists plan_items_guard on public.plan_items;
create trigger plan_items_guard before insert or update on public.plan_items for each row execute function public.plan_items_guard();

-- ---------- Fotos pro Falle ----------
create table if not exists public.plan_item_photos (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  item_id uuid not null references public.plan_items(id) on delete cascade,
  plan_id uuid references public.plans(id) on delete cascade,   -- wird aus der Falle übernommen
  file_path text not null,
  taken_on date not null default current_date,
  note text,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint plan_photos_note_ok check (note is null or length(note) <= 500),
  constraint plan_photos_date_ok check (taken_on >= date '2000-01-01')
);
create index if not exists plan_photos_item_idx on public.plan_item_photos (item_id, taken_on desc);
create index if not exists plan_photos_plan_idx on public.plan_item_photos (plan_id);

create or replace function public.plan_photos_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare it record;
begin
  if tg_op = 'UPDATE' then
    -- Nachträglich nur Datum und Bemerkung ändern
    new.item_id := old.item_id; new.plan_id := old.plan_id; new.file_path := old.file_path;
    new.company_id := old.company_id; new.created_by := old.created_by; new.created_at := old.created_at;
  else
    select plan_id, company_id into it from plan_items where id = new.item_id;
    if not found or it.company_id <> new.company_id then
      raise exception 'Falle nicht gefunden.';
    end if;
    new.plan_id := it.plan_id;
    if new.file_path not like new.company_id::text || '/shared/%' or new.file_path like '%..%' then
      raise exception 'Ungültige Datei.';
    end if;
  end if;
  if new.taken_on > current_date + 1 then
    raise exception 'Das Aufnahmedatum liegt in der Zukunft.';
  end if;
  return new;
end $$;
drop trigger if exists plan_photos_guard on public.plan_item_photos;
create trigger plan_photos_guard before insert or update on public.plan_item_photos for each row execute function public.plan_photos_guard();

alter table public.plan_item_photos enable row level security;
grant select, insert, update, delete on public.plan_item_photos to authenticated;
drop policy if exists photos_read on public.plan_item_photos;
drop policy if exists photos_write on public.plan_item_photos;
create policy photos_read on public.plan_item_photos for select to authenticated using (company_id = my_company() and has_module('monitoring'));
create policy photos_write on public.plan_item_photos for all to authenticated using (company_id = my_company() and has_module('monitoring', true))
  with check (company_id = my_company() and has_module('monitoring', true));
