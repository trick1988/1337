-- =====================================================================
-- Trick2 · Meldung nach dem Einsatz («Meldung an …»)
-- Nach 0001–0039 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Freiwillig: Wer einen Auftrag abschliesst (oder später im erledigten Auftrag), kann mit dem Knopf «Meldung an …» mehrere
-- Empfänger wählen, je mit eigenen Anhängen:
--   Zentrale      E-Mail-Adresse, die der Admin in den Einstellungen hinterlegt (company_settings.central_email)
--   Mitarbeitende alle aktiven Personen der Firma (mit Lizenz); E-Mail an ihre Login-Adresse, dazu eine Push-Nachricht
--   Kunde         an die Adresse des Kunden oder der Kontaktperson, mit Rapport und/oder Rechnung (separat wählbar)
-- Gesendet wird über das Postfach der Firma (Edge Function trick2-mail, Aktion job_notify). Die Datenbank prüft, wer für
-- welchen Auftrag melden darf (wie complete_job), liefert die Angaben dazu (job_notify_info), legt die Push-Nachrichten ab
-- (job_notify_push) und hält jede E-Mail im Versandprotokoll fest (mail_log mit Auftrag).
-- =====================================================================

-- ---------- 1) Zentrale ----------
alter table public.company_settings add column if not exists central_email text;
alter table public.company_settings drop constraint if exists cs_central_email;
alter table public.company_settings add constraint cs_central_email check (central_email is null or (length(central_email) <= 200
  and central_email ~ '^[A-Za-z0-9._%+''-]+@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$'));

-- ---------- 2) Versandprotokoll: Meldungen, mit Auftrag ----------
alter table public.mail_log add column if not exists job_id uuid references public.jobs(id) on delete set null;
create index if not exists mail_log_job_idx on public.mail_log (job_id, created_at);
alter table public.mail_log drop constraint if exists mail_log_kind_check;
alter table public.mail_log add constraint mail_log_kind_check
  check (kind in ('rechnung', 'offerte', 'erinnerung', 'test', 'anfrage', 'bestaetigung', 'meldung'));

-- ---------- 3) Push-Nachricht «Auftrag erledigt» ----------
alter table public.push_outbox drop constraint if exists push_outbox_op_check;
alter table public.push_outbox add constraint push_outbox_op_check
  check (op in ('new', 'moved', 'changed', 'removed', 'cancelled', 'test', 'done'));

-- ---------- 4) Wer darf für einen Auftrag melden: wer ihn abschliessen darf (wie complete_job in 0018) ----------
create or replace function public.job_notify_can(jb public.jobs) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((public.has_module('einsatzplanung', true) and public.job_visible(jb.assignee_id, jb.team_ids))
      or ((jb.assignee_id = auth.uid() or auth.uid() = any(jb.team_ids)) and public.has_module('einsatzplanung')), false)
$$;
revoke all on function public.job_notify_can(public.jobs) from public, anon, authenticated;

-- Angaben für die Meldung: Auftrag, Kunde, Einsatzort, Zentrale, ob das Postfach eingerichtet ist, Rapport (PDF),
-- Rechnung zum Auftrag (für das PDF) und die bisher gesendeten Meldungen. Nur für erledigte Aufträge.
create or replace function public.job_notify_info(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  c   uuid := public.my_company();
  jb  jobs;
  st  company_settings;
  cu  customers;
  si  sites;
  doc customer_documents;
  inv invoices;
begin
  select * into jb from jobs where id = p_job and company_id = c;
  if jb.id is null or not public.job_notify_can(jb) then raise exception 'Auftrag nicht gefunden.'; end if;
  if jb.status <> 'erledigt' then raise exception 'Eine Meldung ist erst möglich, wenn der Auftrag erledigt ist.'; end if;
  select * into st from company_settings where company_id = c;
  if jb.customer_id is not null then select * into cu from customers where id = jb.customer_id and company_id = c; end if;
  if jb.site_id is not null then select * into si from sites where id = jb.site_id and company_id = c; end if;
  select * into doc from customer_documents
   where job_id = jb.id and company_id = c and kind = 'rapport' order by created_at desc limit 1;
  select * into inv from invoices
   where job_id = jb.id and company_id = c and kind = 'rechnung' and status in ('entwurf', 'versendet') order by created_at desc limit 1;
  return jsonb_build_object(
    'company_id', c,
    'job', jsonb_build_object('id', jb.id, 'title', jb.title, 'date', jb.date, 'start_time', jb.start_time, 'end_time', jb.end_time,
      'report', coalesce(jb.report, ''), 'billing', jb.billing, 'contact_name', coalesce(jb.contact_name, ''), 'contact_email', coalesce(jb.contact_email, ''),
      'crew', (select coalesce(jsonb_agg(p.full_name order by x.o), '[]'::jsonb)
                 from unnest(array_prepend(jb.assignee_id, coalesce(jb.team_ids, '{}'))) with ordinality x(pid, o)
                 join profiles p on p.id = x.pid)),
    'customer', case when cu.id is null then null else jsonb_build_object('id', cu.id, 'name', cu.name, 'email', coalesce(cu.email, '')) end,
    'site', case when si.id is null then null else jsonb_build_object('name', si.name, 'street', coalesce(si.street, ''), 'zip', coalesce(si.zip, ''), 'city', coalesce(si.city, '')) end,
    'central_email', coalesce(st.central_email, ''),
    'mail_ready', coalesce(st.mail_mode = 'smtp' and nullif(btrim(coalesce(st.mail_from, st.email, '')), '') is not null
      and nullif(btrim(coalesce(st.smtp_host, '')), '') is not null and exists (select 1 from mail_secrets m where m.company_id = c), false),
    'rapport', case when doc.id is null then null else jsonb_build_object('path', doc.file_path, 'name', doc.file_name) end,
    'invoice', case when inv.id is null then null else to_jsonb(inv) end,
    'sent', (select coalesce(jsonb_agg(jsonb_build_object('at', l.created_at, 'recipients', l.recipients, 'subject', l.subject,
                 'by', coalesce((select full_name from profiles where id = l.sent_by), '')) order by l.created_at desc), '[]'::jsonb)
               from (select * from mail_log where job_id = jb.id and company_id = c order by created_at desc limit 20) l)
  );
end $$;
revoke all on function public.job_notify_info(uuid) from public, anon;
grant execute on function public.job_notify_info(uuid) to authenticated;

-- Push-Nachricht «Auftrag erledigt» an die gewählten Mitarbeitenden (nicht an sich selbst, nur aktive Personen der Firma mit
-- der Einsatzplanung, höchstens eine pro Person und Auftrag in 10 Minuten). Ergebnis: Anzahl abgelegter Nachrichten.
create or replace function public.job_notify_push(p_job uuid, p_people uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare
  c  uuid := public.my_company();
  jb jobs;
  p  uuid;
  d  jsonb;
  n  int := 0;
begin
  select * into jb from jobs where id = p_job and company_id = c;
  if jb.id is null or not public.job_notify_can(jb) then raise exception 'Auftrag nicht gefunden.'; end if;
  if jb.status <> 'erledigt' then raise exception 'Eine Meldung ist erst möglich, wenn der Auftrag erledigt ist.'; end if;
  if coalesce(cardinality(p_people), 0) > 20 then raise exception 'Höchstens 20 Personen pro Meldung.'; end if;
  d := public.push_job_data(jb) || jsonb_build_object('by', coalesce((select full_name from profiles where id = auth.uid()), ''));
  foreach p in array coalesce(p_people, '{}'::uuid[]) loop
    continue when p is null or p = auth.uid();
    continue when not exists (select 1 from profiles where id = p and company_id = c and active and role <> 'superadmin');
    continue when not public.push_person_ok(p, 'einsatzplanung');
    continue when exists (select 1 from push_outbox where profile_id = p and kind = 'job' and op = 'done' and ref = jb.id
                            and created_at > now() - interval '10 minutes');
    insert into push_outbox (company_id, profile_id, kind, op, ref, data) values (c, p, 'job', 'done', jb.id, d);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.job_notify_push(uuid, uuid[]) from public, anon;
grant execute on function public.job_notify_push(uuid, uuid[]) to authenticated;

notify pgrst, 'reload schema';
