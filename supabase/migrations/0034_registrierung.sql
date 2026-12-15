-- =====================================================================
-- Trick2 · 0034 · Firmen registrieren sich selbst, mit Maske
-- =====================================================================
-- Eine Firma meldet sich auf trick2.com/#/registrieren an: Firmendaten, Administrator/in und eine Maske
-- (Branchenpaket: Schädlingsbekämpfung, Facility Management, Sicherheitsdienst, Handwerk, Transport & Logistik
-- oder Anderes). Welche Module die Firma erhält, bestimmt allein der Superadmin.
--   * register_company(...) ist ohne Login aufrufbar. Sie legt nur eine Anmeldung an, kein Login und keine Firma.
--     Ein verstecktes Feld fängt Formular-Roboter ab, dazu gelten Grenzen pro Stunde und pro E-Mail.
--     Ob eine E-Mail schon einen Zugang hat, verrät die Antwort nicht.
--   * Der Superadmin sieht die Anmeldungen, legt daraus die Firma an (Module der Maske, frei anpassbar) und
--     schliesst die Anmeldung ab (handle_registration), oder er lehnt sie ab.
-- Mehrfach ausführbar.

create table if not exists public.company_registrations (
  id           uuid primary key default gen_random_uuid(),
  company_name text not null check (char_length(company_name) between 2 and 120),
  address      text not null default '' check (char_length(address) <= 200),
  phone        text not null default '' check (char_length(phone) <= 40),
  mask         text not null check (mask in ('schaedling', 'facility', 'sicherheit', 'handwerk', 'transport', 'anderes')),
  licenses     int  not null default 1 check (licenses between 1 and 500),
  admin_name   text not null check (char_length(admin_name) between 2 and 120),
  admin_email  text not null check (char_length(admin_email) between 5 and 200),
  note         text not null default '' check (char_length(note) <= 1000),
  status       text not null default 'offen' check (status in ('offen', 'angelegt', 'abgelehnt')),
  company_id   uuid references public.companies(id) on delete set null,
  answer       text not null default '' check (char_length(answer) <= 500),
  created_at   timestamptz not null default now(),
  handled_at   timestamptz,
  handled_by_name text
);
create index if not exists company_registrations_open on public.company_registrations(status, created_at desc);
create index if not exists company_registrations_email on public.company_registrations(admin_email, created_at desc);

alter table public.company_registrations enable row level security;
drop policy if exists company_registrations_read on public.company_registrations;
-- Lesen nur der Superadmin; schreiben nur über die Funktionen unten
create policy company_registrations_read on public.company_registrations for select to authenticated
  using (public.is_superadmin());
revoke all on public.company_registrations from anon, authenticated;
grant select on public.company_registrations to authenticated;

-- Anmeldung ohne Login. p_website ist das versteckte Feld: Menschen lassen es leer.
create or replace function public.register_company(
  p_company text, p_address text, p_phone text, p_mask text, p_licenses int,
  p_admin_name text, p_admin_email text, p_note text default '', p_website text default ''
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_company text := btrim(regexp_replace(coalesce(p_company, ''), '\s+', ' ', 'g'));
  v_name    text := btrim(regexp_replace(coalesce(p_admin_name, ''), '\s+', ' ', 'g'));
  v_email   text := lower(btrim(coalesce(p_admin_email, '')));
  v_address text := btrim(coalesce(p_address, ''));
  v_phone   text := btrim(coalesce(p_phone, ''));
  v_note    text := btrim(coalesce(p_note, ''));
  v_mask    text := coalesce(p_mask, '');
  v_lic     int  := coalesce(p_licenses, 1);
begin
  if btrim(coalesce(p_website, '')) <> '' then
    return; -- Formular-Roboter: still nichts tun
  end if;
  if char_length(v_company) < 2 or char_length(v_company) > 120 then
    raise exception 'Bitte den Namen der Firma angeben.';
  end if;
  if v_mask not in ('schaedling', 'facility', 'sicherheit', 'handwerk', 'transport', 'anderes') then
    raise exception 'Bitte eine Maske wählen.';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'Bitte Vor- und Nachname der Person angeben, die Trick2 verwaltet.';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or char_length(v_email) > 200 then
    raise exception 'Bitte eine gültige E-Mail-Adresse angeben.';
  end if;
  if v_lic < 1 or v_lic > 500 then
    raise exception 'Bitte 1 bis 500 Mitarbeitende angeben.';
  end if;
  if char_length(v_address) > 200 or char_length(v_phone) > 40 or char_length(v_note) > 1000 then
    raise exception 'Eine Angabe ist zu lang.';
  end if;
  if exists (select 1 from company_registrations where admin_email = v_email and status = 'offen') then
    raise exception 'Für diese E-Mail ist bereits eine Anmeldung bei Trick2 in Bearbeitung. Wir melden uns bei Ihnen.';
  end if;
  if (select count(*) from company_registrations where admin_email = v_email and created_at > now() - interval '1 day') >= 3
     or (select count(*) from company_registrations where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Gerade sind sehr viele Anmeldungen eingegangen. Bitte versuchen Sie es später noch einmal.';
  end if;

  insert into company_registrations(company_name, address, phone, mask, licenses, admin_name, admin_email, note)
  values (v_company, v_address, v_phone, v_mask, v_lic, v_name, v_email, v_note);
end $$;
revoke all on function public.register_company(text, text, text, text, int, text, text, text, text) from public;
grant execute on function public.register_company(text, text, text, text, int, text, text, text, text) to anon, authenticated;

-- Superadmin: Anmeldung abschliessen. Angelegt: mit der neuen Firma (gleiche E-Mail beim Admin). Abgelehnt: mit Begründung.
create or replace function public.handle_registration(p_id uuid, p_company uuid, p_answer text default '') returns void
language plpgsql security definer set search_path = public as $$
declare
  r company_registrations;
  a text := btrim(coalesce(p_answer, ''));
begin
  if not public.is_superadmin() then
    raise exception 'Nur Trick2 bearbeitet Anmeldungen.';
  end if;
  select * into r from company_registrations where id = p_id for update;
  if r.id is null then raise exception 'Anmeldung nicht gefunden.'; end if;
  if r.status <> 'offen' then raise exception 'Diese Anmeldung ist bereits bearbeitet.'; end if;
  if char_length(a) > 500 then raise exception 'Die Begründung ist zu lang (höchstens 500 Zeichen).'; end if;
  if p_company is not null and not exists (select 1 from companies where id = p_company) then
    raise exception 'Firma nicht gefunden.';
  end if;
  update company_registrations
     set status = case when p_company is null then 'abgelehnt' else 'angelegt' end,
         company_id = p_company, answer = a, handled_at = now(), handled_by_name = public.actor_name()
   where id = p_id;
end $$;
revoke all on function public.handle_registration(uuid, uuid, text) from public, anon;
grant execute on function public.handle_registration(uuid, uuid, text) to authenticated;
