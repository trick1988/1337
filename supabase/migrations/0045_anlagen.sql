-- Trick2 · Anlagen beim Kunden (0045)
-- Die Maschinenverwaltung führt neben den eigenen Geräten auch Anlagen bei Kunden: Heizung, Lüftung, Lift, Brandschutz,
-- Tore usw. mit Kunde und Liegenschaft/Einsatzort, Hersteller, Modell, Baujahr und Garantie. Kein neues Modul: Lesen,
-- Bearbeiten und Zuteilen wie bisher über «Maschinenverwaltung».
-- Ein Auftrag kann eine Anlage betreffen (Wartungsauftrag). Ist er erledigt, trägt die Datenbank die Wartung ins
-- Protokoll der Anlage ein (einmal pro Auftrag) und schiebt den nächsten Termin um das Intervall weiter.
-- Läuft mehrfach ohne Schaden.

-- ---------- 1) Anlagen: Kunde, Einsatzort, Hersteller, Modell, Baujahr, Garantie ----------
alter table public.machines add column if not exists customer_id uuid references public.customers(id) on delete set null;
alter table public.machines add column if not exists site_id uuid references public.sites(id) on delete set null;
alter table public.machines add column if not exists maker text;
alter table public.machines add column if not exists model text;
alter table public.machines add column if not exists built_year int;
alter table public.machines add column if not exists warranty_until date;
alter table public.machines drop constraint if exists machines_built_year_check;
alter table public.machines add constraint machines_built_year_check check (built_year between 1900 and 2100);
alter table public.machines drop constraint if exists machines_maker_model_len;
alter table public.machines add constraint machines_maker_model_len check (length(maker) <= 120 and length(model) <= 120);
create index if not exists machines_customer_idx on public.machines(customer_id) where customer_id is not null;
create index if not exists machines_site_idx on public.machines(site_id) where site_id is not null;

-- Kunde und Einsatzort aus der eigenen Firma; der Einsatzort gehört zum Kunden (ohne Kunden: Kunde vom Einsatzort).
-- Wird ein Kunde oder Einsatzort gelöscht, leert die Datenbank die Verweise selbst.
create or replace function public.machines_place_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare sc uuid;
begin
  new.maker := nullif(btrim(new.maker), '');
  new.model := nullif(btrim(new.model), '');
  if tg_op = 'UPDATE' and new.customer_id is not distinct from old.customer_id and new.site_id is not distinct from old.site_id then
    return new;
  end if;
  if pg_trigger_depth() > 1 and tg_op = 'UPDATE'
     and (new.customer_id is null or new.customer_id is not distinct from old.customer_id)
     and (new.site_id is null or new.site_id is not distinct from old.site_id) then
    return new;
  end if;
  if new.customer_id is not null and not exists (select 1 from customers c where c.id = new.customer_id and c.company_id = new.company_id) then
    raise exception 'Kunde nicht gefunden.' using errcode = '22023';
  end if;
  if new.site_id is not null then
    select s.customer_id into sc from sites s where s.id = new.site_id and s.company_id = new.company_id;
    if not found then raise exception 'Einsatzort nicht gefunden.' using errcode = '22023'; end if;
    if new.customer_id is null then
      new.customer_id := sc;
    elsif new.customer_id <> sc then
      raise exception 'Der Einsatzort gehört zu einem anderen Kunden.' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.machines_place_guard() from public, anon, authenticated;
drop trigger if exists machines_place on public.machines;
create trigger machines_place before insert or update on public.machines for each row execute function public.machines_place_guard();

-- ---------- 2) Auftrag zu einer Anlage ----------
alter table public.jobs add column if not exists machine_id uuid references public.machines(id) on delete set null;
create index if not exists jobs_machine_idx on public.jobs(machine_id) where machine_id is not null;

-- Anlage der eigenen Firma, die man sieht; gehört sie einem Kunden, passt der Rechnungsnehmer dazu.
-- Bestehende Verknüpfungen bleiben bei anderen Änderungen (z. B. Status) unberührt.
create or replace function public.jobs_machine_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare m public.machines;
begin
  if new.machine_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.machine_id is not distinct from old.machine_id and new.customer_id is not distinct from old.customer_id then
    return new;
  end if;
  select * into m from machines x where x.id = new.machine_id and x.company_id = new.company_id;
  if not found then raise exception 'Anlage nicht gefunden.' using errcode = '22023'; end if;
  if auth.uid() is not null and (tg_op = 'INSERT' or new.machine_id is distinct from old.machine_id)
     and not (public.has_module('maschinen') and public.asset_visible('maschinen', m.assignee_id, m.shared_with)) then
    raise exception 'Anlage nicht gefunden.' using errcode = '22023';
  end if;
  if m.customer_id is not null and new.customer_id is not null and m.customer_id <> new.customer_id then
    raise exception 'Die Anlage gehört zu einem anderen Kunden.' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function public.jobs_machine_guard() from public, anon, authenticated;
drop trigger if exists jobs_machine on public.jobs;
create trigger jobs_machine before insert or update on public.jobs for each row execute function public.jobs_machine_guard();

-- Zugeteilte Person ohne «bearbeiten» darf am Auftrag nur Status und Rapport ändern (auch nicht Vertrag oder Anlage).
-- Ausnahme: Wird der Vertrag oder die Anlage gelöscht, leert die Datenbank den Verweis selbst.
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
           and not (new.contract_id is null and not exists (select 1 from contracts where id = old.contract_id)))
       or (new.machine_id is distinct from old.machine_id
           and not (new.machine_id is null and not exists (select 1 from machines where id = old.machine_id))) then
      raise exception 'Nur Status und Rapport dürfen geändert werden.';
    end if;
  end if;
  return new;
end $$;

-- ---------- 3) Protokoll: Wartung aus dem Auftrag ----------
alter table public.service_logs add column if not exists job_id uuid references public.jobs(id) on delete set null;
create unique index if not exists service_logs_job_uq on public.service_logs(job_id) where job_id is not null;

-- Den Auftrag trägt nur die Datenbank ein (beim Erledigen); von Hand nicht setzbar.
create or replace function public.service_logs_job_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.job_id is null or pg_trigger_depth() > 1 then return new; end if;
  if tg_op = 'UPDATE' and new.job_id is not distinct from old.job_id then return new; end if;
  raise exception 'Der Auftrag wird beim Erledigen automatisch eingetragen.' using errcode = '42501';
end $$;
revoke all on function public.service_logs_job_guard() from public, anon, authenticated;
drop trigger if exists service_logs_job on public.service_logs;
create trigger service_logs_job before insert or update on public.service_logs for each row execute function public.service_logs_job_guard();

-- Auftrag erledigt: Wartung ins Protokoll (Datum des Einsatzes) und nächster Termin = Einsatz + Intervall, wenn später.
-- Ohne Intervall: ein fälliger Termin gilt als erledigt. Wieder geöffnet und nochmals erledigt: kein zweiter Eintrag.
create or replace function public.jobs_machine_done() returns trigger
language plpgsql security definer set search_path = public as $$
declare m public.machines; nxt date;
begin
  if new.status <> 'erledigt' or new.machine_id is null or (tg_op = 'UPDATE' and old.status = 'erledigt') then return null; end if;
  if exists (select 1 from service_logs where job_id = new.id) then return null; end if;
  select * into m from machines x where x.id = new.machine_id and x.company_id = new.company_id;
  if not found then return null; end if;
  insert into service_logs(company_id, machine_id, job_id, kind, date, note, created_by)
  values (new.company_id, m.id, new.id, 'service', new.date, left('Auftrag: ' || new.title, 300),
          (select p.id from profiles p where p.id = auth.uid()));
  if m.interval_months is not null then
    nxt := (new.date + make_interval(months => m.interval_months))::date;
    if m.service_date is null or nxt > m.service_date then
      update machines set service_date = nxt where id = m.id;
    end if;
  elsif m.service_date is not null and m.service_date <= new.date then
    update machines set service_date = null where id = m.id;
  end if;
  return null;
end $$;
revoke all on function public.jobs_machine_done() from public, anon, authenticated;
drop trigger if exists jobs_machine_done on public.jobs;
create trigger jobs_machine_done after insert or update of status on public.jobs for each row execute function public.jobs_machine_done();

-- ---------- 4) Wer Anlagen führt, liest Kunden und Einsatzorte auch mit der Maschinenverwaltung (wie 0043) ----------
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel') or public.has_module('wachbuch') or public.has_module('schluessel') or public.has_module('zaehler')
   or public.has_module('objektbuch') or public.has_module('qualitaet') or public.has_module('maschinen')));
drop policy if exists sites_read on public.sites;
create policy sites_read on public.sites for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel') or public.has_module('wachbuch') or public.has_module('schluessel') or public.has_module('zaehler')
   or public.has_module('objektbuch') or public.has_module('qualitaet') or public.has_module('maschinen')));
