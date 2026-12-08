-- =====================================================================
-- Trick2 · Modul «Cockpit»: Umsatz, Kosten, Gewinn, Auslastung, Ausgaben
-- Nach 0001–0014 im SQL Editor ausführen. Darf mehrmals laufen.
--
-- Das Cockpit führt die Zahlen zusammen, die Trick2 schon hat (Rechnungen, Offerten, Zeiterfassung,
-- Lager, Lohnabrechnungen, Fahrzeug-Belege, Wartungen, Werbekosten), dazu neu die Ausgaben
-- (Miete, Versicherung, Telefon …). Es ist eine Führungsübersicht, kein Jahresabschluss.
--
--   expenses                    Ausgaben mit Kategorie, Betrag inkl. MWST, MWST-Satz und Beleg (Foto/PDF)
--   company_settings.hour_cost  Kosten pro Arbeitsstunde von Hand (leer = aus Löhnen und Stunden)
--   cockpit_data(von, bis)      alle Zahlen eines Zeitraums für das Cockpit, nur mit dem Modul «Cockpit».
--                               Löhne nur als Summe pro Monat (keine Einzellöhne).
-- =====================================================================

-- ---------- Modul ----------
insert into public.modules (key, label, short_label, sort)
values ('cockpit', 'Cockpit', 'Cockpit', 110)
on conflict (key) do nothing;

-- Alle Module sind im Lizenzpreis enthalten: bestehende Firmen erhalten das neue Modul gleich dazu.
insert into public.company_modules (company_id, module_key)
select id, 'cockpit' from public.companies
on conflict do nothing;

-- ---------- Ausgaben ----------
create table if not exists public.expenses (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.my_company() references public.companies(id) on delete cascade,
  date        date not null default current_date check (date between date '2000-01-01' and date '2100-12-31'),
  category    text not null default 'andere' check (category in
                ('miete', 'versicherung', 'telefon', 'buero', 'fahrzeug', 'werbung', 'material',
                 'unterhalt', 'weiterbildung', 'beratung', 'gebuehren', 'andere')),
  supplier    text check (supplier is null or length(supplier) <= 120),
  text        text check (text is null or length(text) <= 200),
  amount      numeric(12,2) not null check (amount between 0 and 10000000),   -- bezahlt, inkl. MWST
  vat_rate    numeric(4,2) not null default 8.1 check (vat_rate between 0 and 30),
  file_path   text check (file_path is null or length(file_path) <= 300),   -- Beleg im Speicher (persönlicher Ordner der erfassenden Person)
  file_name   text check (file_name is null or length(file_name) <= 200),
  created_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists expenses_company_date on public.expenses (company_id, date);

-- Firma, «erfasst von» und Zeitpunkt bleiben; Texte ohne Leerzeichen am Rand; ein neuer Beleg nur aus dem eigenen Ordner
create or replace function public.expenses_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id; new.created_by := old.created_by; new.created_at := old.created_at;
  elsif auth.uid() is not null then
    new.created_by := auth.uid();
  end if;
  new.supplier := nullif(btrim(regexp_replace(coalesce(new.supplier, ''), '\s+', ' ', 'g')), '');
  new.text := nullif(btrim(regexp_replace(coalesce(new.text, ''), '\s+', ' ', 'g')), '');
  if new.file_path is null then
    new.file_name := null;
  elsif tg_op = 'INSERT' or new.file_path is distinct from old.file_path then
    if split_part(new.file_path, '/', 1) <> new.company_id::text or split_part(new.file_path, '/', 2) <> 'personal'
       or (auth.uid() is not null and split_part(new.file_path, '/', 3) <> auth.uid()::text) then
      raise exception 'Ungültiger Beleg.' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists expenses_guard on public.expenses;
create trigger expenses_guard before insert or update on public.expenses
  for each row execute function public.expenses_guard();

alter table public.expenses enable row level security;
grant select, insert, update, delete on public.expenses to authenticated;
drop policy if exists expenses_read on public.expenses;
create policy expenses_read on public.expenses for select to authenticated
  using (company_id = public.my_company() and public.has_module('cockpit'));
drop policy if exists expenses_ins on public.expenses;
create policy expenses_ins on public.expenses for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('cockpit', true));
drop policy if exists expenses_upd on public.expenses;
create policy expenses_upd on public.expenses for update to authenticated
  using (company_id = public.my_company() and public.has_module('cockpit', true))
  with check (company_id = public.my_company() and public.has_module('cockpit', true));
drop policy if exists expenses_del on public.expenses;
create policy expenses_del on public.expenses for delete to authenticated
  using (company_id = public.my_company() and public.has_module('cockpit', true));

-- Belegdateien: sehen alle mit dem Cockpit, löschen alle mit «bearbeiten» (die erfassende Person ohnehin, eigener Ordner)
create or replace function public.expense_file_ok(p text, need_edit boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_module('cockpit', need_edit) and exists (
    select 1 from expenses e where e.file_path = p and e.company_id = public.my_company())
$$;
revoke all on function public.expense_file_ok(text, boolean) from public, anon;
grant execute on function public.expense_file_ok(text, boolean) to authenticated;

drop policy if exists files_read_expenses on storage.objects;
create policy files_read_expenses on storage.objects for select to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text and public.expense_file_ok(name));
drop policy if exists files_delete_expenses on storage.objects;
create policy files_delete_expenses on storage.objects for delete to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text and public.expense_file_ok(name, true));

-- ---------- Kosten pro Arbeitsstunde (von Hand, sonst berechnet) ----------
alter table public.company_settings add column if not exists hour_cost numeric;
alter table public.company_settings drop constraint if exists cs_hour_cost;
alter table public.company_settings add constraint cs_hour_cost check (hour_cost is null or hour_cost between 0 and 1000);

-- ---------- Zahlen für das Cockpit ----------
-- Ein Aufruf liefert alles für einen Zeitraum (höchstens gut 3 Jahre). Wer das Cockpit sieht, sieht
-- Umsatz und Kosten der ganzen Firma, auch ohne die einzelnen Module; Löhne nur als Summe pro Monat.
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
                        where l->>'kind' = 'spesen'), 0) + coalesce(ps.bvg_amount, 0)) as extra,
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
