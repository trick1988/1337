-- =====================================================================
-- Trick2 · Löhne und Lager-Import
-- Nach 0001–0007 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Löhne (in der Buchhaltung)
--   profiles.payroll   Vom Admin berechtigte Person darf Löhne verwalten (Admins dürfen es immer).
--   pay_settings       Lohnangaben pro Person: Monats- oder Stundenlohn, Pensum, Ferienanspruch, 13. Monatslohn,
--                      Provision (Schwelle pro Monat, Satz, bei Rechnung oder erst bei Zahlung, Auszahlung alle n Monate),
--                      BVG und Quellensteuer.
--   pay_company        Abzüge der Firma (AHV/IV/EO, ALV, NBU, KTG).
--   leave_entries      Ferien (Tage) und Überstunden (Stunden), eingetragen von der Lohnverwaltung.
--   payslips           Lohnabrechnung pro Person und Monat. Nach der Freigabe sieht die Person sie im Mitarbeiterbereich.
--   invoices.seller_id Wer die Rechnung verrechnet hat (Grundlage der Provision). Aus einem Auftrag: die verantwortliche Person.
-- Lager
--   stock_aliases      Gelernte Schreibweisen von Lieferanten (z. B. «Köderbl. Brodi 300g» = Lagerartikel X).
-- =====================================================================

-- ---------- Wer verwaltet Löhne? ----------
alter table public.profiles add column if not exists payroll boolean not null default false;

-- Admin oder berechtigte Person, mit Zugriff auf die Buchhaltung
create or replace function public.can_payroll() returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_module('buchhaltung')
    and exists (select 1 from profiles where id = auth.uid() and active and (role = 'admin' or payroll))
$$;
grant execute on function public.can_payroll() to authenticated;

-- Person gehört zur Firma des Datensatzes
create or replace function public.person_in(c uuid, pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = pid and company_id = c and role <> 'superadmin')
$$;

-- ---------- Rechnungen: wer hat verrechnet ----------
alter table public.invoices add column if not exists seller_id uuid references public.profiles(id) on delete set null;
create index if not exists invoices_seller_idx on public.invoices (company_id, seller_id);

create or replace function public.invoices_seller() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.seller_id is null and new.job_id is not null then
    select assignee_id into new.seller_id from jobs where id = new.job_id and company_id = new.company_id;
  end if;
  if new.seller_id is not null and not public.person_in(new.company_id, new.seller_id) then
    raise exception 'Diese Person gehört nicht zur Firma.';
  end if;
  return new;
end $$;
drop trigger if exists invoices_seller on public.invoices;
create trigger invoices_seller before insert or update on public.invoices for each row execute function public.invoices_seller();

-- Bestehende Rechnungen aus Aufträgen: verantwortliche Person nachtragen
update public.invoices i set seller_id = j.assignee_id
from public.jobs j where i.job_id = j.id and i.seller_id is null and j.assignee_id is not null and j.company_id = i.company_id;

-- ---------- Lohnangaben pro Person ----------
create table if not exists public.pay_settings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  profile_id uuid not null unique references public.profiles(id) on delete cascade,
  pay_type text not null default 'monat' check (pay_type in ('monat','stunde')),
  monthly_salary numeric not null default 0 check (monthly_salary between 0 and 1000000),
  hourly_rate numeric not null default 0 check (hourly_rate between 0 and 10000),
  workload numeric not null default 100 check (workload > 0 and workload <= 100),
  holiday_pct numeric not null default 0 check (holiday_pct between 0 and 25),      -- Ferienentschädigung beim Stundenlohn (8.33 % = 4 Wochen)
  thirteenth text not null default 'nein' check (thirteenth in ('nein','dezember','monatlich')),
  vacation_days numeric not null default 25 check (vacation_days between 0 and 60), -- Ferienanspruch pro Jahr bei 100 %
  commission boolean not null default false,
  comm_threshold numeric not null default 0 check (comm_threshold between 0 and 100000000), -- Umsatz pro Monat ohne Provision
  comm_rate numeric not null default 0 check (comm_rate between 0 and 100),          -- Prozent vom Umsatz über der Schwelle
  comm_basis text not null default 'zahlung' check (comm_basis in ('zahlung','rechnung')), -- erst bei Zahlung oder schon bei Rechnung (im Voraus)
  comm_interval int not null default 1 check (comm_interval in (1,2,3,4,6,12)),     -- Auszahlung alle n Monate
  comm_start date not null default date_trunc('month', current_date)::date check (extract(day from comm_start) = 1),
  comm_gross boolean not null default false,                                         -- false = Provision auf dem Betrag ohne MWST
  bvg_amount numeric not null default 0 check (bvg_amount between 0 and 100000),     -- Pensionskasse pro Monat (Fr.)
  qst_pct numeric not null default 0 check (qst_pct between 0 and 50),               -- Quellensteuer (%)
  ahv_no text check (ahv_no is null or ahv_no ~ '^756\.[0-9]{4}\.[0-9]{4}\.[0-9]{2}$'),
  iban text check (iban is null or length(iban) <= 42),
  note text check (note is null or length(note) <= 500),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
-- Eintritt: 13. Monatslohn im Dezember und Ferienanspruch im Eintrittsjahr anteilig
alter table public.pay_settings add column if not exists entry_date date check (entry_date is null or entry_date between '1950-01-01' and '2100-12-31');

-- ---------- Abzüge der Firma ----------
create table if not exists public.pay_company (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null unique default public.my_company() references public.companies(id) on delete cascade,
  ahv_pct numeric not null default 5.3 check (ahv_pct between 0 and 20),   -- AHV/IV/EO Arbeitnehmeranteil
  alv_pct numeric not null default 1.1 check (alv_pct between 0 and 10),   -- ALV bis zum Höchstbetrag
  alv_max numeric not null default 148200 check (alv_max between 0 and 10000000), -- versicherter Höchstlohn pro Jahr (ALV und NBU)
  nbu_pct numeric not null default 0 check (nbu_pct between 0 and 10),     -- Nichtberufsunfall
  ktg_pct numeric not null default 0 check (ktg_pct between 0 and 10),     -- Krankentaggeld
  slip_text text check (slip_text is null or length(slip_text) <= 500),     -- Text auf der Lohnabrechnung
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- ---------- Ferien und Überstunden ----------
create table if not exists public.leave_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('ferien','ferien_korrektur','ueberstunden')),
  date date not null,
  date_to date,
  amount numeric not null check (amount <> 0 and abs(amount) <= 1000),  -- Tage (Ferien) oder Stunden (Überstunden, + oder −)
  note text check (note is null or length(note) <= 300),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint leave_range check (date_to is null or date_to >= date),
  constraint leave_ferien_pos check (kind <> 'ferien' or amount > 0)
);
create index if not exists leave_entries_idx on public.leave_entries (profile_id, date);

-- ---------- Lohnabrechnungen ----------
create table if not exists public.payslips (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  status text not null default 'entwurf' check (status in ('entwurf','freigegeben')),
  lines jsonb not null default '[]',   -- [{text, kind: lohn | abzug | spesen, base, rate, amount, auto}]
  info jsonb not null default '{}',    -- Stunden, Ferien, Überstunden, Provision pro Monat (Stand der Abrechnung)
  gross numeric not null default 0,
  deductions numeric not null default 0,
  net numeric not null default 0,
  released_at timestamptz,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (profile_id, month)
);
create index if not exists payslips_company_idx on public.payslips (company_id, month);

-- ---------- Lager: gelernte Schreibweisen ----------
create table if not exists public.stock_aliases (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  item_id uuid not null references public.stock_items(id) on delete cascade,
  alias text not null check (length(alias) between 2 and 200),
  created_at timestamptz not null default now(),
  unique (company_id, alias)
);

-- ---------- Prüfungen ----------
create or replace function public.pay_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare l jsonb; k text; a numeric; g numeric := 0; d numeric := 0; s numeric := 0;
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id; new.profile_id := old.profile_id; new.created_at := old.created_at;
  end if;
  if not public.person_in(new.company_id, new.profile_id) then raise exception 'Diese Person gehört nicht zur Firma.'; end if;

  if tg_table_name = 'pay_settings' then
    new.updated_at := now();
    new.ahv_no := nullif(btrim(new.ahv_no), '');
    new.iban := nullif(upper(replace(btrim(new.iban), ' ', '')), '');
  elsif tg_table_name = 'leave_entries' then
    if tg_op = 'UPDATE' then new.created_by := old.created_by; end if;
    if new.kind = 'ferien' and new.date_to is null then new.date_to := new.date; end if;
    if new.kind <> 'ferien' then new.date_to := null; end if;
  elsif tg_table_name = 'payslips' then
    if tg_op = 'UPDATE' then new.month := old.month; new.created_by := old.created_by; end if;
    if jsonb_typeof(new.lines) is distinct from 'array' then raise exception 'Ungültige Lohnzeilen.'; end if;
    if jsonb_array_length(new.lines) > 100 then raise exception 'Höchstens 100 Lohnzeilen.'; end if;
    if jsonb_typeof(new.info) is distinct from 'object' then new.info := '{}'; end if;
    for l in select * from jsonb_array_elements(new.lines) loop
      if jsonb_typeof(l) <> 'object' then raise exception 'Ungültige Lohnzeile.'; end if;
      k := coalesce(l->>'kind', '');
      if k not in ('lohn','abzug','spesen') or coalesce(length(l->>'text'), 0) not between 1 and 120
         or coalesce(jsonb_typeof(l->'amount'), '') <> 'number' then
        raise exception 'Ungültige Lohnzeile.';
      end if;
      a := (l->>'amount')::numeric;
      if abs(a) > 10000000 then raise exception 'Betrag zu gross.'; end if;
      if k = 'lohn' then g := g + a; elsif k = 'abzug' then d := d + a; else s := s + a; end if;
    end loop;
    -- Summen immer aus den Zeilen
    new.gross := round(g, 2); new.deductions := round(d, 2); new.net := round(g - d + s, 2);
    new.updated_at := now();
    if new.status = 'freigegeben' and (tg_op = 'INSERT' or old.status <> 'freigegeben') then new.released_at := now(); end if;
    if new.status = 'entwurf' then new.released_at := null; end if;
  end if;
  return new;
end $$;
drop trigger if exists pay_settings_guard on public.pay_settings;
create trigger pay_settings_guard before insert or update on public.pay_settings for each row execute function public.pay_guard();
drop trigger if exists leave_entries_guard on public.leave_entries;
create trigger leave_entries_guard before insert or update on public.leave_entries for each row execute function public.pay_guard();
drop trigger if exists payslips_guard on public.payslips;
create trigger payslips_guard before insert or update on public.payslips for each row execute function public.pay_guard();

create or replace function public.pay_company_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then new.company_id := old.company_id; new.created_at := old.created_at; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists pay_company_guard on public.pay_company;
create trigger pay_company_guard before insert or update on public.pay_company for each row execute function public.pay_company_guard();

create or replace function public.stock_aliases_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then new.company_id := old.company_id; end if;
  new.alias := lower(btrim(new.alias));
  if not exists (select 1 from stock_items where id = new.item_id and company_id = new.company_id) then
    raise exception 'Artikel nicht gefunden.';
  end if;
  return new;
end $$;
drop trigger if exists stock_aliases_guard on public.stock_aliases;
create trigger stock_aliases_guard before insert or update on public.stock_aliases for each row execute function public.stock_aliases_guard();

-- ---------- Zugriff ----------
do $$ declare t text; begin
  foreach t in array array['pay_settings','pay_company','leave_entries','payslips','stock_aliases'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

drop policy if exists pay_settings_read on public.pay_settings;
drop policy if exists pay_settings_write on public.pay_settings;
create policy pay_settings_read on public.pay_settings for select to authenticated
  using (company_id = my_company() and (can_payroll() or profile_id = auth.uid()));
create policy pay_settings_write on public.pay_settings for all to authenticated
  using (company_id = my_company() and can_payroll()) with check (company_id = my_company() and can_payroll());

drop policy if exists pay_company_read on public.pay_company;
drop policy if exists pay_company_write on public.pay_company;
create policy pay_company_read on public.pay_company for select to authenticated using (company_id = my_company() and can_payroll());
create policy pay_company_write on public.pay_company for all to authenticated
  using (company_id = my_company() and can_payroll()) with check (company_id = my_company() and can_payroll());

drop policy if exists leave_read on public.leave_entries;
drop policy if exists leave_write on public.leave_entries;
create policy leave_read on public.leave_entries for select to authenticated
  using (company_id = my_company() and (can_payroll() or profile_id = auth.uid()));
create policy leave_write on public.leave_entries for all to authenticated
  using (company_id = my_company() and can_payroll()) with check (company_id = my_company() and can_payroll());

-- Die eigene Lohnabrechnung sieht die Person erst nach der Freigabe
drop policy if exists payslips_read on public.payslips;
drop policy if exists payslips_write on public.payslips;
create policy payslips_read on public.payslips for select to authenticated
  using (company_id = my_company() and (can_payroll() or (profile_id = auth.uid() and status = 'freigegeben')));
create policy payslips_write on public.payslips for all to authenticated
  using (company_id = my_company() and can_payroll()) with check (company_id = my_company() and can_payroll());

-- Stundenlohn: die Lohnverwaltung liest die Arbeitszeiten aller Mitarbeitenden (nur lesen)
drop policy if exists time_payroll_read on public.time_entries;
create policy time_payroll_read on public.time_entries for select to authenticated using (company_id = my_company() and can_payroll());

drop policy if exists stock_aliases_read on public.stock_aliases;
drop policy if exists stock_aliases_write on public.stock_aliases;
create policy stock_aliases_read on public.stock_aliases for select to authenticated using (company_id = my_company() and has_module('lager'));
create policy stock_aliases_write on public.stock_aliases for all to authenticated
  using (company_id = my_company() and has_module('lager', true)) with check (company_id = my_company() and has_module('lager', true));
