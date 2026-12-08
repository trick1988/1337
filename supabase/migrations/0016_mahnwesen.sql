-- =====================================================================
-- Trick2 · Mahnwesen und Zahlungseingang (camt.054)
-- Nach 0001–0015 im SQL Editor ausführen. Darf mehrmals laufen.
--
--   invoices.dunning_level / dunning_due   Mahnstufe (0 keine, 1 Zahlungserinnerung, 2 1. Mahnung, 3 2. Mahnung)
--                                          und die laufende Zahlungsfrist. Ändern sich nur über «dunnings».
--   company_settings.dun_*                 Tage bis zur Erinnerung, neue Frist, Gebühr pro Stufe
--   dunnings                               jede Erinnerung und Mahnung mit Datum, Frist und Gebühr (Verlauf)
--   payments                               Zahlungen aus der camt-Datei der Bank oder von Hand (auch Teilzahlungen).
--                                          Ist eine Rechnung samt Mahngebühren bezahlt, wird sie «bezahlt».
-- Rechte wie die Buchhaltung: sehen mit dem Modul, erfassen mit «bearbeiten».
-- =====================================================================

-- ---------- Mahnstufe am Beleg ----------
alter table public.invoices add column if not exists dunning_level smallint not null default 0;
alter table public.invoices add column if not exists dunning_due date;
alter table public.invoices drop constraint if exists inv_dunning_level;
alter table public.invoices add constraint inv_dunning_level check (dunning_level between 0 and 3);

-- Stufe und Frist setzt nur die Datenbank (aus den Mahnungen); eine Kopie oder ein neuer Beleg beginnt bei 0
create or replace function public.invoices_dunning_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('trick2.dunning', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then new.dunning_level := 0; new.dunning_due := null; return new; end if;
  new.dunning_level := old.dunning_level; new.dunning_due := old.dunning_due;
  -- Gemahnte oder (teilweise) bezahlte Rechnungen bleiben versendet: sonst passen Mahnungen und Zahlungen nicht mehr zum Beleg
  if new.status = 'entwurf' and old.status <> 'entwurf' then
    if exists (select 1 from payments where invoice_id = new.id) then
      raise exception 'Diese Rechnung hat schon Zahlungen. Bitte zuerst die Zahlungen löschen.' using errcode = '22023';
    end if;
    if exists (select 1 from dunnings where invoice_id = new.id) then
      raise exception 'Diese Rechnung wurde schon gemahnt. Bitte zuerst die Mahnungen löschen.' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists invoices_dunning_guard on public.invoices;
create trigger invoices_dunning_guard before insert or update on public.invoices
  for each row execute function public.invoices_dunning_guard();

-- ---------- Einstellungen ----------
alter table public.company_settings add column if not exists dun_days integer not null default 5;
alter table public.company_settings add column if not exists dun_terms integer not null default 10;
alter table public.company_settings add column if not exists dun_fee1 numeric(10,2) not null default 0;
alter table public.company_settings add column if not exists dun_fee2 numeric(10,2) not null default 20;
alter table public.company_settings add column if not exists dun_fee3 numeric(10,2) not null default 30;
alter table public.company_settings drop constraint if exists cs_dunning;
alter table public.company_settings add constraint cs_dunning check (
  dun_days between 0 and 90 and dun_terms between 1 and 60
  and dun_fee1 between 0 and 500 and dun_fee2 between 0 and 500 and dun_fee3 between 0 and 500);

-- ---------- Erinnerungen und Mahnungen ----------
create table if not exists public.dunnings (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.my_company() references public.companies(id) on delete cascade,
  invoice_id  uuid not null references public.invoices(id) on delete cascade,
  level       smallint not null check (level between 1 and 3),
  date        date not null default current_date,
  due_date    date not null,
  fee         numeric(10,2) not null default 0 check (fee between 0 and 500),
  sent        text not null default 'pdf' check (sent in ('pdf', 'mail')),
  created_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (invoice_id, level),
  check (due_date >= date and due_date <= date + 90)
);
create index if not exists dunnings_company on public.dunnings (company_id, date);

-- Nur offene, versendete Rechnungen der eigenen Firma; Stufen nur aufsteigend; danach Stufe und Frist am Beleg
create or replace function public.dunnings_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare inv invoices;
begin
  if tg_op = 'UPDATE' then
    -- nur «per E-Mail gesendet» lässt sich nachtragen
    new.company_id := old.company_id; new.invoice_id := old.invoice_id; new.level := old.level; new.date := old.date;
    new.due_date := old.due_date; new.fee := old.fee; new.created_by := old.created_by; new.created_at := old.created_at;
    return new;
  end if;
  select * into inv from invoices where id = new.invoice_id;
  if inv.id is null or inv.company_id is distinct from new.company_id then
    raise exception 'Rechnung nicht gefunden.' using errcode = '22023';
  end if;
  if inv.kind <> 'rechnung' or inv.status <> 'versendet' then
    raise exception 'Mahnen lassen sich nur versendete, offene Rechnungen.' using errcode = '22023';
  end if;
  if new.level <= inv.dunning_level then
    raise exception 'Diese Mahnstufe hat die Rechnung schon.' using errcode = '22023';
  end if;
  if new.date < inv.date or new.date > current_date + 1 then
    raise exception 'Bitte das Datum der Mahnung prüfen.' using errcode = '22023';
  end if;
  if auth.uid() is not null then new.created_by := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists dunnings_guard on public.dunnings;
create trigger dunnings_guard before insert or update on public.dunnings
  for each row execute function public.dunnings_guard();

-- Stufe und Frist am Beleg nachführen (auch wenn eine Mahnung gelöscht wird)
create or replace function public.dunnings_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare inv_id uuid := coalesce(new.invoice_id, old.invoice_id); last dunnings;
begin
  select * into last from dunnings where invoice_id = inv_id order by level desc limit 1;
  perform set_config('trick2.dunning', '1', true);
  update invoices set dunning_level = coalesce(last.level, 0), dunning_due = last.due_date where id = inv_id;
  perform set_config('trick2.dunning', '', true);
  -- Weniger Mahngebühren (Mahnung gelöscht): vielleicht reichen die Zahlungen jetzt
  if tg_op = 'DELETE' then perform public.invoice_payment_sync(inv_id, false); end if;
  return null;
end $$;
drop trigger if exists dunnings_sync on public.dunnings;
create trigger dunnings_sync after insert or delete on public.dunnings
  for each row execute function public.dunnings_sync();

alter table public.dunnings enable row level security;
grant select, insert, update, delete on public.dunnings to authenticated;
drop policy if exists dunnings_read on public.dunnings;
create policy dunnings_read on public.dunnings for select to authenticated
  using (company_id = public.my_company() and public.has_module('buchhaltung'));
drop policy if exists dunnings_write on public.dunnings;
create policy dunnings_write on public.dunnings for all to authenticated
  using (company_id = public.my_company() and public.has_module('buchhaltung', true))
  with check (company_id = public.my_company() and public.has_module('buchhaltung', true));

-- ---------- Zahlungen ----------
create table if not exists public.payments (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.my_company() references public.companies(id) on delete cascade,
  invoice_id  uuid references public.invoices(id) on delete set null,
  date        date not null check (date between date '2000-01-01' and date '2100-12-31'),
  amount      numeric(12,2) not null check (amount > 0 and amount <= 100000000),
  currency    text not null default 'CHF' check (currency ~ '^[A-Z]{3}$'),
  reference   text check (reference is null or length(reference) <= 40),
  debtor      text check (debtor is null or length(debtor) <= 140),
  message     text check (message is null or length(message) <= 280),
  source      text not null default 'hand' check (source in ('camt', 'hand')),
  bank_key    text check (bank_key is null or length(bank_key) <= 300),   -- gegen doppeltes Einlesen derselben Gutschrift
  created_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists payments_company on public.payments (company_id, date);
create index if not exists payments_invoice on public.payments (invoice_id);
create unique index if not exists payments_bank_key on public.payments (company_id, bank_key) where bank_key is not null;

create or replace function public.payments_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare inv invoices;
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id; new.created_by := old.created_by; new.created_at := old.created_at;
    new.source := old.source; new.bank_key := old.bank_key;
  elsif auth.uid() is not null then
    new.created_by := auth.uid();
  end if;
  new.debtor := nullif(btrim(regexp_replace(coalesce(new.debtor, ''), '\s+', ' ', 'g')), '');
  new.message := nullif(btrim(regexp_replace(coalesce(new.message, ''), '\s+', ' ', 'g')), '');
  new.reference := nullif(upper(regexp_replace(coalesce(new.reference, ''), '\s+', '', 'g')), '');
  if new.invoice_id is not null then
    select * into inv from invoices where id = new.invoice_id;
    if inv.id is null or inv.company_id is distinct from new.company_id or inv.kind <> 'rechnung' then
      raise exception 'Rechnung nicht gefunden.' using errcode = '22023';
    end if;
    if new.currency <> 'CHF' then
      raise exception 'Nur Zahlungen in Franken lassen sich einer Rechnung zuordnen.' using errcode = '22023';
    end if;
    if inv.status not in ('versendet', 'bezahlt') and (tg_op = 'INSERT' or new.invoice_id is distinct from old.invoice_id) then
      raise exception 'Zahlungen lassen sich nur versendeten Rechnungen zuordnen.' using errcode = '22023';
    end if;
  end if;
  if new.date > current_date + 1 then
    raise exception 'Das Zahlungsdatum liegt in der Zukunft.' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists payments_guard on public.payments;
create trigger payments_guard before insert or update on public.payments
  for each row execute function public.payments_guard();

-- Bezahlt, sobald die Zahlungen das Total samt Mahngebühren decken (5 Rappen Spielraum);
-- fällt eine Zahlung weg (gelöscht, kleiner, andere Rechnung) und reicht der Rest nicht mehr, ist die Rechnung wieder offen.
-- Von Hand als bezahlt markierte Rechnungen ohne Zahlungen bleiben unberührt.
create or replace function public.invoice_payment_sync(inv_id uuid, removal boolean) returns void
language plpgsql security definer set search_path = public as $$
declare inv invoices; paid numeric; last date; due numeric;
begin
  if inv_id is null then return; end if;
  select * into inv from invoices where id = inv_id;
  if inv.id is null or inv.kind <> 'rechnung' then return; end if;
  select coalesce(sum(amount), 0), max(date) into paid, last from payments where invoice_id = inv_id;
  due := public.invoice_total(inv_id) + coalesce((select sum(fee) from dunnings where invoice_id = inv_id), 0);
  if paid > 0 and paid >= due - 0.05 and inv.status = 'versendet' then
    update invoices set status = 'bezahlt', paid_at = last where id = inv_id;
  elsif removal and paid < due - 0.05 and inv.status = 'bezahlt' then
    update invoices set status = 'versendet', paid_at = null where id = inv_id;
  end if;
end $$;
revoke all on function public.invoice_payment_sync(uuid, boolean) from public, anon, authenticated;

create or replace function public.payments_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform public.invoice_payment_sync(old.invoice_id, true);
  elsif tg_op = 'UPDATE' then
    if old.invoice_id is distinct from new.invoice_id then perform public.invoice_payment_sync(old.invoice_id, true); end if;
    perform public.invoice_payment_sync(new.invoice_id, new.amount < old.amount);
  else
    perform public.invoice_payment_sync(new.invoice_id, false);
  end if;
  return null;
end $$;
drop trigger if exists payments_sync on public.payments;
create trigger payments_sync after insert or update or delete on public.payments
  for each row execute function public.payments_sync();

alter table public.payments enable row level security;
grant select, insert, update, delete on public.payments to authenticated;
drop policy if exists payments_read on public.payments;
create policy payments_read on public.payments for select to authenticated
  using (company_id = public.my_company() and public.has_module('buchhaltung'));
drop policy if exists payments_write on public.payments;
create policy payments_write on public.payments for all to authenticated
  using (company_id = public.my_company() and public.has_module('buchhaltung', true))
  with check (company_id = public.my_company() and public.has_module('buchhaltung', true));

revoke all on function public.invoices_dunning_guard() from public, anon;
revoke all on function public.dunnings_guard() from public, anon;
revoke all on function public.dunnings_sync() from public, anon;
revoke all on function public.payments_guard() from public, anon;
revoke all on function public.payments_sync() from public, anon;
-- Ohne Anmeldung kein Zugriff, auch nicht an der Zeilensicherheit vorbei (z. B. TRUNCATE)
revoke all on public.dunnings, public.payments from anon;

-- ---------------------------------------------------------------------
-- Gelöschte Person, gelöschter Kunde, Auftrag oder Fahrzeug: Verweise werden leer.
-- Die Schutzregeln einiger Tabellen halten «erfasst von» (und Ähnliches) fest. Das hielt bisher auch den Verweis auf eine
-- gelöschte Person fest, statt ihn zu leeren. «zz_refs_gone» läuft nach allen anderen Regeln und leert jeden Verweis,
-- dessen Ziel es nicht mehr gibt. Spätere Migrationen rufen am Ende public.refs_gone_install() auf.
-- ---------------------------------------------------------------------
create or replace function public.refs_gone() returns trigger
language plpgsql security definer set search_path = public as $$
declare i int := 0; row jsonb := to_jsonb(new); fix jsonb := '{}'; v text; gone boolean;
begin
  while i + 2 < tg_nargs loop
    v := row ->> tg_argv[i];
    if v is not null then
      execute format('select not exists (select 1 from %s where %I::text = $1)', tg_argv[i + 1], tg_argv[i + 2]) into gone using v;
      if gone then fix := fix || jsonb_build_object(tg_argv[i], null); end if;
    end if;
    i := i + 3;
  end loop;
  if fix <> '{}'::jsonb then new := jsonb_populate_record(new, fix); end if;
  return new;
end $$;
revoke all on function public.refs_gone() from public, anon, authenticated;

create or replace function public.refs_gone_install() returns void
language plpgsql set search_path = public as $$
declare r record;
begin
  for r in
    select c.conrelid::regclass as tbl,
           string_agg(format('%L, %L, %L', a.attname, quote_ident(rn.nspname) || '.' || quote_ident(rc.relname), ra.attname), ', ' order by a.attname) as args
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    join pg_class rc on rc.oid = c.confrelid join pg_namespace rn on rn.oid = rc.relnamespace
    join pg_attribute ra on ra.attrelid = c.confrelid and ra.attnum = c.confkey[1]
    where c.contype = 'f' and c.confdeltype = 'n' and cardinality(c.conkey) = 1 and c.connamespace = 'public'::regnamespace
    group by c.conrelid
  loop
    execute format('drop trigger if exists zz_refs_gone on %s', r.tbl);
    execute format('create trigger zz_refs_gone before update on %s for each row execute function public.refs_gone(%s)', r.tbl, r.args);
  end loop;
end $$;
revoke all on function public.refs_gone_install() from public, anon, authenticated;
select public.refs_gone_install();
