-- =====================================================================
-- Trick2 · Spesen
-- Nach 0001–0016 im SQL Editor ausführen. Darf mehrmals laufen.
--
--   expense_claims                 Spesen der Mitarbeitenden: Beleg (Foto oder PDF), Kilometer mit dem Privatauto
--                                  oder eine Pauschale aus dem Spesenreglement. Status offen → genehmigt / abgelehnt
--                                  → ausbezahlt (mit dem Lohn oder separat).
--   company_settings.km_rate       Ansatz pro Kilometer (Privatauto), z. B. Fr. 0.70
--   company_settings.exp_receipt_min  Beleg Pflicht über diesem Betrag (0 = immer, leer = freiwillig)
--   company_settings.exp_limits    Höchstbetrag pro Kategorie (nur Hinweis bei Erfassung und Freigabe)
--   company_settings.exp_flats     Pauschalen des Reglements, z. B. «Mittagessen auswärts» Fr. 20
--   payslips.lines[].claims        genehmigte Spesen in der Lohnabrechnung: die Datenbank rechnet den Betrag
--                                  aus den Spesen und setzt sie bei der Freigabe des Lohns auf «ausbezahlt».
-- Rechte: mit dem Modul die eigenen Spesen erfassen und sehen; mit «bearbeiten» die Spesen aller sehen,
-- genehmigen, ablehnen und auszahlen (eigene nur als Admin). Die Lohnverwaltung sieht die Spesen für den Lohn.
-- Das Cockpit zählt genehmigte und ausbezahlte Spesen als eigene Kostenart (ohne Vorsteuer).
-- =====================================================================

-- ---------- Modul ----------
insert into public.modules (key, label, short_label, sort)
values ('spesen', 'Spesen', 'Spesen', 42)
on conflict (key) do nothing;

-- Alle Module sind im Lizenzpreis enthalten: bestehende Firmen erhalten das neue Modul gleich dazu.
insert into public.company_modules (company_id, module_key)
select id, 'spesen' from public.companies
on conflict do nothing;

-- ---------- Spesenreglement der Firma ----------
create or replace function public.exp_limits_ok(j jsonb) returns boolean
language sql immutable set search_path = public as $$
  select case when jsonb_typeof(j) is distinct from 'object' then false else not exists (
    select 1 from jsonb_each(j) e
    where e.key not in ('verpflegung', 'uebernachtung', 'oev', 'parkieren', 'material', 'telefon', 'uebriges')
       or case when jsonb_typeof(e.value) = 'number' then (e.value #>> '{}')::numeric not between 0 and 100000 else true end)
  end
$$;
create or replace function public.exp_flats_ok(j jsonb) returns boolean
language sql immutable set search_path = public as $$
  select case when jsonb_typeof(j) is distinct from 'array' then false
    when jsonb_array_length(j) > 20 then false
    else not exists (
      select 1 from jsonb_array_elements(j) f
      where case when jsonb_typeof(f) = 'object' and jsonb_typeof(f->'label') = 'string' and jsonb_typeof(f->'amount') = 'number'
        then length(btrim(f->>'label')) not between 1 and 60 or (f->>'amount')::numeric not between 0 and 1000
        else true end)
      and (select count(distinct lower(btrim(f->>'label'))) from jsonb_array_elements(j) f) = jsonb_array_length(j)
  end
$$;

-- Nur Prüfungen ohne Datenzugriff; trotzdem nicht für anonyme Aufrufe
revoke all on function public.exp_limits_ok(jsonb) from public, anon;
revoke all on function public.exp_flats_ok(jsonb) from public, anon;
grant execute on function public.exp_limits_ok(jsonb), public.exp_flats_ok(jsonb) to authenticated, service_role;

alter table public.company_settings add column if not exists km_rate numeric(4,2) not null default 0.70;
alter table public.company_settings add column if not exists exp_receipt_min numeric(8,2) default 0;
alter table public.company_settings add column if not exists exp_limits jsonb not null default '{}';
alter table public.company_settings add column if not exists exp_flats jsonb not null default '[]';
alter table public.company_settings drop constraint if exists cs_km_rate;
alter table public.company_settings add constraint cs_km_rate check (km_rate between 0 and 5);
alter table public.company_settings drop constraint if exists cs_exp_receipt_min;
alter table public.company_settings add constraint cs_exp_receipt_min check (exp_receipt_min is null or exp_receipt_min between 0 and 10000);
alter table public.company_settings drop constraint if exists cs_exp_limits;
alter table public.company_settings add constraint cs_exp_limits check (public.exp_limits_ok(exp_limits));
alter table public.company_settings drop constraint if exists cs_exp_flats;
alter table public.company_settings add constraint cs_exp_flats check (public.exp_flats_ok(exp_flats));

-- ---------- Spesen ----------
create table if not exists public.expense_claims (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.my_company() references public.companies(id) on delete cascade,
  profile_id  uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  date        date not null default current_date,
  category    text not null check (category in
                ('verpflegung', 'uebernachtung', 'oev', 'parkieren', 'material', 'telefon', 'uebriges', 'km', 'pauschale')),
  text        text check (text is null or length(text) <= 200),       -- wofür; bei Kilometern die Strecke, bei Pauschalen ihr Name
  amount      numeric(10,2) not null check (amount between 0 and 100000),   -- bezahlt, inkl. MWST
  vat_rate    numeric(4,2) not null default 0 check (vat_rate between 0 and 30),
  km          numeric(7,1) check (km is null or km between 0.1 and 10000),
  km_rate     numeric(4,2) check (km_rate is null or km_rate between 0 and 5),   -- Ansatz beim Erfassen (bleibt)
  job_id      uuid references public.jobs(id) on delete set null,
  customer_id uuid references public.customers(id) on delete set null,
  file_path   text check (file_path is null or length(file_path) <= 300),   -- Beleg im persönlichen Ordner der Person
  file_name   text check (file_name is null or length(file_name) <= 200),
  status      text not null default 'offen' check (status in ('offen', 'genehmigt', 'abgelehnt', 'ausbezahlt')),
  reason      text check (reason is null or length(reason) <= 300),   -- Grund der Ablehnung
  decided_by  uuid references public.profiles(id) on delete set null,
  decided_at  timestamptz,
  payout      text check (payout is null or payout in ('lohn', 'separat')),
  payslip_id  uuid references public.payslips(id) on delete set null,
  paid_at     date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists expense_claims_company_date on public.expense_claims (company_id, date);
create index if not exists expense_claims_person on public.expense_claims (profile_id, status);
create index if not exists expense_claims_payslip on public.expense_claims (payslip_id);
create index if not exists expense_claims_file on public.expense_claims (file_path);

-- Spesen aller sehen und freigeben: Admin oder «Spesen bearbeiten»
create or replace function public.can_spesen_approve() returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_module('spesen', true)
$$;
revoke all on function public.can_spesen_approve() from public, anon;
grant execute on function public.can_spesen_approve() to authenticated;

-- Regeln für Erfassen, Korrigieren, Freigeben und Auszahlen
create or replace function public.expense_claims_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  v_rate numeric := 0.70; v_min numeric := 0; v_flats jsonb := '[]';
  o_job uuid; o_cust uuid;
  content boolean; resubmit boolean := false;
  v_amt numeric; v_label text; v_cust uuid;
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id; new.profile_id := old.profile_id; new.created_at := old.created_at;
    -- Verknüpfung mit dem Lohn setzen nur die Lohnabrechnungen (payslip_claims_sync, payslip_claims_free)
    if coalesce(current_setting('trick2.claims', true), '') = '1' then new.updated_at := now(); return new; end if;
    new.payslip_id := old.payslip_id; new.km_rate := old.km_rate;
    -- Gelöschter Auftrag oder Kunde: der Verweis wird leer (on delete set null), das ist keine Änderung der Spesen
    o_job := case when new.job_id is null and old.job_id is not null and not exists (select 1 from jobs where id = old.job_id) then null else old.job_id end;
    o_cust := case when new.customer_id is null and old.customer_id is not null and not exists (select 1 from customers where id = old.customer_id) then null else old.customer_id end;
    content := (new.date, new.category, new.text, new.amount, new.km, new.job_id, new.customer_id, new.file_path)
      is distinct from (old.date, old.category, old.text, old.amount, old.km, o_job, o_cust, old.file_path);
  else
    if uid is not null then new.profile_id := uid; end if;
    if not public.person_in(new.company_id, new.profile_id) then raise exception 'Diese Person gehört nicht zur Firma.'; end if;
    new.status := 'offen'; new.reason := null; new.decided_by := null; new.decided_at := null;
    new.payout := null; new.payslip_id := null; new.paid_at := null; new.km_rate := null;
    new.created_at := now();
    content := true;
  end if;

  select coalesce(cs.km_rate, 0.70), case when cs.company_id is null then 0 else cs.exp_receipt_min end, coalesce(cs.exp_flats, '[]')
    into v_rate, v_min, v_flats
    from (select 1) x left join company_settings cs on cs.company_id = new.company_id;

  if content then
    if tg_op = 'UPDATE' and uid is not null then
      if old.profile_id <> uid then raise exception 'Spesen ändert nur die Person, die sie erfasst hat.' using errcode = '42501'; end if;
      if old.status not in ('offen', 'abgelehnt') then
        raise exception 'Genehmigte oder ausbezahlte Spesen lassen sich nicht mehr ändern.' using errcode = '42501';
      end if;
    end if;
    -- Abgelehnte Spesen korrigiert: wieder offen zur Freigabe
    if tg_op = 'UPDATE' and old.status = 'abgelehnt' then
      resubmit := true;
      new.status := 'offen'; new.reason := null; new.decided_by := null; new.decided_at := null; new.payout := null; new.paid_at := null;
    end if;

    new.text := nullif(btrim(regexp_replace(coalesce(new.text, ''), '\s+', ' ', 'g')), '');
    if new.date < date '2000-01-01' or new.date > current_date + 1 then
      raise exception 'Bitte das Datum prüfen (nicht in der Zukunft).' using errcode = '22023';
    end if;
    if new.category = 'km' then
      if new.km is null or new.km <= 0 then raise exception 'Bitte die gefahrenen Kilometer angeben.' using errcode = '22023'; end if;
      if new.text is null then raise exception 'Bitte die Strecke angeben (z. B. Winterthur – Zürich und zurück).' using errcode = '22023'; end if;
      if new.km_rate is null then new.km_rate := v_rate; end if;
      new.amount := round(new.km * new.km_rate, 2); new.vat_rate := 0;
    else
      new.km := null; new.km_rate := null;
    end if;
    if new.category = 'pauschale' and (tg_op = 'INSERT' or new.category is distinct from old.category or new.text is distinct from old.text or new.amount is distinct from old.amount) then
      select (f->>'amount')::numeric, btrim(f->>'label') into v_amt, v_label
        from jsonb_array_elements(case when jsonb_typeof(v_flats) = 'array' then v_flats else '[]'::jsonb end) f
        where lower(btrim(f->>'label')) = lower(coalesce(new.text, '')) limit 1;
      if v_label is null then raise exception 'Diese Pauschale gibt es im Spesenreglement nicht.' using errcode = '22023'; end if;
      new.text := v_label; new.amount := v_amt;
    end if;
    if new.category = 'pauschale' then new.vat_rate := 0; end if;

    -- Beleg: nur aus dem eigenen Ordner; Pflicht nach Reglement (nicht bei Kilometern und Pauschalen)
    if new.file_path is null then
      new.file_name := null;
    elsif tg_op = 'INSERT' or new.file_path is distinct from old.file_path then
      if new.file_path not like new.company_id::text || '/personal/' || new.profile_id::text || '/%' or new.file_path like '%..%' then
        raise exception 'Ungültiger Beleg.' using errcode = '22023';
      end if;
    end if;
    if new.category not in ('km', 'pauschale') and new.file_path is null and v_min is not null and new.amount > v_min then
      raise exception '%', case when v_min = 0 then 'Bitte den Beleg fotografieren oder hochladen.'
        else 'Über Fr. ' || to_char(v_min, 'FM999990.00') || ' braucht es einen Beleg. Bitte fotografieren oder hochladen.' end
        using errcode = '22023';
    end if;

    -- Auftrag und Kunde aus der eigenen Firma (der Auftrag bringt seinen Kunden mit)
    if new.job_id is not null and (tg_op = 'INSERT' or new.job_id is distinct from old.job_id) then
      select customer_id into v_cust from jobs where id = new.job_id and company_id = new.company_id;
      if not found then raise exception 'Auftrag nicht gefunden.' using errcode = '22023'; end if;
      if new.customer_id is null then new.customer_id := v_cust; end if;
    end if;
    if new.customer_id is not null and (tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id)
       and not exists (select 1 from customers where id = new.customer_id and company_id = new.company_id) then
      raise exception 'Kunde nicht gefunden.' using errcode = '22023';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    -- MWST-Satz (für die Vorsteuer): die Person, solange offen, oder wer freigibt, bis ausbezahlt
    if new.vat_rate is distinct from old.vat_rate and new.category not in ('km', 'pauschale') and uid is not null
       and not ((old.profile_id = uid and old.status in ('offen', 'abgelehnt'))
             or (public.can_spesen_approve() and old.status in ('offen', 'genehmigt') and old.payslip_id is null)) then
      raise exception 'Den MWST-Satz ändern die Person (solange offen) und wer Spesen freigibt.' using errcode = '42501';
    end if;

    if new.status is distinct from old.status and not resubmit then
      if uid is not null then
        if not public.can_spesen_approve() then
          raise exception 'Spesen freigeben dürfen der Admin und Personen mit «Spesen bearbeiten».' using errcode = '42501';
        end if;
        if old.profile_id = uid and not public.is_company_admin(new.company_id) then
          raise exception 'Eigene Spesen gibt eine andere Person frei.' using errcode = '42501';
        end if;
      end if;
      if old.payslip_id is not null then
        raise exception 'Diese Spesen sind in einer Lohnabrechnung. Bitte zuerst dort entfernen (neu berechnen).' using errcode = '22023';
      end if;
      if new.status = 'ausbezahlt' and old.status <> 'genehmigt' then
        raise exception 'Auszahlen lassen sich nur genehmigte Spesen.' using errcode = '22023';
      end if;
      if old.status = 'ausbezahlt' and new.status <> 'genehmigt' then
        raise exception 'Ausbezahlte Spesen lassen sich nur auf «genehmigt» zurücksetzen.' using errcode = '22023';
      end if;
      if new.status = 'genehmigt' then
        if old.status <> 'ausbezahlt' then new.decided_by := uid; new.decided_at := now(); new.reason := null;
        else new.decided_by := old.decided_by; new.decided_at := old.decided_at; new.reason := old.reason; end if;
        new.payout := null; new.paid_at := null;
      elsif new.status = 'abgelehnt' then
        new.reason := nullif(btrim(regexp_replace(coalesce(new.reason, ''), '\s+', ' ', 'g')), '');
        if new.reason is null then raise exception 'Bitte einen Grund für die Ablehnung angeben.' using errcode = '22023'; end if;
        new.decided_by := uid; new.decided_at := now(); new.payout := null; new.paid_at := null;
      elsif new.status = 'offen' then
        new.decided_by := null; new.decided_at := null; new.reason := null; new.payout := null; new.paid_at := null;
      else  -- separat ausbezahlt (bar, Überweisung)
        new.decided_by := old.decided_by; new.decided_at := old.decided_at; new.reason := old.reason;
        new.payout := 'separat'; new.paid_at := coalesce(new.paid_at, current_date);
        if new.paid_at < new.date or new.paid_at > current_date + 1 then
          raise exception 'Bitte das Datum der Auszahlung prüfen.' using errcode = '22023';
        end if;
      end if;
    elsif not resubmit then
      new.decided_by := old.decided_by; new.decided_at := old.decided_at; new.reason := old.reason;
      new.payout := old.payout; new.paid_at := old.paid_at;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.expense_claims_guard() from public, anon, authenticated;
drop trigger if exists expense_claims_guard on public.expense_claims;
create trigger expense_claims_guard before insert or update on public.expense_claims
  for each row execute function public.expense_claims_guard();

alter table public.expense_claims enable row level security;
grant select, insert, update, delete on public.expense_claims to authenticated;
revoke all on public.expense_claims from anon;
drop policy if exists claims_read on public.expense_claims;
create policy claims_read on public.expense_claims for select to authenticated
  using (company_id = public.my_company()
    and ((public.has_module('spesen') and (profile_id = auth.uid() or public.can_spesen_approve())) or public.can_payroll()));
drop policy if exists claims_ins on public.expense_claims;
create policy claims_ins on public.expense_claims for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('spesen') and profile_id = auth.uid());
drop policy if exists claims_upd on public.expense_claims;
create policy claims_upd on public.expense_claims for update to authenticated
  using (company_id = public.my_company() and public.has_module('spesen') and (profile_id = auth.uid() or public.can_spesen_approve()))
  with check (company_id = public.my_company());
drop policy if exists claims_del on public.expense_claims;
create policy claims_del on public.expense_claims for delete to authenticated
  using (company_id = public.my_company() and public.has_module('spesen')
    and ((profile_id = auth.uid() and status in ('offen', 'abgelehnt')) or (public.is_company_admin(company_id) and payslip_id is null)));

-- ---------- Belegdateien ----------
-- Sehen: wer Spesen freigibt und die Lohnverwaltung (die Person selbst ohnehin, eigener Ordner)
create or replace function public.claim_file_ok(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select (public.can_spesen_approve() or public.can_payroll()) and exists (
    select 1 from expense_claims c where c.file_path = p and c.company_id = public.my_company())
$$;
revoke all on function public.claim_file_ok(text) from public, anon;
grant execute on function public.claim_file_ok(text) to authenticated;

-- Beleg genehmigter oder ausbezahlter Spesen bleibt (auch die Person selbst löscht ihn nicht mehr)
create or replace function public.claim_file_locked(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from expense_claims c where c.file_path = p and c.status in ('genehmigt', 'ausbezahlt'))
$$;
revoke all on function public.claim_file_locked(text) from public, anon;
grant execute on function public.claim_file_locked(text) to authenticated;

drop policy if exists files_read_claims on storage.objects;
create policy files_read_claims on storage.objects for select to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text and public.claim_file_ok(name));

drop policy if exists files_delete on storage.objects;
create policy files_delete on storage.objects for delete to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text
  and ((storage.foldername(name))[2] = 'shared'
    or ((storage.foldername(name))[3] = auth.uid()::text or public.has_module('mitarbeiterbereich', true)))
  and (public.is_company_admin(public.my_company())
    or not exists (select 1 from public.company_settings s where s.logo_path = storage.objects.name))
  and not public.claim_file_locked(name));

-- ---------- Spesen in der Lohnabrechnung ----------
-- Vor dem Speichern: Zeilen mit «claims» enthalten nur genehmigte Spesen der Person bis Ende des Lohnmonats,
-- die in keiner anderen Abrechnung stehen; der Betrag ist immer die Summe dieser Spesen. Leere Zeilen fallen weg.
create or replace function public.payslip_claims_fix() returns trigger
language plpgsql security definer set search_path = public as $$
declare l jsonb; out jsonb := '[]'; ids uuid[]; ok uuid[]; seen uuid[] := '{}'; s numeric;
  m_end date;
begin
  -- der Monat einer bestehenden Abrechnung bleibt (pay_guard), also zählt dessen Ende
  m_end := (date_trunc('month', case when tg_op = 'UPDATE' then old.month else new.month end) + interval '1 month - 1 day')::date;
  if jsonb_typeof(new.lines) is distinct from 'array' then return new; end if;   -- pay_guard meldet den Fehler
  if not exists (select 1 from jsonb_array_elements(new.lines) x where jsonb_typeof(x) = 'object' and x ? 'claims') then return new; end if;
  for l in select * from jsonb_array_elements(new.lines) loop
    if jsonb_typeof(l) = 'object' and l ? 'claims' then
      ids := array(select (e #>> '{}')::uuid from jsonb_array_elements(case when jsonb_typeof(l->'claims') = 'array' then l->'claims' else '[]'::jsonb end) e
        where jsonb_typeof(e) = 'string' and (e #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
      ok := array(select c.id from expense_claims c
        where c.id = any(ids) and not (c.id = any(seen)) and c.company_id = new.company_id and c.profile_id = new.profile_id
          and c.status in ('genehmigt', 'ausbezahlt') and (c.payslip_id is null or c.payslip_id = new.id)
          and coalesce(c.payout, 'lohn') = 'lohn' and c.date <= m_end
        order by c.date, c.id);
      if cardinality(ok) > 0 then
        select sum(amount) into s from expense_claims where id = any(ok);
        out := out || jsonb_build_array(l || jsonb_build_object('kind', 'spesen', 'claims', to_jsonb(ok), 'amount', round(s, 2)));
        seen := seen || ok;
      end if;
    else
      out := out || jsonb_build_array(l);
    end if;
  end loop;
  new.lines := out;
  return new;
end $$;
revoke all on function public.payslip_claims_fix() from public, anon, authenticated;
drop trigger if exists payslips_claims on public.payslips;   -- läuft vor payslips_guard (Summen aus den Zeilen)
create trigger payslips_claims before insert or update on public.payslips
  for each row execute function public.payslip_claims_fix();

-- Nach dem Speichern: Spesen mit der Abrechnung verknüpfen; mit der Freigabe des Lohns «ausbezahlt»
create or replace function public.payslip_claims_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  if tg_op = 'UPDATE' and new.lines = old.lines and new.status = old.status then return null; end if;
  ids := array(select (e #>> '{}')::uuid from jsonb_array_elements(new.lines) l,
    jsonb_array_elements(case when jsonb_typeof(l) = 'object' and jsonb_typeof(l->'claims') = 'array' then l->'claims' else '[]'::jsonb end) e);
  perform set_config('trick2.claims', '1', true);
  update expense_claims set payslip_id = null, payout = null, paid_at = null, status = 'genehmigt'
    where payslip_id = new.id and not (id = any(ids));
  update expense_claims set payslip_id = new.id, payout = 'lohn',
      status = case when new.status = 'freigegeben' then 'ausbezahlt' else 'genehmigt' end,
      paid_at = case when new.status = 'freigegeben' then coalesce((new.released_at at time zone 'Europe/Zurich')::date, current_date) end
    where id = any(ids) and company_id = new.company_id and profile_id = new.profile_id;
  perform set_config('trick2.claims', '', true);
  return null;
end $$;
revoke all on function public.payslip_claims_sync() from public, anon, authenticated;
drop trigger if exists payslips_claims_sync on public.payslips;
create trigger payslips_claims_sync after insert or update on public.payslips
  for each row execute function public.payslip_claims_sync();

-- Abrechnung gelöscht: ihre Spesen sind wieder genehmigt und warten auf den nächsten Lohn
create or replace function public.payslip_claims_free() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('trick2.claims', '1', true);
  update expense_claims set payslip_id = null, payout = null, paid_at = null, status = 'genehmigt' where payslip_id = old.id;
  perform set_config('trick2.claims', '', true);
  return old;
end $$;
revoke all on function public.payslip_claims_free() from public, anon, authenticated;
drop trigger if exists payslips_claims_free on public.payslips;
create trigger payslips_claims_free before delete on public.payslips
  for each row execute function public.payslip_claims_free();

-- ---------- Cockpit: Spesen als eigene Kostenart ----------
-- Wie in 0015, aber Lohnzeilen aus Spesen zählen nicht mehr zu den Löhnen; dafür kommen die genehmigten
-- und ausbezahlten Spesen nach Datum dazu (mit MWST-Satz für die Vorsteuer).
create or replace function public.cockpit_data(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  co uuid := public.my_company();
  out jsonb;
begin
  if co is null or not public.has_module('cockpit') then
    raise exception 'Kein Zugriff auf das Cockpit.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 1200 then
    raise exception 'Ungültiger Zeitraum.' using errcode = '22023';
  end if;
  with inv as (
    select i.* from invoices i
    where i.company_id = co
      and (i.date between p_from and p_to or (i.kind = 'rechnung' and i.status = 'versendet') or i.paid_at between p_from and p_to)
  ), jb as (
    select j.* from jobs j
    where j.company_id = co and (j.date between p_from and p_to or j.id in (select job_id from inv where job_id is not null))
  )
  select jsonb_build_object(
    'invoices', coalesce((select jsonb_agg(jsonb_build_object(
        'id', i.id, 'kind', i.kind, 'number', i.number, 'title', i.title, 'status', i.status, 'date', i.date,
        'due_date', i.due_date, 'paid_at', i.paid_at, 'customer_id', i.customer_id, 'job_id', i.job_id,
        'seller_id', i.seller_id, 'contract_id', i.contract_id, 'vat_rate', i.vat_rate, 'lines', i.lines) order by i.date) from inv i), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object(
        'id', j.id, 'title', j.title, 'customer_id', j.customer_id, 'assignee_id', j.assignee_id, 'team_ids', j.team_ids,
        'date', j.date, 'start_time', j.start_time, 'end_time', j.end_time, 'status', j.status, 'contract_id', j.contract_id) order by j.date) from jb j), '[]'::jsonb),
    'time', coalesce((select jsonb_agg(jsonb_build_object(
        'profile_id', t.profile_id, 'date', t.date, 'start_time', t.start_time, 'end_time', t.end_time,
        'break_min', t.break_min, 'job_id', t.job_id))
      from time_entries t where t.company_id = co and (t.date between p_from and p_to or t.job_id in (select id from jb))), '[]'::jsonb),
    -- Materialverbrauch (Abgänge im Lager) zum Einkaufspreis
    'material', coalesce((select jsonb_agg(jsonb_build_object(
        'date', (m.created_at at time zone 'Europe/Zurich')::date, 'job_id', m.job_id, 'cost', round(-m.qty * coalesce(s.price, 0), 2)))
      from stock_moves m join stock_items s on s.id = m.item_id
      where m.company_id = co and m.qty < 0
        and ((m.created_at at time zone 'Europe/Zurich')::date between p_from and p_to or m.job_id in (select id from jb))), '[]'::jsonb),
    -- Löhne: Summe pro Monat (alle Monate, damit Monate ohne Abrechnung geschätzt werden können)
    'wages', coalesce((select jsonb_agg(jsonb_build_object('month', w.month, 'gross', w.gross, 'extra', w.extra, 'n', w.n) order by w.month) from (
        select p.month, sum(p.gross) as gross,
          sum(coalesce((select sum((l->>'amount')::numeric) from jsonb_array_elements(case when jsonb_typeof(p.lines) = 'array' then p.lines else '[]'::jsonb end) l
                        where l->>'kind' = 'spesen' and not (l ? 'claims')), 0) + coalesce(ps.bvg_amount, 0)) as extra,
          count(*) as n
        from payslips p left join pay_settings ps on ps.profile_id = p.profile_id
        where p.company_id = co group by p.month) w), '[]'::jsonb),
    'vehicles', coalesce((select jsonb_agg(x) from (
        select jsonb_build_object('date', r.date, 'cost', r.amount) x from vehicle_receipts r
          where r.company_id = co and r.amount is not null and r.date between p_from and p_to
        union all
        select jsonb_build_object('date', l.date, 'cost', l.cost) from service_logs l
          where l.company_id = co and l.vehicle_id is not null and l.cost is not null and l.date between p_from and p_to) v), '[]'::jsonb),
    'machines', coalesce((select jsonb_agg(jsonb_build_object('date', l.date, 'cost', l.cost)) from service_logs l
        where l.company_id = co and l.machine_id is not null and l.cost is not null and l.date between p_from and p_to), '[]'::jsonb),
    'ads', coalesce((select jsonb_agg(jsonb_build_object('month', a.month, 'amount', a.amount)) from ad_costs a
        where a.company_id = co and a.month between date_trunc('month', p_from)::date and p_to), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('date', e.date, 'category', e.category, 'amount', e.amount, 'vat_rate', e.vat_rate)) from expenses e
        where e.company_id = co and e.date between p_from and p_to), '[]'::jsonb),
    'spesen', coalesce((select jsonb_agg(jsonb_build_object('date', c.date, 'category', c.category, 'amount', c.amount, 'vat_rate', c.vat_rate)) from expense_claims c
        where c.company_id = co and c.status in ('genehmigt', 'ausbezahlt') and c.date between p_from and p_to), '[]'::jsonb),
    'customers', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name)) from customers c
        where c.company_id = co and c.id in (select customer_id from inv union select customer_id from jb)), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'workload', coalesce(ps.workload, 100)) order by p.full_name)
        from profiles p left join pay_settings ps on ps.profile_id = p.id
        where p.company_id = co and p.active and p.role <> 'superadmin'), '[]'::jsonb),
    'settings', (select jsonb_build_object('weekly_hours', coalesce(cs.weekly_hours, 42), 'hour_cost', cs.hour_cost,
                   'employer_pct', coalesce((select pc.ahv_pct + pc.alv_pct from pay_company pc where pc.company_id = co), 6.4))
                 from (select 1) x left join company_settings cs on cs.company_id = co)
  ) into out;
  return out;
end $$;
revoke all on function public.cockpit_data(date, date) from public, anon;
grant execute on function public.cockpit_data(date, date) to authenticated;

-- Verweise auf gelöschte Aufträge, Kunden, Personen und Abrechnungen leeren (siehe 0016)
select public.refs_gone_install();
