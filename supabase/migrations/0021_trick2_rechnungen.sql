-- =====================================================================
-- Trick2 · 0021 · Rechnungen von Trick2 an die Firmen (Lizenzen)
-- trick2_billing      Trick2 als Rechnungssteller (eine Zeile): Adresse, IBAN, MWST, Zahlungsfrist, Postfach info@trick2.com
-- trick2_mail_secrets Passwort des Postfachs, verschlüsselt im Supabase Vault (lesen kann es nur die Edge Function trick2-mail)
-- trick2_invoices     Lizenzrechnungen: Nummer T2-2026-001, Firma, Zeitraum, Lizenzen × Preis × Monate, MWST, Status, Versand
-- Nur der Superadmin liest und schreibt. Die Firmen sehen davon nichts (Trick2 bleibt im Protokoll der Firma unsichtbar, 0020).
-- Lauffähig auch ein zweites Mal.
-- =====================================================================

-- ---------- Trick2 als Rechnungssteller ----------
create table if not exists public.trick2_billing (
  id           int primary key default 1 check (id = 1),
  name         text not null default 'Trick2',
  street       text not null default '',
  zip          text not null default '',
  city         text not null default '',
  email        text not null default 'info@trick2.com',
  phone        text not null default '',
  website      text not null default 'trick2.com',
  iban         text not null default '',
  vat_no       text not null default '',
  vat_rate     numeric(5,2) not null default 0,
  payment_days int  not null default 30,
  smtp_host    text not null default 'asmtp.mail.hostpoint.ch',
  smtp_port    int  not null default 465,
  smtp_user    text not null default 'info@trick2.com',
  mail_bcc     boolean not null default true,
  updated_at   timestamptz not null default now()
);
alter table public.trick2_billing drop constraint if exists tb_text;
alter table public.trick2_billing add constraint tb_text check (
  char_length(name) between 1 and 70 and char_length(street) <= 70 and char_length(zip) <= 16 and char_length(city) <= 35
  and char_length(phone) <= 40 and char_length(website) <= 100 and char_length(vat_no) <= 40
  and (name || street || zip || city || phone || website || vat_no) !~ '[\r\n<>]');
alter table public.trick2_billing drop constraint if exists tb_email;
alter table public.trick2_billing add constraint tb_email check (length(email) <= 200 and email ~ '^[A-Za-z0-9._%+''-]+@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$');
alter table public.trick2_billing drop constraint if exists tb_iban;
alter table public.trick2_billing add constraint tb_iban check (iban = '' or iban ~ '^(CH|LI)[0-9]{2}[0-9A-Z]{17}$');
alter table public.trick2_billing drop constraint if exists tb_vat;
alter table public.trick2_billing add constraint tb_vat check (vat_rate between 0 and 30 and payment_days between 0 and 120);
alter table public.trick2_billing drop constraint if exists tb_smtp;
alter table public.trick2_billing add constraint tb_smtp check (
  smtp_host ~ '^([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$' and length(smtp_host) <= 253
  and smtp_port in (465, 587) and length(smtp_user) between 1 and 200 and smtp_user !~ '[\r\n]');
insert into public.trick2_billing(id) values (1) on conflict (id) do nothing;

-- IBAN ohne Leerschläge und gross speichern, Zeitpunkt nachführen
create or replace function public.trick2_billing_clean() returns trigger
language plpgsql set search_path = public as $$
begin
  new.iban := upper(regexp_replace(coalesce(new.iban, ''), '\s+', '', 'g'));
  new.email := lower(btrim(new.email));
  new.smtp_host := lower(btrim(new.smtp_host));
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trick2_billing_clean on public.trick2_billing;
create trigger trick2_billing_clean before insert or update on public.trick2_billing
  for each row execute function public.trick2_billing_clean();

alter table public.trick2_billing enable row level security;
drop policy if exists tb_read on public.trick2_billing;
drop policy if exists tb_write on public.trick2_billing;
create policy tb_read on public.trick2_billing for select to authenticated using (public.is_superadmin());
create policy tb_write on public.trick2_billing for update to authenticated using (public.is_superadmin()) with check (public.is_superadmin());
revoke all on public.trick2_billing from anon, authenticated;
grant select, update on public.trick2_billing to authenticated;

-- ---------- Passwort des Postfachs (Vault) ----------
create table if not exists public.trick2_mail_secrets (
  id         int primary key default 1 check (id = 1),
  secret_id  uuid not null,
  updated_at timestamptz not null default now()
);
alter table public.trick2_mail_secrets enable row level security;   -- keine Policy: kein Login liest oder schreibt die Tabelle
revoke all on public.trick2_mail_secrets from anon, authenticated;
-- Beim Entfernen auch das Geheimnis im Vault löschen (dieselbe Funktion wie für die Postfächer der Firmen, 0011)
drop trigger if exists trick2_mail_secrets_forget on public.trick2_mail_secrets;
create trigger trick2_mail_secrets_forget after delete on public.trick2_mail_secrets for each row execute function public.mail_secret_forget();

create or replace function public.set_trick2_mail_password(pw text) returns boolean
language plpgsql security definer set search_path = public as $$
declare s uuid;
begin
  if not public.is_superadmin() then raise exception 'Nicht erlaubt.'; end if;
  select secret_id into s from trick2_mail_secrets where id = 1;
  if coalesce(pw, '') = '' then
    delete from trick2_mail_secrets where id = 1;
    return false;
  end if;
  if length(pw) > 200 or pw ~ '[\r\n]' then raise exception 'Das Passwort ist zu lang oder enthält einen Zeilenumbruch.'; end if;
  if s is null then
    s := vault.create_secret(pw, 'trick2-rechnungen-mail', 'SMTP-Passwort für die Rechnungen von Trick2');
    insert into trick2_mail_secrets(id, secret_id) values (1, s);
  else
    perform vault.update_secret(s, pw);
    update trick2_mail_secrets set updated_at = now() where id = 1;
  end if;
  return true;
end $$;
revoke all on function public.set_trick2_mail_password(text) from public, anon;
grant execute on function public.set_trick2_mail_password(text) to authenticated;

-- Ist ein Passwort hinterlegt? (ohne es zu verraten; für alle anderen immer false)
create or replace function public.trick2_mail_password_set() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_superadmin() and exists (select 1 from trick2_mail_secrets where id = 1)
$$;
revoke all on function public.trick2_mail_password_set() from public, anon;
grant execute on function public.trick2_mail_password_set() to authenticated;

-- Nur für die Edge Function (Service-Rolle): Passwort entschlüsselt lesen
create or replace function public.trick2_mail_secret() returns text
language sql stable security definer set search_path = public as $$
  select d.decrypted_secret from trick2_mail_secrets m join vault.decrypted_secrets d on d.id = m.secret_id where m.id = 1
$$;
revoke all on function public.trick2_mail_secret() from public, anon, authenticated;
grant execute on function public.trick2_mail_secret() to service_role;

-- ---------- Lizenzrechnungen ----------
create table if not exists public.trick2_invoices (
  id              uuid primary key default gen_random_uuid(),
  number          text not null unique,
  company_id      uuid references public.companies(id) on delete set null,  -- Rechnung bleibt, auch wenn die Firma gelöscht wird
  to_name         text not null,
  to_contact      text not null default '',
  to_street       text not null default '',
  to_zip          text not null default '',
  to_city         text not null default '',
  to_email        text not null default '',
  date            date not null default current_date,
  due_date        date not null,
  period_from     date not null,
  period_to       date not null,
  months          int  not null check (months between 1 and 12),
  licenses        int  not null check (licenses between 1 and 500),
  price           numeric(10,2) not null check (price >= 0 and price <= 10000),
  vat_rate        numeric(5,2)  not null default 0 check (vat_rate between 0 and 30),
  net             numeric(12,2) not null,
  vat             numeric(12,2) not null,
  total           numeric(12,2) not null,
  status          text not null default 'offen' check (status in ('offen', 'versendet', 'bezahlt', 'storniert')),
  sent_at         timestamptz,
  sent_to         text,
  paid_at         date,
  created_by_name text not null default '',
  created_at      timestamptz not null default now()
);
create index if not exists trick2_invoices_company on public.trick2_invoices(company_id, date desc);
alter table public.trick2_invoices enable row level security;
drop policy if exists ti_read on public.trick2_invoices;
create policy ti_read on public.trick2_invoices for select to authenticated using (public.is_superadmin());
revoke all on public.trick2_invoices from anon, authenticated;
grant select on public.trick2_invoices to authenticated;   -- schreiben nur über die Funktionen unten und die Edge Function

-- Rechnungsadresse und E-Mail-Vorschläge einer Firma (die Firmeneinstellungen kann der Superadmin sonst nicht lesen)
create or replace function public.trick2_billing_contact(p_company uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c companies; adm profiles; mail text; m text[];
begin
  if not public.is_superadmin() then raise exception 'Nicht erlaubt.'; end if;
  select * into c from companies where id = p_company;
  if c.id is null then raise exception 'Firma nicht gefunden.'; end if;
  select * into adm from profiles where company_id = p_company and role = 'admin' and active order by created_at limit 1;
  select email into mail from company_settings where company_id = p_company;
  m := array(select distinct x from unnest(array[nullif(btrim(mail), ''), lower(adm.email)]) x where x is not null and x like '%@%');
  return jsonb_build_object('name', c.name, 'address', coalesce(c.address, ''), 'contact', coalesce(adm.full_name, ''), 'emails', to_jsonb(m));
end $$;
revoke all on function public.trick2_billing_contact(uuid) from public, anon;
grant execute on function public.trick2_billing_contact(uuid) to authenticated;

-- Lizenzrechnung erstellen. Zeitraum ab dem Ersten des Monats von p_from, p_months Monate.
-- Lizenzen und Preis: wie bei der Firma, ausser anders angegeben. Beträge wie in der Buchhaltung: MWST auf 2 Rappen, Total auf 5 Rappen.
create or replace function public.create_trick2_invoice(p_company uuid, p_from date, p_months int, p_to jsonb,
  p_licenses int default null, p_price numeric default null) returns public.trick2_invoices
language plpgsql security definer set search_path = public as $$
declare
  b trick2_billing; c companies; r trick2_invoices;
  y int := extract(year from current_date); n int;
  pf date := date_trunc('month', p_from)::date;
  lic int; pr numeric; net numeric; vat numeric; tot numeric;
  t_name text; t_contact text; t_street text; t_zip text; t_city text; t_email text;
  clean constant text := '[[:cntrl:]<>]+';
begin
  if not public.is_superadmin() then raise exception 'Nicht erlaubt.'; end if;
  select * into b from trick2_billing where id = 1;
  if b.iban = '' or btrim(b.street) = '' or btrim(b.zip) = '' or btrim(b.city) = '' then
    raise exception 'Bitte zuerst unter «Rechnungen» die Angaben von Trick2 erfassen: Adresse und IBAN (für den QR-Zahlteil).';
  end if;
  select * into c from companies where id = p_company;
  if c.id is null then raise exception 'Firma nicht gefunden.'; end if;
  if p_months is null or p_months not in (1, 3, 6, 12) then raise exception 'Bitte 1, 3, 6 oder 12 Monate wählen.'; end if;
  if pf is null or pf < date '2024-01-01' or pf > current_date + 400 then raise exception 'Bitte einen gültigen Beginn wählen.'; end if;
  lic := coalesce(p_licenses, c.license_count);
  pr := coalesce(p_price, c.price_per_license);
  if lic < 1 or lic > 500 then raise exception 'Bitte 1 bis 500 Lizenzen verrechnen.'; end if;
  if pr < 0 or pr > 10000 then raise exception 'Bitte einen gültigen Preis angeben.'; end if;

  t_name    := left(btrim(regexp_replace(coalesce(p_to->>'name', c.name), clean, ' ', 'g')), 70);
  t_contact := left(btrim(regexp_replace(coalesce(p_to->>'contact', ''), clean, ' ', 'g')), 70);
  t_street  := left(btrim(regexp_replace(coalesce(p_to->>'street', ''), clean, ' ', 'g')), 70);
  t_zip     := left(btrim(regexp_replace(coalesce(p_to->>'zip', ''), clean, ' ', 'g')), 16);
  t_city    := left(btrim(regexp_replace(coalesce(p_to->>'city', ''), clean, ' ', 'g')), 35);
  t_email   := lower(btrim(coalesce(p_to->>'email', '')));
  if t_name = '' then raise exception 'Bitte den Namen der Firma angeben.'; end if;
  if t_street = '' or t_zip = '' or t_city = '' then raise exception 'Bitte die Rechnungsadresse der Firma vollständig angeben (Strasse, PLZ und Ort).'; end if;
  if t_email <> '' and t_email !~ '^[A-Za-z0-9._%+''-]+@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$' then
    raise exception 'Bitte eine gültige E-Mail-Adresse angeben.';
  end if;

  net := round(lic * pr * p_months, 2);
  vat := round(net * b.vat_rate / 100, 2);
  tot := round((net + vat) * 20) / 20;

  -- Fortlaufende Nummer pro Jahr: T2-2026-001
  perform pg_advisory_xact_lock(hashtext('trick2_invoices_number'));
  select coalesce(max(substring(number from '^T2-\d{4}-(\d+)$')::int), 0) + 1 into n from trick2_invoices where number like 'T2-' || y || '-%';
  insert into trick2_invoices(number, company_id, to_name, to_contact, to_street, to_zip, to_city, to_email, date, due_date,
    period_from, period_to, months, licenses, price, vat_rate, net, vat, total, created_by_name)
  values ('T2-' || y || '-' || lpad(n::text, 3, '0'), c.id, t_name, t_contact, t_street, t_zip, t_city, t_email, current_date, current_date + b.payment_days,
    pf, (pf + make_interval(months => p_months))::date - 1, p_months, lic, pr, b.vat_rate, net, vat, tot, public.actor_name())
  returning * into r;
  return r;
end $$;
revoke all on function public.create_trick2_invoice(uuid, date, int, jsonb, int, numeric) from public, anon;
grant execute on function public.create_trick2_invoice(uuid, date, int, jsonb, int, numeric) to authenticated;

-- Status setzen: offen, versendet (ohne E-Mail, z. B. per Post), bezahlt (mit Datum) oder storniert
create or replace function public.set_trick2_invoice_status(p_id uuid, p_status text, p_paid date default null) returns void
language plpgsql security definer set search_path = public as $$
declare r trick2_invoices;
begin
  if not public.is_superadmin() then raise exception 'Nicht erlaubt.'; end if;
  if p_status not in ('offen', 'versendet', 'bezahlt', 'storniert') then raise exception 'Unbekannter Status.'; end if;
  select * into r from trick2_invoices where id = p_id for update;
  if r.id is null then raise exception 'Rechnung nicht gefunden.'; end if;
  update trick2_invoices set status = p_status,
    paid_at = case when p_status = 'bezahlt' then coalesce(p_paid, current_date) else null end
   where id = p_id;
end $$;
revoke all on function public.set_trick2_invoice_status(uuid, text, date) from public, anon;
grant execute on function public.set_trick2_invoice_status(uuid, text, date) to authenticated;
