// Datensätze der Module. Spalten wie in supabase/migrations/0002_module.sql.
export type Table =
  | 'customers' | 'sites' | 'jobs' | 'plans' | 'plan_items' | 'plan_areas' | 'time_entries'
  | 'stock_items' | 'stock_moves' | 'vehicles' | 'machines' | 'documents'
  | 'channels' | 'channel_members' | 'messages' | 'invoices' | 'company_settings' | 'customer_documents' | 'service_logs'
  | 'shift_groups' | 'shift_group_members' | 'shift_types' | 'shifts' | 'planner_prefs';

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
  /** weitere Mitarbeitende neben der verantwortlichen Person (assignee_id) */
  team_ids: string[];
}
/** Alle Mitarbeitenden eines Auftrags: die verantwortliche Person zuerst, dann die weiteren */
export const crewOf = (j: Pick<Job, 'assignee_id' | 'team_ids'>): string[] =>
  [...(j.assignee_id ? [j.assignee_id] : []), ...(j.team_ids ?? []).filter((x) => x && x !== j.assignee_id)];
/** Ist diese Person am Auftrag eingeteilt? Leere ID = Auftrag ohne Mitarbeitende («Nicht zugeteilt») */
export const onJob = (j: Pick<Job, 'assignee_id' | 'team_ids'>, id: string) => (id ? crewOf(j).includes(id) : crewOf(j).length === 0);
export type CustomerDocKind = 'rapport' | 'vertrag' | 'offerte' | 'rechnung' | 'andere';
export interface CustomerDoc extends Row { customer_id: string; site_id: string | null; job_id: string | null; kind: CustomerDocKind; title: string; file_path: string; file_name: string; created_by: string | null }
export interface Plan extends Row { customer_id: string | null; site_id: string | null; name: string; kind: 'plan' | 'karte'; file_path: string; width: number; height: number }
export interface PlanItem extends Row { plan_id: string; article: string; code: string; x: number; y: number; lx: number; ly: number; note: string | null; status: 'ok' | 'befall' | 'defekt' | null; checked_at: string | null }
export interface PlanArea extends Row { plan_id: string; name: string; color: string; points: [number, number][]; note: string | null }
export interface TimeEntry extends Row { profile_id: string; date: string; start_time: string; end_time: string | null; break_min: number; job_id: string | null; note: string | null }
export interface StockItem extends Row { name: string; sku: string | null; unit: string; qty: number; min_qty: number; location: string | null; price: number | null; sale_price: number | null; notes: string | null }
export interface StockMove extends Row { item_id: string; qty: number; note: string | null; job_id: string | null; profile_id: string | null }
export interface Vehicle extends Row { plate: string; make: string | null; model: string | null; driver_id: string | null; mfk_date: string | null; service_date: string | null; km: number | null; insurance: string | null; notes: string | null; doc_path: string | null }
export interface Machine extends Row { name: string; kind: string | null; serial: string | null; location: string | null; assignee_id: string | null; service_date: string | null; interval_months: number | null; notes: string | null; doc_path: string | null }
export type ServiceKind = 'service' | 'mfk' | 'reparatur' | 'pruefung';
export interface ServiceLog extends Row { vehicle_id: string | null; machine_id: string | null; kind: ServiceKind; date: string; km: number | null; cost: number | null; note: string | null; created_by: string | null }
export type DocKind = 'betreibung' | 'strafregister' | 'fuehrerausweis' | 'vertrag' | 'andere';
export interface Doc extends Row { profile_id: string; kind: DocKind; file_path: string; file_name: string; valid_until: string | null; note: string | null }
export interface Channel extends Row { kind: 'firma' | 'gruppe' | 'direkt'; name: string | null; created_by: string | null }
export interface ChannelMember extends Row { channel_id: string; profile_id: string; last_read: string }
export interface Message extends Row { channel_id: string; sender_id: string; body: string }
export interface InvoiceLine { text: string; qty: number; unit: string; price: number }
export type InvoiceStatus = 'entwurf' | 'versendet' | 'angenommen' | 'abgelehnt' | 'bezahlt';
export interface Invoice extends Row { kind: 'offerte' | 'rechnung'; number: string; title: string | null; customer_id: string | null; job_id: string | null; date: string; due_date: string | null; status: InvoiceStatus; lines: InvoiceLine[]; vat_rate: number; notes: string | null; sent_at: string | null; paid_at: string | null }
// Personalplanung (supabase/migrations/0003_personalplanung.sql)
export interface ShiftBreak { start: string; minutes: number }
export interface ShiftGroup extends Row { name: string; color: string; leader_id: string | null }
export interface ShiftGroupMember extends Row { group_id: string; profile_id: string }
export interface ShiftType extends Row { name: string; code: string; start_time: string; end_time: string; color: string; breaks: ShiftBreak[] }
export interface Shift extends Row { profile_id: string; type_id: string | null; date: string; start_time: string; end_time: string; label: string | null; note: string | null; breaks: ShiftBreak[]; created_by: string | null }
/** Eigene Reihenfolge der Mitarbeitenden im Plan (0005_karte_takt.sql), pro Person */
export interface PlannerPrefs extends Row { profile_id: string; people_order: string[] }
export interface CompanySettings extends Row { iban: string | null; email: string | null; phone: string | null; vat_no: string | null; website: string | null; invoice_text: string | null; payment_days: number; weekly_hours: number; report_invoice: boolean; hourly_rate: number; travel_fee: number; vat_rate: number; logo_path?: string | null }

// Artikel im Monitoringplan
export const ARTICLES = [
  { key: 'kbk', label: 'Köderbox klein', prefix: 'KBK', color: '#2563EB', shape: 'square' },
  { key: 'kbm', label: 'Köderbox mittel', prefix: 'KBM', color: '#1d4ed8', shape: 'square' },
  { key: 'kbg', label: 'Köderbox gross', prefix: 'KBG', color: '#12294A', shape: 'square' },
  { key: 'tunnel', label: 'Tunnelfalle', prefix: 'TF', color: '#0e7490', shape: 'diamond' },
  { key: 'trexk', label: 'T-Rex klein', prefix: 'TRK', color: '#c2410c', shape: 'circle' },
  { key: 'trexg', label: 'T-Rex gross', prefix: 'TRG', color: '#9a3412', shape: 'circle' }
] as const;
export type ArticleKey = (typeof ARTICLES)[number]['key'];
export const articleOf = (k: string) => ARTICLES.find((a) => a.key === k) ?? ARTICLES[0];

// Alle Dokumente sind freiwillig. card: eigene Karte unter «Meine Dokumente» zum schnellen Hochladen
export const DOC_KINDS: { key: DocKind; label: string; card: boolean; validMonths?: number }[] = [
  { key: 'betreibung', label: 'Betreibungsregisterauszug', card: true, validMonths: 12 },
  { key: 'strafregister', label: 'Strafregisterauszug', card: true, validMonths: 12 },
  { key: 'fuehrerausweis', label: 'Führerausweis', card: true },
  { key: 'vertrag', label: 'Arbeitsvertrag', card: false },
  { key: 'andere', label: 'Anderes Dokument', card: false }
];
