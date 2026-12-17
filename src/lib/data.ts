// Datensätze der Module. Spalten wie in supabase/migrations/0002_module.sql.
export type Table =
  | 'customers' | 'sites' | 'jobs' | 'plans' | 'plan_items' | 'plan_areas' | 'time_entries'
  | 'stock_items' | 'stock_moves' | 'vehicles' | 'machines' | 'documents'
  | 'channels' | 'channel_members' | 'messages' | 'invoices' | 'company_settings' | 'customer_documents' | 'service_logs'
  | 'shift_groups' | 'shift_group_members' | 'shift_types' | 'shifts' | 'planner_prefs'
  | 'plan_articles' | 'plan_item_photos'
  | 'pay_settings' | 'pay_company' | 'leave_entries' | 'payslips' | 'stock_aliases' | 'vehicle_receipts' | 'flat_rates' | 'mail_log'
  | 'leads' | 'lead_forms' | 'ad_costs' | 'contracts' | 'expenses' | 'dunnings' | 'payments' | 'expense_claims'
  | 'biocides' | 'biocide_uses' | 'qualifications' | 'doc_templates' | 'push_outbox'
  | 'checkpoints' | 'checkpoint_codes' | 'patrol_routes' | 'patrol_runs' | 'patrol_scans'
  | 'defects' | 'defect_photos' | 'defect_events' | 'defect_settings' | 'defect_points'
  | 'guard_entries' | 'guard_entry_photos' | 'guard_entry_notes' | 'guard_orders' | 'guard_order_acks'
  | 'key_items' | 'key_moves'
  | 'meters' | 'meter_readings'
  | 'obj_books' | 'obj_rooms' | 'obj_tasks' | 'obj_calc' | 'qc_templates' | 'qc_checks'
  | 'absences';

export type Val = string | number | boolean | null;
export interface Query {
  eq?: Record<string, Val>;
  in?: [string, string[]];
  gte?: [string, string];
  lte?: [string, string];
  order?: [string, 'asc' | 'desc'];
  limit?: number;
}
export type Row = { id: string; company_id: string; created_at: string } & Record<string, unknown>;

export type CustomerKind = 'liegenschaft' | 'privat' | 'firma';
export interface Customer extends Row { name: string; kind: CustomerKind; contact: string | null; street: string | null; zip: string | null; city: string | null; email: string | null; phone: string | null; notes: string | null }
export interface Site extends Row { customer_id: string; name: string; street: string | null; zip: string | null; city: string | null; contact_name: string | null; contact_phone: string | null; contact_email: string | null; notes: string | null;
  /** Koordinaten für die Tageskarte (0005_karte_takt.sql); werden beim Anzeigen gesucht und gespeichert */
  lat?: number | null; lng?: number | null; geo_approx?: boolean }
export type JobStatus = 'geplant' | 'unterwegs' | 'erledigt' | 'abgesagt';
export interface Job extends Row {
  title: string; customer_id: string | null; site_id: string | null;
  contact_name: string | null; contact_email: string | null; contact_phone: string | null;
  assignee_id: string | null; date: string; start_time: string; end_time: string;
  status: JobStatus; notes: string | null; report: string | null;
  billing: 'rechnung' | 'ohne'; done_at: string | null;
  /** Abrechnung nach dem Einsatz (0010_pauschalen.sql), leer = Standard der Firma */
  bill_mode?: BillMode | null;
  /** weitere Mitarbeitende neben der verantwortlichen Person (assignee_id) */
  team_ids: string[];
  /** Einsatz aus einem Servicevertrag (0014_vertraege.sql) */
  contract_id?: string | null;
  /** Wartungsauftrag für eine Anlage (0045_anlagen.sql): erledigt = Eintrag im Protokoll der Anlage */
  machine_id?: string | null;
}
/** Alle Mitarbeitenden eines Auftrags: die verantwortliche Person zuerst, dann die weiteren */
export const crewOf = (j: Pick<Job, 'assignee_id' | 'team_ids'>): string[] =>
  [...(j.assignee_id ? [j.assignee_id] : []), ...(j.team_ids ?? []).filter((x) => x && x !== j.assignee_id)];
/** Ist diese Person am Auftrag eingeteilt? Leere ID = Auftrag ohne Mitarbeitende («Nicht zugeteilt») */
export const onJob = (j: Pick<Job, 'assignee_id' | 'team_ids'>, id: string) => (id ? crewOf(j).includes(id) : crewOf(j).length === 0);
export type CustomerDocKind = 'rapport' | 'vertrag' | 'offerte' | 'rechnung' | 'andere';
export interface CustomerDoc extends Row { customer_id: string; site_id: string | null; job_id: string | null; kind: CustomerDocKind; title: string; file_path: string; file_name: string; created_by: string | null }
export interface Plan extends Row { customer_id: string | null; site_id: string | null; name: string; kind: 'plan' | 'karte'; file_path: string; width: number; height: number }
/** Punkt im Plan: ein eigener Artikel oder (article '_fz' / '_ma') ein Fahrzeug bzw. eine Maschine (0035_plan_objekte.sql).
 *  ref_name: Name für die Beschriftung, setzt die Datenbank selbst (bleibt, wenn das Fahrzeug gelöscht wird) */
export interface PlanItem extends Row { plan_id: string; article: string; code: string; x: number; y: number; lx: number; ly: number; note: string | null; status: 'ok' | 'befall' | 'defekt' | null; checked_at: string | null; vehicle_id?: string | null; machine_id?: string | null; ref_name?: string | null; qr_code?: string | null }
/** Artikel, die sich im Plan setzen lassen (0007_monitoring_artikel_fotos.sql), pro Firma frei erweiterbar */
export type ArticleShape = 'square' | 'circle' | 'diamond' | 'triangle' | 'hexagon' | 'star' | 'cross';
export interface PlanArticle extends Row { key: string; name: string; prefix: string; color: string; shape: ArticleShape; sort: number; active: boolean }
/** Aussehen eines Artikels (auch für Fallen, deren Artikel fehlt) */
export type ArticleLook = Pick<PlanArticle, 'key' | 'name' | 'prefix' | 'color' | 'shape'>;
/** Foto einer Falle, mit Aufnahmedatum: ergibt den Verlauf über alle Kontrollen */
export interface PlanPhoto extends Row { item_id: string; plan_id: string; file_path: string; taken_on: string; note: string | null; created_by: string | null }
/** assignee_id: zuständige Person; sie erhält den Plan als PDF unter «Dokumente» (0030_zonen_zuweisen.sql) */
export interface PlanArea extends Row { plan_id: string; name: string; color: string; points: [number, number][]; note: string | null; assignee_id?: string | null }
export interface TimeEntry extends Row { profile_id: string; date: string; start_time: string; end_time: string | null; break_min: number; job_id: string | null; note: string | null }
export interface StockItem extends Row { name: string; sku: string | null; unit: string; qty: number; min_qty: number; location: string | null; price: number | null; sale_price: number | null; notes: string | null }
export interface StockMove extends Row { item_id: string; qty: number; note: string | null; job_id: string | null; profile_id: string | null }
/** shared_with: «freigegeben für» weitere Personen (0018_rechte_personen.sql) */
export interface Vehicle extends Row { plate: string; make: string | null; model: string | null; driver_id: string | null; shared_with?: string[]; mfk_date: string | null; service_date: string | null; km: number | null; insurance: string | null; notes: string | null; doc_path: string | null }
export interface Machine extends Row { name: string; kind: string | null; serial: string | null; location: string | null; assignee_id: string | null; shared_with?: string[]; service_date: string | null; interval_months: number | null; notes: string | null; doc_path: string | null;
  /** Anlage beim Kunden (0045_anlagen.sql): Kunde und Einsatzort/Liegenschaft; leer = eigenes Gerät */
  customer_id?: string | null; site_id?: string | null; maker?: string | null; model?: string | null; built_year?: number | null; warranty_until?: string | null }
export type ServiceKind = 'service' | 'mfk' | 'reparatur' | 'pruefung';
export interface ServiceLog extends Row { vehicle_id: string | null; machine_id: string | null; kind: ServiceKind; date: string; km: number | null; cost: number | null; note: string | null; created_by: string | null;
  /** vom erledigten Wartungsauftrag (0045_anlagen.sql), setzt nur die Datenbank */
  job_id?: string | null }
export type ReceiptKind = 'tankkarte' | 'tanken' | 'quittung';
/** Tankbeleg oder Quittung zu einem Fahrzeug (0009_fahrzeug_belege.sql) */
export interface VehicleReceipt extends Row { vehicle_id: string | null; plate: string; profile_id: string | null; kind: ReceiptKind; date: string; km: number; amount: number | null; note: string | null; file_path: string; file_name: string | null }
export type DocKind = 'betreibung' | 'strafregister' | 'fuehrerausweis' | 'vertrag' | 'andere' | 'zonenplan';
/** plan_id: Zonenplan aus dem Monitoring (legt Trick2 selbst ab, 0030_zonen_zuweisen.sql) */
export interface Doc extends Row { profile_id: string; kind: DocKind; file_path: string; file_name: string; valid_until: string | null; note: string | null; plan_id?: string | null }
export interface Channel extends Row { kind: 'firma' | 'gruppe' | 'direkt'; name: string | null; created_by: string | null }
export interface ChannelMember extends Row { channel_id: string; profile_id: string; last_read: string }
export interface Message extends Row { channel_id: string; sender_id: string; body: string }
/** sec: Preis eines Abschnitts der frei gestalteten Offerte (OfferSection.id); ohne sec eine normale Position */
export interface InvoiceLine { text: string; qty: number; unit: string; price: number; sec?: string }
/** Offerte frei gestalten (0012_offerte_gestalten.sql): Seiten mit Abschnitten (Titel, Text, Bilder, Preise) */
export interface OfferImage { path: string; w: number; h: number }
/** kind «total»: Block «Positionen und Total» (genau einmal, frei verschiebbar). cols: Bilder pro Zeile */
export interface OfferSection { id: string; kind: 'text' | 'total'; title?: string; text?: string; images?: OfferImage[]; cols?: 1 | 2 | 3 }
export interface OfferPage { id: string; sections: OfferSection[] }
export interface OfferLayout { pages: OfferPage[] }
export type InvoiceStatus = 'entwurf' | 'versendet' | 'angenommen' | 'abgelehnt' | 'bezahlt';
export interface Invoice extends Row { kind: 'offerte' | 'rechnung'; number: string; title: string | null; customer_id: string | null; job_id: string | null; date: string; due_date: string | null; status: InvoiceStatus; lines: InvoiceLine[]; vat_rate: number; notes: string | null; sent_at: string | null; paid_at: string | null;
  /** verrechnet durch (Grundlage der Provision, 0008_loehne_lager.sql) */
  seller_id?: string | null;
  /** nur Offerten: eigene Seiten und Abschnitte (null = wie bisher, eine Seite mit den Positionen) */
  layout?: OfferLayout | null;
  /** Rechnung zu einem Servicevertrag (0014_vertraege.sql): Beginn der verrechneten Periode bzw. Datum des Einsatzes */
  contract_id?: string | null; contract_period?: string | null;
  /** Mahnstufe (0016_mahnwesen.sql): 0 keine, 1 Zahlungserinnerung, 2 1. Mahnung, 3 2. Mahnung; setzt nur die Datenbank */
  dunning_level?: number; dunning_due?: string | null }
/** Vorlage für Offerten oder Rechnungen (0028_vorlagen.sql): was bei vielen Belegen gleich ist; Kunde und Datum kommen beim Verwenden dazu */
export interface DocTemplate extends Row { kind: 'offerte' | 'rechnung'; name: string; title: string | null; lines: InvoiceLine[];
  /** leer = MWST-Satz aus den Einstellungen */
  vat_rate: number | null;
  /** Zahlungsfrist bzw. Gültigkeit in Tagen; leer = aus den Einstellungen bzw. 30 Tage */
  due_days: number | null; notes: string | null;
  /** nur Offerten: Seiten und Abschnitte wie bei der Offerte */
  layout: OfferLayout | null; created_by: string | null; updated_at: string }
/** Erinnerung oder Mahnung einer Rechnung (0016_mahnwesen.sql) */
export interface Dunning extends Row { invoice_id: string; level: 1 | 2 | 3; date: string; due_date: string; fee: number; sent: 'pdf' | 'mail'; created_by: string | null }
/** Zahlung aus der camt-Datei der Bank oder von Hand (0016_mahnwesen.sql), auch Teilzahlungen */
export interface Payment extends Row { invoice_id: string | null; date: string; amount: number; currency: string; reference: string | null; debtor: string | null; message: string | null; source: 'camt' | 'hand'; bank_key: string | null; created_by: string | null }
// Personalplanung (supabase/migrations/0003_personalplanung.sql)
export interface ShiftBreak { start: string; minutes: number }
export interface ShiftGroup extends Row { name: string; color: string; leader_id: string | null }
export interface ShiftGroupMember extends Row { group_id: string; profile_id: string }
export interface ShiftType extends Row { name: string; code: string; start_time: string; end_time: string; color: string; breaks: ShiftBreak[] }
export interface Shift extends Row { profile_id: string; type_id: string | null; date: string; start_time: string; end_time: string; label: string | null; note: string | null; breaks: ShiftBreak[]; created_by: string | null }
/** Eigene Reihenfolge der Mitarbeitenden im Plan (0005_karte_takt.sql), pro Person */
export interface PlannerPrefs extends Row { profile_id: string; people_order: string[] }
export interface CompanySettings extends Row { iban: string | null; email: string | null; phone: string | null; vat_no: string | null; website: string | null; qr_url?: string | null; invoice_text: string | null; payment_days: number; weekly_hours: number; report_invoice: boolean; hourly_rate: number; travel_fee: number; vat_rate: number; logo_path?: string | null; bill_mode?: BillMode;
  /** Kosten pro Arbeitsstunde fürs Cockpit (0015_cockpit.sql), leer = aus Löhnen und Stunden berechnet */
  hour_cost?: number | null;
  /** Mahnwesen (0016_mahnwesen.sql): Tage nach Fälligkeit bis zur Erinnerung, neue Frist, Gebühr pro Stufe */
  dun_days?: number; dun_terms?: number; dun_fee1?: number; dun_fee2?: number; dun_fee3?: number;
  /** Spesenreglement (0017_spesen.sql): Ansatz pro km, Beleg Pflicht über Betrag (0 = immer, leer = freiwillig), Höchstbeträge, Pauschalen */
  km_rate?: number; exp_receipt_min?: number | null; exp_limits?: Partial<Record<ClaimCategory, number>>; exp_flats?: FlatAllowance[];
  /** E-Mail-Versand der Belege (0011_mailversand.sql): eigenes Mail-Programm oder direkt über das Postfach der Firma */
  mail_mode?: MailMode; mail_from?: string | null; mail_name?: string | null; smtp_host?: string | null; smtp_port?: number; smtp_user?: string | null; mail_bcc?: boolean;
  /** E-Mail der Zentrale für «Meldung an …» nach dem Einsatz (0040_meldung.sql) */
  central_email?: string | null;
  /** Treuhand-Export (0022_treuhand.sql): Name und E-Mail der Treuhand, eigene Kontonummern */
  treuhand?: TreuhandSettings | null }
/** Treuhand und Kontenplan für den Export: nur abweichende Kontonummern (Schlüssel wie ACCOUNTS in treuhand.ts) */
export interface TreuhandSettings { name?: string | null; email?: string | null; accounts?: Record<string, string> | null }

/** Belege versenden: 'programm' = Trick2 öffnet das eigene Mail-Programm, 'smtp' = Trick2 sendet direkt über das Postfach der Firma */
export type MailMode = 'programm' | 'smtp';
export type MailKind = 'rechnung' | 'offerte' | 'erinnerung';
/** Versandprotokoll: wer hat wann welchen Beleg an wen gesendet (schreibt nur die Edge Function trick2-mail) */
export interface MailLog extends Row { invoice_id: string | null; kind: MailKind | 'test' | 'anfrage' | 'bestaetigung'; recipients: string; subject: string; sent_by: string | null }
/** Postausgangsserver bekannter Anbieter (Stand 2026) */
export const MAIL_PROVIDERS: { key: string; name: string; host: string; port: 465 | 587; hint?: string }[] = [
  { key: 'hostpoint', name: 'Hostpoint', host: 'asmtp.mail.hostpoint.ch', port: 465 },
  { key: 'infomaniak', name: 'Infomaniak', host: 'mail.infomaniak.com', port: 465 },
  { key: 'cyon', name: 'cyon', host: 'mail.cyon.ch', port: 465 },
  { key: 'bluewin', name: 'Swisscom (Bluewin)', host: 'smtpauths.bluewin.ch', port: 465 },
  { key: 'gmx', name: 'GMX', host: 'mail.gmx.net', port: 465, hint: 'Bei GMX zuerst im Postfach unter Einstellungen «POP3/IMAP und SMTP» erlauben.' },
  { key: 'gmail', name: 'Gmail / Google Workspace', host: 'smtp.gmail.com', port: 465, hint: 'Google verlangt ein App-Passwort (Google-Konto → Sicherheit → App-Passwörter, 2-Faktor-Anmeldung nötig).' },
  { key: 'icloud', name: 'iCloud', host: 'smtp.mail.me.com', port: 587, hint: 'Apple verlangt ein App-Passwort (appleid.apple.com → Anmeldung und Sicherheit → App-spezifische Passwörter).' },
  { key: 'microsoft', name: 'Microsoft 365 / Outlook', host: 'smtp.office365.com', port: 587, hint: 'Bei Microsoft muss «SMTP AUTH» für das Postfach eingeschaltet sein, mit 2-Faktor-Anmeldung zusätzlich ein App-Passwort. Klappt es nicht, «Eigenes Mail-Programm» wählen.' }
];
/** Gleiche Prüfung wie in 0011_mailversand.sql und der Edge Function: Adresse nur mit ASCII-Zeichen */
export const validMail = (s: string) => /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/.test(s.trim());
export const validMailHost = (s: string) => /^([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/.test(s.trim()) && s.trim().length <= 253;

/** Abrechnung nach dem Einsatz: Pauschalbetrag oder Stundensatz mit Anfahrt (0010_pauschalen.sql) */
export type BillMode = 'pauschal' | 'stunden';
export const BILL_MODES: [BillMode, string][] = [['pauschal', 'Pauschalbetrag'], ['stunden', 'Stundensatz']];
/** Pauschale der Firma: interner Name, Text auf der Rechnung (leer = Name ohne Klammern), Preis (leer = beim Abschluss eintragen) */
export interface FlatRate extends Row { name: string; label: string | null; price: number | null; sort: number }
/** Text für den Kunden wie flat_label in 0010_pauschalen.sql: «Wespennest (klein)» → «Wespennest» */
export function flatLabel(name: string, label?: string | null): string {
  const own = (label ?? '').trim();
  if (own) return own;
  const bare = name.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  return bare || name.trim();
}
/** Reihenfolge der Pauschalen: wie vom Admin sortiert, sonst nach Erfassung */
export const sortRates = (list: FlatRate[]) => [...list].sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at));

// Artikel im Monitoringplan: jede Firma legt ihre eigenen an (0007, 0032), es gibt keinen vorgegebenen Grundbestand.
/** Unbekannter Artikel (z. B. gelöscht oder noch nicht geladen): grau, damit die Falle sichtbar bleibt */
export const articleFallback = (key: string): ArticleLook => ({ key, name: 'Artikel', prefix: '', color: '#64748b', shape: 'square' });
/** Fahrzeuge und Maschinen im Monitoringplan (0035_plan_objekte.sql): eigene Schlüssel statt eines Artikels */
export type AssetKey = '_fz' | '_ma';
export const isAssetKey = (k: string): k is AssetKey => k === '_fz' || k === '_ma';
export const ASSET_LOOKS: Record<AssetKey, ArticleLook> = {
  _fz: { key: '_fz', name: 'Fahrzeug', prefix: 'FZ', color: '#12294A', shape: 'square' },
  _ma: { key: '_ma', name: 'Maschine', prefix: 'MA', color: '#475569', shape: 'square' }
};
export const assetLook = (k: AssetKey) => ASSET_LOOKS[k];
/** Beschriftung eines Punkts im Plan, z. B. «Köderbox klein (KBK001)» oder «ZH 123 456 · VW Caddy (FZ001)» */
export const itemLabel = (i: Pick<PlanItem, 'article' | 'code' | 'ref_name'>, of: (k: string) => ArticleLook) =>
  `${isAssetKey(i.article) ? i.ref_name || ASSET_LOOKS[i.article].name : of(i.article).name} (${i.code})`;

// Alle Dokumente sind freiwillig. card: eigene Karte unter «Meine Dokumente» zum schnellen Hochladen
export const DOC_KINDS: { key: DocKind; label: string; card: boolean; validMonths?: number; auto?: boolean }[] = [
  { key: 'betreibung', label: 'Betreibungsregisterauszug', card: true, validMonths: 12 },
  { key: 'strafregister', label: 'Strafregisterauszug', card: true, validMonths: 12 },
  { key: 'fuehrerausweis', label: 'Führerausweis', card: true },
  { key: 'vertrag', label: 'Arbeitsvertrag', card: false },
  { key: 'andere', label: 'Anderes Dokument', card: false },
  // legt Trick2 selbst ab (Monitoring: Fläche einer Person zuweisen), nicht von Hand hochladbar
  { key: 'zonenplan', label: 'Zonenplan', card: false, auto: true }
];

// ---------- Löhne (0008_loehne_lager.sql) ----------
export type PayType = 'monat' | 'stunde';
export interface PaySettings extends Row {
  profile_id: string; pay_type: PayType; monthly_salary: number; hourly_rate: number; workload: number; holiday_pct: number;
  thirteenth: 'nein' | 'dezember' | 'monatlich'; vacation_days: number;
  /** Provision: Satz in % auf dem Umsatz über der Schwelle pro Monat; erst bei Zahlung oder schon bei Rechnung; Auszahlung alle n Monate ab comm_start */
  commission: boolean; comm_threshold: number; comm_rate: number; comm_basis: 'zahlung' | 'rechnung'; comm_interval: number; comm_start: string; comm_gross: boolean;
  bvg_amount: number; qst_pct: number; ahv_no: string | null; iban: string | null; note: string | null; updated_at: string;
  /** Eintritt: 13. Monatslohn im Dezember und Ferienanspruch im Eintrittsjahr anteilig */
  entry_date?: string | null;
}
export interface PayCompany extends Row { ahv_pct: number; alv_pct: number; alv_max: number; nbu_pct: number; ktg_pct: number; slip_text: string | null }
export type LeaveKind = 'ferien' | 'ferien_korrektur' | 'ueberstunden';
/** Ferien in Tagen, Überstunden in Stunden (+ geleistet, − kompensiert oder ausbezahlt) */
export interface LeaveEntry extends Row { profile_id: string; kind: LeaveKind; date: string; date_to: string | null; amount: number; note: string | null; created_by: string | null }
export interface PayLine { text: string; kind: 'lohn' | 'abzug' | 'spesen'; base?: number | null; rate?: number | null; unit?: string | null; amount: number; auto?: boolean;
  /** Spesen aus dem Modul «Spesen» (0017_spesen.sql): Betrag = Summe dieser Spesen, mit der Freigabe des Lohns ausbezahlt */
  claims?: string[] }
/** Provision eines Monats: Umsatz, Provision, früher schon ausbezahlt, mit dieser Abrechnung ausbezahlt */
export interface CommMonth { month: string; revenue: number; commission: number; paid_before: number; amount: number }
export interface PayInfo {
  pay_type?: PayType; workload?: number; hours?: number; hourly_rate?: number;
  vacation?: { year: number; entitlement: number; taken: number; correction: number; rest: number };
  overtime?: number;
  commission?: { basis: 'zahlung' | 'rechnung'; threshold: number; rate: number; interval: number; gross: boolean; months: CommMonth[]; total: number; accrued: number; next_payout: string | null };
  /** Text der Firma auf der Lohnabrechnung (Stand beim Speichern) */
  text?: string | null;
}
export interface Payslip extends Row { profile_id: string; month: string; status: 'entwurf' | 'freigegeben'; lines: PayLine[]; info: PayInfo; gross: number; deductions: number; net: number; released_at: string | null; created_by: string | null; updated_at: string }
/** Gelernte Schreibweise eines Lagerartikels (z. B. vom Lieferanten) */
export interface StockAlias extends Row { item_id: string; alias: string }

// ---------- Anfragen (0013_anfragen.sql) ----------
export type LeadStatus = 'neu' | 'kontaktiert' | 'besichtigung' | 'offerte' | 'gewonnen' | 'verloren';
export type LeadSource = 'google_ads' | 'google' | 'website' | 'facebook' | 'instagram' | 'verzeichnis' | 'empfehlung' | 'telefon' | 'kundenportal' | 'andere';
/** Anfrage bzw. Verkaufschance. value: geschätzter Wert, mit Offerte deren Total, mit Rechnung zum Termin der verrechnete Betrag */
export interface Lead extends Row {
  status: LeadStatus; sort: number; problem: string; description: string | null;
  name: string; org: string | null; phone: string | null; email: string | null;
  street: string | null; zip: string | null; city: string | null; wish: string | null;
  source: LeadSource; source_detail: string | null; value: number | null;
  customer_id: string | null; invoice_id: string | null; job_id: string | null;
  follow_up: string | null; note: string | null; photos: string[]; lost_reason: string | null;
  created_by: string | null; status_at: string; won_at: string | null;
}
/** Anfrageformular der Firma: Link trick2.com/anfrage/<slug>, Probleme zur Auswahl, Benachrichtigung */
export interface LeadForm extends Row {
  slug: string; enabled: boolean; title: string; intro: string | null; problems: string[];
  notify_office: boolean; notify_email: string | null; confirm_customer: boolean; privacy_url: string | null; updated_at: string;
}
export type AdSource = 'google_ads' | 'facebook' | 'instagram' | 'verzeichnis' | 'andere';
/** Werbekosten eines Monats (month = erster Tag) für einen Kanal */
export interface AdCost extends Row { month: string; source: AdSource; amount: number }

// ---------- Serviceverträge (0014_vertraege.sql) ----------
export type ContractStatus = 'aktiv' | 'pausiert' | 'gekuendigt';
export type VisitUnit = 'woche' | 'monat';
/** Abrechnung: Preis pro Monat, Quartal, Halbjahr, Jahr oder Einsatz; «keine» = Einsätze normal nach Aufwand verrechnen */
export type BillEvery = 'monat' | 'quartal' | 'halbjahr' | 'jahr' | 'einsatz' | 'keine';
// Cockpit (0015_cockpit.sql): Ausgaben wie Miete, Versicherung, Telefon, mit Beleg
export type ExpenseCategory = 'miete' | 'versicherung' | 'telefon' | 'buero' | 'fahrzeug' | 'werbung' | 'material' | 'unterhalt' | 'weiterbildung' | 'beratung' | 'gebuehren' | 'andere';
export interface Expense extends Row { date: string; category: ExpenseCategory; supplier: string | null; text: string | null; amount: number; vat_rate: number; file_path: string | null; file_name: string | null; created_by: string | null }
// Spesen (0017_spesen.sql): Beleg, Kilometer mit dem Privatauto oder Pauschale; Freigabe und Auszahlung mit dem Lohn oder separat
export type ClaimCategory = 'verpflegung' | 'uebernachtung' | 'oev' | 'parkieren' | 'material' | 'telefon' | 'uebriges' | 'km' | 'pauschale';
export type ClaimStatus = 'offen' | 'genehmigt' | 'abgelehnt' | 'ausbezahlt';
export interface FlatAllowance { label: string; amount: number }
export interface ExpenseClaim extends Row {
  profile_id: string; date: string; category: ClaimCategory; text: string | null; amount: number; vat_rate: number;
  km: number | null; km_rate: number | null; job_id: string | null; customer_id: string | null; file_path: string | null; file_name: string | null;
  status: ClaimStatus; reason: string | null; decided_by: string | null; decided_at: string | null;
  payout: 'lohn' | 'separat' | null; payslip_id: string | null; paid_at: string | null; updated_at: string;
}
export interface Contract extends Row {
  customer_id: string; site_id: string | null; title: string; status: ContractStatus;
  /** Laufzeit: end_date = Ende der ersten Laufzeit (leer = unbefristet), danach um renew_months verlängert (0 = endet) */
  start_date: string; end_date: string | null; renew_months: number; notice_months: number;
  /** gekündigt auf diesen Tag */
  cancel_date: string | null;
  visit_every: number; visit_unit: VisitUnit; next_visit: string | null; visit_time: string; visit_minutes: number; assignee_id: string | null;
  bill_every: BillEvery; price: number; bill_text: string | null; next_bill: string | null;
  notes: string | null; created_by: string | null; updated_at: string;
}

// ---------- Biozid-Nachweis und Fachbewilligungen (0027_biozid.sql) ----------
/** Biozidprodukt; mit Lagerartikel bucht jeder Einsatz die Menge automatisch aus dem Lager */
export interface Biocide extends Row {
  name: string; approval_no: string | null; active_substance: string | null; product_type: string | null; unit: string; stock_item_id: string | null;
  sds_path: string | null; sds_name: string | null; sds_date: string | null; notes: string | null; active: boolean;
}
/** Einsatz eines Mittels. product, approval_no, active_substance, unit, place und applicator hält die Datenbank beim Erfassen fest. */
export interface BiocideUse extends Row {
  date: string; biocide_id: string | null; product: string; approval_no: string | null; active_substance: string | null; qty: number; unit: string;
  job_id: string | null; customer_id: string | null; site_id: string | null; place: string | null; location: string | null; pest: string | null; method: string | null;
  profile_id: string | null; applicator: string | null; note: string | null; stock_move_id: string | null; created_by: string | null;
}
export type QualKind = 'fachbewilligung' | 'schulung' | 'ausweis' | 'andere';
export const QUAL_KINDS: { key: QualKind; label: string }[] = [
  { key: 'fachbewilligung', label: 'Fachbewilligung' }, { key: 'schulung', label: 'Schulung / Weiterbildung' }, { key: 'ausweis', label: 'Ausweis' }, { key: 'andere', label: 'Andere' }
];
export interface Qualification extends Row {
  profile_id: string; kind: QualKind; title: string; number: string | null; issued_on: string | null; valid_until: string | null;
  file_path: string | null; file_name: string | null; note: string | null;
}

// ---------- Kontrollrundgänge mit QR-Codes (0036_rundgaenge.sql) ----------
/** Kontrollpunkt: an dieser Stelle hängt ein QR-Code */
export interface Checkpoint extends Row {
  customer_id: string | null; name: string; place: string; task: string; active: boolean; created_by: string | null;
}
/** Code auf dem Etikett (nur mit «bearbeiten» lesbar) */
export interface CheckpointCode { checkpoint_id: string; company_id: string; code: string; created_at: string }
/** Rundgang: Kontrollpunkte in der Reihenfolge des Rundgangs */
export interface PatrolRoute extends Row {
  customer_id: string | null; name: string; notes: string; points: string[]; in_order: boolean; minutes: number | null; active: boolean;
}
export type RunStatus = 'laeuft' | 'abgeschlossen' | 'abgebrochen';
export interface PlanPoint { id: string; name: string; place: string; task: string }
/** Durchführung eines Rundgangs; plan = Kontrollpunkte beim Start */
export interface PatrolRun extends Row {
  route_id: string | null; route_name: string; customer_id: string | null; customer_name: string | null; profile_id: string | null; person_name: string;
  plan: PlanPoint[]; in_order: boolean; minutes: number | null; started_at: string; finished_at: string | null; status: RunStatus; note: string;
  closed_by: string | null;
}
export type ScanMethod = 'qr' | 'code' | 'manuell';
/** Erfasster Kontrollpunkt; die Zeit setzt die Datenbank */
export interface PatrolScan extends Row {
  run_id: string; checkpoint_id: string | null; cp_name: string; cp_place: string; scanned_at: string; method: ScanMethod; reason: string;
  result: 'ok' | 'mangel'; note: string; photo_path: string | null;
}
/** Antwort von patrol_scan */
export interface ScanReply { scan: string; again: boolean; name: string; place: string; task: string; at: string; done: number; total: number }
/** Antwort von patrol_lookup */
export interface CodeLookup { id: string; name: string; place: string; task: string; active: boolean; routes: { id: string; name: string }[] }

// ---------- Mängelmeldungen (0037_maengel.sql) ----------
export type DefectStatus = 'neu' | 'in_arbeit' | 'erledigt' | 'abgelehnt';
export type DefectPriority = 'tief' | 'normal' | 'hoch' | 'dringend';
/** Gemeldeter Mangel; Nummer, Status und Erledigt-Angaben setzt die Datenbank (Status nur über defect_status) */
export interface Defect extends Row {
  no: number; title: string; description: string; category: string; priority: DefectPriority; status: DefectStatus;
  customer_id: string | null; place: string; lat: number | null; lng: number | null; assignee_id: string | null; due_on: string | null;
  source: 'intern' | 'rundgang' | 'qr'; patrol_scan_id: string | null; job_id: string | null;
  /** per QR-Code gemeldet (0046_qr_meldung.sql): Meldepunkt und freiwillige Angaben der meldenden Person */
  point_id?: string | null; reporter_name?: string; reporter_contact?: string;
  done_note: string; done_at: string | null; done_by: string | null; created_by: string | null; updated_at: string;
}
/** Foto zur Meldung: meldung = vorher, erledigt = nachher */
export interface DefectPhoto extends Row { defect_id: string; path: string; phase: 'meldung' | 'erledigt'; created_by: string | null }
export type DefectEventKind = 'erfasst' | 'status' | 'zuteilung' | 'kommentar' | 'auftrag' | 'frist' | 'prioritaet';
/** Eintrag im Verlauf (schreibt nur die Datenbank) */
export interface DefectEvent extends Row { defect_id: string; profile_id: string | null; person_name: string; kind: DefectEventKind; text: string }
/** Meldepunkt mit QR-Code: Mängel ohne Anmeldung melden (0046_qr_meldung.sql); token setzt die Datenbank */
export interface DefectPoint extends Row {
  token: string; name: string; customer_id: string | null; site_id: string | null; place: string; lat: number | null; lng: number | null;
  category: string; active: boolean; created_by: string | null; updated_at: string;
}
/** Kategorien der Firma */
export interface DefectSettings extends Row { categories: string[]; updated_at: string }

// ---------- Wachbuch (0038_wachbuch.sql) ----------
export type GuardKind = 'vorkommnis' | 'feststellung' | 'info' | 'uebergabe' | 'dienstbeginn' | 'dienstende';
export type GuardPriority = 'normal' | 'wichtig' | 'kritisch';
export type GuardService = 'polizei' | 'feuerwehr' | 'sanitaet';
/** Eintrag im Wachbuch: Nummer, Erfassungszeit, Person und Objektname setzt die Datenbank; ändern nur über guard_void / guard_visible */
export interface GuardEntry extends Row {
  no: number; kind: GuardKind; category: string; priority: GuardPriority; title: string; body: string;
  customer_id: string | null; site_id: string | null; object_name: string; occurred_at: string; services: GuardService[];
  lat: number | null; lng: number | null; customer_visible: boolean; created_by: string | null; person_name: string;
  voided_at: string | null; voided_by: string | null; void_reason: string;
}
export interface GuardEntryPhoto extends Row { entry_id: string; path: string; created_by: string | null }
export type GuardNoteKind = 'nachtrag' | 'storno' | 'kunde_an' | 'kunde_aus' | 'gelesen';
/** Verlauf eines Eintrags (schreiben nur die Funktionen) */
export interface GuardEntryNote extends Row { entry_id: string; profile_id: string | null; person_name: string; kind: GuardNoteKind; text: string }
/** Dienstanweisung pro Objekt; jede Änderung von Titel, Text oder Anhang erhöht die Fassung */
export interface GuardOrder extends Row {
  customer_id: string; site_id: string | null; title: string; body: string; file_path: string | null; file_name: string | null;
  version: number; created_by: string | null; updated_by: string | null; updated_at: string;
}
/** «Gelesen und verstanden» einer Fassung */
export interface GuardOrderAck { order_id: string; company_id: string; profile_id: string; version: number; person_name: string; acked_at: string }

// ---------- Schlüssel (0039_schluessel.sql) ----------
export type KeyKind = 'schluessel' | 'bund' | 'badge' | 'karte' | 'fernbedienung' | 'code' | 'andere';
/** da = im Tresor, aus = ausgegeben, verloren, kunde = beim Kunden (zurückgegeben) */
export type KeyStatus = 'da' | 'aus' | 'verloren' | 'kunde';
/** Schlüssel, Bund, Badge …: Nummer, Status, wer ihn hat und Objektname setzt die Datenbank; Status nur über die Funktionen key_* */
export interface KeyItem extends Row {
  no: number; label: string; kind: KeyKind; qty: number; customer_id: string | null; site_id: string | null; object_name: string;
  storage: string; notes: string; photo_path: string | null; status: KeyStatus; holder_id: string | null; holder_name: string;
  out_at: string | null; due_at: string | null; checked_at: string | null; created_by: string | null; updated_at: string;
}
export type KeyMoveKind = 'neu' | 'geaendert' | 'ausgabe' | 'rueckgabe' | 'uebergabe' | 'verloren' | 'gefunden' | 'vom_kunden' | 'an_kunde' | 'kontrolle';
/** Verlauf eines Schlüssels (schreiben nur die Datenbank und die Funktionen); batch = eine Übergabe, eine Quittung */
export interface KeyMove extends Row {
  key_id: string; batch: string | null; kind: KeyMoveKind; to_id: string | null; to_name: string; from_name: string; due_at: string | null;
  note: string; sign_path: string | null; signer: string; profile_id: string | null; person_name: string;
}

// ---------- Zählerstände (0041_zaehler.sql) ----------
export type MeterKind = 'strom' | 'wasser' | 'warmwasser' | 'gas' | 'waerme' | 'kaelte' | 'oel' | 'pv' | 'andere';
/** zaehler = Zählwerk (Stand steigt); bestand = Füllstand (z. B. Öltank), sinkt beim Verbrauch, steigt mit Lieferungen */
export type MeterMode = 'zaehler' | 'bestand';
export type MeterCycle = 'woche' | 'monat' | 'quartal' | 'halbjahr' | 'jahr' | 'keins';
/** Messstelle: Nummer (Z-1 …), Objektname und letzter Stand setzt die Datenbank */
export interface Meter extends Row {
  no: number; label: string; kind: MeterKind; mode: MeterMode; unit: string; factor: number; meter_no: string;
  customer_id: string | null; site_id: string | null; object_name: string; location: string; cycle: MeterCycle;
  capacity: number | null; calib_until: string | null; notes: string; active: boolean;
  last_value: number | null; last_at: string | null; created_by: string | null; updated_at: string;
}
export type ReadingKind = 'ablesung' | 'wechsel' | 'lieferung';
/** Ablesung; beim Zählerwechsel ist value der Startstand des neuen und old_value der Endstand des alten Zählers; Lieferung: value = Menge */
export interface MeterReading extends Row {
  meter_id: string; kind: ReadingKind; read_at: string; value: number; old_value: number | null; new_meter_no: string;
  photo_path: string | null; note: string; profile_id: string | null; person_name: string; updated_at: string | null;
}

// ---------- Objektbuch (0042_objektbuch.sql) ----------
export type RoomKind = 'buero' | 'sitzung' | 'empfang' | 'korridor' | 'treppe' | 'lift' | 'sanitaer' | 'garderobe' | 'kueche' | 'aufenthalt'
  | 'lager' | 'technik' | 'schule' | 'praxis' | 'wohnen' | 'aussen' | 'garage' | 'andere';
export type FloorCover = '' | 'teppich' | 'elastisch' | 'stein' | 'holz' | 'beton' | 'andere';
export type TaskFreq = 'woche' | 'monat' | 'quartal' | 'jahr' | 'bedarf';
/** Objektbuch: Objektname setzt die Datenbank; Angaben vor Ort für den Arbeitsplan */
export interface ObjBook extends Row {
  title: string; customer_id: string | null; site_id: string | null; object_name: string;
  contact: string; access: string; work_hours: string; waste: string; storage: string; notes: string; active: boolean;
  created_by: string | null; updated_at: string;
}
export interface ObjRoom extends Row { book_id: string; floor: string; name: string; kind: RoomKind; area: number | null; cover: FloorCover; notes: string; sort: number }
/** Leistung: für einen Raum (room_id), alle Räume einer Raumart (room_kind) oder das ganze Objekt (beides leer);
 *  times Mal pro Woche/Monat/Quartal/Jahr, alle «every» Perioden; days = Wochentage (1 = Montag); Zeit: minutes (bei einer Raumart je Raum) + Fläche ÷ perf */
export interface ObjTask extends Row {
  book_id: string; room_id: string | null; room_kind: RoomKind | null; title: string; freq: TaskFreq; times: number; every: number; days: number[];
  minutes: number; perf: number | null; notes: string; sort: number; updated_at: string;
}
/** Kalkulation (nur mit «bearbeiten» sichtbar): Stundensatz, Zuschlag in %, Material pro Monat */
export interface ObjCalc extends Row { book_id: string; rate: number; extra_pct: number; material: number; notes: string; updated_by: string | null; updated_at: string }

// ---------- Qualitätskontrolle (0043_qualitaet.sql) ----------
export type QcKind = 'reinigung' | 'abnahme' | 'allgemein';
/** in Ordnung, leichter Mangel, schwerer Mangel, nicht vorhanden */
export type QcRating = 'ok' | 'leicht' | 'schwer' | 'na';
/** Ein Punkt: Kriterium, Bewertung (null = offen), Bemerkung, Foto */
export interface QcRow { c: string; r: QcRating | null; n: string; p: string | null }
export interface QcArea { name: string; rows: QcRow[] }
export interface QcTemplate extends Row {
  name: string; kind: QcKind; areas: string[]; criteria: string[]; target: number; notes: string; active: boolean; created_by: string | null; updated_at: string;
}
export interface QcCheck extends Row {
  template_id: string | null; title: string; kind: QcKind; customer_id: string | null; site_id: string | null; object_name: string; checked_on: string;
  inspector_id: string | null; inspector_name: string; present: string; target: number; items: QcArea[]; status: 'offen' | 'abgeschlossen';
  /** Bewertung in Prozent (rechnet die Datenbank beim Abschliessen) */
  score: number | null; note: string; signer_name: string; sign_path: string | null; closed_at: string | null; closed_by: string | null;
  /** Nacharbeit als Auftrag in der Einsatzplanung */
  job_id: string | null; created_by: string | null; updated_at: string;
}

// ---------- Ferien und Abwesenheiten (0044_abwesenheiten.sql) ----------
export type AbsenceKind = 'ferien' | 'kompensation' | 'krank' | 'unfall' | 'militaer' | 'weiterbildung' | 'frei' | 'unbezahlt';
export type AbsenceStatus = 'offen' | 'bewilligt' | 'abgelehnt' | 'zurueckgezogen';
export interface Absence extends Row {
  profile_id: string; kind: AbsenceKind; date_from: string; date_to: string;
  /** Arbeitstage (in halben Tagen) */
  days: number; note: string; status: AbsenceStatus;
  /** Antwort beim Bewilligen, Begründung beim Ablehnen */
  reply: string; decided_by: string | null; decided_at: string | null;
  /** Ferienbuchung bei den Löhnen (bewilligte Ferien) */
  leave_id: string | null; created_by: string | null; updated_at: string;
}
/** absent_people: wer im Zeitraum abwesend ist; den Grund sieht nur, wer die Person plant (sonst «abwesend») */
export interface AbsentPerson { profile_id: string; date_from: string; date_to: string; kind: AbsenceKind | 'abwesend'; status: 'offen' | 'bewilligt' }

// ---------- Meldung nach dem Einsatz (0040_meldung.sql) ----------
/** Angaben für «Meldung an …» (job_notify_info): nur für erledigte Aufträge und wer sie abschliessen darf */
export interface JobNotifyInfo {
  company_id: string;
  job: { id: string; title: string; date: string; start_time: string; end_time: string; report: string; billing: 'rechnung' | 'ohne'; contact_name: string; contact_email: string; crew: string[] };
  customer: { id: string; name: string; email: string } | null;
  site: { name: string; street: string; zip: string; city: string } | null;
  central_email: string;
  /** Postfach der Firma eingerichtet (sonst nur Push an Mitarbeitende) */
  mail_ready: boolean;
  rapport: { path: string; name: string } | null;
  /** Rechnung zum Auftrag (Entwurf oder versendet) für das PDF */
  invoice: Invoice | null;
  /** bisher gesendete Meldungen (neueste zuerst) */
  sent: { at: string; recipients: string; subject: string; by: string }[];
}
