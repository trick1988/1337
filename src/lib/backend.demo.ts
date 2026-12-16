// Demo-Modus: dieselben Regeln wie in der Datenbank, aber nur im Browser.
// Wird verwendet, wenn keine Supabase-Zugangsdaten gesetzt sind.
import { LICENSE_PRICE, type AuditEntry, type Backend, type Company, type CompanyRegistration, type Employee, type LicenseRequest, type ModuleKey, type Perm, type PermMap, type Profile } from './types';
import { MODULES, isPersonModule } from './modules';
import { localISO } from './format';
import type { Row } from './data';
import { seedModuleData } from './demo.seed';
import { demoData } from './backend.demo.data';
import { demoTrick2, type T2Store } from './backend.demo.trick2';
import { demoBackup, type BackupStore } from './backend.demo.backup';

interface DemoCompany extends Omit<Company, 'used' | 'admin_name'> { extra_used: number }
interface DemoUser extends Profile { password: string; perms: PermMap }
interface DemoDB { companies: DemoCompany[]; users: DemoUser[]; audit: AuditEntry[]; licreq?: LicenseRequest[]; reg?: CompanyRegistration[]; t2?: T2Store; bk?: BackupStore; session: string | null; seq: number; data: Record<string, Row[]>; files: Record<string, string>; /** letzte Mängel-Nummer pro Firma (0037) */ defectNo?: Record<string, number>; /** letzte Wachbuch-Nummer pro Firma (0038) */ guardNo?: Record<string, number>; /** letzte Schlüssel-Nummer pro Firma (0039) */ keyNo?: Record<string, number>; /** letzte Nummer einer Messstelle pro Firma (0041) */ meterNo?: Record<string, number>; /** QR-Meldungen der letzten 24 Stunden (Spamschutz, 0046) */ qrRate?: { p: string; at: number }[] }

export const DEMO_PASSWORD = 'demo1234';
const KEY = 'trick2-demo-v31';  // v31: Mängel per QR-Code melden (0046); v30: Anlagen beim Kunden (0045); v29: Ferien und Abwesenheiten (0044); v28: Qualitätskontrolle (0043); v27: Objektbuch (0042); v26: Zählerstände (0041); v25: Schlüssel (0039); v24: Wachbuch (0038); v23: Mängelmeldungen (0037); v22: Kontrollrundgänge (0036); v21: Biozid-Nachweis (0027), Vorlagen für Offerten und Rechnungen (0028); v20: Module pro Firma; v19: Lizenz-Anfragen (0019); v18: Chatgruppe «Techniker»; v17: Rechte pro Person (0018)
const ALL = MODULES.map((m) => m.key);
const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return localISO(d); };
const nowISO = () => new Date().toISOString();

/** Rechte: Zugriff auf keys, bearbeiten in edit, löschen in del; wessen Einträge: «alle» in all, ausgewählte Personen in people, sonst nur eigene */
const P = (keys: ModuleKey[], edit: ModuleKey[] = [], o: { del?: ModuleKey[]; all?: ModuleKey[]; people?: Partial<Record<ModuleKey, string[]>> } = {}): PermMap =>
  Object.fromEntries(keys.map((k) => [k, normPerm(k, {
    edit: edit.includes(k), del: !!o.del?.includes(k),
    scope: o.people?.[k] ? 'personen' : o.all?.includes(k) ? 'alle' : 'eigene', people: o.people?.[k] ?? []
  })])) as PermMap;
/** wie guard_permission in 0018: Module der ganzen Firma immer «alle», Auswahl ohne Doppelte */
function normPerm(k: ModuleKey, p: Perm, self?: string): Perm {
  if (!isPersonModule(k)) return { ...p, scope: 'alle', people: [] };
  return { ...p, people: p.scope === 'personen' ? [...new Set(p.people)].filter((x) => x !== self).sort() : [] };
}

function seed(): DemoDB {
  const co = (id: string, name: string, branch: string, lic: number, extra: number, until: string, status: Company['status'], mods = ALL): DemoCompany =>
    ({ id, name, branch, address: null, status, license_count: lic, price_per_license: LICENSE_PRICE, subscription_until: until, created_at: '2026-01-10T09:00:00Z', modules: mods, extra_used: extra });
  const u = (id: string, company_id: string | null, role: Profile['role'], full_name: string, email: string, job_title: string, perms: PermMap = {}, active = true): DemoUser =>
    ({ id, company_id, role, full_name, email, job_title, active, created_at: '2026-02-01T08:00:00Z', password: DEMO_PASSWORD, perms });
  // Techniker/in: überall nur die eigenen Einträge, Monitoring bearbeiten, nichts löschen
  const tech = P(['einsatzplanung', 'monitoring', 'zeiterfassung', 'spesen', 'personalplanung', 'lager', 'fahrzeuge', 'nachrichten', 'mitarbeiterbereich', 'biozid', 'rundgaenge', 'maengel', 'wachbuch', 'schluessel', 'zaehler', 'objektbuch', 'qualitaet'], ['monitoring']);
  const mod = seedModuleData();
  return {
    seq: 100, session: null, ...mod,
    companies: [
      { ...co('c1', 'Muster Schädlingsbekämpfung AG', 'Schädlingsbekämpfung', 10, 0, inDays(27), 'aktiv'), address: 'Tössfeldstrasse 30, 8406 Winterthur' },
      co('c2', 'Wachdienst Beispiel GmbH', 'Sicherheit', 42, 39, inDays(208), 'aktiv', ALL.filter((m) => m !== 'maschinen' && m !== 'biozid')),
      co('c3', 'Gemeinde Musterdorf', 'Gemeindeverwaltung', 18, 17, inDays(117), 'aktiv'),
      co('c4', 'Werkhof Beispielstadt', 'Werkhof', 25, 20, inDays(11), 'aktiv'),
      co('c5', 'Facility Demo AG', 'Facility Management', 15, 11, inDays(270), 'aktiv'),
      co('c6', 'Kammerjäger Test', 'Schädlingsbekämpfung', 8, 2, inDays(16), 'test')
    ],
    users: [
      u('sa', null, 'superadmin', 'Trick2 Inhaber', 'inhaber@trick2.ch', 'Softwareinhaber'),
      u('a1', 'c1', 'admin', 'Reto Meier', 'reto.meier@muster-sb.ch', 'Geschäftsführer'),
      { ...u('e1', 'c1', 'mitarbeiter', 'Sandra Meier', 'sandra.meier@muster-sb.ch', 'Disponentin', P(['anfragen', 'vertraege', 'lager', 'kunden', 'buchhaltung', 'zeiterfassung', 'personalplanung', 'einsatzplanung', 'monitoring', 'fahrzeuge', 'mitarbeiterbereich', 'maschinen', 'nachrichten', 'spesen', 'biozid', 'rundgaenge', 'maengel', 'wachbuch', 'schluessel', 'zaehler', 'objektbuch', 'qualitaet'], ['anfragen', 'vertraege', 'lager', 'kunden', 'buchhaltung', 'zeiterfassung', 'personalplanung', 'einsatzplanung', 'monitoring', 'spesen', 'biozid', 'rundgaenge', 'maengel', 'wachbuch', 'schluessel', 'zaehler', 'objektbuch', 'qualitaet'],
        { all: ['einsatzplanung', 'zeiterfassung', 'spesen', 'fahrzeuge', 'maschinen', 'rundgaenge'], del: ['anfragen', 'vertraege', 'lager', 'kunden', 'einsatzplanung', 'monitoring', 'personalplanung', 'zeiterfassung', 'biozid', 'rundgaenge', 'maengel', 'wachbuch', 'schluessel', 'zaehler', 'objektbuch', 'qualitaet'] })) },
      { ...u('e2', 'c1', 'mitarbeiter', 'Marco Keller', 'marco.keller@muster-sb.ch', 'Techniker', tech), price_free: true },
      u('e3', 'c1', 'mitarbeiter', 'Lea Brunner', 'lea.brunner@muster-sb.ch', 'Technikerin', P(['kunden', 'zeiterfassung', 'spesen', 'personalplanung', 'einsatzplanung', 'monitoring', 'mitarbeiterbereich', 'nachrichten', 'biozid'], ['monitoring', 'personalplanung'],
        { del: ['personalplanung'], people: { zeiterfassung: ['e4', 'e5'] } })),
      u('e4', 'c1', 'mitarbeiter', 'Daniel Steiner', 'daniel.steiner@muster-sb.ch', 'Techniker', P(['zeiterfassung', 'spesen', 'personalplanung', 'einsatzplanung', 'monitoring', 'mitarbeiterbereich', 'nachrichten'])),
      u('e5', 'c1', 'mitarbeiter', 'Ana Gashi', 'ana.gashi@muster-sb.ch', 'Technikerin', P(['zeiterfassung', 'spesen', 'personalplanung', 'einsatzplanung', 'monitoring', 'mitarbeiterbereich', 'maschinen', 'nachrichten'])),
      u('e6', 'c1', 'mitarbeiter', 'Nina Roth', 'nina.roth@muster-sb.ch', 'Lernende', P(['zeiterfassung', 'personalplanung', 'mitarbeiterbereich', 'nachrichten'])),
      { ...u('e7', 'c1', 'mitarbeiter', 'Beat Hug', 'beat.hug@muster-sb.ch', 'Buchhaltung', P(['kunden', 'buchhaltung', 'cockpit', 'zeiterfassung', 'spesen', 'personalplanung', 'mitarbeiterbereich', 'nachrichten'], ['kunden', 'buchhaltung', 'cockpit'], { del: ['buchhaltung', 'cockpit'] })), payroll: true },
      u('e8', 'c1', 'mitarbeiter', 'Sven Huber', 'sven.huber@muster-sb.ch', 'Pikett', P(['zeiterfassung', 'personalplanung', 'einsatzplanung', 'fahrzeuge', 'mitarbeiterbereich', 'nachrichten']), false),
      u('a2', 'c2', 'admin', 'Petra Kunz', 'petra.kunz@wachdienst-beispiel.ch', 'Geschäftsführerin'),
      u('a3', 'c3', 'admin', 'Erika Baumann', 'erika.baumann@musterdorf.ch', 'Gemeindeschreiberin'),
      u('a4', 'c4', 'admin', 'Hans Vogel', 'hans.vogel@werkhof-beispielstadt.ch', 'Werkhofchef'),
      u('a5', 'c5', 'admin', 'Mirjam Arnold', 'mirjam.arnold@facility-demo.ch', 'Leiterin Betrieb'),
      u('a6', 'c6', 'admin', 'Luca Moser', 'luca.moser@kammerjaeger-test.ch', 'Inhaber')
    ],
    // Der Werkhof hat weitere Lizenzen angefordert (der Superadmin sieht die Anfrage in der Übersicht)
    licreq: [{ id: 'lr1', company_id: 'c4', company_name: null, requested_by_name: 'Hans Vogel', additional: 5, note: 'Zwei Saisonniers für den Winterdienst und drei Lernende ab Januar.',
      licenses_before: 25, status: 'offen', granted: null, answer: '', created_at: new Date(Date.now() - 2 * 864e5).toISOString(), handled_at: null, handled_by_name: null }],
    audit: [
      { id: 'x3', company_id: 'c1', actor_name: 'Reto Meier', action: 'Rechte Beat Hug: Buchhaltung sehen, bearbeiten, löschen', created_at: new Date(Date.now() - 864e5).toISOString() },
      { id: 'x2', company_id: 'c6', actor_name: 'Trick2 Inhaber', action: 'Firma angelegt: Kammerjäger Test (8 Lizenzen)', created_at: new Date(Date.now() - 14 * 864e5).toISOString(), by_owner: true },
      { id: 'x1', company_id: 'c1', actor_name: 'Reto Meier', action: 'Benutzer deaktiviert: Sven Huber', created_at: new Date(Date.now() - 20 * 864e5).toISOString() }
    ]
  };
}

export function demoBackend(): Backend {
  let db: DemoDB;
  try { db = JSON.parse(localStorage.getItem(KEY) || 'null') ?? seed(); } catch { db = seed(); }
  const listeners = new Set<(s: boolean, userId: string | null) => void>();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* privat-Modus: nur im Speicher */ } };
  const wait = () => new Promise<void>((r) => setTimeout(r, 120));
  const me = () => db.users.find((x) => x.id === db.session) ?? null;
  const fail = (m: string): never => { throw new Error(m); };
  const isSuper = () => me()?.role === 'superadmin';
  const companyOf = (id: string) => db.companies.find((c) => c.id === id) ?? fail('Firma nicht gefunden.');
  const isAdminOf = (cid: string | null) => { const m = me(); return !!m && m.active && m.role === 'admin' && m.company_id === cid && companyOf(cid!).status !== 'gesperrt'; };
  const used = (cid: string) => db.users.filter((x) => x.company_id === cid && x.active && x.role !== 'superadmin').length + (companyOf(cid).extra_used ?? 0);
  // Wie 0020: Einträge eines Superadmins sieht nur Trick2, nie die Firma
  const log = (company_id: string | null, action: string) => { db.audit.unshift({ id: String(++db.seq), company_id, actor_name: me()?.full_name ?? 'System', action, created_at: nowISO(), by_owner: isSuper() }); };
  const view = (c: DemoCompany): Company => {
    const { extra_used: _x, ...rest } = c;
    return { ...rest, modules: [...c.modules], used: used(c.id), admin_name: db.users.find((x) => x.company_id === c.id && x.role === 'admin' && x.active)?.full_name ?? null };
  };
  const strip = (x: DemoUser): Profile => { const { password: _p, perms: _q, ...p } = x; return p; };
  const label = (k: ModuleKey) => MODULES.find((m) => m.key === k)?.label ?? k;
  /** Module der Firma setzen, wie set_company_modules (0024): Rechte in abgewählten Modulen fallen weg, ein Protokolleintrag */
  const setModules = (id: string, mods: ModuleKey[]) => {
    const c = companyOf(id);
    const bad = mods.find((m) => !ALL.includes(m));
    if (bad) fail(`Unbekanntes Modul: ${bad}`);
    const next = ALL.filter((m) => mods.includes(m));
    const on = next.filter((m) => !c.modules.includes(m)), off = ALL.filter((m) => c.modules.includes(m) && !next.includes(m));
    c.modules = next;
    db.users.filter((x) => x.company_id === id).forEach((x) => off.forEach((m) => { delete x.perms[m]; }));
    if (!on.length && !off.length) return;
    let msg = `${c.name}: ${next.length === ALL.length ? `alle ${ALL.length} Module` : `${next.length} von ${ALL.length} Modulen`}`;
    if (on.length) msg += ` · freigeschaltet: ${on.map(label).join(', ')}`;
    if (off.length) msg += ` · abgeschaltet: ${off.map(label).join(', ')}`;
    log(id, msg);
  };
  const done = async () => { save(); await wait(); };

  // Sicherung (0029): gelöschte Dateien bleiben in der Sicherung, Datenbank-Stand zum Herunterladen
  const bk = demoBackup({ store: () => db, isSuper, save, wait, log, actor: () => me()?.full_name ?? 'Trick2' });

  const data = demoData({
    store: () => db, me, done, wait,
    fileGone: (path, url) => bk.fileGone(path, url),
    company: (id) => companyOf(id),
    people: () => db.users
  });

  // Rechnungen von Trick2 an die Firmen (0021); Rechnungsadresse aus Firma, Einstellungen und Admin
  const t2 = demoTrick2({
    store: () => db, isSuper, save, done, wait,
    actor: () => me()?.full_name ?? 'Trick2',
    company: (id) => companyOf(id),
    contact: (id) => {
      const c = companyOf(id);
      const adm = db.users.find((x) => x.company_id === id && x.role === 'admin' && x.active);
      const cs = (db.data.company_settings ?? []).find((r) => r.company_id === id) as { email?: string | null } | undefined;
      const emails = [...new Set([cs?.email?.trim() || '', adm?.email.toLowerCase() ?? ''].filter((x) => x.includes('@')))];
      return { name: c.name, address: c.address ?? '', contact: adm?.full_name ?? '', emails };
    }
  });

  return {
    ...data,
    ...t2,
    listBackupRuns: bk.listBackupRuns, listBackupDeleted: bk.listBackupDeleted, runBackup: bk.runBackup,
    backupDownloadUrl: bk.backupDownloadUrl, restoreBackupFile: bk.restoreBackupFile, backupBundle: bk.backupBundle,
    mode: 'demo',
    async signIn(email, password) {
      await wait();
      const x = db.users.find((y) => y.email.toLowerCase() === email.trim().toLowerCase());
      if (!x || x.password !== password) fail('E-Mail oder Passwort falsch.');
      db.session = x!.id; save(); listeners.forEach((l) => l(true, db.session));
    },
    async signOut() { db.session = null; save(); listeners.forEach((l) => l(false, null)); },
    async resetPassword() { await wait(); },
    onAuth(cb) {
      listeners.add(cb); cb(!!db.session, db.session);
      // Wie Supabase: Wird der Tab wieder sichtbar (z. B. nach der Bildauswahl auf dem Handy), kommt die Anmeldung erneut
      const vis = () => { if (document.visibilityState === 'visible' && db.session) cb(true, db.session); };
      document.addEventListener('visibilitychange', vis);
      return () => { listeners.delete(cb); document.removeEventListener('visibilitychange', vis); };
    },
    async loadMe() {
      await wait();
      const m = me(); if (!m) return null;
      return { profile: strip(m), company: m.company_id ? view(companyOf(m.company_id)) : null, perms: { ...m.perms } };
    },
    async listEmployees(cid) {
      await wait();
      if (!isSuper() && me()?.company_id !== cid) fail('Nicht erlaubt.');
      return db.users.filter((x) => x.company_id === cid).sort((a, b) => a.full_name.localeCompare(b.full_name)).map((x) => ({ ...strip(x), perms: { ...x.perms } }) as Employee);
    },
    async createEmployee(input) {
      if (!isSuper() && !isAdminOf(input.company_id)) fail('Nur Administratoren dürfen Mitarbeiter anlegen.');
      const c = companyOf(input.company_id);
      if (used(c.id) >= c.license_count) fail(`Keine freie Lizenz: ${used(c.id)} von ${c.license_count} vergeben.`);
      const email = input.email.trim().toLowerCase();
      if (db.users.some((x) => x.email === email)) fail('Diese E-Mail hat bereits einen Zugang.');
      if (input.password.length < 8) fail('Das Passwort braucht mindestens 8 Zeichen.');
      const perms: PermMap = {};
      input.permissions.filter((p) => c.modules.includes(p.module_key)).forEach((p) => {
        perms[p.module_key] = normPerm(p.module_key, { edit: p.can_edit, del: !!p.can_delete, scope: p.scope === 'alle' ? 'alle' : 'eigene', people: [] });
      });
      db.users.push({ id: 'u' + ++db.seq, company_id: c.id, role: input.role, full_name: input.full_name.trim(), email, job_title: input.job_title || null, active: true, created_at: nowISO(), password: input.password, perms: input.role === 'admin' ? {} : perms });
      const nu = db.users[db.users.length - 1], chat = (db.data.channels ?? []).find((x) => x.company_id === c.id && x.kind === 'firma');
      if (chat) db.data.channel_members.push({ id: 'm' + ++db.seq, company_id: c.id, created_at: nowISO(), channel_id: chat.id, profile_id: nu.id, last_read: nowISO() });
      log(c.id, `Benutzer angelegt: ${input.full_name.trim()}`);
      await done();
    },
    async updateEmployee(id, patch) {
      const x = db.users.find((y) => y.id === id) ?? fail('Benutzer nicht gefunden.');
      if (!isSuper() && !isAdminOf(x.company_id)) fail('Nicht erlaubt.');
      if (x.role === 'superadmin' && !isSuper()) fail('Nicht erlaubt.');
      if (patch.role === 'superadmin' && !isSuper()) fail('Nicht erlaubt.');
      if (x.id === db.session && (patch.active === false || (patch.role && patch.role !== x.role))) fail('Sie können Ihre eigene Rolle nicht ändern oder sich selbst deaktivieren.');
      if (x.role === 'superadmin' && x.active && (patch.active === false || (patch.role && patch.role !== 'superadmin'))
        && !db.users.some((y) => y.id !== x.id && y.role === 'superadmin' && y.active)) fail('Mindestens ein aktiver Superadmin muss bestehen bleiben.');
      if (patch.active && !x.active && x.company_id) { const c = companyOf(x.company_id); if (used(c.id) + 1 > c.license_count) fail(`Keine freie Lizenz: ${used(c.id)} von ${c.license_count} vergeben.`); }
      if (patch.active !== undefined && patch.active !== x.active) log(x.company_id, `Benutzer ${patch.active ? 'aktiviert' : 'deaktiviert'}: ${x.full_name}`);
      if (patch.role && patch.role !== x.role) log(x.company_id, `Rolle geändert: ${x.full_name} ist jetzt ${patch.role}`);
      if (patch.payroll !== undefined && !!patch.payroll !== !!x.payroll) log(x.company_id, `Löhne verwalten ${x.full_name}: ${patch.payroll ? 'erlaubt' : 'nicht mehr erlaubt'}`);
      // früherer Schalter: stellt wie fleet_all_sync in 0018 die Auswahl bei den Fahrzeugen um
      if (patch.fleet_all !== undefined && !!patch.fleet_all !== !!x.fleet_all && x.perms.fahrzeuge) x.perms.fahrzeuge = { ...x.perms.fahrzeuge, scope: patch.fleet_all ? 'alle' : 'eigene', people: [] };
      if (patch.price_free !== undefined && !!patch.price_free !== !!x.price_free) log(x.company_id, `Preise selbst eintragen ${x.full_name}: ${patch.price_free ? 'erlaubt' : 'nicht mehr erlaubt'}`);
      // wie profile_closed (0033): Datum «geschlossen seit» setzt nur das Schliessen
      if (patch.active !== undefined && patch.active !== x.active) x.closed_at = patch.active ? null : nowISO();
      Object.assign(x, patch);
      await done();
    },
    async setPermission(pid, mod, perm) {
      const x = db.users.find((y) => y.id === pid) ?? fail('Benutzer nicht gefunden.');
      if (!isSuper() && !isAdminOf(x.company_id)) fail('Nicht erlaubt.');
      if (x.role === 'admin' && !isSuper()) fail('Nicht erlaubt.');
      if (!companyOf(x.company_id!).modules.includes(mod)) fail('Dieses Modul ist für die Firma nicht freigeschaltet.');
      if (perm?.scope === 'personen' && perm.people.some((q) => !db.users.some((y) => y.id === q && y.company_id === x.company_id && y.role !== 'superadmin'))) fail('Diese Person gehört nicht zur Firma.');
      const before = x.perms[mod];
      if (perm) x.perms[mod] = normPerm(mod, perm, x.id); else delete x.perms[mod];
      const now = x.perms[mod];
      if (JSON.stringify(before ?? null) === JSON.stringify(now ?? null)) { await done(); return; }
      // wie log_permission in 0018
      const who = (ids: string[]) => ids.map((q) => db.users.find((y) => y.id === q)?.full_name).filter(Boolean).sort().join(', ').slice(0, 300) || 'nur eigene';
      const txt = !now ? 'kein Zugriff' : 'sehen'
        + (isPersonModule(mod) ? (now.scope === 'alle' ? ' (alle)' : now.scope === 'personen' ? ` (${who(now.people)})` : ' (nur eigene)') : '')
        + (now.edit ? ', bearbeiten' : '') + (now.del ? ', löschen' : '');
      log(x.company_id, `Rechte ${x.full_name}: ${label(mod)} ${txt}`);
      await done();
    },
    async setEmployeePassword(pid, password) {
      const x = db.users.find((y) => y.id === pid) ?? fail('Benutzer nicht gefunden.');
      if (!isSuper() && !isAdminOf(x.company_id)) fail('Nicht erlaubt.');
      if (password.length < 8) fail('Das Passwort braucht mindestens 8 Zeichen.');
      x.password = password; log(x.company_id, `Passwort zurückgesetzt: ${x.full_name}`);
      await done();
    },
    async setLicenseCount(cid, n) {
      if (!isSuper()) fail('Nicht erlaubt: Lizenzen schaltet nur Trick2 frei. Bitte weitere Lizenzen anfordern.');
      const c = companyOf(cid);
      if (n < 1 || n > 500) fail('Bitte 1 bis 500 Lizenzen wählen.');
      if (n < used(cid)) fail(`Es sind ${used(cid)} Benutzer aktiv. Bitte zuerst Benutzer deaktivieren.`);
      log(cid, `${c.name}: Lizenzen ${c.license_count} → ${n}`);
      c.license_count = n; await done();
    },
    // Wie 0019: anfordern nur der Firmen-Admin (eine offene Anfrage pro Firma), freischalten oder ablehnen nur der Superadmin
    async listLicenseRequests(cid) {
      await wait();
      if (!isSuper() && !(cid && isAdminOf(cid))) fail('Nicht erlaubt.');
      return (db.licreq ?? []).filter((r) => !cid || r.company_id === cid)
        .map((r) => ({ ...r, company_name: db.companies.find((c) => c.id === r.company_id)?.name ?? null }))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    async requestLicenses(add, note) {
      const cid = me()?.company_id ?? null;
      if (!cid || !isAdminOf(cid)) fail('Nicht erlaubt: Weitere Lizenzen fordert die Administration der Firma an.');
      if (!Number.isInteger(add) || add < 1 || add > 200) fail('Bitte 1 bis 200 weitere Lizenzen wählen.');
      const c = companyOf(cid!);
      if (c.license_count + add > 500) fail('Höchstens 500 Lizenzen pro Firma.');
      const n = note.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 500);
      db.licreq ??= [];
      const open = db.licreq.find((r) => r.company_id === cid && r.status === 'offen');
      const fields = { additional: add, note: n, requested_by_name: me()!.full_name, licenses_before: c.license_count, created_at: nowISO() };
      if (open) Object.assign(open, fields);
      else db.licreq.push({ id: 'lr' + ++db.seq, company_id: cid!, company_name: null, status: 'offen', granted: null, answer: '', handled_at: null, handled_by_name: null, ...fields });
      log(cid, `Lizenzen angefordert: ${add} weitere (bisher ${c.license_count})`);
      await done();
    },
    async withdrawLicenseRequest(rid) {
      const r = (db.licreq ?? []).find((x) => x.id === rid) ?? fail('Nicht erlaubt.');
      if (!isAdminOf(r.company_id)) fail('Nicht erlaubt.');
      if (r.status !== 'offen') fail('Diese Anfrage ist nicht mehr offen.');
      Object.assign(r, { status: 'zurueckgezogen', handled_at: nowISO(), handled_by_name: me()!.full_name });
      log(r.company_id, `Lizenzanfrage zurückgezogen (${r.additional} weitere)`);
      await done();
    },
    async handleLicenseRequest(rid, approve, granted, answer = '') {
      if (!isSuper()) fail('Nicht erlaubt.');
      const r = (db.licreq ?? []).find((x) => x.id === rid) ?? fail('Anfrage nicht gefunden.');
      if (r.status !== 'offen') fail('Diese Anfrage ist nicht mehr offen.');
      const c = companyOf(r.company_id), a = answer.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 500);
      if (approve) {
        const g = granted ?? r.additional;
        if (!Number.isInteger(g) || g < 1 || g > 200) fail('Bitte 1 bis 200 Lizenzen freischalten.');
        if (c.license_count + g > 500) fail('Höchstens 500 Lizenzen pro Firma.');
        log(c.id, `${c.name}: Lizenzen ${c.license_count} → ${c.license_count + g}`);
        c.license_count += g;
        Object.assign(r, { status: 'freigeschaltet', granted: g, answer: a, handled_at: nowISO(), handled_by_name: 'Trick2' });
        log(c.id, `Lizenzanfrage freigeschaltet: ${g} weitere, jetzt ${c.license_count}`);
      } else {
        Object.assign(r, { status: 'abgelehnt', answer: a, handled_at: nowISO(), handled_by_name: 'Trick2' });
        log(c.id, `Lizenzanfrage abgelehnt (${r.additional} weitere)${a ? ': ' + a : ''}`);
      }
      await done();
    },
    async listCompanies() { await wait(); if (!isSuper()) fail('Nur Superadmin.'); return db.companies.map(view).sort((a, b) => a.name.localeCompare(b.name)); },
    async getCompany(id) { await wait(); if (!isSuper() && me()?.company_id !== id) fail('Nicht erlaubt.'); return view(companyOf(id)); },
    async createCompany(input) {
      if (!isSuper()) fail('Nur der Superadmin darf Firmen anlegen.');
      const email = input.admin_email.trim().toLowerCase();
      if (db.users.some((x) => x.email === email)) fail('Diese E-Mail hat bereits einen Zugang.');
      if (input.admin_password.length < 8) fail('Das Passwort braucht mindestens 8 Zeichen.');
      const id = 'c' + ++db.seq;
      db.companies.push({ id, name: input.name, branch: input.branch, address: input.address || null, status: input.trial ? 'test' : 'aktiv', license_count: Math.max(1, input.license_count), price_per_license: input.price_per_license ?? LICENSE_PRICE, subscription_until: input.subscription_until, created_at: nowISO(), modules: [...ALL], extra_used: 0 });
      db.users.push({ id: 'u' + ++db.seq, company_id: id, role: 'admin', full_name: input.admin_name, email, job_title: 'Administration', active: true, created_at: nowISO(), password: input.admin_password, perms: {} });
      log(id, `Firma ${input.name} mit Admin ${input.admin_name} angelegt`);
      if (input.modules) setModules(id, input.modules);
      await done();
      return id;
    },
    // wie register_company und handle_registration (0034_registrierung.sql)
    async registerCompany(i) {
      await wait();
      if (i.website.trim()) return;
      const email = i.admin_email.trim().toLowerCase();
      if (i.company_name.trim().length < 2) fail('Bitte den Namen der Firma angeben.');
      if (!['schaedling', 'facility', 'sicherheit', 'handwerk', 'transport', 'anderes'].includes(i.mask)) fail('Bitte eine Maske wählen.');
      if (i.admin_name.trim().length < 2) fail('Bitte Vor- und Nachname der Person angeben, die Trick2 verwaltet.');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) fail('Bitte eine gültige E-Mail-Adresse angeben.');
      if (!Number.isInteger(i.licenses) || i.licenses < 1 || i.licenses > 500) fail('Bitte 1 bis 500 Mitarbeitende angeben.');
      if (i.address.length > 200 || i.phone.length > 40 || i.note.length > 1000) fail('Eine Angabe ist zu lang.');
      db.reg ??= [];
      if (db.reg.some((r) => r.admin_email === email && r.status === 'offen')) fail('Für diese E-Mail ist bereits eine Anmeldung bei Trick2 in Bearbeitung. Wir melden uns bei Ihnen.');
      db.reg.unshift({ id: 'r' + ++db.seq, company_name: i.company_name.trim().replace(/\s+/g, ' '), address: i.address.trim(), phone: i.phone.trim(), mask: i.mask, licenses: i.licenses,
        admin_name: i.admin_name.trim().replace(/\s+/g, ' '), admin_email: email, note: i.note.trim(), status: 'offen', company_id: null, answer: '', created_at: nowISO(), handled_at: null, handled_by_name: null });
      save();
    },
    async listRegistrations() {
      await wait();
      if (!isSuper()) fail('Nicht erlaubt.');
      return [...(db.reg ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    async handleRegistration(id, companyId, answer = '') {
      if (!isSuper()) fail('Nur Trick2 bearbeitet Anmeldungen.');
      const r = (db.reg ?? []).find((x) => x.id === id) ?? fail('Anmeldung nicht gefunden.');
      if (r.status !== 'offen') fail('Diese Anmeldung ist bereits bearbeitet.');
      if (companyId && !db.companies.some((c) => c.id === companyId)) fail('Firma nicht gefunden.');
      Object.assign(r, { status: companyId ? 'angelegt' : 'abgelehnt', company_id: companyId, answer: answer.trim(), handled_at: nowISO(), handled_by_name: me()?.full_name ?? null });
      await done();
    },
    async updateCompany(id, patch) {
      if (!isSuper()) fail('Nur Superadmin.');
      const c = companyOf(id);
      if (patch.license_count !== undefined && patch.license_count < used(id)) fail(`Es sind ${used(id)} Benutzer aktiv. Bitte zuerst Benutzer deaktivieren.`);
      if (patch.status && patch.status !== c.status) log(id, `${c.name}: Status ${patch.status}`);
      if (patch.license_count !== undefined && patch.license_count !== c.license_count) log(id, `${c.name}: Lizenzen ${c.license_count} → ${patch.license_count}`);
      Object.assign(c, patch); await done();
    },
    async setCompanyModule(id, mod, on) {
      if (!isSuper()) fail('Nur Superadmin.');
      const c = companyOf(id);
      setModules(id, on ? [...c.modules, mod] : c.modules.filter((m) => m !== mod));
      await done();
    },
    async setCompanyModules(id, mods) {
      if (!isSuper()) fail('Nur der Superadmin darf Module freischalten.');
      setModules(id, mods);
      await done();
    },
    async listAllUsers() {
      await wait(); if (!isSuper()) fail('Nur Superadmin.');
      return db.users.map((x) => ({ ...strip(x), company_name: x.company_id ? companyOf(x.company_id).name : null })).sort((a, b) => a.full_name.localeCompare(b.full_name));
    },
    async createSuperadmin(input) {
      if (!isSuper()) fail('Nur ein Superadmin darf weitere Superadmins anlegen.');
      const email = input.email.trim().toLowerCase(), full_name = input.full_name.trim();
      if (!email.includes('@') || full_name.length < 2) fail('Name und E-Mail angeben.');
      if (input.password.length < 10) fail('Das Passwort für einen Superadmin braucht mindestens 10 Zeichen.');
      if (db.users.some((x) => x.email === email)) fail('Diese E-Mail hat bereits einen Zugang.');
      db.users.push({ id: 'u' + ++db.seq, company_id: null, role: 'superadmin', full_name, email, job_title: 'Superadmin', active: true, created_at: nowISO(), password: input.password, perms: {} });
      log(null, `Superadmin angelegt: ${full_name}`);
      await done();
    },
    async changeOwnPassword(current, next) {
      const x = me() ?? fail('Bitte neu anmelden.');
      if (current !== null && x.password !== current) fail('Das bisherige Passwort stimmt nicht.');
      if (next.length < 8) fail('Das Passwort braucht mindestens 8 Zeichen.');
      if (next === x.password) fail('Das neue Passwort muss sich vom bisherigen unterscheiden.');
      x.password = next;
      log(x.company_id, `Passwort geändert: ${x.full_name}`);
      await done();
    },
    onRecovery() { return () => undefined; }, // Demo verschickt keine E-Mails
    async verifyRecovery() { await wait(); fail('In der Demo werden keine E-Mails verschickt.'); },
    takeLinkError() { return null; },
    async listAudit(cid) {
      await wait();
      if (!isSuper() && !(cid && isAdminOf(cid))) fail('Nicht erlaubt.');
      return db.audit.filter((a) => (!cid || a.company_id === cid) && (isSuper() || !a.by_owner)).slice(0, 100);
    }
  };
}

/** Für den Demo-Modus: alle Beispieldaten zurücksetzen */
export function resetDemo() { try { localStorage.removeItem(KEY); } catch { /* egal */ } location.reload(); }
export const DEMO_ACCOUNTS = [
  { email: 'inhaber@trick2.ch', label: 'Superadmin', who: 'Trick2 Inhaber' },
  { email: 'reto.meier@muster-sb.ch', label: 'Firmen-Admin', who: 'Reto Meier · Muster Schädlingsbekämpfung AG' },
  { email: 'sandra.meier@muster-sb.ch', label: 'Disponentin', who: 'Sandra Meier · 22 Module (ohne Cockpit) · Teamleiterin · gibt Spesen frei' },
  { email: 'marco.keller@muster-sb.ch', label: 'Techniker', who: 'Marco Keller · 17 Module · Gruppe A · trägt Preise selbst ein' },
  { email: 'nina.roth@muster-sb.ch', label: 'Lernende', who: 'Nina Roth · 4 Module · Gruppe B' },
  { email: 'beat.hug@muster-sb.ch', label: 'Buchhaltung', who: 'Beat Hug · verwaltet die Löhne · Cockpit und Ausgaben' }
];
