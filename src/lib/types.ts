import type { MailKind, Query, Row, Table } from './data';
import type { GeoPoint, Place } from './geo';
import type { FormApi } from '../anfrage/widget';
import type { QrApi } from '../modules/maengel/qr';
import type { QrKind, QrLanding } from './qrlink';

export type Role = 'superadmin' | 'admin' | 'mitarbeiter';
export type CompanyStatus = 'test' | 'aktiv' | 'gesperrt';
export type ModuleKey =
  | 'anfragen' | 'einsatzplanung' | 'monitoring' | 'kunden' | 'vertraege' | 'zeiterfassung' | 'personalplanung' | 'lager'
  | 'fahrzeuge' | 'maschinen' | 'nachrichten' | 'mitarbeiterbereich' | 'buchhaltung' | 'cockpit' | 'spesen' | 'biozid' | 'rundgaenge' | 'maengel' | 'wachbuch' | 'schluessel' | 'zaehler' | 'objektbuch' | 'qualitaet';

/** Preis pro Lizenz und Monat in Franken (Standard für neue Firmen, gleich wie in der Datenbank: 0023_lizenzpreis.sql) */
export const LICENSE_PRICE = 35;

export interface Company {
  id: string;
  name: string;
  branch: string | null;
  address: string | null;
  status: CompanyStatus;
  license_count: number;
  price_per_license: number;
  subscription_until: string | null;
  created_at: string;
  modules: ModuleKey[];
  used: number;
  admin_name: string | null;
}

export interface Profile {
  id: string;
  company_id: string | null;
  role: Role;
  full_name: string;
  email: string;
  job_title: string | null;
  active: boolean;
  /** seit wann das Konto geschlossen ist (nur bei active = false, 0033_konten_schliessen.sql) */
  closed_at?: string | null;
  created_at: string;
  /** darf Löhne verwalten (vom Admin vergeben, 0008_loehne_lager.sql) */
  payroll?: boolean;
  /** früher: sieht die Tankbelege aller (0009_fahrzeug_belege.sql); seit 0018 «Fahrzeuge: alle» in den Rechten */
  fleet_all?: boolean;
  /** trägt beim Abschluss Preise selbst ein: leere Pauschalen, eigene Pauschalen, Preis anpassen (vom Admin vergeben, 0010_pauschalen.sql) */
  price_free?: boolean;
}

/** Wessen Einträge jemand in einem Modul sieht: nur eigene, ausgewählte Personen oder alle (0018_rechte_personen.sql) */
export type Scope = 'eigene' | 'personen' | 'alle';
/** Recht in einem Modul: Zugriff = Schlüssel vorhanden; edit = bearbeiten; del = löschen; scope/people = wessen Einträge */
export interface Perm { edit: boolean; del: boolean; scope: Scope; people: string[] }
export type PermMap = Partial<Record<ModuleKey, Perm>>;

export interface Employee extends Profile { perms: PermMap }

export interface Me { profile: Profile; company: Company | null; perms: PermMap }

/** Selbst-Registrierung einer Firma mit Maske (0034_registrierung.sql); anlegen oder ablehnen kann nur der Superadmin */
export interface CompanyRegistration {
  id: string;
  company_name: string;
  address: string;
  phone: string;
  /** Schlüssel der Maske (src/lib/masks.ts) */
  mask: string;
  licenses: number;
  admin_name: string;
  admin_email: string;
  note: string;
  status: 'offen' | 'angelegt' | 'abgelehnt';
  company_id: string | null;
  answer: string;
  created_at: string;
  handled_at: string | null;
  handled_by_name: string | null;
}
export interface NewRegistration {
  company_name: string; address: string; phone: string; mask: string; licenses: number;
  admin_name: string; admin_email: string; note: string;
  /** verstecktes Feld gegen Formular-Roboter: bleibt leer */
  website: string;
}

/** Anfrage einer Firma für weitere Lizenzen; freischalten oder ablehnen kann nur der Superadmin (0019) */
export interface LicenseRequest {
  id: string;
  company_id: string;
  company_name: string | null;
  requested_by_name: string;
  additional: number;
  note: string;
  licenses_before: number;
  status: 'offen' | 'freigeschaltet' | 'abgelehnt' | 'zurueckgezogen';
  granted: number | null;
  answer: string;
  created_at: string;
  handled_at: string | null;
  handled_by_name: string | null;
}

/** by_owner: von Trick2 (Superadmin) ausgelöst, nur für Trick2 sichtbar (0020) */
export interface AuditEntry { id: string; company_id: string | null; actor_name: string | null; action: string; created_at: string; by_owner?: boolean }

export interface NewEmployee {
  company_id: string;
  full_name: string;
  email: string;
  password: string;
  job_title: string;
  role: 'admin' | 'mitarbeiter';
  permissions: { module_key: ModuleKey; can_edit: boolean; can_delete?: boolean; scope?: Scope }[];
}

export interface NewCompany {
  name: string;
  branch: string;
  address: string;
  license_count: number;
  trial: boolean;
  subscription_until: string | null;
  admin_name: string;
  admin_email: string;
  admin_password: string;
  /** freigeschaltete Module; fehlt = alle (0024_module_auswahl.sql) */
  modules?: ModuleKey[];
  /** Preis pro Lizenz und Monat in Franken; fehlt = Standardpreis */
  price_per_license?: number;
}

/** Weiterer Superadmin (z. B. Stellvertretung des Softwareinhabers) */
export interface NewSuperadmin { full_name: string; email: string; password: string }

export type CompanyPatch = Partial<Pick<Company, 'name' | 'branch' | 'address' | 'status' | 'license_count' | 'subscription_until' | 'price_per_license'>>;
export type ProfilePatch = Partial<Pick<Profile, 'full_name' | 'job_title' | 'active' | 'role' | 'payroll' | 'fleet_all' | 'price_free'>>;

/** Beleg per E-Mail: Empfänger, Betreff, Text und das PDF als Anhang */
export interface MailInput { kind: MailKind; invoice_id: string; to: string[]; subject: string; text: string; filename: string; pdf: Blob }
export interface MailResult { from: string; to: string[]; bcc: boolean; demo?: boolean }
/** «Meldung an …» nach dem Einsatz (0040_meldung.sql): Zentrale, Mitarbeitende (E-Mail und Push) und Kunde, je mit eigenen Anhängen */
export type JobNotifyTarget =
  | { type: 'zentrale'; rapport: boolean }
  | { type: 'person'; id: string; rapport: boolean }
  | { type: 'kunde'; to: string[]; rapport: boolean; rechnung: boolean };
export interface JobNotifyInput { job_id: string; targets: JobNotifyTarget[]; message: string; invoice_pdf?: Blob | null }
/** mail = false: Postfach nicht eingerichtet, nur Push an Mitarbeitende; failed = E-Mails, die der Mailserver nicht angenommen hat */
export interface JobNotifyResult { mail: boolean; pushed: number; sent: { label: string; to: string[] }[]; failed: { label: string; error: string }[]; from?: string; demo?: boolean }
/** Ein Lauf der Sicherung (0029_sicherung.sql); ok null und finished_at null = läuft */
export interface BackupRun {
  id: number; kind: 'auto' | 'manuell'; by_name: string | null; started_at: string; finished_at: string | null; ok: boolean | null;
  db_path: string | null; db_bytes: number | null; tables: number | null; rows: number | null;
  files_total: number | null; files_bytes: number | null; files_new: number | null; files_pending: number | null; files_deleted: number | null;
  note: string | null; error: string | null;
}
/** Gelöschte oder ersetzte Datei, deren Kopie noch in der Sicherung liegt */
export interface BackupFile { path: string; etag: string; size: number; mime: string | null; copied_at: string; gone_at: string | null }
/** «Alles herunterladen»: letzter Datenbank-Stand und alle gesicherten Dateien, je mit einem kurz gültigen Link */
export interface BackupBundle {
  /** Zeitpunkt der Sicherung, aus der alles stammt */
  at: string;
  db: { name: string; url: string; size: number };
  /** path wie im Speicher «files» (<Firma>/…) */
  files: { path: string; url: string; size: number; mime: string | null }[];
}

/** Trick2 als Rechnungssteller für die Lizenzrechnungen an die Firmen (0021); nur der Superadmin liest und ändert */
export interface Trick2Billing {
  name: string; street: string; zip: string; city: string; email: string; phone: string; website: string;
  iban: string; vat_no: string; vat_rate: number; payment_days: number;
  /** Postfach für den Versand (info@trick2.com); das Passwort liegt verschlüsselt im Vault */
  smtp_host: string; smtp_port: number; smtp_user: string; mail_bcc: boolean;
}
export type Trick2InvoiceStatus = 'offen' | 'versendet' | 'bezahlt' | 'storniert';
/** Lizenzrechnung von Trick2 an eine Firma: Lizenzen × Preis × Monate (0021) */
export interface Trick2Invoice {
  id: string; number: string; company_id: string | null;
  to_name: string; to_contact: string; to_street: string; to_zip: string; to_city: string; to_email: string;
  date: string; due_date: string; period_from: string; period_to: string;
  months: number; licenses: number; price: number; vat_rate: number; net: number; vat: number; total: number;
  status: Trick2InvoiceStatus; sent_at: string | null; sent_to: string | null; paid_at: string | null;
  created_by_name: string; created_at: string;
}
/** Rechnungsadresse und E-Mail-Vorschläge einer Firma (aus Firma, Einstellungen und Admin) */
export interface Trick2Contact { name: string; address: string; contact: string; emails: string[] }
export interface Trick2Recipient { name: string; contact: string; street: string; zip: string; city: string; email: string }
export interface NewTrick2Invoice { company_id: string; from: string; months: 1 | 3 | 6 | 12; licenses: number; price: number; to: Trick2Recipient }
/** Lizenzrechnung per E-Mail von info@trick2.com */
export interface Trick2MailInput { invoice_id: string; to: string[]; subject: string; text: string; filename: string; pdf: Blob }

export interface Backend {
  mode: 'supabase' | 'demo';
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  resetPassword(email: string): Promise<void>;
  /** Meldet An- und Abmeldung mit der ID der Person. Kann für dieselbe Person mehrmals kommen (z. B. wenn der Tab wieder sichtbar wird). */
  onAuth(cb: (signedIn: boolean, userId: string | null) => void): () => void;
  loadMe(): Promise<Me | null>;
  listEmployees(companyId: string): Promise<Employee[]>;
  createEmployee(input: NewEmployee): Promise<void>;
  updateEmployee(id: string, patch: ProfilePatch): Promise<void>;
  /** Recht setzen (null = kein Zugriff) */
  setPermission(profileId: string, module: ModuleKey, perm: Perm | null): Promise<void>;
  setEmployeePassword(profileId: string, password: string): Promise<void>;
  /** Nur Superadmin: Anzahl Lizenzen einer Firma setzen */
  setLicenseCount(companyId: string, count: number): Promise<void>;
  /** Anfragen für weitere Lizenzen, neueste zuerst: Superadmin alle oder die einer Firma, Firmen-Admin die der eigenen Firma */
  listLicenseRequests(companyId?: string): Promise<LicenseRequest[]>;
  /** Firmen-Admin: weitere Lizenzen bei Trick2 anfordern (ersetzt eine noch offene Anfrage) */
  requestLicenses(additional: number, note: string): Promise<void>;
  /** Firmen-Admin: offene Anfrage zurückziehen */
  withdrawLicenseRequest(id: string): Promise<void>;
  /** Nur Superadmin: Anfrage freischalten (granted = Anzahl, sonst wie angefragt) oder ablehnen; answer sieht die Firma */
  handleLicenseRequest(id: string, approve: boolean, granted?: number, answer?: string): Promise<void>;
  // Rechnungen von Trick2 an die Firmen (nur Superadmin, 0021)
  getTrick2Billing(): Promise<Trick2Billing>;
  saveTrick2Billing(patch: Partial<Trick2Billing>): Promise<void>;
  /** Passwort von info@trick2.com verschlüsselt speichern, '' = entfernen. Liefert, ob eins hinterlegt ist. */
  setTrick2MailPassword(password: string): Promise<boolean>;
  trick2MailPasswordSet(): Promise<boolean>;
  /** Test-E-Mail an die Absenderadresse von Trick2 */
  testTrick2Mail(): Promise<MailResult>;
  trick2BillingContact(companyId: string): Promise<Trick2Contact>;
  /** Lizenzrechnungen, neueste zuerst: alle oder die einer Firma */
  listTrick2Invoices(companyId?: string): Promise<Trick2Invoice[]>;
  createTrick2Invoice(input: NewTrick2Invoice): Promise<Trick2Invoice>;
  setTrick2InvoiceStatus(id: string, status: Trick2InvoiceStatus, paid?: string): Promise<void>;
  /** Rechnung als PDF von info@trick2.com senden; setzt «versendet» */
  sendTrick2Invoice(input: Trick2MailInput): Promise<MailResult>;
  // Sicherung von Datenbank und Dateien (nur Superadmin, 0029)
  /** Verlauf, neueste zuerst (höchstens 60) */
  listBackupRuns(): Promise<BackupRun[]>;
  /** Gelöschte oder ersetzte Dateien, die noch in der Sicherung liegen, zuletzt gelöschte zuerst */
  listBackupDeleted(): Promise<BackupFile[]>;
  /** Sicherung jetzt starten (läuft im Hintergrund weiter) */
  runBackup(): Promise<void>;
  /** Link zum Herunterladen eines Datenbank-Stands (kurz gültig) */
  backupDownloadUrl(runId: number): Promise<string>;
  /** Gelöschte Datei an ihren Ort zurücklegen (überschreibt nie) */
  restoreBackupFile(path: string, etag: string): Promise<void>;
  /** Links zum letzten Datenbank-Stand und zu allen gesicherten Dateien (für «Alles herunterladen», steht im Protokoll) */
  backupBundle(): Promise<BackupBundle>;
  listCompanies(): Promise<Company[]>;
  getCompany(id: string): Promise<Company>;
  /** legt Firma und Admin an, gibt die ID der neuen Firma zurück */
  createCompany(input: NewCompany): Promise<string>;
  /** ohne Login: Firma meldet sich an (nur Anmeldung, keine Firma, kein Login) */
  registerCompany(input: NewRegistration): Promise<void>;
  /** Superadmin: Anmeldungen, neueste zuerst */
  listRegistrations(): Promise<CompanyRegistration[]>;
  /** Superadmin: Anmeldung abschliessen; companyId = angelegte Firma, null = abgelehnt */
  handleRegistration(id: string, companyId: string | null, answer?: string): Promise<void>;
  updateCompany(id: string, patch: CompanyPatch): Promise<void>;
  setCompanyModule(id: string, module: ModuleKey, on: boolean): Promise<void>;
  /** Superadmin: Module der Firma auf einmal setzen (alle oder eine Auswahl), 0024_module_auswahl.sql */
  setCompanyModules(id: string, modules: ModuleKey[]): Promise<void>;
  listAllUsers(): Promise<(Profile & { company_name: string | null })[]>;
  listAudit(companyId?: string): Promise<AuditEntry[]>;
  /** Nur Superadmin: weiteren Superadmin anlegen (mindestens 10 Zeichen Passwort) */
  createSuperadmin(input: NewSuperadmin): Promise<void>;
  /** Eigenes Passwort ändern; current = null nur nach dem Link «Passwort vergessen» */
  changeOwnPassword(current: string | null, next: string): Promise<void>;
  /** Meldet, wenn die App über den Link «Passwort vergessen» geöffnet wurde */
  onRecovery(cb: () => void): () => void;
  /** Link «Neues Passwort festlegen» (/passwort-neu?token_hash=…) einlösen: meldet die Person an */
  verifyRecovery(tokenHash: string): Promise<void>;
  /** Einmalig: Fehlermeldung, wenn ein abgelaufener oder schon benutzter Link aus einer Mail geöffnet wurde */
  takeLinkError(): string | null;
  // Daten der Module (Rechte prüft die Datenbank)
  list<T = Row>(table: Table, q?: Query): Promise<T[]>;
  insert<T = Row>(table: Table, row: Record<string, unknown>): Promise<T>;
  update(table: Table, id: string, patch: Record<string, unknown>): Promise<void>;
  remove(table: Table, id: string): Promise<void>;
  rpc<T = unknown>(fn: 'start_direct_chat' | 'complete_job' | 'next_invoice_number' | 'cockpit_data' | 'zone_plan_deliver'
    | 'push_public_key' | 'push_subscribe' | 'push_unsubscribe' | 'push_test'
    | 'patrol_start' | 'patrol_scan' | 'patrol_scan_set' | 'patrol_finish' | 'patrol_lookup' | 'checkpoint_new_code'
    | 'defect_status' | 'defect_comment' | 'defect_from_scan'
    | 'guard_note' | 'guard_void' | 'guard_visible' | 'guard_read' | 'guard_order_ack'
    | 'key_out' | 'key_back' | 'key_pass' | 'key_lost' | 'key_found' | 'key_customer' | 'key_check'
    | 'job_notify_info' | 'absence_decide' | 'absent_people' | 'plan_item_qr' | 'plan_qr_all' | 'defect_point_new_token', args: Record<string, unknown>): Promise<T>;
  /** Datei speichern; personal = nur für die Person selbst, Admin und Personalwesen */
  /** personal: true = eigener Ordner, Profil-ID = Ordner dieser Person (nur mit Mitarbeiterbereich «bearbeiten») */
  upload(file: Blob, name: string, personal?: boolean | string): Promise<string>;
  fileUrl(path: string): Promise<string>;
  removeFile(path: string): Promise<void>;
  /** Beleg als PDF per E-Mail über das Postfach der Firma senden (Edge Function trick2-mail). demo = nur simuliert */
  sendMail(input: MailInput): Promise<MailResult>;
  /** Test-E-Mail mit den gespeicherten Einstellungen an die Absenderadresse (nur Admin) */
  testMail(): Promise<MailResult>;
  /** «Meldung an …» für einen erledigten Auftrag (Edge Function trick2-mail, Aktion job_notify). demo = nur simuliert */
  notifyJob(input: JobNotifyInput): Promise<JobNotifyResult>;
  /** Passwort des Postfachs verschlüsselt speichern, '' = entfernen (nur Admin). Liefert, ob eins hinterlegt ist. */
  setMailPassword(password: string): Promise<boolean>;
  /** Ist ein Passwort hinterlegt? (ohne es zu verraten) */
  mailPasswordSet(): Promise<boolean>;
  /** Adresse → Koordinaten für die Tageskarte (amtliche Adresssuche, kostenlos); null = nicht gefunden */
  geocode(p: Place): Promise<GeoPoint | null>;
  /** Öffentliches Anfrageformular (ohne Login): Formular einer Firma laden und Anfrage senden (Edge Function trick2-anfrage) */
  publicLeadApi(): FormApi;
  /** Mangel per QR-Code melden, ohne Login (Edge Function trick2-meldung) */
  publicDefectApi(): QrApi;
  /** QR-Code ohne Zugriff gescannt: Firma und Website für die Weiterleitung (qr_landing in 0047_qr_fallen.sql), null = unbekannter Code */
  qrLanding(kind: QrKind, code: string): Promise<QrLanding | null>;
}
