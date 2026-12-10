-- =====================================================================
-- Trick2 · Vorlagen für Offerten und Rechnungen
-- Nach 0001–0027 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Eine Vorlage hält fest, was bei vielen Belegen gleich ist: Titel, Positionen mit Preisen, Bemerkung, Zahlungsfrist
-- bzw. Gültigkeit in Tagen, MWST-Satz (leer = Satz aus den Einstellungen) und bei Offerten die Gestaltung mit Seiten,
-- Abschnitten und Bildern. Beim Erstellen einer Offerte oder Rechnung wählt man sie mit einem Klick; Kunde und Datum
-- kommen dazu. Die Bilder einer Vorlage sind eigene Kopien: Löschen der Offerte, aus der sie entstand, ändert sie nicht.
--
-- Rechte (Modul Buchhaltung):
--   Zugriff      Vorlagen sehen (zum Verwenden braucht es ohnehin «bearbeiten»)
--   bearbeiten   Vorlagen anlegen und ändern, eigene Vorlagen löschen
--   löschen      auch Vorlagen anderer löschen
-- =====================================================================

create table if not exists public.doc_templates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  kind text not null check (kind in ('offerte', 'rechnung')),
  name text not null,
  title text,
  lines jsonb not null default '[]',
  vat_rate numeric,          -- leer = MWST-Satz aus den Einstellungen
  due_days int,              -- leer = Zahlungsfrist aus den Einstellungen bzw. 30 Tage Gültigkeit
  notes text,
  layout jsonb,              -- nur Offerten: Seiten und Abschnitte wie invoices.layout (0012)
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists doc_templates_company_idx on public.doc_templates (company_id, kind);
create unique index if not exists doc_templates_name_uq on public.doc_templates (company_id, kind, lower(btrim(name)));

create or replace function public.doc_template_guard() returns trigger
language plpgsql set search_path = public as $$
declare l jsonb;
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id;
    new.kind := old.kind;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  else
    new.created_by := auth.uid();
    new.created_at := now();
  end if;
  new.updated_at := now();
  new.name := btrim(coalesce(new.name, ''));
  new.title := nullif(btrim(coalesce(new.title, '')), '');
  new.notes := nullif(btrim(coalesce(new.notes, '')), '');
  if new.name = '' then raise exception 'Bitte einen Namen für die Vorlage eingeben.'; end if;
  if length(new.name) > 80 then raise exception 'Der Name der Vorlage ist zu lang (höchstens 80 Zeichen).'; end if;
  if length(coalesce(new.title, '')) > 200 then raise exception 'Der Titel ist zu lang (höchstens 200 Zeichen).'; end if;
  if length(coalesce(new.notes, '')) > 2000 then raise exception 'Die Bemerkung ist zu lang (höchstens 2000 Zeichen).'; end if;
  if new.vat_rate is not null and (new.vat_rate < 0 or new.vat_rate > 30) then raise exception 'Bitte den MWST-Satz prüfen.'; end if;
  if new.due_days is not null and (new.due_days < 0 or new.due_days > 365) then raise exception 'Bitte die Frist prüfen (0 bis 365 Tage).'; end if;
  if jsonb_typeof(new.lines) is distinct from 'array' then raise exception 'Ungültige Positionen.'; end if;
  if jsonb_array_length(new.lines) > 200 then raise exception 'Höchstens 200 Positionen pro Vorlage.'; end if;
  for l in select value from jsonb_array_elements(new.lines) loop
    if jsonb_typeof(l) <> 'object' or jsonb_typeof(l->'text') is distinct from 'string' or length(l->>'text') > 1000
      or jsonb_typeof(l->'qty') is distinct from 'number' or jsonb_typeof(l->'price') is distinct from 'number' then
      raise exception 'Ungültige Position in der Vorlage.';
    end if;
  end loop;
  if octet_length(new.lines::text) > 200000 then raise exception 'Die Vorlage ist zu umfangreich.'; end if;
  if tg_op = 'INSERT' and (select count(*) from doc_templates where company_id = new.company_id) >= 200 then
    raise exception 'Höchstens 200 Vorlagen pro Firma.';
  end if;
  return new;
end $$;

drop trigger if exists doc_template_guard on public.doc_templates;
create trigger doc_template_guard before insert or update on public.doc_templates
  for each row execute function public.doc_template_guard();
-- Gestaltung wie bei Offerten prüfen (Seiten, Abschnitte, Bilder nur aus dem eigenen Firmenordner, nur Offerten)
drop trigger if exists doc_template_layout_guard on public.doc_templates;
create trigger doc_template_layout_guard before insert or update on public.doc_templates
  for each row execute function public.invoice_layout_guard();

alter table public.doc_templates enable row level security;
grant select, insert, update, delete on public.doc_templates to authenticated;
drop policy if exists tpl_read on public.doc_templates;
create policy tpl_read on public.doc_templates for select to authenticated
  using (company_id = public.my_company() and public.has_module('buchhaltung'));
drop policy if exists tpl_ins on public.doc_templates;
create policy tpl_ins on public.doc_templates for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('buchhaltung', true));
drop policy if exists tpl_upd on public.doc_templates;
create policy tpl_upd on public.doc_templates for update to authenticated
  using (company_id = public.my_company() and public.has_module('buchhaltung', true))
  with check (company_id = public.my_company() and public.has_module('buchhaltung', true));
drop policy if exists tpl_del on public.doc_templates;
create policy tpl_del on public.doc_templates for delete to authenticated
  using (company_id = public.my_company()
    and (public.has_module_del('buchhaltung') or (public.has_module('buchhaltung', true) and created_by = auth.uid())));

-- ---------- Bilder der Vorlagen: lesbar wie die Vorlage, löschen nur über die Vorlage (wie 0026) ----------
create or replace function public.file_visible(p text) returns boolean
language sql stable security invoker set search_path = public as $$
  select p is not null and (
       exists (select 1 from public.customer_documents x where x.file_path = p)
    or exists (select 1 from public.plans x where x.file_path = p)
    or exists (select 1 from public.plan_item_photos x where x.file_path = p)
    or exists (select 1 from public.vehicles x where x.doc_path = p)
    or exists (select 1 from public.machines x where x.doc_path = p)
    or exists (select 1 from public.company_settings x where x.logo_path = p)
    or exists (select 1 from public.documents x where x.file_path = p)
    or exists (select 1 from public.leads x where p = any(x.photos))
    or exists (select 1 from public.invoices x where x.layout is not null and strpos(x.layout::text, p) > 0)
    or exists (select 1 from public.vehicle_receipts x where x.file_path = p)
    or exists (select 1 from public.expenses x where x.file_path = p)
    or exists (select 1 from public.expense_claims x where x.file_path = p)
    or exists (select 1 from public.biocides x where x.sds_path = p)
    or exists (select 1 from public.qualifications x where x.file_path = p)
    or exists (select 1 from public.doc_templates x where x.layout is not null and strpos(x.layout::text, p) > 0))
$$;
revoke all on function public.file_visible(text) from public, anon;
grant execute on function public.file_visible(text) to authenticated;

create or replace function public.file_in_use(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select p is not null and (
       exists (select 1 from customer_documents x where x.file_path = p)
    or exists (select 1 from plans x where x.file_path = p)
    or exists (select 1 from plan_item_photos x where x.file_path = p)
    or exists (select 1 from vehicles x where x.doc_path = p)
    or exists (select 1 from machines x where x.doc_path = p)
    or exists (select 1 from company_settings x where x.logo_path = p)
    or exists (select 1 from documents x where x.file_path = p)
    or exists (select 1 from leads x where p = any(x.photos))
    or exists (select 1 from invoices x where x.layout is not null and strpos(x.layout::text, p) > 0)
    or exists (select 1 from vehicle_receipts x where x.file_path = p)
    or exists (select 1 from expenses x where x.file_path = p)
    or exists (select 1 from expense_claims x where x.file_path = p)
    or exists (select 1 from biocides x where x.sds_path = p)
    or exists (select 1 from qualifications x where x.file_path = p)
    or exists (select 1 from doc_templates x where x.layout is not null and strpos(x.layout::text, p) > 0))
$$;
revoke all on function public.file_in_use(text) from public, anon;
grant execute on function public.file_in_use(text) to authenticated;

notify pgrst, 'reload schema';
