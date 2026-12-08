-- =====================================================================
-- Trick2 · Modul «Serviceverträge»: wiederkehrende Einsätze und Abo-Rechnungen
-- Nach 0001–0013 im SQL Editor ausführen. Darf mehrmals laufen.
--
-- Ein Vertrag gehört zu einem Kunden (optional mit Einsatzort) und hält fest:
--   • Leistung und Intervall der Einsätze (z. B. alle 6 Wochen, 08:00, 60 Minuten, zuständige Person)
--   • Laufzeit: Beginn, erstes Ende (leer = unbefristet), automatische Verlängerung, Kündigungsfrist
--   • Preis und Abrechnung: monatlich, pro Quartal, pro Halbjahr, jährlich, pro Einsatz
--     oder «keine» (Einsätze werden wie bisher nach Aufwand verrechnet)
--
--   contracts               Serviceverträge der Firma
--   jobs.contract_id        Einsatz aus einem Vertrag (pro Vertrag und Tag höchstens einer)
--   invoices.contract_id    Rechnung zu einem Vertrag; contract_period = Beginn der verrechneten Periode
--                           (bei «pro Einsatz» das Datum des Einsatzes). Pro Vertrag und Periode
--                           höchstens eine Rechnung: nichts wird doppelt verrechnet.
-- =====================================================================

-- ---------- Modul ----------
insert into public.modules (key, label, short_label, sort)
values ('vertraege', 'Serviceverträge', 'Verträge', 35)
on conflict (key) do nothing;

-- Alle Module sind im Lizenzpreis enthalten: bestehende Firmen erhalten das neue Modul gleich dazu.
-- Der Superadmin kann es pro Firma ausschalten, der Admin gibt es pro Person frei.
insert into public.company_modules (company_id, module_key)
select id, 'vertraege' from public.companies
on conflict do nothing;

-- ---------- Verträge ----------
create table if not exists public.contracts (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null default public.my_company() references public.companies(id) on delete cascade,
  customer_id    uuid not null references public.customers(id) on delete cascade,
  site_id        uuid references public.sites(id) on delete set null,
  title          text not null check (length(btrim(title)) between 1 and 120),
  status         text not null default 'aktiv' check (status in ('aktiv', 'pausiert', 'gekuendigt')),
  -- Laufzeit: end_date = Ende der ersten Laufzeit (leer = unbefristet).
  -- renew_months: danach automatisch um so viele Monate verlängert (0 = endet am end_date).
  start_date     date not null default current_date,
  end_date       date,
  renew_months   int  not null default 12 check (renew_months between 0 and 60),
  notice_months  int  not null default 3 check (notice_months between 0 and 24),
  -- Gekündigt: Vertrag endet an diesem Tag
  cancel_date    date,
  -- Einsätze: alle visit_every Wochen bzw. Monate, nächster fälliger Einsatz am next_visit
  visit_every    int  not null default 6 check (visit_every between 1 and 520),
  visit_unit     text not null default 'woche' check (visit_unit in ('woche', 'monat')),
  next_visit     date,
  visit_time     text not null default '08:00' check (visit_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  visit_minutes  int  not null default 60 check (visit_minutes between 15 and 720),
  assignee_id    uuid references public.profiles(id) on delete set null,
  -- Abrechnung: Preis pro Periode (bzw. pro Einsatz), nächste Periode beginnt am next_bill
  bill_every     text not null default 'jahr' check (bill_every in ('monat', 'quartal', 'halbjahr', 'jahr', 'einsatz', 'keine')),
  price          numeric(12,2) not null default 0 check (price between 0 and 10000000),
  bill_text      text check (bill_text is null or length(bill_text) <= 200),
  next_bill      date,
  notes          text check (notes is null or length(notes) <= 3000),
  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists contracts_company_idx on public.contracts (company_id, status);
create index if not exists contracts_customer_idx on public.contracts (customer_id);

create or replace function public.contracts_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c uuid;
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id; new.created_at := old.created_at; new.created_by := old.created_by;
  else
    new.created_by := auth.uid();
  end if;
  c := new.company_id;
  new.title := btrim(regexp_replace(coalesce(new.title, ''), '\s+', ' ', 'g'));
  new.bill_text := nullif(btrim(regexp_replace(coalesce(new.bill_text, ''), '\s+', ' ', 'g')), '');
  new.notes := nullif(btrim(new.notes), '');
  new.updated_at := now();

  -- Kunde, Einsatzort und zuständige Person nur aus der eigenen Firma
  if not exists (select 1 from customers where id = new.customer_id and company_id = c) then
    raise exception 'Kunde nicht gefunden.';
  end if;
  if new.site_id is not null and not exists (select 1 from sites where id = new.site_id and company_id = c and customer_id = new.customer_id) then
    raise exception 'Der Einsatzort gehört nicht zu diesem Kunden.';
  end if;
  if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id)
     and not exists (select 1 from profiles where id = new.assignee_id and company_id = c and active and role <> 'superadmin') then
    raise exception 'Mitarbeiter nicht gefunden.';
  end if;

  if new.end_date is not null and new.end_date < new.start_date then
    raise exception 'Das Ende liegt vor dem Beginn.';
  end if;
  if new.status = 'gekuendigt' then
    if new.cancel_date is null then raise exception 'Bitte angeben, auf wann der Vertrag endet.'; end if;
    if new.cancel_date < new.start_date then raise exception 'Das Vertragsende liegt vor dem Beginn.'; end if;
  else
    new.cancel_date := null;
  end if;
  if new.next_visit is not null and new.next_visit < new.start_date then
    raise exception 'Der nächste Einsatz liegt vor dem Vertragsbeginn.';
  end if;
  if new.bill_every in ('einsatz', 'keine') then
    new.next_bill := null;
  elsif new.next_bill is null then
    new.next_bill := new.start_date;
  elsif new.next_bill < new.start_date then
    raise exception 'Die nächste Rechnung liegt vor dem Vertragsbeginn.';
  end if;
  return new;
end $$;
drop trigger if exists contracts_guard on public.contracts;
create trigger contracts_guard before insert or update on public.contracts for each row execute function public.contracts_guard();

alter table public.contracts enable row level security;
drop policy if exists contracts_read on public.contracts;
drop policy if exists contracts_ins on public.contracts;
drop policy if exists contracts_upd on public.contracts;
drop policy if exists contracts_del on public.contracts;
create policy contracts_read on public.contracts for select to authenticated
  using (company_id = public.my_company() and public.has_module('vertraege'));
create policy contracts_ins on public.contracts for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('vertraege', true));
create policy contracts_upd on public.contracts for update to authenticated
  using (company_id = public.my_company() and public.has_module('vertraege', true))
  with check (company_id = public.my_company() and public.has_module('vertraege', true));
create policy contracts_del on public.contracts for delete to authenticated
  using (company_id = public.my_company() and public.has_module('vertraege', true));
grant select, insert, update, delete on public.contracts to authenticated;

-- Wer Verträge sieht, sieht auch Kunden und Einsatzorte (Name, Adresse, Kontakt)
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege')));
drop policy if exists sites_read on public.sites;
create policy sites_read on public.sites for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege')));

-- ---------- Einsätze aus dem Vertrag ----------
alter table public.jobs add column if not exists contract_id uuid references public.contracts(id) on delete set null;
create unique index if not exists jobs_contract_date_uq on public.jobs (contract_id, date) where contract_id is not null;

-- ---------- Rechnungen zum Vertrag ----------
alter table public.invoices add column if not exists contract_id uuid references public.contracts(id) on delete set null;
alter table public.invoices add column if not exists contract_period date;
create unique index if not exists invoices_contract_period_uq on public.invoices (contract_id, contract_period)
  where contract_id is not null and contract_period is not null;

-- Verknüpfung nur innerhalb der Firma und nur mit Zugriff auf die Verträge
create or replace function public.contract_link_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.contract_id is not null and (tg_op = 'INSERT' or new.contract_id is distinct from old.contract_id)
     and (not exists (select 1 from contracts where id = new.contract_id and company_id = new.company_id)
          or (auth.uid() is not null and not public.has_module('vertraege'))) then
    raise exception 'Vertrag nicht gefunden.';
  end if;
  if tg_table_name = 'invoices' then
    if new.contract_id is null then new.contract_period := null; end if;
    if new.kind <> 'rechnung' and new.contract_id is not null then
      raise exception 'Nur Rechnungen gehören zu einem Vertrag.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists jobs_contract_guard on public.jobs;
create trigger jobs_contract_guard before insert or update on public.jobs for each row execute function public.contract_link_guard();
drop trigger if exists invoices_contract_guard on public.invoices;
create trigger invoices_contract_guard before insert or update on public.invoices for each row execute function public.contract_link_guard();

-- Zugeteilte Person ohne «bearbeiten» darf am Auftrag nur Status und Rapport ändern (neu auch nicht den Vertrag).
-- Ausnahme: Wird der Vertrag gelöscht, leert die Datenbank contract_id selbst.
create or replace function public.jobs_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.has_module('einsatzplanung', true) then
    if (new.title, new.customer_id, new.site_id, new.contact_name, new.contact_email, new.contact_phone, new.assignee_id, new.team_ids,
        new.date, new.start_time, new.end_time, new.notes, new.billing, new.bill_mode, new.created_by)
       is distinct from
       (old.title, old.customer_id, old.site_id, old.contact_name, old.contact_email, old.contact_phone, old.assignee_id, old.team_ids,
        old.date, old.start_time, old.end_time, old.notes, old.billing, old.bill_mode, old.created_by)
       or (new.contract_id is distinct from old.contract_id
           and not (new.contract_id is null and not exists (select 1 from contracts where id = old.contract_id))) then
      raise exception 'Nur Status und Rapport dürfen geändert werden.';
    end if;
  end if;
  return new;
end $$;
