-- =====================================================================
-- Trick2 · Modul «Anfragen»: neue Kunden gewinnen
-- Nach 0001–0012 im SQL Editor ausführen. Darf mehrmals laufen.
--
-- Anfragen kommen über das Anfrageformular (Link oder eine Zeile auf der eigenen Website),
-- oder werden nach einem Anruf von Hand erfasst. Danach wandern sie als Verkaufschancen
-- durch die Stufen Neu → Kontaktiert → Besichtigung → Offerte → Gewonnen (oder Verloren).
-- Die Auswertung zeigt, woher die Aufträge kommen und was die Werbung bringt (ROI).
--
--   leads        Anfragen und Verkaufschancen (Quelle, Wert, Kunde, Offerte, Termin)
--   lead_forms   Anfrageformular der Firma (Link-Name, Probleme zur Auswahl, Benachrichtigung)
--   ad_costs     Werbekosten pro Monat und Kanal (für Kosten pro Anfrage und ROI)
--   lead_rate    Spam-Schutz des Formulars (nur die Edge Function trick2-anfrage)
--
-- Das öffentliche Formular schreibt nur über die Edge Function trick2-anfrage (Service-Rolle),
-- ohne Login nie direkt in die Datenbank.
--
-- Automatisch (Trigger):
--   • Offerte verknüpft: Wert der Anfrage = Total der Offerte (nachgeführt, solange sie sich ändert)
--   • Offerte angenommen oder bezahlt → Gewonnen; Offerte abgelehnt → Verloren («Offerte abgelehnt»)
--   • Rechnung zum Termin der Anfrage → Wert = verrechneter Betrag, Anfrage gewonnen
--   • Termin mit Rechnung erledigt → Gewonnen (Besichtigung ohne Rechnung: bleibt offen)
-- =====================================================================

-- ---------- Modul ----------
insert into public.modules (key, label, short_label, sort)
values ('anfragen', 'Anfragen', 'Anfragen', 5)
on conflict (key) do nothing;

-- Alle Module sind im Lizenzpreis enthalten: bestehende Firmen erhalten das neue Modul gleich dazu.
-- Der Superadmin kann es pro Firma ausschalten, der Admin gibt es pro Person frei.
insert into public.company_modules (company_id, module_key)
select id, 'anfragen' from public.companies
on conflict do nothing;

-- ---------- Total eines Belegs (wie totals() in der App: MWST, auf 5 Rappen gerundet) ----------
create or replace function public.invoice_total(i uuid) returns numeric
language sql stable security definer set search_path = public as $$
  with l as (
    select v.vat_rate,
      round(coalesce(sum(round(
        (case when x->>'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' then (x->>'qty')::numeric else 0 end) *
        (case when x->>'price' ~ '^-?[0-9]+(\.[0-9]+)?$' then (x->>'price')::numeric else 0 end), 2)), 0), 2) as net
    from invoices v
    left join lateral jsonb_array_elements(case when jsonb_typeof(v.lines) = 'array' then v.lines else '[]'::jsonb end) x on true
    where v.id = i
    group by v.id, v.vat_rate)
  select round((net + round(net * vat_rate / 100, 2)) * 20) / 20 from l
$$;
-- Nur für die Trigger (liest Belege ohne Rechteprüfung)
revoke execute on function public.invoice_total(uuid) from public, anon, authenticated;

-- ---------- Anfragen ----------
create table if not exists public.leads (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null default public.my_company() references public.companies(id) on delete cascade,
  status        text not null default 'neu' check (status in ('neu', 'kontaktiert', 'besichtigung', 'offerte', 'gewonnen', 'verloren')),
  -- Reihenfolge in der Spalte der Verkaufschancen (kleiner = weiter oben)
  sort          double precision not null default 0,
  problem       text not null default '' check (length(problem) <= 80),
  description   text check (description is null or length(description) <= 3000),
  name          text not null check (length(btrim(name)) between 1 and 120),
  org           text check (org is null or length(org) <= 120),
  phone         text check (phone is null or length(phone) <= 40),
  email         text check (email is null or (length(email) <= 200 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  street        text check (street is null or length(street) <= 120),
  zip           text check (zip is null or length(zip) <= 10),
  city          text check (city is null or length(city) <= 80),
  wish          text check (wish is null or length(wish) <= 200),
  source        text not null default 'telefon' check (source in
                  ('google_ads', 'google', 'website', 'facebook', 'instagram', 'verzeichnis', 'empfehlung', 'telefon', 'kundenportal', 'andere')),
  source_detail text check (source_detail is null or length(source_detail) <= 300),
  value         numeric(12,2) check (value is null or (value >= 0 and value <= 100000000)),
  customer_id   uuid references public.customers(id) on delete set null,
  invoice_id    uuid references public.invoices(id) on delete set null,
  job_id        uuid references public.jobs(id) on delete set null,
  follow_up     date,
  note          text check (note is null or length(note) <= 3000),
  photos        text[] not null default '{}',
  lost_reason   text check (lost_reason is null or length(lost_reason) <= 200),
  created_by    uuid references public.profiles(id) on delete set null,
  status_at     timestamptz not null default now(),
  won_at        timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists leads_company_status_idx on public.leads (company_id, status);
create index if not exists leads_company_created_idx on public.leads (company_id, created_at);
create index if not exists leads_invoice_idx on public.leads (invoice_id);
create index if not exists leads_job_idx on public.leads (job_id);

create or replace function public.leads_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c uuid;
  p text;
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id; new.created_at := old.created_at; new.created_by := old.created_by;
  else
    -- Leer = über das Formular (Edge Function mit Service-Rolle)
    new.created_by := auth.uid();
  end if;
  c := new.company_id;
  new.name := btrim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
  new.problem := btrim(regexp_replace(coalesce(new.problem, ''), '\s+', ' ', 'g'));
  new.org := nullif(btrim(new.org), '');
  new.phone := nullif(btrim(new.phone), '');
  new.email := nullif(lower(btrim(new.email)), '');
  new.street := nullif(btrim(new.street), '');
  new.zip := nullif(btrim(new.zip), '');
  new.city := nullif(btrim(new.city), '');
  new.wish := nullif(btrim(new.wish), '');
  new.description := nullif(btrim(new.description), '');
  new.note := nullif(btrim(new.note), '');
  new.source_detail := nullif(btrim(new.source_detail), '');
  new.lost_reason := nullif(btrim(new.lost_reason), '');
  new.photos := coalesce(new.photos, '{}');

  -- Fotos nur aus dem eigenen Firmenordner, höchstens 6
  if coalesce(array_length(new.photos, 1), 0) > 6 then raise exception 'Höchstens 6 Fotos pro Anfrage.'; end if;
  foreach p in array new.photos loop
    if p is null or length(p) > 300 or p not like c::text || '/shared/%' or p like '%..%' then
      raise exception 'Ungültiges Foto.';
    end if;
  end loop;

  -- Verknüpfungen nur innerhalb der Firma und nur mit Zugriff auf das andere Modul
  if new.customer_id is not null and (tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id)
     and not exists (select 1 from customers where id = new.customer_id and company_id = c) then
    raise exception 'Kunde nicht gefunden.';
  end if;
  if new.invoice_id is not null and (tg_op = 'INSERT' or new.invoice_id is distinct from old.invoice_id) then
    if not exists (select 1 from invoices where id = new.invoice_id and company_id = c)
       or (auth.uid() is not null and not public.has_module('buchhaltung')) then
      raise exception 'Offerte nicht gefunden.';
    end if;
    new.value := greatest(0, least(public.invoice_total(new.invoice_id), 100000000));
  end if;
  if new.job_id is not null and (tg_op = 'INSERT' or new.job_id is distinct from old.job_id)
     and (not exists (select 1 from jobs where id = new.job_id and company_id = c)
          or (auth.uid() is not null and not public.has_module('einsatzplanung'))) then
    raise exception 'Termin nicht gefunden.';
  end if;

  -- Stufe: Zeitpunkt merken, «Gewonnen» mit Datum, Grund nur bei «Verloren»
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.status_at := now();
    if new.status = 'gewonnen' then new.won_at := coalesce(new.won_at, now()); end if;
  end if;
  if new.status <> 'gewonnen' then new.won_at := null; end if;
  if new.status <> 'verloren' then new.lost_reason := null; end if;
  return new;
end $$;
drop trigger if exists leads_guard on public.leads;
create trigger leads_guard before insert or update on public.leads for each row execute function public.leads_guard();

alter table public.leads enable row level security;
drop policy if exists leads_read on public.leads;
drop policy if exists leads_ins on public.leads;
drop policy if exists leads_upd on public.leads;
drop policy if exists leads_del on public.leads;
create policy leads_read on public.leads for select to authenticated
  using (company_id = public.my_company() and public.has_module('anfragen'));
create policy leads_ins on public.leads for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('anfragen', true));
create policy leads_upd on public.leads for update to authenticated
  using (company_id = public.my_company() and public.has_module('anfragen', true))
  with check (company_id = public.my_company() and public.has_module('anfragen', true));
create policy leads_del on public.leads for delete to authenticated
  using (company_id = public.my_company() and public.has_module('anfragen', true));
grant select, insert, update, delete on public.leads to authenticated;

-- ---------- Automatisch weiter: Offerte, Rechnung, erledigter Termin ----------
create or replace function public.leads_from_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'offerte' then
    update leads set value = greatest(0, least(public.invoice_total(new.id), 100000000)),
      status = case
        when new.status in ('angenommen', 'bezahlt') and status not in ('gewonnen', 'verloren') then 'gewonnen'
        when new.status = 'abgelehnt' and status = 'offerte' then 'verloren'
        else status end,
      lost_reason = case when new.status = 'abgelehnt' and status = 'offerte' then 'Offerte abgelehnt' else lost_reason end
    where invoice_id = new.id and company_id = new.company_id;
  elsif new.job_id is not null then
    -- Rechnung zum Termin einer Anfrage: der verrechnete Betrag ist der Umsatz
    update leads set value = greatest(0, least(public.invoice_total(new.id), 100000000)),
      status = case when status = 'verloren' then status else 'gewonnen' end
    where job_id = new.job_id and company_id = new.company_id;
  end if;
  return null;
end $$;
drop trigger if exists invoices_leads on public.invoices;
create trigger invoices_leads after insert or update of status, lines, vat_rate, job_id on public.invoices
  for each row execute function public.leads_from_invoice();

create or replace function public.leads_from_job() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Termin mit Rechnung erledigt: Auftrag gewonnen. Besichtigung ohne Rechnung: Anfrage bleibt offen.
  if new.status = 'erledigt' and old.status is distinct from 'erledigt' and new.billing = 'rechnung' then
    update leads set status = 'gewonnen'
    where job_id = new.id and company_id = new.company_id and status not in ('gewonnen', 'verloren');
  end if;
  return null;
end $$;
drop trigger if exists jobs_leads on public.jobs;
create trigger jobs_leads after update of status on public.jobs
  for each row execute function public.leads_from_job();

-- ---------- Anfrageformular der Firma ----------
create table if not exists public.lead_forms (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null unique default public.my_company() references public.companies(id) on delete cascade,
  -- Name im Link: trick2.com/anfrage/<slug>
  slug             text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$' and slug !~ '--'),
  enabled          boolean not null default true,
  title            text not null default 'Wobei dürfen wir helfen?' check (length(btrim(title)) between 1 and 80),
  intro            text check (intro is null or length(intro) <= 300),
  problems         text[] not null default '{}',
  notify_office    boolean not null default true,
  notify_email     text check (notify_email is null or (length(notify_email) <= 200
                     and notify_email ~ '^[A-Za-z0-9._%+''-]+@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$')),
  confirm_customer boolean not null default true,
  privacy_url      text check (privacy_url is null or (length(privacy_url) <= 300 and privacy_url ~ '^https://[^\s<>"'']+$')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create or replace function public.lead_forms_guard() returns trigger
language plpgsql set search_path = public as $$
declare
  p text;
  seen text[] := '{}';
  out text[] := '{}';
begin
  if tg_op = 'UPDATE' then new.company_id := old.company_id; new.created_at := old.created_at; end if;
  new.slug := lower(btrim(new.slug));
  new.title := btrim(new.title);
  new.intro := nullif(btrim(new.intro), '');
  new.notify_email := nullif(btrim(new.notify_email), '');
  new.privacy_url := nullif(btrim(new.privacy_url), '');
  if coalesce(array_length(new.problems, 1), 0) > 20 then raise exception 'Höchstens 20 Probleme zur Auswahl.'; end if;
  foreach p in array coalesce(new.problems, '{}') loop
    p := btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g'));
    if length(p) not between 1 and 60 then raise exception 'Ein Problem zur Auswahl hat 1 bis 60 Zeichen.'; end if;
    if lower(p) = any(seen) then raise exception 'Das Problem «%» steht schon in der Liste.', p; end if;
    seen := seen || lower(p); out := out || p;
  end loop;
  new.problems := out;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists lead_forms_guard on public.lead_forms;
create trigger lead_forms_guard before insert or update on public.lead_forms for each row execute function public.lead_forms_guard();

alter table public.lead_forms enable row level security;
drop policy if exists lead_forms_read on public.lead_forms;
drop policy if exists lead_forms_write on public.lead_forms;
create policy lead_forms_read on public.lead_forms for select to authenticated
  using (company_id = public.my_company() and public.has_module('anfragen'));
create policy lead_forms_write on public.lead_forms for all to authenticated
  using (company_id = public.my_company() and public.has_module('anfragen', true))
  with check (company_id = public.my_company() and public.has_module('anfragen', true));
grant select, insert, update, delete on public.lead_forms to authenticated;

-- ---------- Werbekosten pro Monat und Kanal ----------
create table if not exists public.ad_costs (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  month      date not null check (extract(day from month) = 1 and month >= date '2000-01-01'),
  source     text not null check (source in ('google_ads', 'facebook', 'instagram', 'verzeichnis', 'andere')),
  amount     numeric(10,2) not null check (amount >= 0 and amount <= 10000000),
  created_at timestamptz not null default now(),
  unique (company_id, month, source)
);
alter table public.ad_costs enable row level security;
drop policy if exists ad_costs_read on public.ad_costs;
drop policy if exists ad_costs_write on public.ad_costs;
create policy ad_costs_read on public.ad_costs for select to authenticated
  using (company_id = public.my_company() and public.has_module('anfragen'));
create policy ad_costs_write on public.ad_costs for all to authenticated
  using (company_id = public.my_company() and public.has_module('anfragen', true))
  with check (company_id = public.my_company() and public.has_module('anfragen', true));
grant select, insert, update, delete on public.ad_costs to authenticated;

-- ---------- Spam-Schutz: Absendungen pro Gerät (nur Prüfsumme der Adresse, nach 2 Tagen gelöscht) ----------
create table if not exists public.lead_rate (
  id         bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id) on delete cascade,
  ip_hash    text not null,
  email      text,
  created_at timestamptz not null default now()
);
create index if not exists lead_rate_lookup_idx on public.lead_rate (company_id, created_at);
alter table public.lead_rate enable row level security;   -- keine Policy: kein Login liest oder schreibt die Tabelle
revoke all on public.lead_rate from anon, authenticated;

-- ---------- Kunden aus Anfragen ----------
-- Wer Anfragen bearbeitet, sieht bestehende Kunden (keine Doppelten) und legt neue Kunden und Einsatzorte an.
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung') or public.has_module('anfragen')));
drop policy if exists customers_ins on public.customers;
create policy customers_ins on public.customers for insert to authenticated with check (company_id = public.my_company() and
  (public.has_module('kunden', true) or public.has_module('einsatzplanung', true) or public.has_module('buchhaltung', true) or public.has_module('anfragen', true)));
drop policy if exists sites_read on public.sites;
create policy sites_read on public.sites for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung') or public.has_module('anfragen')));
drop policy if exists sites_ins on public.sites;
create policy sites_ins on public.sites for insert to authenticated with check (company_id = public.my_company() and
  (public.has_module('kunden', true) or public.has_module('einsatzplanung', true) or public.has_module('anfragen', true)));

-- ---------- E-Mails des Formulars im Versandprotokoll (zählen zur Tagesgrenze von 200) ----------
alter table public.mail_log drop constraint if exists mail_log_kind_check;
alter table public.mail_log add constraint mail_log_kind_check check (kind in ('rechnung', 'offerte', 'erinnerung', 'test', 'anfrage', 'bestaetigung'));

notify pgrst, 'reload schema';
