-- =====================================================================
-- Trick2 · 0019 · Lizenzen schaltet nur Trick2 frei
-- Bisher konnte der Firmen-Admin die Anzahl Lizenzen selbst erhöhen (set_license_count).
-- Neu: Nur der Superadmin ändert Lizenzen, Preis, Status und Abo. Der Firmen-Admin fordert
-- weitere Lizenzen an (license_requests); der Superadmin schaltet sie nach der Bezahlung frei
-- oder lehnt ab. Mehr aktive Benutzer als Lizenzen verhindert weiterhin enforce_license (0001).
-- Lauffähig auch ein zweites Mal.
-- =====================================================================

-- 1) Anzahl Lizenzen ändert nur noch der Superadmin
create or replace function public.set_license_count(p_company uuid, p_count int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_superadmin() then
    raise exception 'Nicht erlaubt: Lizenzen schaltet nur Trick2 frei. Bitte weitere Lizenzen anfordern.';
  end if;
  if p_count < 1 or p_count > 500 then raise exception 'Bitte 1 bis 500 Lizenzen wählen.'; end if;
  update companies set license_count = p_count where id = p_company;
end $$;

-- 2) Zusätzlicher Riegel: Lizenzen, Preis, Status und Abo einer Firma ändern nur Superadmin und Service-Rolle,
--    auch falls später eine Regel Firmen-Admins andere Felder der Firma ändern lässt
create or replace function public.guard_company_billing() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_superadmin() then return new; end if;
  if new.license_count is distinct from old.license_count or new.price_per_license is distinct from old.price_per_license
     or new.status is distinct from old.status or new.subscription_until is distinct from old.subscription_until then
    raise exception 'Nicht erlaubt: Lizenzen, Preis und Abo ändert nur Trick2.';
  end if;
  return new;
end $$;
drop trigger if exists companies_billing_guard on public.companies;
create trigger companies_billing_guard before update on public.companies
  for each row execute function public.guard_company_billing();

-- 3) Anfragen für weitere Lizenzen
create table if not exists public.license_requests (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null references public.companies(id) on delete cascade,
  requested_by      uuid references public.profiles(id) on delete set null,
  requested_by_name text not null,
  additional        int  not null check (additional between 1 and 200),
  note              text not null default '' check (char_length(note) <= 500),
  licenses_before   int  not null,
  status            text not null default 'offen' check (status in ('offen', 'freigeschaltet', 'abgelehnt', 'zurueckgezogen')),
  granted           int  check (granted between 1 and 200),
  answer            text not null default '' check (char_length(answer) <= 500),
  created_at        timestamptz not null default now(),
  handled_at        timestamptz,
  handled_by_name   text
);
-- Pro Firma höchstens eine offene Anfrage
create unique index if not exists license_requests_one_open on public.license_requests(company_id) where status = 'offen';
create index if not exists license_requests_company on public.license_requests(company_id, created_at desc);

alter table public.license_requests enable row level security;
drop policy if exists license_requests_read on public.license_requests;
-- Lesen: Superadmin alle, Firmen-Admin die eigene Firma. Schreiben nur über die Funktionen unten.
create policy license_requests_read on public.license_requests for select to authenticated
  using (public.is_superadmin() or public.is_company_admin(company_id));
revoke all on public.license_requests from anon, authenticated;
grant select on public.license_requests to authenticated;

-- Firmen-Admin: weitere Lizenzen anfordern. Gibt es schon eine offene Anfrage, wird sie ersetzt.
create or replace function public.request_licenses(p_additional int, p_note text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare
  cid uuid := public.my_company();
  who text := public.actor_name();
  n   text := left(btrim(regexp_replace(coalesce(p_note, ''), '[[:cntrl:]]+', ' ', 'g')), 500);
  lic int; rid uuid;
begin
  if cid is null or not public.is_company_admin(cid) then
    raise exception 'Nicht erlaubt: Weitere Lizenzen fordert die Administration der Firma an.';
  end if;
  if p_additional is null or p_additional < 1 or p_additional > 200 then
    raise exception 'Bitte 1 bis 200 weitere Lizenzen wählen.';
  end if;
  select license_count into lic from companies where id = cid;
  if lic + p_additional > 500 then raise exception 'Höchstens 500 Lizenzen pro Firma.'; end if;
  update license_requests set additional = p_additional, note = n, requested_by = auth.uid(), requested_by_name = who,
         licenses_before = lic, created_at = now()
   where company_id = cid and status = 'offen' returning id into rid;
  if rid is null then
    insert into license_requests(company_id, requested_by, requested_by_name, additional, note, licenses_before)
    values (cid, auth.uid(), who, p_additional, n, lic) returning id into rid;
  end if;
  insert into audit_log(company_id, actor_id, actor_name, action)
  values (cid, auth.uid(), who, 'Lizenzen angefordert: ' || p_additional || ' weitere (bisher ' || lic || ')');
  return rid;
end $$;

-- Firmen-Admin: offene Anfrage zurückziehen
create or replace function public.withdraw_license_request(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q license_requests;
begin
  select * into q from license_requests where id = p_id;
  if q.id is null or not public.is_company_admin(q.company_id) then raise exception 'Nicht erlaubt.'; end if;
  if q.status <> 'offen' then raise exception 'Diese Anfrage ist nicht mehr offen.'; end if;
  update license_requests set status = 'zurueckgezogen', handled_at = now(), handled_by_name = public.actor_name() where id = p_id;
  insert into audit_log(company_id, actor_id, actor_name, action)
  values (q.company_id, auth.uid(), public.actor_name(), 'Lizenzanfrage zurückgezogen (' || q.additional || ' weitere)');
end $$;

-- Superadmin: Anfrage freischalten (Anzahl anpassbar) oder ablehnen
create or replace function public.handle_license_request(p_id uuid, p_approve boolean, p_granted int default null, p_answer text default '')
returns void
language plpgsql security definer set search_path = public as $$
declare
  q   license_requests;
  g   int;
  lic int;
  a   text := left(btrim(regexp_replace(coalesce(p_answer, ''), '[[:cntrl:]]+', ' ', 'g')), 500);
begin
  if not public.is_superadmin() then raise exception 'Nicht erlaubt.'; end if;
  select * into q from license_requests where id = p_id for update;
  if q.id is null then raise exception 'Anfrage nicht gefunden.'; end if;
  if q.status <> 'offen' then raise exception 'Diese Anfrage ist nicht mehr offen.'; end if;
  select license_count into lic from companies where id = q.company_id for update;
  if p_approve then
    g := coalesce(p_granted, q.additional);
    if g < 1 or g > 200 then raise exception 'Bitte 1 bis 200 Lizenzen freischalten.'; end if;
    if lic + g > 500 then raise exception 'Höchstens 500 Lizenzen pro Firma.'; end if;
    update companies set license_count = lic + g where id = q.company_id;  -- «Lizenzen x → y» schreibt der Trigger ins Protokoll
    update license_requests set status = 'freigeschaltet', granted = g, answer = a, handled_at = now(), handled_by_name = public.actor_name()
     where id = p_id;
    insert into audit_log(company_id, actor_id, actor_name, action)
    values (q.company_id, auth.uid(), public.actor_name(), 'Lizenzanfrage freigeschaltet: ' || g || ' weitere, jetzt ' || (lic + g));
  else
    update license_requests set status = 'abgelehnt', answer = a, handled_at = now(), handled_by_name = public.actor_name() where id = p_id;
    insert into audit_log(company_id, actor_id, actor_name, action)
    values (q.company_id, auth.uid(), public.actor_name(), 'Lizenzanfrage abgelehnt (' || q.additional || ' weitere)' || case when a <> '' then ': ' || a else '' end);
  end if;
end $$;

revoke all on function public.request_licenses(int, text) from public, anon;
revoke all on function public.withdraw_license_request(uuid) from public, anon;
revoke all on function public.handle_license_request(uuid, boolean, int, text) from public, anon;
revoke all on function public.set_license_count(uuid, int) from public, anon;
grant execute on function public.request_licenses(int, text) to authenticated;
grant execute on function public.withdraw_license_request(uuid) to authenticated;
grant execute on function public.handle_license_request(uuid, boolean, int, text) to authenticated;
grant execute on function public.set_license_count(uuid, int) to authenticated;
