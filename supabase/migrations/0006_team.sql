-- =====================================================================
-- Trick2 · Mehrere Mitarbeitende pro Auftrag
-- Nach 0001 bis 0005 im SQL Editor ausführen. Darf mehrmals laufen.
--
-- Ein Auftrag hat weiterhin eine verantwortliche Person (assignee_id) und neu
-- beliebig viele weitere Mitarbeitende (team_ids), z. B. für Arbeiten zu zweit.
-- Alle Eingeteilten sehen den Auftrag unter «Meine Einsätze», dürfen den Status
-- melden und den Rapport abschliessen. Auf dem Rechnungsentwurf zählt die
-- Arbeitszeit pro Person (zu zweit doppelt so viele Stunden).
-- =====================================================================

alter table public.jobs add column if not exists team_ids uuid[] not null default '{}';
alter table public.jobs drop constraint if exists jobs_team_size;
alter table public.jobs add constraint jobs_team_size check (cardinality(team_ids) <= 20);
create index if not exists jobs_team_idx on public.jobs using gin (team_ids);

-- Aufräumen: ohne Doppelte und ohne gelöschte Personen, verantwortliche Person nicht nochmals
-- in der Liste, ohne verantwortliche Person wird die erste weitere Person verantwortlich.
-- Alle müssen zur Firma des Auftrags gehören.
create or replace function public.jobs_team_norm() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.team_ids := coalesce(array(
    select x from unnest(coalesce(new.team_ids, '{}')) with ordinality u(x, n)
    where x is not null and exists (select 1 from profiles p where p.id = x)
    group by x order by min(n)), '{}');
  if new.assignee_id is null and cardinality(new.team_ids) > 0 then
    new.assignee_id := new.team_ids[1];
  end if;
  new.team_ids := array_remove(new.team_ids, new.assignee_id);
  if exists (select 1 from unnest(new.team_ids) x
             where not exists (select 1 from profiles p where p.id = x and p.company_id = new.company_id)) then
    raise exception 'Mitarbeitende gehören nicht zu dieser Firma.';
  end if;
  return new;
end $$;
drop trigger if exists jobs_team_norm on public.jobs;
create trigger jobs_team_norm before insert or update on public.jobs
  for each row execute function public.jobs_team_norm();

-- Wird ein Login gelöscht (z. B. im Supabase-Dashboard), verschwindet die Person aus allen Teams
create or replace function public.jobs_team_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update jobs set team_ids = array_remove(team_ids, old.id) where old.id = any(team_ids);
  return old;
end $$;
drop trigger if exists jobs_team_forget on public.profiles;
create trigger jobs_team_forget before delete on public.profiles
  for each row execute function public.jobs_team_forget();

-- Bearbeiten: Disposition wie bisher; eingeteilte Personen (verantwortlich oder weitere) melden Status und Rapport
drop policy if exists jobs_upd on public.jobs;
create policy jobs_upd on public.jobs for update to authenticated using (company_id = my_company() and
  (has_module('einsatzplanung', true) or ((assignee_id = auth.uid() or auth.uid() = any(team_ids)) and has_module('einsatzplanung'))))
  with check (company_id = my_company() and (assignee_id is null or in_my_company(assignee_id)));

-- Ohne «bearbeiten» nur Status und Rapport ändern, auch nicht die Einteilung.
-- Ohne angemeldete Person (Wartung im Dashboard, Login gelöscht) gilt die Sperre nicht;
-- über die App ist immer jemand angemeldet, und ohne Anmeldung gibt es keinen Zugriff auf Aufträge.
create or replace function public.jobs_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.has_module('einsatzplanung', true) then
    if (new.title, new.customer_id, new.site_id, new.contact_name, new.contact_email, new.contact_phone, new.assignee_id, new.team_ids,
        new.date, new.start_time, new.end_time, new.notes, new.billing, new.created_by)
       is distinct from
       (old.title, old.customer_id, old.site_id, old.contact_name, old.contact_email, old.contact_phone, old.assignee_id, old.team_ids,
        old.date, old.start_time, old.end_time, old.notes, old.billing, old.created_by) then
      raise exception 'Nur Status und Rapport dürfen geändert werden.';
    end if;
  end if;
  return new;
end $$;

-- Einsatz abschliessen: auch durch weitere Mitarbeitende; Arbeitszeit auf der Rechnung pro Person
create or replace function public.complete_job(j uuid, rep text, t_start text, t_end text, path text, fname text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.my_company(); jb jobs; st company_settings; site sites; doc uuid; inv uuid; num text;
  mins int; crew int; lines jsonb := '[]'; title text; m record;
begin
  select * into jb from jobs where id = j and company_id = c;
  if jb.id is null then raise exception 'Auftrag nicht gefunden.'; end if;
  if not (public.has_module('einsatzplanung', true)
          or ((jb.assignee_id = auth.uid() or auth.uid() = any(jb.team_ids)) and public.has_module('einsatzplanung'))) then
    raise exception 'Nicht erlaubt.';
  end if;
  if path is not null and split_part(path, '/', 1) <> c::text then raise exception 'Ungültige Datei.'; end if;
  update jobs set status = 'erledigt', report = nullif(trim(rep), ''), done_at = now() where id = j;

  select * into site from sites where id = jb.site_id;
  title := 'Rapport ' || coalesce(nullif(trim(site.street), ''), site.name, jb.title) || ' – ' || to_char(jb.date, 'DD.MM.YYYY');
  if jb.customer_id is not null and path is not null then
    insert into customer_documents (company_id, customer_id, site_id, job_id, kind, title, file_path, file_name)
    values (c, jb.customer_id, jb.site_id, j, 'rapport', title, path, coalesce(fname, 'rapport.pdf')) returning id into doc;
  end if;

  if jb.billing = 'rechnung' and jb.customer_id is not null and not exists (select 1 from invoices where job_id = j and kind = 'rechnung') then
    select * into st from company_settings where company_id = c;
    mins := greatest(15, coalesce(
      (split_part(t_end, ':', 1)::int * 60 + split_part(t_end, ':', 2)::int) - (split_part(t_start, ':', 1)::int * 60 + split_part(t_start, ':', 2)::int), 60));
    crew := 1 + cardinality(jb.team_ids);
    lines := lines || jsonb_build_object('text', 'Arbeitszeit ' || jb.title || ' (' || t_start || '–' || t_end
        || case when crew > 1 then ', ' || crew || ' Mitarbeitende' else '' end || ')',
      'qty', round(mins / 60.0 * crew, 2), 'unit', 'Std.', 'price', coalesce(st.hourly_rate, 120));
    if coalesce(st.travel_fee, 0) > 0 then
      lines := lines || jsonb_build_object('text', 'Anfahrtspauschale', 'qty', 1, 'unit', 'Pauschal', 'price', st.travel_fee);
    end if;
    for m in select i.name, i.unit, coalesce(i.sale_price, 0) as price, -sum(sm.qty) as qty
             from stock_moves sm join stock_items i on i.id = sm.item_id
             where sm.job_id = j group by i.name, i.unit, i.sale_price having -sum(sm.qty) > 0 loop
      lines := lines || jsonb_build_object('text', m.name, 'qty', m.qty, 'unit', m.unit, 'price', m.price);
    end loop;
    num := public.next_invoice_number('rechnung');
    insert into invoices (company_id, kind, number, title, customer_id, job_id, date, due_date, status, lines, vat_rate, notes)
    values (c, 'rechnung', num, jb.title || coalesce(', ' || nullif(trim(site.street), ''), ''), jb.customer_id, j, current_date,
      current_date + coalesce(st.payment_days, 30), 'entwurf', lines, coalesce(st.vat_rate, 8.1), title)
    returning id into inv;
  end if;
  return jsonb_build_object('document_id', doc, 'invoice_id', inv, 'invoice_number', num);
end $$;
grant execute on function public.complete_job(uuid, text, text, text, text, text) to authenticated;
