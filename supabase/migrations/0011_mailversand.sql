-- =====================================================================
-- Trick2 · Belege per E-Mail von der eigenen Adresse der Firma
-- Rechnungen, Offerten und Zahlungserinnerungen gehen über das Postfach der Firma (SMTP) weg, nicht über Trick2.
-- Oder: Trick2 öffnet das eigene Mail-Programm. Was gilt, wählt der Admin in den Einstellungen.
--
--   company_settings.mail_mode   'programm' (eigenes Mail-Programm, Standard) oder 'smtp' (direkt aus Trick2 über das Postfach)
--   company_settings.mail_from   Absender für Belege (z. B. buchhaltung@firma.ch), kann von der Firmen-E-Mail abweichen
--   company_settings.mail_name   Absendername (leer = Firmenname)
--   company_settings.smtp_*      Postausgangsserver, Port (465 SSL oder 587 STARTTLS), Benutzername
--   company_settings.mail_bcc    Kopie jeder E-Mail an die Absenderadresse
--   mail_secrets                 Passwort des Postfachs, verschlüsselt im Supabase Vault. Kein Login kann es lesen,
--                                nur die Edge Function trick2-mail mit der Service-Rolle beim Senden.
--   mail_log                     Wer hat wann was an wen gesendet (für die Buchhaltung sichtbar)
-- Idempotent: kann mehrfach ausgeführt werden.
-- =====================================================================

alter table public.company_settings add column if not exists mail_mode text not null default 'programm';
alter table public.company_settings add column if not exists mail_from text;
alter table public.company_settings add column if not exists mail_name text;
alter table public.company_settings add column if not exists smtp_host text;
alter table public.company_settings add column if not exists smtp_port int not null default 465;
alter table public.company_settings add column if not exists smtp_user text;
alter table public.company_settings add column if not exists mail_bcc boolean not null default true;

alter table public.company_settings drop constraint if exists cs_mail_mode;
alter table public.company_settings add constraint cs_mail_mode check (mail_mode in ('programm', 'smtp'));
alter table public.company_settings drop constraint if exists cs_mail_from;
alter table public.company_settings add constraint cs_mail_from check (mail_from is null or (length(mail_from) <= 200 and mail_from ~ '^[A-Za-z0-9._%+''-]+@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$'));
alter table public.company_settings drop constraint if exists cs_mail_name;
alter table public.company_settings add constraint cs_mail_name check (mail_name is null or (length(mail_name) <= 80 and mail_name !~ '[\r\n<>"]'));
alter table public.company_settings drop constraint if exists cs_smtp_host;
alter table public.company_settings add constraint cs_smtp_host check (smtp_host is null or (smtp_host ~ '^([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$' and length(smtp_host) <= 253));
alter table public.company_settings drop constraint if exists cs_smtp_port;
alter table public.company_settings add constraint cs_smtp_port check (smtp_port in (465, 587));
alter table public.company_settings drop constraint if exists cs_smtp_user;
alter table public.company_settings add constraint cs_smtp_user check (smtp_user is null or (length(smtp_user) <= 200 and smtp_user !~ '[\r\n]'));

-- ---------- Passwort des Postfachs: nur verschlüsselt, nie lesbar für Logins ----------
create table if not exists public.mail_secrets (
  company_id uuid primary key references public.companies(id) on delete cascade,
  secret_id uuid not null,
  updated_at timestamptz not null default now()
);
alter table public.mail_secrets enable row level security;   -- keine Policy: kein Login liest oder schreibt die Tabelle
revoke all on public.mail_secrets from anon, authenticated;

-- Firma gelöscht: verschlüsseltes Passwort im Vault mitlöschen
create or replace function public.mail_secret_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end $$;
drop trigger if exists mail_secrets_forget on public.mail_secrets;
create trigger mail_secrets_forget after delete on public.mail_secrets for each row execute function public.mail_secret_forget();

-- Admin speichert oder entfernt das Passwort (leer = entfernen)
create or replace function public.set_mail_password(pw text) returns boolean
language plpgsql security definer set search_path = public as $$
declare c uuid := public.my_company(); s uuid;
begin
  if c is null or not public.is_company_admin(c) then raise exception 'Nicht erlaubt.'; end if;
  select secret_id into s from mail_secrets where company_id = c;
  if coalesce(pw, '') = '' then
    delete from mail_secrets where company_id = c;
    if s is not null then
      insert into audit_log(company_id, actor_id, actor_name, action) values (c, auth.uid(), public.actor_name(), 'E-Mail-Versand: Passwort des Postfachs entfernt');
    end if;
    return false;
  end if;
  if length(pw) > 200 or pw ~ '[\r\n]' then raise exception 'Das Passwort ist zu lang oder enthält einen Zeilenumbruch.'; end if;
  if s is null then
    s := vault.create_secret(pw, 'trick2-mail-' || c::text, 'SMTP-Passwort für Trick2-Belege');
    insert into mail_secrets(company_id, secret_id) values (c, s);
  else
    perform vault.update_secret(s, pw);
    update mail_secrets set updated_at = now() where company_id = c;
  end if;
  insert into audit_log(company_id, actor_id, actor_name, action) values (c, auth.uid(), public.actor_name(), 'E-Mail-Versand: Passwort des Postfachs gespeichert');
  return true;
end $$;
revoke all on function public.set_mail_password(text) from public, anon;
grant execute on function public.set_mail_password(text) to authenticated;

-- Ist ein Passwort hinterlegt? (ohne es zu verraten)
create or replace function public.mail_password_set() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from mail_secrets where company_id = public.my_company())
$$;
grant execute on function public.mail_password_set() to authenticated;

-- Nur für die Edge Function (Service-Rolle): Passwort entschlüsselt lesen
create or replace function public.mail_secret(c uuid) returns text
language sql stable security definer set search_path = public as $$
  select d.decrypted_secret from mail_secrets m join vault.decrypted_secrets d on d.id = m.secret_id where m.company_id = c
$$;
revoke all on function public.mail_secret(uuid) from public, anon, authenticated;
grant execute on function public.mail_secret(uuid) to service_role;

-- Darf die angemeldete Person Belege senden? Liefert die Firma (Admin oder Buchhaltung mit «bearbeiten»), sonst leer
create or replace function public.mail_company() returns uuid
language sql stable security definer set search_path = public as $$
  select case when public.has_module('buchhaltung', true) then public.my_company() end
$$;
grant execute on function public.mail_company() to authenticated;

-- ---------- Versandprotokoll ----------
create table if not exists public.mail_log (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  invoice_id uuid references public.invoices(id) on delete set null,
  kind text not null check (kind in ('rechnung', 'offerte', 'erinnerung', 'test')),
  recipients text not null,
  subject text not null,
  sent_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists mail_log_company_idx on public.mail_log (company_id, created_at);
create index if not exists mail_log_invoice_idx on public.mail_log (invoice_id);
alter table public.mail_log enable row level security;
drop policy if exists mail_log_read on public.mail_log;
create policy mail_log_read on public.mail_log for select to authenticated
  using (company_id = public.my_company() and public.has_module('buchhaltung'));
-- Einträge schreibt nur die Edge Function (Service-Rolle)
revoke insert, update, delete on public.mail_log from anon, authenticated;
grant select on public.mail_log to authenticated;

notify pgrst, 'reload schema';
