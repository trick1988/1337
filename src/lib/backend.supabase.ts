import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AuditEntry, Backend, BackupBundle, BackupFile, BackupRun, Company, CompanyRegistration, Employee, LicenseRequest, ModuleKey, PermMap, Profile, Scope, Trick2Billing, Trick2Contact, Trick2Invoice } from './types';
import type { Query } from './data';
import { cachedGeocode, geocodeSwiss } from './geo';
import { httpApi } from '../anfrage/widget';
import type { QrApi, QrForm } from '../modules/maengel/qr';
import { QR_URL_RE } from './qrlink';

type Row = Record<string, unknown>;

const de = (m: string) =>
  /Invalid login credentials/i.test(m) ? 'E-Mail oder Passwort falsch.'
  : /Email not confirmed/i.test(m) ? 'Die E-Mail-Adresse ist noch nicht bestätigt.'
  : /rate limit/i.test(m) ? 'Zu viele Versuche. Bitte kurz warten.'
  : /different from the old password/i.test(m) ? 'Das neue Passwort muss sich vom bisherigen unterscheiden.'
  : /Password should be at least|weak password/i.test(m) ? 'Das Passwort ist zu kurz oder zu einfach.'
  : /Auth session missing|session.*expired/i.test(m) ? 'Der Link ist abgelaufen. Bitte «Passwort vergessen?» noch einmal wählen.'
  : /jobs_contract_date_uq/.test(m) ? 'Für diesen Vertrag ist an diesem Tag schon ein Einsatz geplant.'
  : /invoices_contract_period_uq/.test(m) ? 'Diese Periode des Vertrags ist schon verrechnet.'
  : /biocides_name_uq/.test(m) ? 'Dieses Mittel gibt es bereits.'
  : /doc_templates_name_uq/.test(m) ? 'Eine Vorlage mit diesem Namen gibt es bereits.'
  : m;

function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(de(r.error.message));
  return r.data;
}

type PermRow = { module_key: string; can_edit: boolean; can_delete?: boolean; scope?: Scope; people?: string[] | null };
const PERM_SEL = 'module_key, can_edit, can_delete, scope, people';
const permMap = (rows: PermRow[] | null | undefined): PermMap =>
  Object.fromEntries((rows ?? []).map((p) => [p.module_key, { edit: p.can_edit, del: !!p.can_delete, scope: p.scope ?? 'eigene', people: p.people ?? [] }])) as PermMap;

function toCompany(r: Row): Company {
  const profs = (r.profiles as { active: boolean; role: string; full_name: string }[] | undefined) ?? [];
  const cms = (r.company_modules as { module_key: ModuleKey }[] | undefined) ?? [];
  return {
    id: r.id as string, name: r.name as string, branch: (r.branch as string) ?? null, address: (r.address as string) ?? null,
    status: r.status as Company['status'], license_count: Number(r.license_count), price_per_license: Number(r.price_per_license),
    subscription_until: (r.subscription_until as string) ?? null, created_at: r.created_at as string,
    modules: cms.map((m) => m.module_key),
    used: profs.filter((p) => p.active && p.role !== 'superadmin').length,
    admin_name: profs.find((p) => p.role === 'admin' && p.active)?.full_name ?? null
  };
}

/** Zahlen aus numeric-Spalten kommen als Text */
const toT2Invoice = (r: Row): Trick2Invoice => ({
  ...(r as unknown as Trick2Invoice),
  months: Number(r.months), licenses: Number(r.licenses), price: Number(r.price), vat_rate: Number(r.vat_rate),
  net: Number(r.net), vat: Number(r.vat), total: Number(r.total)
});
const T2_FIELDS = ['name', 'street', 'zip', 'city', 'email', 'phone', 'website', 'iban', 'vat_no', 'vat_rate', 'payment_days', 'smtp_host', 'smtp_port', 'smtp_user', 'mail_bcc'] as const;

// Über den Link «Passwort vergessen» geöffnet? (vor createClient lesen, Supabase entfernt die Angaben aus der Adresse)
const linkArgs = typeof location !== 'undefined' ? location.hash + location.search : '';
let recoveryLink = /type=recovery/.test(linkArgs) && !/[#&?]error/.test(linkArgs);
// Abgelaufener oder schon benutzter Link (z. B. von einem Mail-Programm vorab geöffnet)
let linkError: string | null = /error_code=otp_expired|[#&?]error=access_denied/.test(linkArgs)
  ? 'Der Link aus der E-Mail ist abgelaufen oder wurde schon verwendet. Bitte unter «Passwort vergessen?» einen neuen anfordern.' : null;

/** PDF für die Edge Function als Base64 (ohne «data:…;base64,») */
function blobBase64(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => rej(new Error('Das PDF konnte nicht gelesen werden.'));
    r.readAsDataURL(b);
  });
}

export function supabaseBackend(url: string, key: string): Backend {
  const sb: SupabaseClient = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } });
  const urlCache = new Map<string, { url: string; until: number }>();
  const COMPANY_SEL = '*, company_modules(module_key), profiles(active, role, full_name)';

  async function invoke(body: Record<string, unknown>, fn = 'trick2-admin') {
    const { data, error } = await sb.functions.invoke(fn, { body });
    if (error) {
      // Fehlermeldung aus der Function lesen
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === 'function') {
        const j = await ctx.json().catch(() => null);
        if (j?.error) throw new Error(j.error);
      }
      throw new Error(error.message);
    }
    if (data?.error) throw new Error(data.error);
    return data;
  }

  return {
    mode: 'supabase',
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw new Error(de(error.message));
    },
    async signOut() { await sb.auth.signOut(); },
    async resetPassword(email) { check(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/' })); },
    onAuth(cb) {
      sb.auth.getSession().then(({ data }) => cb(!!data.session, data.session?.user.id ?? null));
      const { data } = sb.auth.onAuthStateChange((_e, s) => cb(!!s, s?.user.id ?? null));
      return () => data.subscription.unsubscribe();
    },
    async loadMe() {
      const { data: u } = await sb.auth.getUser();
      if (!u.user) return null;
      const profile = check(await sb.from('profiles').select('*').eq('id', u.user.id).maybeSingle()) as Profile | null;
      if (!profile) throw new Error('Für dieses Login gibt es noch kein Trick2-Profil. Bitte an die Administration wenden.');
      let company: Company | null = null;
      if (profile.company_id) company = toCompany(check(await sb.from('companies').select(COMPANY_SEL).eq('id', profile.company_id).single()) as Row);
      const perms = permMap(check(await sb.from('permissions').select(PERM_SEL).eq('profile_id', profile.id)));
      return { profile, company, perms };
    },
    async listEmployees(companyId) {
      const rows = check(await sb.from('profiles').select(`*, permissions(${PERM_SEL})`).eq('company_id', companyId).order('full_name')) as Row[];
      return rows.map((r) => ({ ...(r as unknown as Profile), perms: permMap(r.permissions as never) })) as Employee[];
    },
    async createEmployee(input) { await invoke({ action: 'create_employee', ...input }); },
    async updateEmployee(id, patch) { check(await sb.from('profiles').update(patch).eq('id', id)); },
    async setPermission(profileId, module, p) {
      if (!p) check(await sb.from('permissions').delete().match({ profile_id: profileId, module_key: module }));
      else check(await sb.from('permissions').upsert({ profile_id: profileId, module_key: module, can_edit: p.edit, can_delete: p.del, scope: p.scope, people: p.scope === 'personen' ? p.people : [] }));
    },
    async setEmployeePassword(profileId, password) { await invoke({ action: 'set_password', profile_id: profileId, password }); },
    async setLicenseCount(companyId, count) { check(await sb.rpc('set_license_count', { p_company: companyId, p_count: count })); },
    async listLicenseRequests(companyId) {
      let q = sb.from('license_requests').select('*, companies(name)').order('created_at', { ascending: false }).limit(200);
      if (companyId) q = q.eq('company_id', companyId);
      return (check(await q) as Row[]).map(({ companies, ...r }) => ({ ...(r as unknown as LicenseRequest), company_name: (companies as { name: string } | null)?.name ?? null }));
    },
    async requestLicenses(additional, note) { check(await sb.rpc('request_licenses', { p_additional: additional, p_note: note })); },
    async withdrawLicenseRequest(id) { check(await sb.rpc('withdraw_license_request', { p_id: id })); },
    async handleLicenseRequest(id, approve, granted, answer) {
      check(await sb.rpc('handle_license_request', { p_id: id, p_approve: approve, p_granted: granted ?? null, p_answer: answer ?? '' }));
    },
    // ---------- Rechnungen von Trick2 (0021) ----------
    async getTrick2Billing() {
      const r = check(await sb.from('trick2_billing').select(T2_FIELDS.join(', ')).eq('id', 1).maybeSingle()) as Row | null;
      if (!r) throw new Error('Die Rechnungsangaben von Trick2 fehlen (Migration 0021).');
      return { ...(r as unknown as Trick2Billing), vat_rate: Number(r.vat_rate), payment_days: Number(r.payment_days), smtp_port: Number(r.smtp_port) };
    },
    async saveTrick2Billing(patch) {
      const p = Object.fromEntries(Object.entries(patch).filter(([k]) => (T2_FIELDS as readonly string[]).includes(k)));
      const r = check(await sb.from('trick2_billing').update(p).eq('id', 1).select('id')) as Row[] | null;
      if (!r?.length) throw new Error('Nicht gespeichert: Das darf nur der Superadmin.');
    },
    async setTrick2MailPassword(pw) { return !!check(await sb.rpc('set_trick2_mail_password', { pw })); },
    async trick2MailPasswordSet() { return !!check(await sb.rpc('trick2_mail_password_set')); },
    async testTrick2Mail() {
      const r = await invoke({ action: 'trick2_test' }, 'trick2-mail');
      return { from: r.from, to: r.to, bcc: false };
    },
    async trick2BillingContact(companyId) {
      const r = check(await sb.rpc('trick2_billing_contact', { p_company: companyId })) as Trick2Contact;
      return { name: r.name ?? '', address: r.address ?? '', contact: r.contact ?? '', emails: r.emails ?? [] };
    },
    async listTrick2Invoices(companyId) {
      let q = sb.from('trick2_invoices').select('*').order('date', { ascending: false }).order('number', { ascending: false }).limit(500);
      if (companyId) q = q.eq('company_id', companyId);
      return (check(await q) as Row[]).map(toT2Invoice);
    },
    async createTrick2Invoice(i) {
      const r = check(await sb.rpc('create_trick2_invoice', { p_company: i.company_id, p_from: i.from, p_months: i.months, p_to: i.to, p_licenses: i.licenses, p_price: i.price })) as Row;
      return toT2Invoice(r);
    },
    async setTrick2InvoiceStatus(id, status, paid) { check(await sb.rpc('set_trick2_invoice_status', { p_id: id, p_status: status, p_paid: paid ?? null })); },
    async sendTrick2Invoice(input) {
      const pdf = await blobBase64(input.pdf);
      const r = await invoke({ action: 'trick2_invoice', invoice_id: input.invoice_id, to: input.to, subject: input.subject, text: input.text, filename: input.filename, pdf }, 'trick2-mail');
      return { from: r.from, to: r.to, bcc: !!r.bcc };
    },
    // Sicherung (0029): Verlauf und Kopien lesen nur Superadmins; starten, herunterladen und zurücklegen über trick2-sicherung
    async listBackupRuns() {
      return check(await sb.from('backup_runs').select('*').order('started_at', { ascending: false }).limit(60)) as BackupRun[];
    },
    async listBackupDeleted() {
      return check(await sb.from('backup_files').select('path, etag, size, mime, copied_at, gone_at').not('gone_at', 'is', null)
        .order('gone_at', { ascending: false }).limit(300)) as BackupFile[];
    },
    async runBackup() { await invoke({ action: 'run' }, 'trick2-sicherung'); },
    async backupDownloadUrl(runId) { return String((await invoke({ action: 'download', id: runId }, 'trick2-sicherung')).url); },
    async restoreBackupFile(path, etag) { await invoke({ action: 'restore_file', path, etag }, 'trick2-sicherung'); },
    async backupBundle() { return await invoke({ action: 'bundle' }, 'trick2-sicherung') as BackupBundle; },
    async listCompanies() {
      return (check(await sb.from('companies').select(COMPANY_SEL).order('name')) as Row[]).map(toCompany);
    },
    async getCompany(id) { return toCompany(check(await sb.from('companies').select(COMPANY_SEL).eq('id', id).single()) as Row); },
    async createCompany(input) {
      const { modules, price_per_license, ...rest } = input;
      const res = await invoke({ action: 'create_company', ...rest }) as { id?: string } | null;
      if (!res?.id) throw new Error('Die Firma konnte nicht angelegt werden.');
      if (!modules && price_per_license === undefined) return res.id;
      // Auswahl der Module und eigener Preis (die Firma ist schon angelegt, mit allen Modulen)
      try {
        if (modules) check(await sb.rpc('set_company_modules', { p_company: res.id, p_modules: modules }));
        if (price_per_license !== undefined) check(await sb.from('companies').update({ price_per_license }).eq('id', res.id));
      } catch (x) {
        throw new Error(`Die Firma ist angelegt, aber Module oder Preis konnten nicht gespeichert werden (${(x as Error).message}). Bitte unter «Einsehen» anpassen.`);
      }
      return res.id;
    },
    async registerCompany(i) {
      check(await sb.rpc('register_company', { p_company: i.company_name, p_address: i.address, p_phone: i.phone, p_mask: i.mask, p_licenses: i.licenses,
        p_admin_name: i.admin_name, p_admin_email: i.admin_email, p_note: i.note, p_website: i.website }));
    },
    async listRegistrations() {
      return check(await sb.from('company_registrations').select('*').order('created_at', { ascending: false }).limit(200)) as CompanyRegistration[];
    },
    async handleRegistration(id, companyId, answer = '') {
      check(await sb.rpc('handle_registration', { p_id: id, p_company: companyId, p_answer: answer }));
    },
    async updateCompany(id, patch) { check(await sb.from('companies').update(patch).eq('id', id)); },
    async setCompanyModule(id, module, on) {
      // über set_company_modules, damit jede Änderung im Protokoll steht (0024)
      const cur = (check(await sb.from('company_modules').select('module_key').eq('company_id', id)) as { module_key: ModuleKey }[]).map((r) => r.module_key);
      const next = on ? [...new Set([...cur, module])] : cur.filter((m) => m !== module);
      check(await sb.rpc('set_company_modules', { p_company: id, p_modules: next }));
    },
    async setCompanyModules(id, modules) { check(await sb.rpc('set_company_modules', { p_company: id, p_modules: modules })); },
    async listAllUsers() {
      const rows = check(await sb.from('profiles').select('*, companies(name)').order('full_name')) as Row[];
      return rows.map((r) => ({ ...(r as unknown as Profile), company_name: (r.companies as { name: string } | null)?.name ?? null }));
    },
    async createSuperadmin(input) { await invoke({ action: 'create_superadmin', ...input }); },
    async changeOwnPassword(current, next) {
      if (next.length < 8) throw new Error('Das Passwort braucht mindestens 8 Zeichen.');
      const { data: u } = await sb.auth.getUser();
      if (!u.user?.email) throw new Error('Bitte neu anmelden.');
      if (current !== null) {
        // Bisheriges Passwort prüfen, damit niemand an einem offenen Gerät das Passwort ändert
        const { error } = await sb.auth.signInWithPassword({ email: u.user.email, password: current });
        if (error) throw new Error(/Invalid login credentials/i.test(error.message) ? 'Das bisherige Passwort stimmt nicht.' : de(error.message));
      }
      const { error } = await sb.auth.updateUser({ password: next });
      if (error) throw new Error(de(error.message));
    },
    onRecovery(cb) {
      const fire = () => { recoveryLink = false; cb(); };
      if (recoveryLink) sb.auth.getSession().then(({ data }) => { if (data.session && recoveryLink) fire(); });
      const { data } = sb.auth.onAuthStateChange((e) => { if (e === 'PASSWORD_RECOVERY') fire(); });
      return () => data.subscription.unsubscribe();
    },
    async verifyRecovery(tokenHash) {
      const { error } = await sb.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
      if (error) throw new Error('Der Link ist abgelaufen oder wurde schon verwendet.');
    },
    takeLinkError() { const m = linkError; linkError = null; return m; },
    async listAudit(companyId) {
      let q = sb.from('audit_log').select('*').order('created_at', { ascending: false }).limit(100);
      if (companyId) q = q.eq('company_id', companyId);
      return (check(await q) as AuditEntry[]).map((a) => ({ ...a, id: String(a.id) }));
    },
    // ---------- Daten der Module ----------
    async list(table, q: Query = {}) {
      let r = sb.from(table).select('*');
      for (const [k, v] of Object.entries(q.eq ?? {})) r = v === null ? r.is(k, null) : r.eq(k, v);
      if (q.in) r = r.in(q.in[0], q.in[1]);
      if (q.gte) r = r.gte(q.gte[0], q.gte[1]);
      if (q.lte) r = r.lte(q.lte[0], q.lte[1]);
      if (q.order) r = r.order(q.order[0], { ascending: q.order[1] !== 'desc' });
      if (q.limit) r = r.limit(q.limit);
      return check(await r) as never[];
    },
    async insert(table, row) { return check(await sb.from(table).insert(row).select().single()) as never; },
    async update(table, id, patch) { check(await sb.from(table).update(patch).eq('id', id)); },
    // Ohne Recht löscht die Datenbank still keine Zeile: das melden statt «gelöscht» anzuzeigen
    async remove(table, id) {
      const gone = check(await sb.from(table).delete().eq('id', id).select('id')) as Row[] | null;
      if (!gone?.length) throw new Error('Nicht gelöscht: Dazu fehlt Ihnen das Recht «löschen» (oder der Eintrag ist schon weg).');
    },
    async rpc(fn, args) { return check(await sb.rpc(fn, args)) as never; },
    async upload(file, name, personal = false) {
      const { data: u } = await sb.auth.getUser();
      const { data: p } = await sb.from('profiles').select('company_id').eq('id', u.user?.id ?? '').single();
      if (!p?.company_id) throw new Error('Keine Firma.');
      const safe = name.normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(-80);
      const path = `${p.company_id}/${personal ? 'personal/' + (typeof personal === 'string' ? personal : u.user!.id) : 'shared'}/${crypto.randomUUID()}-${safe}`;
      check(await sb.storage.from('files').upload(path, file, { contentType: file.type || undefined }));
      return path;
    },
    async fileUrl(path) {
      const hit = urlCache.get(path);
      if (hit && hit.until > Date.now()) return hit.url;
      const { data, error } = await sb.storage.from('files').createSignedUrl(path, 3600);
      if (error || !data) throw new Error('Datei nicht gefunden.');
      urlCache.set(path, { url: data.signedUrl, until: Date.now() + 3000e3 });
      return data.signedUrl;
    },
    async removeFile(path) { check(await sb.storage.from('files').remove([path])); },
    async sendMail(input) {
      const pdf = await blobBase64(input.pdf);
      const r = await invoke({ action: 'send', kind: input.kind, invoice_id: input.invoice_id, to: input.to, subject: input.subject, text: input.text, filename: input.filename, pdf }, 'trick2-mail');
      return { from: r.from, to: r.to, bcc: !!r.bcc };
    },
    async testMail() {
      const r = await invoke({ action: 'test' }, 'trick2-mail');
      return { from: r.from, to: r.to, bcc: false };
    },
    async notifyJob(input) {
      const invoice_pdf = input.invoice_pdf ? await blobBase64(input.invoice_pdf) : undefined;
      const r = await invoke({ action: 'job_notify', job_id: input.job_id, targets: input.targets, message: input.message, invoice_pdf }, 'trick2-mail');
      return { mail: !!r.mail, pushed: Number(r.pushed ?? 0), sent: r.sent ?? [], failed: r.failed ?? [], from: r.from };
    },
    async setMailPassword(password) { return !!check(await sb.rpc('set_mail_password', { pw: password })); },
    async mailPasswordSet() { return !!check(await sb.rpc('mail_password_set')); },
    geocode: (p) => cachedGeocode(p, geocodeSwiss),
    publicLeadApi: () => httpApi(),
    publicDefectApi: () => qrApi(url.replace(/\/+$/, '') + '/functions/v1/trick2-meldung'),
    async qrLanding(kind, code) {
      const r = check(await sb.rpc('qr_landing', { p_kind: kind, p_code: code })) as { company?: string; url?: string | null } | null;
      return r && typeof r.company === 'string' ? { company: r.company, url: typeof r.url === 'string' && QR_URL_RE.test(r.url) ? r.url : null } : null;
    }
  };
}

/** Mangel per QR-Code melden: Edge Function trick2-meldung (ohne Login) */
function qrApi(base: string): QrApi {
  const fail = async (r: Response): Promise<never> => {
    const j = await r.json().catch(() => null) as { error?: string } | null;
    throw new Error(j?.error || 'Die Meldung konnte nicht gesendet werden. Bitte später nochmals versuchen.');
  };
  return {
    async load(token) {
      const r = await fetch(`${base}?p=${encodeURIComponent(token)}`);
      if (r.status === 404) return null;
      if (!r.ok) await fail(r);
      return (await r.json()) as QrForm;
    },
    async submit(p) {
      const r = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) });
      if (!r.ok) await fail(r);
      const j = await r.json() as { no?: number | null };
      return { no: typeof j.no === 'number' ? j.no : null };
    }
  };
}
