// Trick2 · Edge Function "trick2-admin"
// Legt Logins an und setzt Passwörter. Das geht nur mit der Service-Rolle,
// deshalb läuft es hier auf dem Server und nie im Browser.
// Aktionen: create_employee · set_password · create_company · create_company_with_modules · create_superadmin
// Deploy: supabase functions deploy trick2-admin
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const fail = (msg: string, status = 400) => json({ error: msg }, status);

const URL_ = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });

// scope: 'eigene' (Standard) oder 'alle'; ausgewählte Personen setzt der Admin danach in den Rechten (0018_rechte_personen.sql)
type PermInput = { module_key: string; can_edit: boolean; can_delete?: boolean; scope?: string };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('Nur POST.', 405);

  // Wer ruft auf?
  const authHeader = req.headers.get('Authorization') ?? '';
  const caller = createClient(URL_, ANON, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: u } = await caller.auth.getUser();
  if (!u?.user) return fail('Nicht angemeldet.', 401);
  const { data: me } = await admin.from('profiles').select('id, role, company_id, active, full_name').eq('id', u.user.id).single();
  if (!me || !me.active) return fail('Kein aktives Profil.', 403);
  const isSuper = me.role === 'superadmin';

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail('Ungültige Anfrage.'); }
  const action = String(body.action ?? '');
  const log = (company_id: string | null, action: string) =>
    admin.from('audit_log').insert({ company_id, actor_id: me.id, actor_name: me.full_name, action });

  // ---------- Mitarbeiter anlegen ----------
  if (action === 'create_employee') {
    const companyId = isSuper ? String(body.company_id ?? '') : me.company_id;
    if (!companyId) return fail('Firma fehlt.');
    if (!isSuper && me.role !== 'admin') return fail('Nur Administratoren dürfen Mitarbeiter anlegen.', 403);

    const { data: co } = await admin.from('companies').select('id, status, license_count').eq('id', companyId).single();
    if (!co) return fail('Firma nicht gefunden.', 404);
    if (co.status === 'gesperrt' && !isSuper) return fail('Die Firma ist gesperrt.', 403);
    const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true }).eq('company_id', companyId).eq('active', true);
    if ((count ?? 0) >= co.license_count) return fail(`Keine freie Lizenz: ${count} von ${co.license_count} vergeben.`, 409);

    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const full_name = String(body.full_name ?? '').trim();
    const job_title = String(body.job_title ?? '').trim() || null;
    const role = body.role === 'admin' ? 'admin' : 'mitarbeiter';
    if (!email.includes('@') || full_name.length < 2) return fail('Name und E-Mail angeben.');
    if (password.length < 8) return fail('Das Passwort braucht mindestens 8 Zeichen.');

    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name } });
    if (created.error || !created.data.user) {
      const m = created.error?.message ?? '';
      return fail(/already|registered|exists/i.test(m) ? 'Diese E-Mail hat bereits einen Zugang.' : 'Login konnte nicht angelegt werden: ' + m);
    }
    const id = created.data.user.id;
    const ins = await admin.from('profiles').insert({ id, company_id: companyId, role, full_name, email, job_title });
    if (ins.error) {
      await admin.auth.admin.deleteUser(id); // zurückrollen
      return fail(ins.error.message);
    }
    const perms = (Array.isArray(body.permissions) ? body.permissions : []) as PermInput[];
    if (role !== 'admin' && perms.length) {
      const { data: booked } = await admin.from('company_modules').select('module_key').eq('company_id', companyId);
      const ok = new Set((booked ?? []).map((r) => r.module_key));
      const rows = perms.filter((p) => ok.has(p.module_key)).map((p) => ({
        profile_id: id, module_key: p.module_key, can_edit: !!p.can_edit, can_delete: !!p.can_delete, scope: p.scope === 'alle' ? 'alle' : 'eigene'
      }));
      if (rows.length) await admin.from('permissions').insert(rows);
    }
    await log(companyId, `Benutzer angelegt: ${full_name} (${role === 'admin' ? 'Admin' : 'Mitarbeiter/in'})`);
    return json({ id });
  }

  // ---------- Passwort setzen ----------
  if (action === 'set_password') {
    const id = String(body.profile_id ?? '');
    const password = String(body.password ?? '');
    if (password.length < 8) return fail('Das Passwort braucht mindestens 8 Zeichen.');
    const { data: target } = await admin.from('profiles').select('id, company_id, full_name, role').eq('id', id).single();
    if (!target) return fail('Benutzer nicht gefunden.', 404);
    const allowed = isSuper || (me.role === 'admin' && me.company_id === target.company_id && target.role !== 'superadmin');
    if (!allowed) return fail('Nicht erlaubt.', 403);
    const r = await admin.auth.admin.updateUserById(id, { password });
    if (r.error) return fail(r.error.message);
    await log(target.company_id, `Passwort zurückgesetzt: ${target.full_name}`);
    return json({ ok: true });
  }

  // ---------- Firma mit Admin anlegen (nur Superadmin) ----------
  if (action === 'create_company' || action === 'create_company_with_modules') {
    if (!isSuper) return fail('Nur der Superadmin darf Firmen anlegen.', 403);
    const name = String(body.name ?? '').trim();
    const email = String(body.admin_email ?? '').trim().toLowerCase();
    const admin_name = String(body.admin_name ?? '').trim();
    const password = String(body.admin_password ?? '');
    const lic = Math.max(1, Number(body.license_count ?? 1));
    if (!name || !email.includes('@') || !admin_name) return fail('Firmenname, Admin-Name und E-Mail angeben.');
    if (password.length < 8) return fail('Das Passwort braucht mindestens 8 Zeichen.');

    // Eigene Aktion für die Auswahl: Eine ältere Function muss die Anfrage ablehnen,
    // statt eine Firma mit allen Modulen und anschliessend zu vielen Rechten anzulegen.
    const price = body.price_per_license;
    if (price !== undefined && (typeof price !== 'number' || !Number.isFinite(price) || price < 0 || price > 99999999.99)) {
      return fail('Ungültiger Preis pro Lizenz.');
    }
    const { data: catalog, error: catalogError } = await admin.from('modules').select('key, label').order('sort');
    if (catalogError || !catalog?.length) return fail('Modulkatalog konnte nicht geladen werden.', 500);
    let mods = catalog;
    if (action === 'create_company_with_modules' || body.modules !== undefined) {
      if (!Array.isArray(body.modules) || !body.modules.length) return fail('Bitte mindestens ein Modul auswählen.');
      const picked = new Set(body.modules);
      mods = catalog.filter((m) => picked.has(m.key));
      if (mods.length !== body.modules.length) return fail('Unbekanntes oder mehrfach gewähltes Modul.');
    }

    const { data: co, error: ce } = await admin.from('companies').insert({
      name, branch: body.branch ?? null, address: body.address ?? null,
      status: body.trial ? 'test' : 'aktiv', license_count: lic,
      ...(price !== undefined ? { price_per_license: price } : {}),
      subscription_until: body.subscription_until ?? null
    }).select('id').single();
    if (ce || !co) return fail('Firma konnte nicht angelegt werden: ' + (ce?.message ?? ''));

    const rollback = async (message: string, userId?: string) => {
      const user = userId ? await admin.auth.admin.deleteUser(userId) : null;
      const company = await admin.from('companies').delete().eq('id', co.id);
      if (user?.error || company.error) return fail('Anlegen fehlgeschlagen. Bitte Firma und Login vor einem erneuten Versuch prüfen.', 500);
      return fail(message);
    };
    // Erst nach erfolgreicher Buchung aller ausgewählten Module den Login freigeben.
    const booked = await admin.from('company_modules').insert(mods.map((m) => ({ company_id: co.id, module_key: m.key })));
    if (booked.error) return rollback('Module konnten nicht freigeschaltet werden.');

    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: admin_name } });
    if (created.error || !created.data.user) {
      return rollback('Admin-Login konnte nicht angelegt werden: ' + (created.error?.message ?? ''));
    }
    const ins = await admin.from('profiles').insert({ id: created.data.user.id, company_id: co.id, role: 'admin', full_name: admin_name, email, job_title: 'Administration' });
    if (ins.error) return rollback(ins.error.message, created.data.user.id);
    const detail = mods.length === catalog.length ? 'alle Module' : `${mods.length} von ${catalog.length} Modulen · freigeschaltet: ${mods.map((m) => m.label).join(', ')}`;
    const audit = await log(co.id, `Firma ${name} mit Admin ${admin_name} angelegt · ${detail}`);
    if (audit.error) return rollback('Die Modulwahl konnte nicht protokolliert werden.', created.data.user.id);
    return json({ id: co.id });
  }

  // ---------- Weiteren Superadmin anlegen (nur Superadmin) ----------
  // Empfohlen: mindestens zwei Superadmins, damit der Zugang nie verloren geht.
  if (action === 'create_superadmin') {
    if (!isSuper) return fail('Nur ein Superadmin darf weitere Superadmins anlegen.', 403);
    const email = String(body.email ?? '').trim().toLowerCase();
    const full_name = String(body.full_name ?? '').trim();
    const password = String(body.password ?? '');
    if (!email.includes('@') || full_name.length < 2) return fail('Name und E-Mail angeben.');
    if (password.length < 10) return fail('Das Passwort für einen Superadmin braucht mindestens 10 Zeichen.');

    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name } });
    if (created.error || !created.data.user) {
      const m = created.error?.message ?? '';
      return fail(/already|registered|exists/i.test(m) ? 'Diese E-Mail hat bereits einen Zugang.' : 'Login konnte nicht angelegt werden: ' + m);
    }
    const id = created.data.user.id;
    const ins = await admin.from('profiles').insert({ id, company_id: null, role: 'superadmin', full_name, email, job_title: 'Superadmin' });
    if (ins.error) {
      await admin.auth.admin.deleteUser(id); // zurückrollen
      return fail(ins.error.message);
    }
    await log(null, `Superadmin angelegt: ${full_name}`);
    return json({ id });
  }

  return fail('Unbekannte Aktion.');
});
