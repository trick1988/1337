-- =====================================================================
-- Trick2 · Module pro Firma: alle oder einzeln (nur Superadmin)
-- =====================================================================
-- Der Superadmin schaltet einer Firma alle Module frei oder wählt einzelne aus,
-- zum Beispiel ein günstigeres Abo nur mit Zeiterfassung.
--
-- set_company_modules(firma, module) setzt die Auswahl in einem Schritt:
--   * fehlende Module kommen dazu, abgewählte fallen weg;
--   * die Rechte der Mitarbeitenden in abgewählten Modulen entfernt der bestehende
--     Trigger company_modules_cleanup (0001);
--   * ein Eintrag im Protokoll, nur wenn sich etwas ändert. Einträge von Trick2 sieht
--     die Firma nicht (0020).
-- Eine Firma darf auch ohne Module sein (zum Beispiel vor dem Start des Abos).
--
-- Hinweis für künftige Module: Eine neue Migration gibt ein neues Modul nur den Firmen,
-- die bisher alle Module hatten. Firmen mit einzelnen Modulen (Abo) erhalten es nicht
-- von selbst.
--
-- Mehrfach ausführbar.

create or replace function public.set_company_modules(p_company uuid, p_modules text[]) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_keys  text[] := array(select distinct k from unnest(coalesce(p_modules, '{}'::text[])) k where k is not null);
  v_name  text;
  v_bad   text;
  v_total int;
  v_on    text;
  v_off   text;
  v_msg   text;
begin
  if not public.is_superadmin() then
    raise exception 'Nur der Superadmin darf Module freischalten.';
  end if;
  select name into v_name from companies where id = p_company;
  if v_name is null then
    raise exception 'Firma nicht gefunden.';
  end if;
  select k into v_bad from unnest(v_keys) k where not exists (select 1 from modules m where m.key = k) limit 1;
  if v_bad is not null then
    raise exception 'Unbekanntes Modul: %', v_bad;
  end if;

  -- Änderungen für das Protokoll (in der Reihenfolge der Kacheln)
  select string_agg(m.label, ', ' order by m.sort) into v_on from modules m
  where m.key = any(v_keys) and not exists (select 1 from company_modules cm where cm.company_id = p_company and cm.module_key = m.key);
  select string_agg(m.label, ', ' order by m.sort) into v_off from modules m
  join company_modules cm on cm.module_key = m.key and cm.company_id = p_company
  where not (m.key = any(v_keys));

  delete from company_modules where company_id = p_company and not (module_key = any(v_keys));
  insert into company_modules(company_id, module_key)
  select p_company, k from unnest(v_keys) k
  on conflict do nothing;

  if v_on is not null or v_off is not null then
    select count(*) into v_total from modules;
    v_msg := v_name || ': ' || case when cardinality(v_keys) = v_total then 'alle ' || v_total || ' Module'
                                     else cardinality(v_keys) || ' von ' || v_total || ' Modulen' end;
    if v_on is not null then v_msg := v_msg || ' · freigeschaltet: ' || v_on; end if;
    if v_off is not null then v_msg := v_msg || ' · abgeschaltet: ' || v_off; end if;
    insert into audit_log(company_id, actor_id, actor_name, action)
    values (p_company, auth.uid(), actor_name(), v_msg);
  end if;
  return cardinality(v_keys);
end $$;

revoke all on function public.set_company_modules(uuid, text[]) from public, anon;
grant execute on function public.set_company_modules(uuid, text[]) to authenticated;
