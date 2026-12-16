-- =====================================================================
-- Trick2 · Abwesenheiten: Ferien- und Abwesenheitsanträge
-- Nach 0001–0043 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Kein neues Modul: Mitarbeitende beantragen Ferien oder melden eine Abwesenheit im Mitarbeiterbereich (Krankheit, Unfall,
-- Militär/Zivilschutz, Weiterbildung, Kompensation von Überstunden, bezahlter oder unbezahlter Urlaub). Wer die Person in
-- der Personalplanung plant (Admin, Teamleitung ihrer Gruppe oder mit «bearbeiten» für diese Person), bewilligt oder
-- lehnt ab (mit Begründung) und kann Abwesenheiten auch direkt erfassen, z. B. eine Krankmeldung am Telefon.
-- Sich selbst bewilligt nur der Admin.
-- Bewilligte Ferien bucht die Datenbank als Ferientage bei den Löhnen (leave_entries); wird die Bewilligung widerrufen,
-- verschwindet die Buchung wieder. Status nur über absence_decide.
-- Wer Einsätze oder Schichten plant, sieht über absent_people, wer abwesend ist; den Grund (z. B. Krankheit) sieht nur,
-- wer die Person plant, die Lohnverwaltung und die Person selbst.
-- =====================================================================

-- ---------- 1) Tabelle ----------
create table if not exists public.absences (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.my_company() references public.companies(id) on delete cascade,
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  kind        text not null default 'ferien'
              check (kind in ('ferien', 'kompensation', 'krank', 'unfall', 'militaer', 'weiterbildung', 'frei', 'unbezahlt')),
  date_from   date not null,
  date_to     date not null,
  days        numeric not null,
  note        text not null default '' check (length(note) <= 300),
  status      text not null default 'offen' check (status in ('offen', 'bewilligt', 'abgelehnt', 'zurueckgezogen')),
  reply       text not null default '' check (length(reply) <= 300),
  decided_by  uuid references public.profiles(id) on delete set null,
  decided_at  timestamptz,
  leave_id    uuid references public.leave_entries(id) on delete set null,
  created_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint absences_range check (date_to >= date_from and date_to - date_from <= 366),
  constraint absences_days check (days > 0 and days * 2 = floor(days * 2) and days <= date_to - date_from + 1)
);
create index if not exists absences_company_idx on public.absences (company_id, date_from);
create index if not exists absences_profile_idx on public.absences (profile_id, date_from);
alter table public.absences enable row level security;
grant select, insert, update, delete on public.absences to authenticated;

-- ---------- 2) Wer plant (und bewilligt) die Abwesenheiten einer Person? ----------
-- Admin: alle der Firma. Sonst mit Personalplanung «bearbeiten»: Mitglieder der eigenen Gruppen und die freigegebenen Personen.
-- Sich selbst nur der Admin.
create or replace function public.can_plan_person(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select pid is not null and exists (select 1 from profiles o where o.id = pid and o.company_id = public.my_company() and o.role <> 'superadmin')
    and (public.is_company_admin(public.my_company())
      or (pid <> auth.uid() and public.has_module('personalplanung', true)
          and (public.leads_person(pid) or public.can_person('personalplanung', pid, 'bearbeiten'))))
$$;
revoke all on function public.can_plan_person(uuid) from public, anon;
grant execute on function public.can_plan_person(uuid) to authenticated;

-- ---------- 3) Prüfungen ----------
create or replace function public.absences_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_decide boolean := coalesce(current_setting('trick2.absence_decide', true), '') = 'on';
  v_other  absences;
  v_l uuid; v_d uuid; v_c uuid;
begin
  if tg_op = 'UPDATE' then
    -- Aus der Datenbank selbst (Ferienbuchung verknüpfen, Buchung oder Person gelöscht → leer): nur das zulassen
    if pg_trigger_depth() > 1 then
      v_l := new.leave_id; v_d := new.decided_by; v_c := new.created_by;
      new := old;
      new.leave_id := v_l; new.decided_by := v_d; new.created_by := v_c;
      return new;
    end if;
    new.company_id := old.company_id; new.profile_id := old.profile_id; new.created_by := old.created_by; new.created_at := old.created_at;
    if not v_decide then
      new.status := old.status; new.reply := old.reply; new.decided_by := old.decided_by; new.decided_at := old.decided_at; new.leave_id := old.leave_id;
      if old.status <> 'offen' and (new.kind, new.date_from, new.date_to, new.days, new.note)
         is distinct from (old.kind, old.date_from, old.date_to, old.days, old.note) then
        raise exception 'Nur offene Anträge lassen sich ändern.';
      end if;
    end if;
  else
    new.created_by := auth.uid(); new.created_at := now(); new.leave_id := null;
    if new.status = 'bewilligt' and public.can_plan_person(new.profile_id) then
      -- Wer die Person plant, erfasst die Abwesenheit gleich bewilligt (z. B. Krankmeldung am Telefon)
      new.decided_by := auth.uid(); new.decided_at := now(); new.reply := '';
    else
      new.status := 'offen'; new.decided_by := null; new.decided_at := null; new.reply := '';
    end if;
  end if;
  new.updated_at := now();
  new.note := btrim(coalesce(new.note, ''));
  if not public.person_in(new.company_id, new.profile_id) then raise exception 'Diese Person gehört nicht zur Firma.'; end if;
  if tg_op = 'INSERT' and not exists (select 1 from profiles where id = new.profile_id and active) then
    raise exception 'Für geschlossene Konten lassen sich keine Abwesenheiten erfassen.';
  end if;
  if new.date_to < new.date_from then raise exception 'Das Enddatum liegt vor dem Beginn.'; end if;
  if new.date_to - new.date_from > 366 then raise exception 'Eine Abwesenheit dauert höchstens ein Jahr.'; end if;
  if new.days <= 0 or new.days * 2 <> floor(new.days * 2) or new.days > new.date_to - new.date_from + 1 then
    raise exception 'Ungültige Anzahl Tage (in halben Tagen, höchstens so viele wie Kalendertage).';
  end if;
  -- Keine zwei offenen oder bewilligten Abwesenheiten derselben Person zur gleichen Zeit
  if new.status in ('offen', 'bewilligt') then
    select * into v_other from absences a
    where a.profile_id = new.profile_id and a.id <> new.id and a.status in ('offen', 'bewilligt')
      and a.date_from <= new.date_to and a.date_to >= new.date_from
    order by a.date_from limit 1;
    if found then
      raise exception '%', format('Für diese Zeit gibt es schon eine Abwesenheit (%s – %s).', to_char(v_other.date_from, 'DD.MM.YYYY'), to_char(v_other.date_to, 'DD.MM.YYYY'));
    end if;
  end if;
  return new;
end $$;
drop trigger if exists absences_guard on public.absences;
create trigger absences_guard before insert or update on public.absences for each row execute function public.absences_guard();

-- Bewilligte Ferien als Ferientage bei den Löhnen buchen (beim Erfassen mit Bewilligung oder über absence_decide);
-- beim Widerrufen oder Löschen verschwindet die Buchung wieder
create or replace function public.absences_book() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_leave uuid;
begin
  if tg_op = 'DELETE' then
    if old.leave_id is not null then delete from leave_entries where id = old.leave_id; end if;
    return null;
  end if;
  if new.status = 'bewilligt' and new.kind = 'ferien' and new.leave_id is null
     and (tg_op = 'INSERT' or old.status is distinct from 'bewilligt') then
    insert into leave_entries (company_id, profile_id, kind, date, date_to, amount, note, created_by)
    values (new.company_id, new.profile_id, 'ferien', new.date_from, new.date_to, new.days,
            left('Ferien bewilligt' || case when new.note <> '' then ': ' || new.note else '' end, 300), new.decided_by)
    returning id into v_leave;
    update absences set leave_id = v_leave where id = new.id;
  elsif tg_op = 'UPDATE' and old.status = 'bewilligt' and new.status <> 'bewilligt' and old.leave_id is not null then
    delete from leave_entries where id = old.leave_id;
  end if;
  return null;
end $$;
drop trigger if exists absences_book on public.absences;
create trigger absences_book after insert or update of status or delete on public.absences for each row execute function public.absences_book();
revoke all on function public.absences_guard() from public, anon, authenticated;
revoke all on function public.absences_book() from public, anon, authenticated;

-- ---------- 4) Rechte ----------
drop policy if exists absences_read on public.absences;
create policy absences_read on public.absences for select to authenticated
  using (company_id = public.my_company() and (profile_id = auth.uid() or public.can_plan_person(profile_id) or public.can_payroll()));
drop policy if exists absences_ins on public.absences;
create policy absences_ins on public.absences for insert to authenticated
  with check (company_id = public.my_company()
    and ((profile_id = auth.uid() and public.has_module('mitarbeiterbereich')) or public.can_plan_person(profile_id)));
drop policy if exists absences_upd on public.absences;
create policy absences_upd on public.absences for update to authenticated
  using (company_id = public.my_company() and ((profile_id = auth.uid() and public.has_module('mitarbeiterbereich')) or public.can_plan_person(profile_id)))
  with check (company_id = public.my_company());
drop policy if exists absences_del on public.absences;
create policy absences_del on public.absences for delete to authenticated
  using (company_id = public.my_company() and public.can_plan_person(profile_id)
    and (public.is_company_admin(company_id) or public.has_module_del('personalplanung')));

-- ---------- 5) Bewilligen, ablehnen, widerrufen, zurückziehen ----------
-- bewilligt: wer die Person plant (nur offene Anträge). abgelehnt: wer die Person plant, mit Begründung; bei bewilligten
-- heisst das «widerrufen». zurueckgezogen: die Person selbst, solange der Antrag offen ist.
create or replace function public.absence_decide(p_id uuid, p_status text, p_reply text default '') returns void
language plpgsql security definer set search_path = public as $$
declare a absences; v_reply text := btrim(coalesce(p_reply, ''));
begin
  select * into a from absences where id = p_id and company_id = public.my_company();
  if not found or not (a.profile_id = auth.uid() or public.can_plan_person(a.profile_id)) then raise exception 'Abwesenheit nicht gefunden.'; end if;
  if p_status not in ('bewilligt', 'abgelehnt', 'zurueckgezogen') then raise exception 'Ungültiger Status.'; end if;
  if length(v_reply) > 300 then raise exception 'Die Antwort ist zu lang (höchstens 300 Zeichen).'; end if;
  if p_status = 'zurueckgezogen' then
    if a.profile_id <> auth.uid() then raise exception 'Zurückziehen kann nur die Person selbst.'; end if;
    if a.status <> 'offen' then raise exception 'Nur offene Anträge lassen sich zurückziehen.'; end if;
  else
    if not public.can_plan_person(a.profile_id) then
      raise exception 'Bewilligen dürfen der Admin und wer die Person in der Personalplanung plant.';
    end if;
    if p_status = 'bewilligt' and a.status <> 'offen' then raise exception 'Nur offene Anträge lassen sich bewilligen.'; end if;
    if p_status = 'abgelehnt' and a.status not in ('offen', 'bewilligt') then raise exception 'Dieser Antrag ist schon erledigt.'; end if;
    if p_status = 'abgelehnt' and length(v_reply) < 3 then raise exception 'Bitte den Grund angeben.'; end if;
  end if;
  perform set_config('trick2.absence_decide', 'on', true);
  update absences set status = p_status, reply = v_reply,
    decided_by = case when p_status = 'zurueckgezogen' then null else auth.uid() end,
    decided_at = case when p_status = 'zurueckgezogen' then null else now() end
  where id = a.id;
  perform set_config('trick2.absence_decide', 'off', true);
end $$;
revoke all on function public.absence_decide(uuid, text, text) from public, anon;
grant execute on function public.absence_decide(uuid, text, text) to authenticated;

-- ---------- 6) Wer ist abwesend? (für die Einsatz- und Personalplanung) ----------
-- Bewilligte Abwesenheiten aller aktiven Personen der Firma; offene Anträge nur für die, die bewilligen dürfen.
-- Den Grund zeigt die Funktion nur, wer ihn ohnehin lesen darf; sonst «abwesend».
create or replace function public.absent_people(p_from date, p_to date)
returns table (profile_id uuid, date_from date, date_to date, kind text, status text)
language sql stable security definer set search_path = public as $$
  select a.profile_id, a.date_from, a.date_to,
    case when a.profile_id = auth.uid() or public.can_plan_person(a.profile_id) or public.can_payroll() then a.kind else 'abwesend' end,
    a.status
  from absences a join profiles p on p.id = a.profile_id and p.active
  where a.company_id = public.my_company()
    and (public.has_module('einsatzplanung') or public.has_module('personalplanung'))
    and p_to - p_from between 0 and 400
    and a.date_from <= p_to and a.date_to >= p_from
    and (a.status = 'bewilligt' or (a.status = 'offen' and public.can_plan_person(a.profile_id)))
  order by a.date_from
$$;
revoke all on function public.absent_people(date, date) from public, anon;
grant execute on function public.absent_people(date, date) to authenticated;

notify pgrst, 'reload schema';
