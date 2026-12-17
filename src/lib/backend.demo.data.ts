// Demo-Modus: Daten der Module im Browser, mit denselben Regeln wie supabase/migrations/0002_module.sql.
import type { Backend, ModuleKey, Profile, PermMap } from './types';
import { QUAL_KINDS, flatLabel, validMail, validMailHost, type MailKind, type Query, type Row, type ShiftBreak, type Table } from './data';
import { checkShift, clash } from './shifts';
import { cachedGeocode, geocodeSwiss, placeKey, type GeoPoint } from './geo';
import { isPersonModule } from './modules';
import { totals } from '../modules/buchhaltung/invoice';
import { SOURCES } from '../anfrage/source';
import type { FormApi, PublicForm } from '../anfrage/widget';
import { formError, reportPlace, type QrApi, type QrForm } from '../modules/maengel/qr';
import { QR_CODE_RE, QR_URL_RE, normCode, qrTargetUrl } from './qrlink';
import { customerMail, internalMail, firstName, readTargets, MAX_MESSAGE, type NotifyInfo } from '../../supabase/functions/trick2-mail/notify';

interface Ctx {
  store: () => { data: Record<string, Row[]>; files: Record<string, string>; seq: number; defectNo?: Record<string, number>; guardNo?: Record<string, number>; keyNo?: Record<string, number>; meterNo?: Record<string, number>; qrRate?: { p: string; at: number }[] };
  me: () => (Profile & { perms: PermMap }) | null;
  company: (id: string) => { status: string; modules: ModuleKey[]; name: string };
  people: () => (Pick<Profile, 'id' | 'company_id' | 'active' | 'role' | 'payroll' | 'fleet_all' | 'price_free' | 'full_name'> & { email?: string; perms?: PermMap })[];
  done: () => Promise<void>;
  wait: () => Promise<void>;
  /** Eine Datei wird gelöscht (für die Sicherung der Demo) */
  fileGone?: (path: string, url: string) => void;
}
type DataApi = Pick<Backend, 'list' | 'insert' | 'update' | 'remove' | 'rpc' | 'upload' | 'fileUrl' | 'removeFile' | 'geocode' | 'sendMail' | 'notifyJob' | 'testMail' | 'setMailPassword' | 'mailPasswordSet' | 'publicLeadApi' | 'publicDefectApi' | 'qrLanding'>;

// Beispieladressen der Demo, einmal über die amtliche Adresssuche (geo.admin.ch) gesucht.
// Andere Adressen sucht die Demo direkt dort (falls erreichbar).
const g = (lat: number, lng: number, approx = false): GeoPoint => ({ lat, lng, approx });
export const DEMO_GEO: Record<string, GeoPoint> = {
  'tössfeldstrasse 30|8406|winterthur': g(47.49178, 8.71379),
  'marktgasse 12|8400|winterthur': g(47.49987, 8.73026),
  'seestrasse 88|8002|zürich': g(47.36587, 8.53187, true),
  'seestrasse 90|8002|zürich': g(47.35935, 8.53194),
  'lindenstrasse 5|8500|frauenfeld': g(47.55787, 8.89491, true),
  'hauptstrasse 3|8472|seuzach': g(47.53481, 8.72435, true),
  'schulweg 1|8409|winterthur': g(47.50569, 8.78084),
  'industriestrasse 40|8404|winterthur': g(47.49696, 8.75961),
  'bachweg 3|8500|frauenfeld': g(47.55561, 8.8977),
  'schaffhauserstrasse 120|8400|winterthur': g(47.48786, 8.71759),
  'wiesenstrasse 14|8406|winterthur': g(47.49431, 8.70646),
  'steinberggasse 9|8400|winterthur': g(47.49827, 8.72994),
  'rosenweg 7|8405|winterthur': g(47.48161, 8.77339),
  'bahnhofplatz 2|8400|winterthur': g(47.49899, 8.72424)
};

const DEFAULTS: Partial<Record<Table, Record<string, unknown>>> = {
  customers: { kind: 'firma', contact: null, street: null, zip: null, city: null, email: null, phone: null, notes: null },
  sites: { street: null, zip: null, city: null, contact_name: null, contact_phone: null, contact_email: null, notes: null, lat: null, lng: null, geo_approx: false },
  jobs: { customer_id: null, site_id: null, contact_name: null, contact_email: null, contact_phone: null, assignee_id: null, team_ids: [], start_time: '08:00', end_time: '09:00', status: 'geplant', notes: null, report: null, billing: 'rechnung', bill_mode: null, done_at: null, contract_id: null, machine_id: null },
  plans: { customer_id: null, site_id: null, kind: 'plan' },
  plan_items: { lx: 40, ly: -40, note: null, status: null, checked_at: null, vehicle_id: null, machine_id: null, ref_name: null, qr_code: null },
  plan_areas: { color: '#2563EB', note: null, assignee_id: null },
  time_entries: { end_time: null, break_min: 0, job_id: null, note: null },
  stock_items: { sku: null, unit: 'Stk.', qty: 0, min_qty: 0, location: null, price: null, sale_price: null, notes: null },
  stock_moves: { note: null, job_id: null },
  vehicles: { make: null, model: null, driver_id: null, shared_with: [], mfk_date: null, service_date: null, km: null, insurance: null, notes: null, doc_path: null },
  machines: { kind: null, serial: null, location: null, assignee_id: null, shared_with: [], service_date: null, interval_months: null, notes: null, doc_path: null, customer_id: null, site_id: null, maker: null, model: null, built_year: null, warranty_until: null },
  service_logs: { vehicle_id: null, machine_id: null, km: null, cost: null, note: null, job_id: null },
  documents: { valid_until: null, note: null, plan_id: null },
  invoices: { title: null, customer_id: null, job_id: null, due_date: null, status: 'entwurf', lines: [], vat_rate: 8.1, notes: null, sent_at: null, paid_at: null, seller_id: null, layout: null, contract_id: null, contract_period: null, dunning_level: 0, dunning_due: null },
  company_settings: { iban: null, email: null, phone: null, vat_no: null, website: null, qr_url: null, invoice_text: null, payment_days: 30, weekly_hours: 42, report_invoice: true, hour_cost: null, dun_days: 5, dun_terms: 10, dun_fee1: 0, dun_fee2: 20, dun_fee3: 30, hourly_rate: 120, travel_fee: 0, vat_rate: 8.1, bill_mode: 'pauschal', mail_mode: 'programm', mail_from: null, mail_name: null, smtp_host: null, smtp_port: 465, smtp_user: null, mail_bcc: true, central_email: null, treuhand: {},
    km_rate: 0.7, exp_receipt_min: 0, exp_limits: {}, exp_flats: [] },
  customer_documents: { site_id: null, job_id: null, kind: 'andere' },
  shift_groups: { color: '#2563EB', leader_id: null },
  shift_group_members: {},
  shift_types: { color: '#2563EB', breaks: [] },
  shifts: { type_id: null, label: null, note: null, breaks: [] },
  planner_prefs: { people_order: [] },
  plan_articles: { color: '#2563EB', shape: 'square', sort: 100, active: true },
  plan_item_photos: { note: null },
  pay_settings: { pay_type: 'monat', monthly_salary: 0, hourly_rate: 0, workload: 100, holiday_pct: 0, thirteenth: 'nein', vacation_days: 25, commission: false, comm_threshold: 0, comm_rate: 0, comm_basis: 'zahlung', comm_interval: 1, comm_gross: false, bvg_amount: 0, qst_pct: 0, ahv_no: null, iban: null, note: null, entry_date: null },
  pay_company: { ahv_pct: 5.3, alv_pct: 1.1, alv_max: 148200, nbu_pct: 0, ktg_pct: 0, slip_text: null },
  leave_entries: { date_to: null, note: null },
  payslips: { status: 'entwurf', lines: [], info: {}, gross: 0, deductions: 0, net: 0, released_at: null },
  vehicle_receipts: { vehicle_id: null, plate: '', kind: 'tankkarte', amount: null, note: null, file_name: null },
  flat_rates: { label: null, price: null, sort: 0 },
  leads: { status: 'neu', sort: 0, problem: '', description: null, org: null, phone: null, email: null, street: null, zip: null, city: null, wish: null, source: 'telefon', source_detail: null,
    value: null, customer_id: null, invoice_id: null, job_id: null, follow_up: null, note: null, photos: [], lost_reason: null, won_at: null },
  lead_forms: { enabled: true, title: 'Wobei dürfen wir helfen?', intro: null, problems: [], notify_office: true, notify_email: null, confirm_customer: true, privacy_url: null },
  ad_costs: {},
  contracts: { site_id: null, status: 'aktiv', end_date: null, renew_months: 12, notice_months: 3, cancel_date: null, visit_every: 6, visit_unit: 'woche', next_visit: null,
    visit_time: '08:00', visit_minutes: 60, assignee_id: null, bill_every: 'jahr', price: 0, bill_text: null, next_bill: null, notes: null },
  expenses: { category: 'andere', supplier: null, text: null, vat_rate: 8.1, file_path: null, file_name: null },
  dunnings: { fee: 0, sent: 'pdf', created_by: null },
  payments: { invoice_id: null, currency: 'CHF', reference: null, debtor: null, message: null, source: 'hand', bank_key: null, created_by: null },
  expense_claims: { text: null, vat_rate: 0, km: null, km_rate: null, job_id: null, customer_id: null, file_path: null, file_name: null, status: 'offen', reason: null,
    decided_by: null, decided_at: null, payout: null, payslip_id: null, paid_at: null },
  doc_templates: { title: null, lines: [], vat_rate: null, due_days: null, notes: null, layout: null, created_by: null },
  biocides: { approval_no: null, active_substance: null, product_type: null, unit: 'g', stock_item_id: null, sds_path: null, sds_name: null, sds_date: null, notes: null, active: true },
  biocide_uses: { biocide_id: null, approval_no: null, active_substance: null, job_id: null, customer_id: null, site_id: null, place: null, location: null, pest: null, method: null,
    profile_id: null, applicator: null, note: null, stock_move_id: null, created_by: null },
  qualifications: { kind: 'fachbewilligung', number: null, issued_on: null, valid_until: null, file_path: null, file_name: null, note: null },
  checkpoints: { customer_id: null, place: '', task: '', active: true, created_by: null },
  patrol_routes: { customer_id: null, notes: '', points: [], in_order: false, minutes: null, active: true, created_by: null },
  defects: { no: 0, description: '', category: '', priority: 'normal', status: 'neu', customer_id: null, place: '', lat: null, lng: null, assignee_id: null, due_on: null,
    source: 'intern', patrol_scan_id: null, job_id: null, done_note: '', done_at: null, done_by: null, created_by: null, point_id: null, reporter_name: '', reporter_contact: '' },
  defect_photos: { phase: 'meldung', created_by: null },
  defect_points: { customer_id: null, site_id: null, place: '', lat: null, lng: null, category: '', active: true, created_by: null },
  defect_settings: { categories: ['Gebäude', 'Haustechnik', 'Elektro / Beleuchtung', 'Sanitär / Wasser', 'Strasse / Weg', 'Grünanlage', 'Abfall / Littering', 'Spielplatz',
    'Vandalismus / Graffiti', 'Sicherheit', 'Winterdienst', 'Sonstiges'] },
  guard_entries: { no: 0, kind: 'vorkommnis', category: '', priority: 'normal', body: '', customer_id: null, site_id: null, object_name: '', occurred_at: null, services: [],
    lat: null, lng: null, customer_visible: true, created_by: null, person_name: '', voided_at: null, voided_by: null, void_reason: '' },
  guard_entry_photos: { created_by: null },
  guard_orders: { site_id: null, body: '', file_path: null, file_name: null, version: 1, created_by: null, updated_by: null },
  key_items: { no: 0, kind: 'schluessel', qty: 1, customer_id: null, site_id: null, object_name: '', storage: '', notes: '', photo_path: null, status: 'da',
    holder_id: null, holder_name: '', out_at: null, due_at: null, checked_at: null, created_by: null },
  meters: { no: 0, kind: 'strom', mode: 'zaehler', unit: 'kWh', factor: 1, meter_no: '', customer_id: null, site_id: null, object_name: '', location: '', cycle: 'monat',
    capacity: null, calib_until: null, notes: '', active: true, last_value: null, last_at: null, created_by: null },
  meter_readings: { kind: 'ablesung', old_value: null, new_meter_no: '', photo_path: null, note: '', profile_id: null, person_name: '', updated_at: null },
  obj_books: { title: 'Unterhaltsreinigung', customer_id: null, site_id: null, object_name: '', contact: '', access: '', work_hours: '', waste: '', storage: '', notes: '', active: true, created_by: null },
  obj_rooms: { floor: '', kind: 'buero', area: null, cover: '', notes: '', sort: 0 },
  obj_tasks: { room_id: null, room_kind: null, freq: 'woche', times: 1, every: 1, days: [], minutes: 0, perf: null, notes: '', sort: 0 },
  obj_calc: { rate: 0, extra_pct: 0, material: 0, notes: '', updated_by: null },
  qc_templates: { kind: 'reinigung', areas: [], criteria: [], target: 85, notes: '', active: true, created_by: null },
  qc_checks: { template_id: null, kind: 'reinigung', customer_id: null, site_id: null, object_name: '', checked_on: null, inspector_id: null, inspector_name: '', present: '',
    target: 85, items: [], status: 'offen', score: null, note: '', signer_name: '', sign_path: null, closed_at: null, closed_by: null, job_id: null, created_by: null },
  absences: { kind: 'ferien', note: '', status: 'offen', reply: '', decided_by: null, decided_at: null, leave_id: null, created_by: null }
};
const SETTINGS_DEFAULT = DEFAULTS.company_settings!;
// Was beim Löschen mitgelöscht (cascade) oder geleert (set null) wird
const CASCADE: Partial<Record<Table, [Table, string, 'del' | 'null'][]>> = {
  customers: [['sites', 'customer_id', 'del'], ['jobs', 'customer_id', 'null'], ['plans', 'customer_id', 'null'], ['invoices', 'customer_id', 'null'], ['customer_documents', 'customer_id', 'del'], ['leads', 'customer_id', 'null'], ['contracts', 'customer_id', 'del'], ['expense_claims', 'customer_id', 'null'], ['biocide_uses', 'customer_id', 'null'],
    ['checkpoints', 'customer_id', 'null'], ['patrol_routes', 'customer_id', 'null'], ['patrol_runs', 'customer_id', 'null'], ['defects', 'customer_id', 'null'],
    ['guard_entries', 'customer_id', 'null'], ['guard_orders', 'customer_id', 'del'], ['key_items', 'customer_id', 'null'], ['meters', 'customer_id', 'null'], ['obj_books', 'customer_id', 'null'], ['qc_checks', 'customer_id', 'null'], ['machines', 'customer_id', 'null'], ['defect_points', 'customer_id', 'null']],
  sites: [['jobs', 'site_id', 'null'], ['plans', 'site_id', 'null'], ['customer_documents', 'site_id', 'null'], ['contracts', 'site_id', 'null'], ['biocide_uses', 'site_id', 'null'],
    ['guard_entries', 'site_id', 'null'], ['guard_orders', 'site_id', 'del'], ['key_items', 'site_id', 'null'], ['meters', 'site_id', 'null'], ['obj_books', 'site_id', 'null'], ['qc_checks', 'site_id', 'null'], ['machines', 'site_id', 'null'], ['defect_points', 'site_id', 'null']],
  jobs: [['time_entries', 'job_id', 'null'], ['stock_moves', 'job_id', 'null'], ['invoices', 'job_id', 'null'], ['customer_documents', 'job_id', 'null'], ['leads', 'job_id', 'null'], ['expense_claims', 'job_id', 'null'], ['biocide_uses', 'job_id', 'null'], ['defects', 'job_id', 'null'], ['qc_checks', 'job_id', 'null'], ['service_logs', 'job_id', 'null']],
  plans: [['plan_items', 'plan_id', 'del'], ['plan_areas', 'plan_id', 'del'], ['documents', 'plan_id', 'del']],
  plan_items: [['plan_item_photos', 'item_id', 'del']],
  stock_items: [['stock_moves', 'item_id', 'del'], ['stock_aliases', 'item_id', 'del'], ['biocides', 'stock_item_id', 'null']],
  stock_moves: [['biocide_uses', 'stock_move_id', 'null']],
  biocides: [['biocide_uses', 'biocide_id', 'null']],
  vehicles: [['service_logs', 'vehicle_id', 'del'], ['vehicle_receipts', 'vehicle_id', 'null'], ['plan_items', 'vehicle_id', 'null']],
  machines: [['service_logs', 'machine_id', 'del'], ['plan_items', 'machine_id', 'null'], ['jobs', 'machine_id', 'null']],
  channels: [['channel_members', 'channel_id', 'del'], ['messages', 'channel_id', 'del']],
  shift_groups: [['shift_group_members', 'group_id', 'del']],
  shift_types: [['shifts', 'type_id', 'null']],
  invoices: [['mail_log', 'invoice_id', 'null'], ['leads', 'invoice_id', 'null'], ['dunnings', 'invoice_id', 'del'], ['payments', 'invoice_id', 'null']],
  contracts: [['jobs', 'contract_id', 'null'], ['invoices', 'contract_id', 'null']],
  // Kontrollrundgänge (wie die Fremdschlüssel in 0036_rundgaenge.sql); aus den Rundgängen entfernt remove()
  checkpoints: [['checkpoint_codes', 'checkpoint_id', 'del'], ['patrol_scans', 'checkpoint_id', 'null']],
  patrol_routes: [['patrol_runs', 'route_id', 'null']],
  patrol_runs: [['patrol_scans', 'run_id', 'del']],
  patrol_scans: [['defects', 'patrol_scan_id', 'null']],
  defect_points: [['defects', 'point_id', 'null']],
  // Mängelmeldungen (wie die Fremdschlüssel in 0037_maengel.sql)
  defects: [['defect_photos', 'defect_id', 'del'], ['defect_events', 'defect_id', 'del']],
  // Wachbuch (wie die Fremdschlüssel in 0038_wachbuch.sql); Einträge selbst löscht niemand
  guard_entries: [['guard_entry_photos', 'entry_id', 'del'], ['guard_entry_notes', 'entry_id', 'del']],
  guard_orders: [['guard_order_acks', 'order_id', 'del']],
  // Schlüssel (wie die Fremdschlüssel in 0039_schluessel.sql): mit dem Schlüssel geht sein Verlauf
  key_items: [['key_moves', 'key_id', 'del']],
  // Zählerstände (wie die Fremdschlüssel in 0041_zaehler.sql): mit der Messstelle gehen ihre Ablesungen
  meters: [['meter_readings', 'meter_id', 'del']],
  // Objektbuch (wie die Fremdschlüssel in 0042_objektbuch.sql): mit dem Objektbuch gehen Räume, Leistungen und Kalkulation, mit dem Raum seine Leistungen
  obj_books: [['obj_rooms', 'book_id', 'del'], ['obj_tasks', 'book_id', 'del'], ['obj_calc', 'book_id', 'del']],
  obj_rooms: [['obj_tasks', 'room_id', 'del']],
  // Qualitätskontrolle (wie die Fremdschlüssel in 0043_qualitaet.sql): ohne Vorlage bleibt die Kontrolle erhalten
  qc_templates: [['qc_checks', 'template_id', 'null']],
  // Abwesenheiten (wie die Fremdschlüssel in 0044_abwesenheiten.sql): löscht die Lohnverwaltung die Ferienbuchung, bleibt die Abwesenheit
  leave_entries: [['absences', 'leave_id', 'null']]
};

export function demoData(ctx: Ctx): DataApi {
  const fail = (m: string): never => { throw new Error(m); };
  const S = () => ctx.store();
  const rowsOf = (t: Table) => (S().data[t] ??= []);
  const uid = () => ctx.me()?.id ?? '';
  const myCo = () => {
    const m = ctx.me();
    if (!m || !m.active || !m.company_id) return null;
    return ctx.company(m.company_id).status === 'gesperrt' ? null : m.company_id;
  };
  const isAdmin = () => !!myCo() && ctx.me()!.role === 'admin';
  const has = (k: ModuleKey, edit = false) => {
    const m = ctx.me(), c = myCo();
    if (!m || !c || !ctx.company(c).modules.includes(k)) return false;
    if (m.role === 'admin') return true;
    const p = m.perms[k];
    return !!p && (!edit || p.edit);
  };
  // Personalplanung (wie die Hilfsfunktionen in 0003_personalplanung.sql)
  const activeHere = (pid: unknown) => ctx.people().some((p) => p.id === pid && p.company_id === myCo() && p.active && p.role !== 'superadmin');
  const leadsGroup = (g: unknown) => rowsOf('shift_groups').some((x) => x.id === g && x.leader_id === uid() && x.company_id === myCo());
  const leadsPerson = (pid: unknown) => rowsOf('shift_group_members').some((m) => m.profile_id === pid && leadsGroup(m.group_id));
  const inGroup = (g: unknown) => rowsOf('shift_group_members').some((m) => m.group_id === g && m.profile_id === uid());
  const groupHere = (g: unknown) => rowsOf('shift_groups').some((x) => x.id === g && x.company_id === myCo());
  const member = (ch: unknown) => rowsOf('channel_members').some((x) => x.channel_id === ch && x.profile_id === uid());
  const chKind = (ch: unknown) => rowsOf('channels').find((x) => x.id === ch)?.kind;
  /** verantwortlich oder als weitere Person am Auftrag eingeteilt */
  const onCrew = (x: Row) => x.assignee_id === uid() || (Array.isArray(x.team_ids) && x.team_ids.includes(uid()));
  // Löhne (wie can_payroll und person_in in 0008_loehne_lager.sql)
  const canPayroll = () => has('buchhaltung') && (isAdmin() || !!ctx.me()?.payroll);
  const personIn = (c: unknown, pid: unknown) => ctx.people().some((p) => p.id === pid && p.company_id === c && p.role !== 'superadmin');
  // Rechte pro Person (wie has_module_del, can_person, scope_all, asset_visible und job_visible in 0018_rechte_personen.sql)
  const hasDel = (k: ModuleKey) => has(k) && (isAdmin() || !!ctx.me()!.perms[k]?.del);
  const canPerson = (k: ModuleKey, pid: unknown, need: 'sehen' | 'bearbeiten' | 'loeschen' = 'sehen') => {
    if (!pid || !has(k) || !ctx.people().some((p) => p.id === pid && p.company_id === myCo() && p.role !== 'superadmin')) return false;
    if (isAdmin()) return true;
    const p = ctx.me()!.perms[k]!;
    if ((need === 'bearbeiten' && !p.edit) || (need === 'loeschen' && !p.del)) return false;
    return p.scope === 'alle' || pid === uid() || (p.scope === 'personen' && p.people.includes(String(pid)));
  };
  // Wer plant (und bewilligt) die Abwesenheiten einer Person? (wie can_plan_person in 0044_abwesenheiten.sql)
  const canPlanPerson = (pid: unknown) => !!pid && ctx.people().some((p) => p.id === pid && p.company_id === myCo() && p.role !== 'superadmin')
    && (isAdmin() || (pid !== uid() && has('personalplanung', true) && (leadsPerson(pid) || canPerson('personalplanung', pid, 'bearbeiten'))));
  const scopeAll = (k: ModuleKey) => has(k) && (isAdmin() || !isPersonModule(k) || ctx.me()!.perms[k]?.scope === 'alle');
  const ids = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  const assetVisible = (k: 'fahrzeuge' | 'maschinen', x: Row) =>
    scopeAll(k) || canPerson(k, k === 'fahrzeuge' ? x.driver_id : x.assignee_id) || ids(x.shared_with).some((q) => canPerson(k, q));
  const jobVisible = (x: Row) => has('einsatzplanung') && (scopeAll('einsatzplanung') || canPerson('einsatzplanung', x.assignee_id)
    || ids(x.team_ids).some((q) => canPerson('einsatzplanung', q)) || (!x.assignee_id && has('einsatzplanung', true)));
  const vehicleSeen = (vid: unknown) => rowsOf('vehicles').some((v) => v.id === vid && v.company_id === myCo() && assetVisible('fahrzeuge', v));
  const machineSeen = (mid: unknown) => rowsOf('machines').some((v) => v.id === mid && v.company_id === myCo() && assetVisible('maschinen', v));
  // Preise selbst eintragen (wie can_price_free in 0010_pauschalen.sql)
  const canPriceFree = () => has('einsatzplanung') && (isAdmin() || !!ctx.me()?.price_free);

  type Op = 'r' | 'i' | 'u' | 'd';
  // Dateien: zu welchen Datensätzen sie gehören (wie file_visible und file_in_use in 0026_dateien_sperre.sql, ergänzt in 0027_biozid.sql)
  const FILE_REFS: [Table, (x: Row, p: string) => boolean][] = [
    ['customer_documents', (x, p) => x.file_path === p], ['plans', (x, p) => x.file_path === p], ['plan_item_photos', (x, p) => x.file_path === p],
    ['vehicles', (x, p) => x.doc_path === p], ['machines', (x, p) => x.doc_path === p], ['company_settings', (x, p) => x.logo_path === p],
    ['documents', (x, p) => x.file_path === p], ['leads', (x, p) => ids(x.photos).includes(p)], ['invoices', (x, p) => !!x.layout && JSON.stringify(x.layout).includes(p)],
    ['vehicle_receipts', (x, p) => x.file_path === p], ['expenses', (x, p) => x.file_path === p], ['expense_claims', (x, p) => x.file_path === p],
    ['biocides', (x, p) => x.sds_path === p], ['qualifications', (x, p) => x.file_path === p],
    ['doc_templates', (x, p) => !!x.layout && JSON.stringify(x.layout).includes(p)], ['patrol_scans', (x, p) => x.photo_path === p],
    ['defect_photos', (x, p) => x.path === p], ['guard_entry_photos', (x, p) => x.path === p], ['guard_orders', (x, p) => x.file_path === p],
    ['key_items', (x, p) => x.photo_path === p], ['key_moves', (x, p) => x.sign_path === p], ['meter_readings', (x, p) => x.photo_path === p],
    ['qc_checks', (x, p) => x.sign_path === p || JSON.stringify(x.items ?? []).includes(p)]
  ];
  const fileVisible = (p: string) => FILE_REFS.some(([t, ref]) => rowsOf(t).some((x) => ref(x, p) && allowed(t, 'r', x)));
  const fileInUse = (p: string) => FILE_REFS.some(([t, ref]) => rowsOf(t).some((x) => x.company_id === myCo() && ref(x, p)));
  /** in dieser Sitzung selbst hochgeladen (in der Datenbank: eigene Datei, jünger als ein Tag) */
  const freshFiles = new Set<string>();
  function allowed(t: Table, op: Op, x: Row): boolean {
    if (!myCo() || x.company_id !== myCo()) return false;
    const w = op !== 'r';
    switch (t) {
      case 'customers': case 'sites':
        if (op === 'r') return has('kunden') || has('einsatzplanung') || has('monitoring') || has('buchhaltung') || has('anfragen') || has('vertraege') || has('biozid') || has('rundgaenge') || has('maengel') || has('wachbuch') || has('schluessel') || has('zaehler') || has('objektbuch') || has('qualitaet') || has('maschinen');
        if (op === 'i') return has('kunden', true) || has('einsatzplanung', true) || (t === 'customers' && has('buchhaltung', true)) || has('anfragen', true);
        if (op === 'u' && t === 'sites') return has('kunden', true) || has('einsatzplanung', true);
        return op === 'd' ? hasDel('kunden') : has('kunden', true);
      case 'jobs':
        if (op === 'r') return has('buchhaltung') || jobVisible(x);
        if (op === 'u') return (has('einsatzplanung', true) && jobVisible(x)) || (onCrew(x) && has('einsatzplanung'));
        if (op === 'i') return has('einsatzplanung', true) && jobVisible(x);
        return hasDel('einsatzplanung') && jobVisible(x);
      case 'plans': return op === 'd' ? hasDel('monitoring') : has('monitoring', w);
      case 'plan_items': case 'plan_areas': case 'plan_item_photos': return has('monitoring', w);
      case 'plan_articles': return op === 'r' ? has('monitoring') || has('einsatzplanung') : has('monitoring', true);
      // Zeiten und Dokumente: eigene wie bisher, andere nach Auswahl (wie time_* und docs_* in 0018)
      case 'time_entries': case 'documents': {
        const k: ModuleKey = t === 'time_entries' ? 'zeiterfassung' : 'mitarbeiterbereich';
        return (x.profile_id === uid() && has(k)) || canPerson(k, x.profile_id, op === 'r' ? 'sehen' : op === 'd' ? 'loeschen' : 'bearbeiten')
          || (op === 'r' && t === 'time_entries' && canPayroll());
      }
      case 'stock_items': return op === 'd' ? hasDel('lager') : has('lager', w);
      case 'stock_moves':
        if (op === 'r') return has('lager');
        if (op === 'i') return has('lager') && x.profile_id === uid();
        return op === 'd' && hasDel('lager');
      // Fahrzeuge und Maschinen: nur zugeteilte (Fahrer/in, verantwortlich, «freigegeben für») oder mit «alle»
      case 'vehicles': case 'machines': {
        const k = t === 'vehicles' ? 'fahrzeuge' : 'maschinen';
        if (op === 'r') return has(k) && assetVisible(k, x);
        if (op === 'i') return has(k, true);
        return (op === 'd' ? hasDel(k) : has(k, true)) && assetVisible(k, x);
      }
      case 'service_logs':
        if (x.vehicle_id) return has('fahrzeuge', w) && vehicleSeen(x.vehicle_id);
        return !!x.machine_id && has('maschinen', w) && machineSeen(x.machine_id);
      case 'channels':
        if (op === 'r') return has('nachrichten') && (member(x.id) || (x.kind !== 'direkt' && isAdmin()));
        return has('nachrichten') && x.kind !== 'direkt' && isAdmin();
      case 'channel_members':
        if (op === 'r') return has('nachrichten') && (member(x.channel_id) || isAdmin());
        if (op === 'u') return has('nachrichten') && x.profile_id === uid();
        return has('nachrichten') && chKind(x.channel_id) !== 'direkt' && isAdmin();
      case 'messages':
        if (op === 'r') return has('nachrichten') && member(x.channel_id);
        if (op === 'i') return has('nachrichten') && member(x.channel_id) && x.sender_id === uid();
        return op === 'd' && has('nachrichten') && x.sender_id === uid();
      case 'invoices': return op === 'd' ? hasDel('buchhaltung') : has('buchhaltung', w);
      // Vorlagen (0028_vorlagen.sql): eigene löscht, wer bearbeiten darf; fremde nur mit «löschen»
      case 'doc_templates': return op === 'd' ? hasDel('buchhaltung') || (has('buchhaltung', true) && x.created_by === uid()) : has('buchhaltung', w);
      case 'company_settings': return op === 'r' || isAdmin();
      case 'customer_documents':
        if (op === 'r') return has('kunden') || has('einsatzplanung', true) || has('buchhaltung');
        return op === 'i' ? has('kunden', true) : op === 'd' && hasDel('kunden');
      case 'shift_groups':
        if (op === 'r') return has('personalplanung') && (isAdmin() || x.leader_id === uid() || inGroup(x.id));
        if (!has('personalplanung', true) || !(isAdmin() || x.leader_id === uid())) return false;
        return op === 'd' || x.leader_id == null || activeHere(x.leader_id);
      case 'shift_group_members':
        if (op === 'r') return has('personalplanung') && (x.profile_id === uid() || isAdmin() || leadsGroup(x.group_id));
        if (op === 'u' || !has('personalplanung', true) || !(isAdmin() || leadsGroup(x.group_id))) return false;
        return op === 'd' || (groupHere(x.group_id) && activeHere(x.profile_id));
      case 'shift_types': return has('personalplanung', w);
      // Schichten: eigene sehen; Teamleitung über Gruppen; dazu die ausgewählten Personen (sich selbst nur über die eigene Gruppe)
      case 'shifts': {
        if (op === 'r') return has('personalplanung') && (x.profile_id === uid() || isAdmin() || (has('personalplanung', true) && leadsPerson(x.profile_id)) || canPerson('personalplanung', x.profile_id));
        const need = op === 'd' ? 'loeschen' : 'bearbeiten';
        if (!(op === 'd' ? hasDel('personalplanung') : has('personalplanung', true))) return false;
        if (!(isAdmin() || leadsPerson(x.profile_id) || (x.profile_id !== uid() && canPerson('personalplanung', x.profile_id, need)))) return false;
        return op === 'd' || (activeHere(x.profile_id) && (!x.type_id || rowsOf('shift_types').some((t) => t.id === x.type_id && t.company_id === myCo())));
      }
      case 'planner_prefs': return has('einsatzplanung') && x.profile_id === uid() && Array.isArray(x.people_order);
      case 'pay_settings': case 'leave_entries': return canPayroll() || (op === 'r' && x.profile_id === uid() && has('mitarbeiterbereich'));
      case 'pay_company': return canPayroll();
      case 'payslips': return canPayroll() || (op === 'r' && x.profile_id === uid() && x.status === 'freigegeben' && has('mitarbeiterbereich'));
      case 'stock_aliases': return has('lager', w);
      case 'vehicle_receipts':
        if (op === 'r') return has('fahrzeuge') && (x.profile_id === uid() || canPerson('fahrzeuge', x.profile_id));
        if (op === 'i') return has('fahrzeuge') && x.profile_id === uid() && (!x.vehicle_id || vehicleSeen(x.vehicle_id));
        return has('fahrzeuge') && (x.profile_id === uid() || canPerson('fahrzeuge', x.profile_id, op === 'd' ? 'loeschen' : 'bearbeiten'))
          && (op === 'd' || !x.vehicle_id || vehicleSeen(x.vehicle_id));
      case 'flat_rates': return (has('einsatzplanung') || has('buchhaltung')) && (op === 'r' || isAdmin());
      // Versandprotokoll: lesen mit Buchhaltung, schreiben nur der Versand selbst (wie mail_log in 0011_mailversand.sql)
      case 'mail_log': return op === 'r' && has('buchhaltung');
      // Push-Mitteilungen: nur die eigenen lesen, schreiben nur die Datenbank selbst (wie push_outbox in 0031_push.sql)
      case 'push_outbox': return op === 'r' && x.profile_id === uid();
      // Anfragen (wie die Policies in 0013_anfragen.sql)
      case 'leads': return op === 'd' ? hasDel('anfragen') : has('anfragen', w);
      case 'lead_forms': case 'ad_costs': return has('anfragen', w);
      // Serviceverträge (wie die Policies in 0014_vertraege.sql)
      case 'contracts': return op === 'd' ? hasDel('vertraege') : has('vertraege', w);
      // Cockpit: Ausgaben sehen mit dem Modul, erfassen mit «bearbeiten» (wie die Policies in 0015_cockpit.sql)
      case 'expenses': return op === 'd' ? hasDel('cockpit') : has('cockpit', w);
      // Mahnwesen und Zahlungen: wie die Buchhaltung (wie die Policies in 0016_mahnwesen.sql)
      case 'dunnings': case 'payments': return has('buchhaltung', w);
      // Spesen: eigene erfassen und sehen; mit «bearbeiten» alle freigeben; die Lohnverwaltung liest mit (wie die Policies in 0017_spesen.sql)
      // seit 0018: sehen, freigeben und löschen nach Auswahl der Personen
      case 'expense_claims':
        if (op === 'r') return (has('spesen') && (x.profile_id === uid() || canPerson('spesen', x.profile_id))) || canPayroll();
        if (op === 'i') return has('spesen') && x.profile_id === uid();
        if (op === 'u') return has('spesen') && (x.profile_id === uid() || canPerson('spesen', x.profile_id, 'bearbeiten'));
        return has('spesen') && ((x.profile_id === uid() && ['offen', 'abgelehnt'].includes(String(x.status)))
          || (!x.payslip_id && (isAdmin() || canPerson('spesen', x.profile_id, 'loeschen'))));
      // Biozid-Nachweis (wie die Policies in 0027_biozid.sql): Mittel und Einsätze für die ganze Firma; eigene Einsätze erfassen
      // und am ersten Tag löschen; Bewilligungen: eigene, mit «bearbeiten» die aller
      case 'biocides': return op === 'd' ? hasDel('biozid') : has('biozid', w);
      case 'biocide_uses':
        if (op === 'r') return has('biozid');
        if (op === 'i') return has('biozid') && (x.profile_id === uid() || has('biozid', true));
        if (op === 'u') return has('biozid', true);
        return hasDel('biozid') || (has('biozid') && x.created_by === uid() && Date.now() - Date.parse(String(x.created_at)) < 864e5);
      case 'qualifications':
        if (op === 'd') return has('biozid') && (x.profile_id === uid() || hasDel('biozid'));
        return has('biozid') && (x.profile_id === uid() || has('biozid', true));
      // Kontrollrundgänge (wie die Policies in 0036_rundgaenge.sql): Kontrollpunkte und Rundgänge mit «bearbeiten», Codes nur lesen
      // mit «bearbeiten», Durchführungen und Scans entstehen nur über die Funktionen (rpc); Protokolle sehen pro Person
      case 'checkpoints': case 'patrol_routes': return op === 'd' ? hasDel('rundgaenge') : has('rundgaenge', w);
      case 'checkpoint_codes': return op === 'r' && has('rundgaenge', true);
      case 'patrol_runs':
        if (op === 'r') return canPerson('rundgaenge', x.profile_id) || (!x.profile_id && scopeAll('rundgaenge'));
        if (op === 'd') return x.status !== 'laeuft' && (canPerson('rundgaenge', x.profile_id, 'loeschen') || (!x.profile_id && hasDel('rundgaenge') && scopeAll('rundgaenge')));
        return false;
      case 'patrol_scans': return op === 'r' && rowsOf('patrol_runs').some((r) => r.id === x.run_id && allowed('patrol_runs', 'r', r));
      // Mängelmeldungen (wie die Policies in 0037_maengel.sql): melden mit Zugriff, ändern mit «bearbeiten», Verlauf nur lesen
      case 'defects':
        if (op === 'r' || op === 'i') return has('maengel');
        return op === 'd' ? hasDel('maengel') : has('maengel', true);
      case 'defect_photos': {
        if (op === 'r') return has('maengel');
        const d = rowsOf('defects').find((y) => y.id === x.defect_id && y.company_id === myCo());
        if (op === 'i') return has('maengel') && !!d && (has('maengel', true) || (d.created_by === uid() && d.status === 'neu' && x.phase === 'meldung')
          || (d.assignee_id === uid() && ['neu', 'in_arbeit'].includes(String(d.status))));
        return op === 'd' && has('maengel') && (has('maengel', true) || (x.created_by === uid() && !!d && ['neu', 'in_arbeit'].includes(String(d.status))));
      }
      case 'defect_events': return op === 'r' && has('maengel');
      case 'defect_settings': return op === 'r' ? has('maengel') : op !== 'd' && has('maengel', true);
      // Meldepunkte (QR-Codes, 0046_qr_meldung.sql): sehen mit Zugriff, ändern mit «bearbeiten», löschen mit «löschen»
      case 'defect_points': return op === 'r' ? has('maengel') : op === 'd' ? hasDel('maengel') : has('maengel', true);
      // Wachbuch (wie die Policies in 0038_wachbuch.sql): erfassen mit Zugriff, nie ändern oder löschen (nur über die Funktionen);
      // Fotos nur die Person, die den Eintrag erfasst hat, in der ersten Stunde; Dienstanweisungen mit «bearbeiten»
      case 'guard_entries': return (op === 'r' || op === 'i') && has('wachbuch');
      case 'guard_entry_photos': {
        if (op === 'r') return has('wachbuch');
        const e = rowsOf('guard_entries').find((y) => y.id === x.entry_id && y.company_id === myCo());
        return op === 'i' && has('wachbuch') && !!e && e.created_by === uid() && !e.voided_at && Date.now() - Date.parse(String(e.created_at)) < 36e5;
      }
      case 'guard_entry_notes': case 'guard_order_acks': return op === 'r' && has('wachbuch');
      case 'guard_orders': return op === 'r' ? has('wachbuch') : op === 'd' ? hasDel('wachbuch') : has('wachbuch', true);
      // Schlüssel (wie die Policies in 0039_schluessel.sql): sehen mit Zugriff, erfassen und ändern mit «bearbeiten», löschen mit «löschen»;
      // wer den Schlüssel hat, ändern nur die Funktionen (rpc); den Verlauf nur lesen
      case 'key_items': return op === 'r' ? has('schluessel') : op === 'd' ? hasDel('schluessel') : has('schluessel', true);
      case 'key_moves': return op === 'r' && has('schluessel');
      // Zählerstände (wie die Policies in 0041_zaehler.sql): Messstellen mit «bearbeiten», löschen mit «löschen»; ablesen mit Zugriff;
      // Ablesungen korrigieren mit «bearbeiten» (löschen mit «löschen») oder die eigene in den ersten 24 Stunden
      case 'meters': return op === 'r' ? has('zaehler') : op === 'd' ? hasDel('zaehler') : has('zaehler', true);
      case 'meter_readings': {
        if (op === 'r' || op === 'i') return has('zaehler');
        const own = has('zaehler') && x.profile_id === uid() && Date.now() - Date.parse(String(x.created_at)) < 864e5;
        return own || (op === 'd' ? hasDel('zaehler') : has('zaehler', true));
      }
      // Objektbuch (wie die Policies in 0042_objektbuch.sql): Objektbücher löschen mit «löschen»; Räume und Leistungen mit «bearbeiten»;
      // die Kalkulation nur mit «bearbeiten» (auch lesen)
      case 'obj_books': return op === 'r' ? has('objektbuch') : op === 'd' ? hasDel('objektbuch') : has('objektbuch', true);
      case 'obj_rooms': case 'obj_tasks': return op === 'r' ? has('objektbuch') : has('objektbuch', true);
      case 'obj_calc': return has('objektbuch', true);
      // Qualitätskontrolle: Vorlagen mit «bearbeiten»; Kontrollen beginnt jede Person mit dem Modul, bewerten darf sie ihre eigenen
      case 'qc_templates': return op === 'r' ? has('qualitaet') : op === 'd' ? hasDel('qualitaet') : has('qualitaet', true);
      case 'qc_checks':
        if (op === 'r' || op === 'i') return has('qualitaet');
        if (op === 'u') return has('qualitaet', true) || (has('qualitaet') && x.created_by === uid());
        return hasDel('qualitaet') || (has('qualitaet') && x.created_by === uid() && x.status === 'offen');
      // Abwesenheiten (wie die Policies in 0044_abwesenheiten.sql): eigene beantragen; wer die Person plant, bewilligt und erfasst
      case 'absences':
        if (op === 'r') return x.profile_id === uid() || canPlanPerson(x.profile_id) || canPayroll();
        if (op === 'd') return canPlanPerson(x.profile_id) && (isAdmin() || hasDel('personalplanung'));
        return (x.profile_id === uid() && has('mitarbeiterbereich')) || canPlanPerson(x.profile_id);
    }
    return false;
  }

  const match = (x: Row, q: Query) =>
    Object.entries(q.eq ?? {}).every(([k, v]) => (x[k] ?? null) === v) &&
    (!q.in || q.in[1].includes(String(x[q.in[0]]))) &&
    (!q.gte || String(x[q.gte[0]] ?? '') >= q.gte[1]) &&
    (!q.lte || String(x[q.lte[0]] ?? '') <= q.lte[1]);
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
  const newId = () => 'n' + (++S().seq) + Math.random().toString(36).slice(2, 6);

  function removeRow(t: Table, id: string) {
    const list = rowsOf(t), i = list.findIndex((x) => x.id === id);
    if (i < 0) return;
    list.splice(i, 1);
    for (const [ct, col, how] of CASCADE[t] ?? []) {
      for (const child of [...rowsOf(ct)].filter((x) => x[col] === id)) {
        // Zeilen ohne eigene ID (z. B. guard_order_acks) direkt entfernen
        if (how === 'del') { if (child.id) removeRow(ct, child.id); else rowsOf(ct).splice(rowsOf(ct).indexOf(child), 1); } else child[col] = null;
        if (ct === 'invoices' && col === 'contract_id') child.contract_period = null;
      }
    }
  }

  // wie customers_no_duplicate in der Datenbank
  const custKey = (x: Row) => `${String(x.name ?? '').trim().replace(/\s+/g, ' ').toLowerCase()}|${String(x.zip ?? '')}`;
  const noDupCustomer = (x: Row) => {
    if (rowsOf('customers').some((y) => y.id !== x.id && y.company_id === x.company_id && custKey(y) === custKey(x))) fail('Diesen Kunden gibt es bereits (gleicher Name und PLZ).');
    if (!['liegenschaft', 'privat', 'firma'].includes(String(x.kind))) fail('Unbekannte Kundenart.');
  };
  // wie jobs_guard: ohne «bearbeiten» nur Status und Rapport ändern
  const JOB_FIXED = ['title', 'customer_id', 'site_id', 'contact_name', 'contact_email', 'contact_phone', 'assignee_id', 'team_ids', 'date', 'start_time', 'end_time', 'notes', 'billing', 'bill_mode', 'created_by'];
  const toMin = (t: unknown) => { const [h, m] = String(t ?? '0:0').split(':').map(Number); return h * 60 + (m || 0); };
  // wie jobs_quarter_hour und sites_coords_check in 0005_karte_takt.sql
  const QUARTER = /^([01][0-9]|2[0-3]):(00|15|30|45)$/;
  function mapGuard(t: Table, x: Row, old?: Row) {
    if (t === 'jobs' && (!QUARTER.test(String(x.start_time)) || !QUARTER.test(String(x.end_time)))) fail('Termine beginnen und enden auf einer Viertelstunde (z. B. 15:00, 15:15, 15:30, 15:45).');
    if (t === 'jobs') { teamGuard(x); jobScopeGuard(x, old); }
    if (t === 'vehicles' || t === 'machines') assetGuard(t, x, old);
    if (t !== 'sites') return;
    // Neue Adresse ohne neue Koordinaten: alte Koordinaten passen nicht mehr
    if (old && ['street', 'zip', 'city'].some((k) => (x[k] ?? null) !== (old[k] ?? null)) && x.lat === old.lat && x.lng === old.lng) Object.assign(x, { lat: null, lng: null, geo_approx: false });
    const la = x.lat ?? null, ln = x.lng ?? null;
    if ((la === null) !== (ln === null) || (la !== null && (Math.abs(Number(la)) > 90 || Math.abs(Number(ln)) > 180))) fail('Ungültige Koordinaten.');
  }
  // wie jobs_scope_guard in 0018: neu eingeteilte Personen muss man sehen
  function jobScopeGuard(x: Row, old?: Row) {
    if (scopeAll('einsatzplanung')) return;
    const before = old ? [old.assignee_id, ...ids(old.team_ids)] : [];
    if ([x.assignee_id, ...ids(x.team_ids)].some((q) => q && !before.includes(q) && !canPerson('einsatzplanung', q))) fail('Einteilen können Sie nur sich selbst und Personen, deren Aufträge Sie sehen.');
  }
  // wie asset_assign_guard in 0018: «freigegeben für» bereinigt; zuteilen nur mit «alle»
  function assetGuard(t: 'vehicles' | 'machines', x: Row, old?: Row) {
    const k = t === 'vehicles' ? 'fahrzeuge' : 'maschinen', col = t === 'vehicles' ? 'driver_id' : 'assignee_id', what = t === 'vehicles' ? 'Fahrzeuge' : 'Maschinen';
    x.shared_with = [...new Set(ids(x.shared_with))].filter((q) => q !== x[col]).sort();
    if ((x.shared_with as string[]).some((q) => !personIn(x.company_id, q))) fail('Diese Person gehört nicht zur Firma.');
    if (scopeAll(k)) return;
    if (old) {
      if ((x[col] ?? null) !== (old[col] ?? null) || JSON.stringify(x.shared_with) !== JSON.stringify(old.shared_with ?? [])) fail(`Zuteilen dürfen der Admin und Personen, die alle ${what} sehen.`);
      return;
    }
    if ([x[col], ...(x.shared_with as string[])].some((q) => q && !canPerson(k, q))) fail(`Zuteilen können Sie nur an sich selbst oder an Personen, deren ${what} Sie sehen.`);
    if (!assetVisible(k, x)) fail(`Bitte sich selbst zuteilen (oder eine Person, deren ${what} Sie sehen).`);
  }
  // wie jobs_team_norm in 0006_team.sql: ohne Doppelte, verantwortliche Person nicht nochmals; ohne Verantwortliche wird die erste Person verantwortlich
  function teamGuard(x: Row) {
    const ids = [...new Set((Array.isArray(x.team_ids) ? x.team_ids : []).filter(Boolean).map(String))];
    if (!x.assignee_id && ids.length) x.assignee_id = ids[0];
    x.team_ids = ids.filter((i) => i !== x.assignee_id);
    if ((x.team_ids as string[]).length > 20) fail('Höchstens 20 weitere Mitarbeitende pro Auftrag.');
    if ((x.team_ids as string[]).some((i) => !ctx.people().some((p) => p.id === i && p.company_id === x.company_id))) fail('Mitarbeitende gehören nicht zu dieser Firma.');
  }
  // wie die Prüfungen und shifts_guard in 0003_personalplanung.sql
  const COLOR = /^#[0-9A-Fa-f]{6}$/;
  function planGuard(t: Table, x: Row) {
    if (t === 'shift_groups') {
      const name = String(x.name ?? '').trim();
      if (!name || name.length > 60) fail('Bitte einen Gruppennamen angeben (höchstens 60 Zeichen).');
      if (!COLOR.test(String(x.color))) fail('Ungültige Farbe.');
      if (rowsOf(t).some((y) => y.id !== x.id && y.company_id === x.company_id && String(y.name).trim() === name)) fail(`Die Gruppe «${name}» gibt es schon.`);
    }
    if (t === 'shift_group_members' && rowsOf(t).some((y) => y.id !== x.id && y.group_id === x.group_id && y.profile_id === x.profile_id)) fail('Diese Person ist schon in der Gruppe.');
    if (t === 'shift_types') {
      if (!String(x.name ?? '').trim()) fail('Bitte einen Namen angeben.');
      if (!/^[A-Za-z0-9ÄÖÜäöü]{1,3}$/.test(String(x.code ?? ''))) fail('Das Kürzel hat 1 bis 3 Buchstaben oder Ziffern.');
      if (!COLOR.test(String(x.color))) fail('Ungültige Farbe.');
      if (rowsOf(t).some((y) => y.id !== x.id && y.company_id === x.company_id && y.code === x.code)) fail(`Das Kürzel «${String(x.code)}» ist schon vergeben.`);
      const e = checkShift({ start_time: String(x.start_time ?? ''), end_time: String(x.end_time ?? ''), breaks: x.breaks as ShiftBreak[] }); if (e) fail(e);
    }
    if (t === 'shifts') {
      const s = { id: x.id, profile_id: String(x.profile_id), date: String(x.date ?? ''), start_time: String(x.start_time ?? ''), end_time: String(x.end_time ?? ''), breaks: x.breaks as ShiftBreak[] };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date)) fail('Bitte ein Datum angeben.');
      const e = checkShift(s); if (e) fail(e);
      const all = rowsOf('shifts').filter((y) => y.company_id === x.company_id) as unknown as typeof s[];
      if (clash(s, all)) fail('Diese Person ist zu dieser Zeit schon eingeplant.');
    }
  }
  // wie die Regeln in 0007_monitoring_artikel_fotos.sql
  const SHAPES = ['square', 'circle', 'diamond', 'triangle', 'hexagon', 'star', 'cross'];
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  /** nur während zone_plan_deliver: Zonenpläne bei den Dokumenten ablegen (wie documents_zone_guard in 0030_zonen_zuweisen.sql) */
  let zoneMode = false;

  // Push-Nachrichten (wie push_add, jobs_push und shifts_push in 0031_push.sql): Mitteilungen in push_outbox.
  // Die Demo versendet nichts; man sieht die Mitteilungen im Benutzermenü unter «Push-Nachrichten».
  const PUSH_MOD: Record<string, ModuleKey> = { job: 'einsatzplanung', shift: 'personalplanung', zone: 'mitarbeiterbereich' };
  function pushAdd(co: unknown, pid: unknown, kind: 'job' | 'shift' | 'zone', op: string, ref: unknown, data: Record<string, unknown>) {
    if (!pid || pid === uid()) return;
    const p = ctx.people().find((y) => y.id === pid && y.company_id === co);
    if (!p || !p.active || p.role === 'superadmin') return;
    const c = ctx.company(String(co)), m = PUSH_MOD[kind];
    if (c.status === 'gesperrt' || !c.modules.includes(m) || (p.role !== 'admin' && !p.perms?.[m])) return;
    const box = rowsOf('push_outbox');
    const now = new Date().toISOString();
    box.push({ id: box.reduce((n, y) => Math.max(n, Number(y.id) || 0), 0) + 1, company_id: co, profile_id: pid, kind, op, ref: ref ?? null,
      data: Object.fromEntries(Object.entries(data).filter(([, v]) => v != null && v !== '')), created_at: now, claimed_at: null, tries: 0, sent_at: now, result: 'Demo: nicht versendet' } as unknown as Row);
  }
  const hhmm = (v: unknown) => (v == null ? null : String(v).slice(0, 5));
  const crew = (j: Row | null) => (!j || j.status === 'abgesagt' ? [] : [...new Set([j.assignee_id, ...((j.team_ids as string[] | null) ?? [])].filter(Boolean).map(String))]);
  const jobData = (j: Row) => {
    const st = rowsOf('sites').find((y) => y.id === j.site_id);
    const place = st ? [String(st.name ?? '').trim(), String(st.city ?? '').trim()].filter(Boolean).join(', ') : null;
    return { title: j.title, date: j.date, start: j.start_time, end: j.end_time, place };
  };
  function jobPush(o: Row | null, n: Row | null) {
    const t = todayISO(), op = crew(o), np = crew(n);
    if (!o && n) { if (String(n.date) >= t) np.forEach((p) => pushAdd(n.company_id, p, 'job', 'new', n.id, jobData(n))); return; }
    if (o && !n) { if (String(o.date) >= t) op.forEach((p) => pushAdd(o.company_id, p, 'job', 'removed', o.id, jobData(o))); return; }
    if (!o || !n || (String(o.date) < t && String(n.date) < t)) return;
    const d = jobData(n);
    const moved = o.date !== n.date || o.start_time !== n.start_time || o.end_time !== n.end_time;
    const changed = o.title !== n.title || (o.site_id ?? null) !== (n.site_id ?? null) || (o.notes ?? null) !== (n.notes ?? null);
    if (String(n.date) >= t) np.filter((p) => !op.includes(p)).forEach((p) => pushAdd(n.company_id, p, 'job', 'new', n.id, d));
    if (String(o.date) >= t) op.filter((p) => !np.includes(p)).forEach((p) => pushAdd(n.company_id, p, 'job', n.status === 'abgesagt' ? 'cancelled' : 'removed', n.id, jobData(o)));
    if (moved || changed) np.filter((p) => op.includes(p)).forEach((p) => pushAdd(n.company_id, p, 'job', moved ? 'moved' : 'changed', n.id,
      moved ? { ...d, from_date: o.date, from_start: o.start_time, from_end: o.end_time } : d));
  }
  const shiftData = (x: Row) => ({ date: x.date, start: hhmm(x.start_time), end: hhmm(x.end_time),
    label: String(x.label ?? '').trim() || (rowsOf('shift_types').find((y) => y.id === x.type_id)?.name ?? null) });
  function shiftPush(o: Row | null, n: Row | null) {
    const t = todayISO();
    if (!o && n) { if (String(n.date) >= t) pushAdd(n.company_id, n.profile_id, 'shift', 'new', n.id, shiftData(n)); return; }
    if (o && !n) { if (String(o.date) >= t) pushAdd(o.company_id, o.profile_id, 'shift', 'removed', o.id, shiftData(o)); return; }
    if (!o || !n || (String(o.date) < t && String(n.date) < t)) return;
    if (o.profile_id !== n.profile_id) {
      if (String(o.date) >= t) pushAdd(o.company_id, o.profile_id, 'shift', 'removed', o.id, shiftData(o));
      if (String(n.date) >= t) pushAdd(n.company_id, n.profile_id, 'shift', 'new', n.id, shiftData(n));
    } else if (o.date !== n.date || hhmm(o.start_time) !== hhmm(n.start_time) || hhmm(o.end_time) !== hhmm(n.end_time)) {
      pushAdd(n.company_id, n.profile_id, 'shift', 'moved', n.id, { ...shiftData(n), from_date: o.date, from_start: hhmm(o.start_time), from_end: hhmm(o.end_time) });
    } else if ((o.label ?? null) !== (n.label ?? null) || (o.type_id ?? null) !== (n.type_id ?? null) || (o.note ?? null) !== (n.note ?? null) || JSON.stringify(o.breaks ?? []) !== JSON.stringify(n.breaks ?? [])) {
      pushAdd(n.company_id, n.profile_id, 'shift', 'changed', n.id, shiftData(n));
    }
  }
  const pushHook = (t: Table, o: Row | null, n: Row | null) => { if (t === 'jobs') jobPush(o, n); if (t === 'shifts') shiftPush(o, n); };
  // Name eines Fahrzeugs oder einer Maschine im Plan (wie vehicle_label / machine_label in 0035_plan_objekte.sql)
  const vehicleLabel = (v: Row) => { const mm = [v.make, v.model].map((q) => String(q ?? '').trim()).filter(Boolean).join(' '); return (String(v.plate ?? '').trim() + (mm ? ' · ' + mm : '')).slice(0, 120); };
  const machineLabel = (m: Row) => String(m.name ?? '').trim().slice(0, 120);
  /** Umbenannt: Beschriftung in allen Plänen nachführen (wie plan_ref_sync) */
  function planRefSync(t: Table, x: Row) {
    if (t === 'vehicles') rowsOf('plan_items').filter((y) => y.vehicle_id === x.id).forEach((y) => { y.ref_name = vehicleLabel(x); });
    if (t === 'machines') rowsOf('plan_items').filter((y) => y.machine_id === x.id).forEach((y) => { y.ref_name = machineLabel(x); });
  }
  function monGuard(t: Table, x: Row, old?: Row) {
    // Fläche einer Person zuweisen: nur aktive Personen der eigenen Firma (wie plan_area_assignee_guard)
    if (t === 'plan_areas' && x.assignee_id && (!old || x.assignee_id !== old.assignee_id) && !activeHere(x.assignee_id)) fail('Diese Person ist nicht aktiv in Ihrer Firma.');
    if (t === 'documents' && !zoneMode && ((!old && (x.kind === 'zonenplan' || x.plan_id))
      || (old && ((x.plan_id ?? null) !== (old.plan_id ?? null) || (x.kind !== old.kind && (x.kind === 'zonenplan' || old.kind === 'zonenplan')))))) {
      fail('Zonenpläne legt Trick2 selbst ab (Monitoring: Fläche einer Person zuweisen).');
    }
    if (t === 'plan_articles') {
      if (old) { x.key = old.key; x.company_id = old.company_id; }
      x.key ??= 'a' + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
      x.name = String(x.name ?? '').trim(); x.prefix = String(x.prefix ?? '').trim().toUpperCase();
      if (!x.name || String(x.name).length > 60) fail('Bitte einen Namen angeben (höchstens 60 Zeichen).');
      if (!/^[A-Z0-9]{1,5}$/.test(String(x.prefix))) fail('Das Kürzel hat 1 bis 5 Buchstaben oder Ziffern.');
      if (!COLOR.test(String(x.color))) fail('Ungültige Farbe.');
      if (!SHAPES.includes(String(x.shape))) fail('Unbekannte Form.');
      const same = rowsOf(t).filter((y) => y.id !== x.id && y.company_id === x.company_id);
      if (same.some((y) => String(y.name).toLowerCase() === String(x.name).toLowerCase())) fail('Diesen Artikel gibt es schon.');
      if (same.some((y) => y.prefix === x.prefix)) fail('Dieses Kürzel ist schon vergeben.');
      if (same.some((y) => y.key === x.key)) fail('Diesen Artikel gibt es schon.');
    }
    if (t === 'plan_items') {
      // wie plan_items_guard in 0035_plan_objekte.sql: Artikel, Fahrzeug (_fz) oder Maschine (_ma)
      const asset = (k: unknown) => k === '_fz' || k === '_ma';
      x.vehicle_id ??= null; x.machine_id ??= null;
      if ((!old || x.plan_id !== old.plan_id) && !rowsOf('plans').some((y) => y.id === x.plan_id && y.company_id === x.company_id)) fail('Plan nicht gefunden.');
      if (!old || x.article !== old.article) {
        if (old && (asset(x.article) || asset(old.article))) fail('Fahrzeuge und Maschinen lassen sich nicht in einen Artikel umwandeln. Entfernen Sie den Punkt und setzen Sie ihn neu.');
        else if (x.article === '_fz') { if (!x.vehicle_id) fail('Bitte ein Fahrzeug wählen.'); }
        else if (x.article === '_ma') { if (!x.machine_id) fail('Bitte eine Maschine wählen.'); }
        else if (!rowsOf('plan_articles').some((y) => y.key === x.article && y.company_id === x.company_id)) fail('Unbekannter Artikel.');
      }
      if (x.vehicle_id && x.machine_id) fail('Ein Punkt ist entweder ein Fahrzeug oder eine Maschine.');
      if (x.vehicle_id && x.article !== '_fz') fail('Bitte ein Fahrzeug wählen.');
      if (x.machine_id && x.article !== '_ma') fail('Bitte eine Maschine wählen.');
      if (x.vehicle_id) {
        const v = rowsOf('vehicles').find((y) => y.id === x.vehicle_id && y.company_id === x.company_id) ?? fail('Fahrzeug nicht gefunden.');
        if ((!old || x.vehicle_id !== old.vehicle_id) && !(has('fahrzeuge') && assetVisible('fahrzeuge', v))) fail('Fahrzeug nicht gefunden.');
        if (rowsOf('plan_items').some((y) => y.id !== x.id && y.plan_id === x.plan_id && y.vehicle_id === x.vehicle_id)) fail('Dieses Fahrzeug ist schon in diesem Plan.');
        x.ref_name = vehicleLabel(v);
      } else if (x.machine_id) {
        const m = rowsOf('machines').find((y) => y.id === x.machine_id && y.company_id === x.company_id) ?? fail('Maschine nicht gefunden.');
        if ((!old || x.machine_id !== old.machine_id) && !(has('maschinen') && assetVisible('maschinen', m))) fail('Maschine nicht gefunden.');
        if (rowsOf('plan_items').some((y) => y.id !== x.id && y.plan_id === x.plan_id && y.machine_id === x.machine_id)) fail('Diese Maschine ist schon in diesem Plan.');
        x.ref_name = machineLabel(m);
      } else x.ref_name = old && asset(x.article) ? old.ref_name ?? null : null;
      if (asset(x.article) && x.status === 'befall') fail('Bei Fahrzeugen und Maschinen gibt es OK oder Defekt, keinen Befall.');
      if (Math.abs(Number(x.lx)) > 20000 || Math.abs(Number(x.ly)) > 20000) fail('Die Beschriftung liegt zu weit vom Plan entfernt.');
      // QR-Code nur über plan_item_qr (wie plan_items_qr_guard in 0047_qr_fallen.sql)
      if (!planQrSet) x.qr_code = old ? old.qr_code ?? null : null;
    }
    if (t === 'plan_item_photos') {
      if (old) { for (const k of ['item_id', 'plan_id', 'file_path', 'company_id', 'created_by', 'created_at']) x[k] = old[k]; }
      else {
        const it = rowsOf('plan_items').find((y) => y.id === x.item_id && y.company_id === x.company_id) ?? fail('Falle nicht gefunden.');
        x.plan_id = it.plan_id; x.created_by ??= uid(); x.taken_on ??= todayISO();
        const f = String(x.file_path ?? '');
        if (!f.startsWith(`${String(x.company_id)}/shared/`) || f.includes('..')) fail('Ungültige Datei.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x.taken_on)) || String(x.taken_on) < '2000-01-01') fail('Ungültiges Datum.');
      const max = new Date(); max.setDate(max.getDate() + 1);
      if (String(x.taken_on) > `${max.getFullYear()}-${String(max.getMonth() + 1).padStart(2, '0')}-${String(max.getDate()).padStart(2, '0')}`) fail('Das Aufnahmedatum liegt in der Zukunft.');
    }
  }
  // wie pay_guard, pay_company_guard, stock_aliases_guard und invoices_seller in 0008_loehne_lager.sql
  const between = (v: unknown, lo: number, hi: number) => Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi;
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  function payGuard(t: Table, x: Row, old?: Row) {
    if (t === 'invoices') {
      if (!old && !x.seller_id && x.job_id) x.seller_id = rowsOf('jobs').find((j) => j.id === x.job_id && j.company_id === x.company_id)?.assignee_id ?? null;
      if (x.seller_id && !personIn(x.company_id, x.seller_id)) fail('Diese Person gehört nicht zur Firma.');
      return;
    }
    if (t === 'stock_aliases') {
      const alias = String(x.alias ?? '').trim().toLowerCase();
      if (alias.length < 2 || alias.length > 200) fail('Ungültige Schreibweise.');
      x.alias = alias;
      if (!rowsOf('stock_items').some((y) => y.id === x.item_id && y.company_id === x.company_id)) fail('Artikel nicht gefunden.');
      if (rowsOf(t).some((y) => y.id !== x.id && y.company_id === x.company_id && y.alias === x.alias)) fail('Diese Schreibweise ist schon einem Artikel zugeordnet.');
      return;
    }
    if (t === 'pay_company') {
      if (old) x.created_at = old.created_at;
      if (!between(x.ahv_pct, 0, 20) || !between(x.alv_pct, 0, 10) || !between(x.alv_max, 0, 1e7) || !between(x.nbu_pct, 0, 10) || !between(x.ktg_pct, 0, 10)) fail('Ungültiger Abzug.');
      if (x.slip_text != null && String(x.slip_text).length > 500) fail('Der Text ist zu lang (höchstens 500 Zeichen).');
      if (rowsOf(t).some((y) => y.id !== x.id && y.company_id === x.company_id)) fail('Die Abzüge sind schon angelegt.');
      x.updated_at = new Date().toISOString();
      return;
    }
    if (t !== 'pay_settings' && t !== 'leave_entries' && t !== 'payslips') return;
    if (old) { x.profile_id = old.profile_id; x.created_at = old.created_at; }
    if (!personIn(x.company_id, x.profile_id)) fail('Diese Person gehört nicht zur Firma.');
    if (t === 'pay_settings') {
      if (!old && rowsOf(t).some((y) => y.profile_id === x.profile_id)) fail('Für diese Person gibt es schon Lohnangaben.');
      x.comm_start ??= todayISO().slice(0, 8) + '01';
      x.ahv_no = String(x.ahv_no ?? '').trim() || null;
      x.iban = String(x.iban ?? '').trim().replace(/ /g, '').toUpperCase() || null;
      if (!['monat', 'stunde'].includes(String(x.pay_type)) || !['nein', 'dezember', 'monatlich'].includes(String(x.thirteenth)) || !['zahlung', 'rechnung'].includes(String(x.comm_basis))
        || ![1, 2, 3, 4, 6, 12].includes(Number(x.comm_interval)) || !between(x.monthly_salary, 0, 1e6) || !between(x.hourly_rate, 0, 1e4)
        || !(Number(x.workload) > 0 && Number(x.workload) <= 100) || !between(x.holiday_pct, 0, 25) || !between(x.vacation_days, 0, 60)
        || !between(x.comm_threshold, 0, 1e8) || !between(x.comm_rate, 0, 100) || !between(x.bvg_amount, 0, 1e5) || !between(x.qst_pct, 0, 50)
        || !ISO.test(String(x.comm_start)) || !String(x.comm_start).endsWith('-01')) fail('Ungültige Lohnangaben.');
      if (x.ahv_no && !/^756\.\d{4}\.\d{4}\.\d{2}$/.test(String(x.ahv_no))) fail('Die AHV-Nummer hat die Form 756.1234.5678.97.');
      if (x.iban && String(x.iban).length > 42) fail('Die IBAN ist zu lang.');
      if (x.note != null && String(x.note).length > 500) fail('Die Notiz ist zu lang (höchstens 500 Zeichen).');
      x.updated_at = new Date().toISOString();
    }
    if (t === 'leave_entries') {
      if (old) x.created_by = old.created_by; else x.created_by ??= uid();
      if (!['ferien', 'ferien_korrektur', 'ueberstunden'].includes(String(x.kind)) || !ISO.test(String(x.date))) fail('Ungültiger Eintrag.');
      if (x.kind === 'ferien' && !x.date_to) x.date_to = x.date;
      if (x.kind !== 'ferien') x.date_to = null;
      const a = Number(x.amount);
      if (!Number.isFinite(a) || a === 0 || Math.abs(a) > 1000) fail('Bitte eine Anzahl angeben (nicht 0, höchstens 1000).');
      if (x.kind === 'ferien' && a < 0) fail('Ferientage sind positiv. Für eine Korrektur «Ferien-Korrektur» wählen.');
      if (x.date_to && String(x.date_to) < String(x.date)) fail('Das Ende liegt vor dem Beginn.');
      if (x.note != null && String(x.note).length > 300) fail('Die Notiz ist zu lang (höchstens 300 Zeichen).');
    }
    if (t === 'payslips') {
      if (old) { x.month = old.month; x.created_by = old.created_by; } else x.created_by ??= uid();
      if (!ISO.test(String(x.month)) || !String(x.month).endsWith('-01')) fail('Ungültiger Monat.');
      if (!['entwurf', 'freigegeben'].includes(String(x.status))) fail('Ungültiger Status.');
      if (rowsOf(t).some((y) => y.id !== x.id && y.profile_id === x.profile_id && y.month === x.month)) fail('Für diesen Monat gibt es schon eine Abrechnung.');
      if (!Array.isArray(x.lines)) fail('Ungültige Lohnzeilen.');
      const lines = x.lines as Row[];
      if (lines.length > 100) fail('Höchstens 100 Lohnzeilen.');
      if (!x.info || typeof x.info !== 'object' || Array.isArray(x.info)) x.info = {};
      const sum = { lohn: 0, abzug: 0, spesen: 0 } as Record<string, number>;
      for (const l of lines) {
        const k = String(l?.kind ?? ''), text = String(l?.text ?? '');
        if (!l || typeof l !== 'object' || !(k in sum) || text.length < 1 || text.length > 120 || typeof l.amount !== 'number' || !Number.isFinite(l.amount)) fail('Ungültige Lohnzeile.');
        if (Math.abs(Number(l.amount)) > 1e7) fail('Betrag zu gross.');
        sum[k] += Number(l.amount);
      }
      const r = (n: number) => Math.round(n * 100) / 100;
      Object.assign(x, { gross: r(sum.lohn), deductions: r(sum.abzug), net: r(sum.lohn - sum.abzug + sum.spesen), updated_at: new Date().toISOString() });
      if (x.status === 'freigegeben' && (!old || old.status !== 'freigegeben')) x.released_at = new Date().toISOString();
      if (x.status === 'entwurf') x.released_at = null;
    }
  }
  // wie vehicle_receipts_guard und vehicle_receipts_km in 0009_fahrzeug_belege.sql
  function receiptGuard(t: Table, x: Row, old?: Row) {
    if (t !== 'vehicle_receipts') return;
    if (old) { for (const k of ['company_id', 'profile_id', 'file_path', 'created_at']) x[k] = old[k]; if (x.vehicle_id === old.vehicle_id) x.plate = old.plate; }
    else {
      x.profile_id = uid();
      const f = String(x.file_path ?? '');
      if (!f.startsWith(`${String(x.company_id)}/personal/${String(x.profile_id)}/`) || f.includes('..')) fail('Ungültige Datei.');
    }
    if (x.vehicle_id && (!old || x.vehicle_id !== old.vehicle_id)) {
      const v = rowsOf('vehicles').find((y) => y.id === x.vehicle_id && y.company_id === x.company_id) ?? fail('Fahrzeug nicht gefunden.');
      x.plate = v.plate;
    } else if (!x.vehicle_id && !old) fail('Bitte ein Fahrzeug wählen.');
    if (!['tankkarte', 'tanken', 'quittung'].includes(String(x.kind))) fail('Unbekannte Belegart.');
    const max = new Date(); max.setDate(max.getDate() + 1);
    if (!ISO.test(String(x.date)) || String(x.date) < '2000-01-01' || String(x.date) > `${max.getFullYear()}-${String(max.getMonth() + 1).padStart(2, '0')}-${String(max.getDate()).padStart(2, '0')}`) fail('Bitte das Datum prüfen.');
    if (!Number.isInteger(Number(x.km)) || !between(x.km, 0, 3e6)) fail('Bitte den Kilometerstand prüfen.');
    if (x.amount != null && !between(x.amount, 0, 1e5)) fail('Bitte den Betrag prüfen.');
    x.note = String(x.note ?? '').trim() || null;
    if (x.note && String(x.note).length > 300) fail('Die Bemerkung ist zu lang (höchstens 300 Zeichen).');
  }
  // wie die Prüfungen cs_mail_* in 0011_mailversand.sql
  // wie treuhand_ok in 0022_treuhand.sql
  function treuhandGuard(x: Row) {
    const j = x.treuhand ?? {};
    const bad = () => fail('Ungültige Angaben zur Treuhand.');
    if (typeof j !== 'object' || Array.isArray(j) || j === null) return bad();
    const o = j as Record<string, unknown>;
    if (Object.keys(o).some((k) => !['name', 'email', 'accounts'].includes(k))) bad();
    if (o.name != null && (typeof o.name !== 'string' || o.name.length > 80)) bad();
    if (o.email != null && (typeof o.email !== 'string' || o.email.length > 120 || !/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,63}$/.test(o.email))) bad();
    if (o.accounts != null) {
      if (typeof o.accounts !== 'object' || Array.isArray(o.accounts)) bad();
      const a = Object.entries(o.accounts as Record<string, unknown>);
      if (a.length > 60 || a.some(([k, v]) => k.length > 40 || !/^[a-z_]+$/.test(k) || typeof v !== 'string' || !/^[0-9A-Za-z.\-]{1,12}$/.test(v))) bad();
    }
    x.treuhand = o;
  }
  function mailGuard(x: Row) {
    const txt = (v: unknown) => (v == null ? null : String(v));
    if (x.mail_mode != null && !['programm', 'smtp'].includes(String(x.mail_mode))) fail('Ungültiger E-Mail-Versand.');
    const from = txt(x.mail_from), name = txt(x.mail_name), host = txt(x.smtp_host), user = txt(x.smtp_user);
    if (from != null && (from.length > 200 || !validMail(from) || from !== from.trim())) fail('Bitte die Absender-E-Mail prüfen.');
    if (name != null && (name.length > 80 || /[\r\n<>"]/.test(name))) fail('Bitte den Absendernamen prüfen.');
    if (host != null && !validMailHost(host)) fail('Bitte den Postausgangsserver prüfen.');
    if (x.smtp_port != null && ![465, 587].includes(Number(x.smtp_port))) fail('Nur Port 465 (SSL) oder 587 (STARTTLS).');
    if (user != null && (user.length > 200 || /[\r\n]/.test(user))) fail('Bitte den Benutzernamen prüfen.');
    // Zentrale für «Meldung an …» (cs_central_email in 0040_meldung.sql)
    const central = txt(x.central_email);
    if (central != null && (central.length > 200 || !validMail(central) || central !== central.trim())) fail('Bitte die E-Mail der Zentrale prüfen.');
    // Weiterleitung für QR-Codes (company_settings_qr_url_check in 0047_qr_fallen.sql)
    const qr = txt(x.qr_url);
    if (qr != null && (qr.length > 300 || !QR_URL_RE.test(qr))) fail('Bitte die Adresse für die Weiterleitung prüfen (beginnt mit https://).');
  }
  // E-Mail-Versand: das Passwort speichert die Demo nie, nur dass eins hinterlegt wurde
  const mailSecrets = () => (S().data.mail_secrets ??= []);
  function mailSetup(test: boolean) {
    const co = myCo();
    if (!co || !has('buchhaltung', true)) fail('Belege senden dürfen nur Admins und Personen mit «Buchhaltung bearbeiten».');
    if (test && !isAdmin()) fail('Die Test-E-Mail kann nur der Admin senden.');
    const st = { ...SETTINGS_DEFAULT, ...(rowsOf('company_settings').find((y) => y.company_id === co) ?? {}) } as Record<string, unknown>;
    if (st.mail_mode !== 'smtp') fail('Der Versand über das eigene Postfach ist in den Einstellungen nicht eingeschaltet.');
    const from = String(st.mail_from || st.email || '').trim();
    if (!validMail(from)) fail('Bitte in den Einstellungen unter «E-Mail-Versand» die Absender-E-Mail angeben.');
    if (!st.smtp_host) fail('Bitte in den Einstellungen den Postausgangsserver (SMTP) angeben.');
    if (!mailSecrets().some((x) => x.company_id === co)) fail('Bitte in den Einstellungen das Passwort des Postfachs speichern.');
    return { co: co!, from, bcc: st.mail_bcc !== false };
  }
  function mailLog(co: string, invoice_id: string | null, kind: MailKind | 'test' | 'meldung', to: string[], subject: string, job_id: string | null = null) {
    rowsOf('mail_log').push({ id: newId(), company_id: co, created_at: new Date().toISOString(), invoice_id, job_id, kind, recipients: to.join(', '), subject, sent_by: uid() });
  }
  // «Meldung an …» nach dem Einsatz (wie job_notify_info und job_notify_push in 0040_meldung.sql und die Aktion job_notify in trick2-mail)
  function notifyJobOf(id: unknown) {
    const co = myCo() ?? fail('Auftrag nicht gefunden.');
    const jb = rowsOf('jobs').find((y) => y.id === id && y.company_id === co) ?? fail('Auftrag nicht gefunden.');
    if (!((has('einsatzplanung', true) && jobVisible(jb)) || (onCrew(jb) && has('einsatzplanung')))) fail('Auftrag nicht gefunden.');
    if (jb.status !== 'erledigt') fail('Eine Meldung ist erst möglich, wenn der Auftrag erledigt ist.');
    return { co, jb };
  }
  function jobNotifyInfo(id: unknown) {
    const { co, jb } = notifyJobOf(id);
    const st = { ...SETTINGS_DEFAULT, ...(rowsOf('company_settings').find((y) => y.company_id === co) ?? {}) } as Record<string, unknown>;
    const cu = jb.customer_id ? rowsOf('customers').find((y) => y.id === jb.customer_id && y.company_id === co) : undefined;
    const si = jb.site_id ? rowsOf('sites').find((y) => y.id === jb.site_id && y.company_id === co) : undefined;
    const newest = (a: Row, b: Row) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''));
    const doc = rowsOf('customer_documents').filter((d) => d.job_id === jb.id && d.company_id === co && d.kind === 'rapport').sort(newest)[0];
    const inv = rowsOf('invoices').filter((d) => d.job_id === jb.id && d.company_id === co && d.kind === 'rechnung' && ['entwurf', 'versendet'].includes(String(d.status))).sort(newest)[0];
    const pname = (pid: unknown) => ctx.people().find((p) => p.id === pid)?.full_name;
    const str = (v: unknown) => String(v ?? '');
    return {
      company_id: co,
      job: { id: jb.id, title: str(jb.title), date: str(jb.date), start_time: str(jb.start_time), end_time: str(jb.end_time), report: str(jb.report), billing: jb.billing,
        contact_name: str(jb.contact_name), contact_email: str(jb.contact_email),
        crew: [jb.assignee_id, ...(Array.isArray(jb.team_ids) ? jb.team_ids : [])].map(pname).filter((n): n is string => !!n) },
      customer: cu ? { id: cu.id, name: str(cu.name), email: str(cu.email) } : null,
      site: si ? { name: str(si.name), street: str(si.street), zip: str(si.zip), city: str(si.city) } : null,
      central_email: str(st.central_email),
      // Demo: der Versand wird nur simuliert, das Postfach gilt als eingerichtet
      mail_ready: true,
      rapport: doc ? { path: str(doc.file_path), name: str(doc.file_name) } : null,
      invoice: inv ? { ...inv } : null,
      sent: rowsOf('mail_log').filter((l) => l.job_id === jb.id && l.company_id === co).sort(newest).slice(0, 20)
        .map((l) => ({ at: str(l.created_at), recipients: str(l.recipients), subject: str(l.subject), by: pname(l.sent_by) ?? '' }))
    };
  }
  // wie doc_template_guard in 0028_vorlagen.sql
  function tplGuard(t: Table, x: Row, old?: Row) {
    if (t !== 'doc_templates') return;
    if (old) { x.kind = old.kind; x.created_by = old.created_by; x.created_at = old.created_at; }
    else { x.created_by = uid() || null; }
    x.updated_at = new Date().toISOString();
    x.name = String(x.name ?? '').trim();
    x.title = String(x.title ?? '').trim() || null;
    x.notes = String(x.notes ?? '').trim() || null;
    if (!['offerte', 'rechnung'].includes(String(x.kind))) fail('Ungültige Art der Vorlage.');
    if (!x.name) fail('Bitte einen Namen für die Vorlage eingeben.');
    if (String(x.name).length > 80) fail('Der Name der Vorlage ist zu lang (höchstens 80 Zeichen).');
    if (String(x.title ?? '').length > 200) fail('Der Titel ist zu lang (höchstens 200 Zeichen).');
    if (String(x.notes ?? '').length > 2000) fail('Die Bemerkung ist zu lang (höchstens 2000 Zeichen).');
    if (x.vat_rate != null && (Number(x.vat_rate) < 0 || Number(x.vat_rate) > 30 || !Number.isFinite(Number(x.vat_rate)))) fail('Bitte den MWST-Satz prüfen.');
    if (x.due_days != null && (!Number.isInteger(Number(x.due_days)) || Number(x.due_days) < 0 || Number(x.due_days) > 365)) fail('Bitte die Frist prüfen (0 bis 365 Tage).');
    if (!Array.isArray(x.lines)) fail('Ungültige Positionen.');
    const lines = x.lines as unknown as Record<string, unknown>[];
    if (lines.length > 200) fail('Höchstens 200 Positionen pro Vorlage.');
    if (lines.some((l) => !l || typeof l !== 'object' || typeof l.text !== 'string' || l.text.length > 1000 || typeof l.qty !== 'number' || typeof l.price !== 'number')) fail('Ungültige Position in der Vorlage.');
    if (rowsOf('doc_templates').some((y) => y.id !== x.id && y.company_id === x.company_id && y.kind === x.kind && String(y.name).trim().toLowerCase() === String(x.name).toLowerCase())) fail('Eine Vorlage mit diesem Namen gibt es bereits.');
    if (!old && rowsOf('doc_templates').filter((y) => y.company_id === x.company_id).length >= 200) fail('Höchstens 200 Vorlagen pro Firma.');
  }
  // wie invoice_layout_guard in 0012_offerte_gestalten.sql
  function layoutGuard(t: Table, x: Row, old?: Row) {
    if ((t !== 'invoices' && t !== 'doc_templates') || x.layout == null) return;
    if (old && JSON.stringify(x.layout) === JSON.stringify(old.layout) && x.kind === old.kind) return;
    if (x.kind !== 'offerte') fail('Nur Offerten lassen sich frei gestalten.');
    const l = x.layout as { pages?: unknown };
    if (typeof l !== 'object' || !Array.isArray(l.pages)) fail('Ungültige Gestaltung der Offerte.');
    if (JSON.stringify(l).length > 400000) fail('Die Gestaltung der Offerte ist zu umfangreich.');
    const pages = l.pages as { sections?: unknown }[];
    if (pages.length < 1 || pages.length > 20) fail('Eine Offerte hat 1 bis 20 Seiten.');
    const ids = new Set<string>(); let nSec = 0, nTot = 0, nImg = 0;
    for (const pg of pages) {
      if (!pg || typeof pg !== 'object' || !Array.isArray(pg.sections)) fail('Ungültige Seite in der Offerte.');
      for (const sec of pg.sections as Record<string, unknown>[]) {
        const id = String(sec?.id ?? '');
        if (!sec || typeof sec !== 'object' || !['text', 'total'].includes(String(sec.kind)) || !/^[A-Za-z0-9_-]{1,40}$/.test(id) || ids.has(id)) fail('Ungültiger Abschnitt in der Offerte.');
        ids.add(id);
        if (sec.kind === 'total') { nTot++; continue; }
        nSec++;
        if ('title' in sec && (typeof sec.title !== 'string' || sec.title.length > 200)) fail('Der Titel eines Abschnitts ist zu lang (höchstens 200 Zeichen).');
        if ('text' in sec && (typeof sec.text !== 'string' || sec.text.length > 5000)) fail('Der Text eines Abschnitts ist zu lang (höchstens 5000 Zeichen).');
        if ('cols' in sec && ![1, 2, 3].includes(sec.cols as number)) fail('Ungültige Anordnung der Bilder.');
        if ('images' in sec) {
          if (!Array.isArray(sec.images)) fail('Ungültige Bilder in der Offerte.');
          const imgs = sec.images as Record<string, unknown>[];
          if (imgs.length > 12) fail('Höchstens 12 Bilder pro Abschnitt.');
          for (const im of imgs) {
            const path = typeof im?.path === 'string' ? im.path : '';
            const size = (v: unknown) => typeof v === 'number' && v > 0 && v <= 20000;
            if (!path || path.length > 300 || !path.startsWith(`${String(x.company_id)}/shared/`) || path.includes('..') || !size(im.w) || !size(im.h)) fail('Ungültiges Bild in der Offerte.');
            nImg++;
          }
        }
      }
    }
    if (nTot !== 1) fail('Der Block «Positionen und Total» fehlt oder ist doppelt.');
    if (nSec > 60) fail('Höchstens 60 Abschnitte pro Offerte.');
    if (nImg > 60) fail('Höchstens 60 Bilder pro Offerte.');
  }
  // wie flat_rates_guard und die Prüfungen in 0010_pauschalen.sql
  const squash = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
  function flatGuard(t: Table, x: Row, old?: Row) {
    if (t === 'company_settings' && !['pauschal', 'stunden'].includes(String(x.bill_mode))) fail('Ungültige Abrechnung.');
    if (t === 'company_settings') { mailGuard(x); treuhandGuard(x); }
    if (t === 'jobs' && x.bill_mode != null && !['pauschal', 'stunden'].includes(String(x.bill_mode))) fail('Ungültige Abrechnung.');
    if (t !== 'flat_rates') return;
    if (old) { x.company_id = old.company_id; x.created_at = old.created_at; }
    x.name = squash(x.name); x.label = squash(x.label) || null;
    if (!x.name || String(x.name).length > 80) fail('Bitte einen Namen angeben (höchstens 80 Zeichen).');
    if (x.label && String(x.label).length > 80) fail('Der Text auf der Rechnung ist zu lang (höchstens 80 Zeichen).');
    if (x.price === '' || x.price === undefined) x.price = null;
    if (x.price != null && !between(x.price, 0, 1e6)) fail('Bitte den Preis prüfen.');
    if (x.price != null) x.price = Number(x.price);
    const same = rowsOf(t).filter((y) => y.id !== x.id && y.company_id === x.company_id);
    if (same.some((y) => String(y.name).toLowerCase() === String(x.name).toLowerCase())) fail(`Die Pauschale «${String(x.name)}» gibt es schon.`);
    if (!old && same.length >= 200) fail('Höchstens 200 Pauschalen pro Firma.');
  }
  // wie leads_guard, lead_forms_guard und die Prüfungen in 0013_anfragen.sql
  const LEAD_STATUS = ['neu', 'kontaktiert', 'besichtigung', 'offerte', 'gewonnen', 'verloren'];
  const clampValue = (n: number) => Math.max(0, Math.min(1e8, n));
  const invTotal = (id: unknown) => { const v = rowsOf('invoices').find((y) => y.id === id); return v ? totals(v as never).total : 0; };
  function setLeadStatus(l: Row, st: string) {
    if (l.status !== st) { l.status = st; l.status_at = new Date().toISOString(); }
    if (st === 'gewonnen') l.won_at ??= new Date().toISOString(); else l.won_at = null;
    if (st !== 'verloren') l.lost_reason = null;
  }
  function leadGuard(t: Table, x: Row, old?: Row) {
    const txt = (v: unknown) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s || null; };
    if (t === 'lead_forms') {
      if (old) { x.company_id = old.company_id; x.created_at = old.created_at; }
      x.slug = String(x.slug ?? '').trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(String(x.slug)) || String(x.slug).includes('--')) fail('Der Link-Name hat 3 bis 40 Zeichen: Kleinbuchstaben, Ziffern und Bindestriche.');
      if (rowsOf(t).some((y) => y.id !== x.id && y.slug === x.slug)) fail('Dieser Link-Name ist schon vergeben. Bitte einen anderen wählen.');
      if (rowsOf(t).some((y) => y.id !== x.id && y.company_id === x.company_id)) fail('Das Formular ist schon eingerichtet.');
      x.title = String(x.title ?? '').trim();
      if (!x.title || String(x.title).length > 80) fail('Bitte einen Titel angeben (höchstens 80 Zeichen).');
      x.intro = txt(x.intro); x.notify_email = txt(x.notify_email); x.privacy_url = txt(x.privacy_url);
      if (x.intro && String(x.intro).length > 300) fail('Die Einleitung ist zu lang (höchstens 300 Zeichen).');
      if (x.notify_email && !validMail(String(x.notify_email))) fail('Bitte die E-Mail-Adresse für Meldungen prüfen.');
      if (x.privacy_url && !/^https:\/\/[^\s<>"']+$/.test(String(x.privacy_url))) fail('Der Link zur Datenschutzerklärung beginnt mit https://');
      const probs = (Array.isArray(x.problems) ? x.problems : []).map((p) => String(p ?? '').replace(/\s+/g, ' ').trim());
      if (probs.length > 20) fail('Höchstens 20 Probleme zur Auswahl.');
      const seen = new Set<string>();
      for (const p of probs) {
        if (p.length < 1 || p.length > 60) fail('Ein Problem zur Auswahl hat 1 bis 60 Zeichen.');
        if (seen.has(p.toLowerCase())) fail(`Das Problem «${p}» steht schon in der Liste.`);
        seen.add(p.toLowerCase());
      }
      x.problems = probs; x.updated_at = new Date().toISOString();
      return;
    }
    if (t === 'ad_costs') {
      if (!/^\d{4}-\d{2}-01$/.test(String(x.month))) fail('Ungültiger Monat.');
      if (!['google_ads', 'facebook', 'instagram', 'verzeichnis', 'andere'].includes(String(x.source))) fail('Unbekannter Kanal.');
      if (!between(x.amount, 0, 1e7)) fail('Bitte den Betrag prüfen.');
      x.amount = Number(x.amount);
      if (rowsOf(t).some((y) => y.id !== x.id && y.company_id === x.company_id && y.month === x.month && y.source === x.source)) fail('Für diesen Monat und Kanal gibt es schon einen Betrag.');
      return;
    }
    if (t !== 'leads') return;
    if (old) { x.company_id = old.company_id; x.created_at = old.created_at; x.created_by = old.created_by; } else x.created_by = uid() || null;
    x.name = squash(x.name); x.problem = squash(x.problem);
    for (const k of ['org', 'phone', 'street', 'zip', 'city', 'wish', 'source_detail', 'lost_reason']) x[k] = txt(x[k]);
    for (const k of ['description', 'note']) x[k] = String(x[k] ?? '').trim() || null;
    x.email = txt(x.email)?.toLowerCase() ?? null;
    if (!x.name || String(x.name).length > 120) fail('Bitte einen Namen angeben (höchstens 120 Zeichen).');
    if (String(x.problem).length > 80) fail('Das Problem ist zu lang (höchstens 80 Zeichen).');
    if (!LEAD_STATUS.includes(String(x.status))) fail('Unbekannte Stufe.');
    if (!(SOURCES as string[]).includes(String(x.source))) fail('Unbekannte Quelle.');
    if (x.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(x.email))) fail('Bitte die E-Mail-Adresse prüfen.');
    if (x.description && String(x.description).length > 3000) fail('Die Beschreibung ist zu lang (höchstens 3000 Zeichen).');
    if (x.note && String(x.note).length > 3000) fail('Die Notiz ist zu lang (höchstens 3000 Zeichen).');
    if (x.value === '' || x.value === undefined) x.value = null;
    if (x.value != null) { if (!between(x.value, 0, 1e8)) fail('Bitte den Betrag prüfen.'); x.value = Number(x.value); }
    if (x.follow_up === '') x.follow_up = null;
    if (x.follow_up != null && !ISO.test(String(x.follow_up))) fail('Ungültiges Datum.');
    const photos = Array.isArray(x.photos) ? (x.photos as unknown[]).map(String) : [];
    if (photos.length > 6) fail('Höchstens 6 Fotos pro Anfrage.');
    if (photos.some((p) => !p.startsWith(`${String(x.company_id)}/shared/`) || p.includes('..') || p.length > 300)) fail('Ungültiges Foto.');
    x.photos = photos;
    const changed = (k: string) => !old || x[k] !== old[k];
    if (x.customer_id && changed('customer_id') && !rowsOf('customers').some((y) => y.id === x.customer_id && y.company_id === x.company_id)) fail('Kunde nicht gefunden.');
    if (x.invoice_id && changed('invoice_id')) {
      if (!rowsOf('invoices').some((y) => y.id === x.invoice_id && y.company_id === x.company_id) || (uid() && !has('buchhaltung'))) fail('Offerte nicht gefunden.');
      x.value = clampValue(invTotal(x.invoice_id));
    }
    if (x.job_id && changed('job_id') && (!rowsOf('jobs').some((y) => y.id === x.job_id && y.company_id === x.company_id) || (uid() && !has('einsatzplanung')))) fail('Termin nicht gefunden.');
    if (!old || x.status !== old.status) { x.status_at = new Date().toISOString(); if (x.status === 'gewonnen') x.won_at ??= new Date().toISOString(); }
    if (x.status !== 'gewonnen') x.won_at = null;
    if (x.status !== 'verloren') x.lost_reason = null;
  }
  // wie expenses_guard und die Prüfungen in 0015_cockpit.sql
  const EXPENSE_CATS = ['miete', 'versicherung', 'telefon', 'buero', 'fahrzeug', 'werbung', 'material', 'unterhalt', 'weiterbildung', 'beratung', 'gebuehren', 'andere'];
  function expenseGuard(t: Table, x: Row, old?: Row) {
    if (t !== 'expenses') return;
    if (old) { x.created_by = old.created_by; x.created_at = old.created_at; } else if (uid()) x.created_by = uid();
    x.supplier = squash(x.supplier) || null; x.text = squash(x.text) || null;
    if (!EXPENSE_CATS.includes(String(x.category))) fail('Bitte eine Kategorie wählen.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x.date ?? '')) || String(x.date) < '2000-01-01' || String(x.date) > '2100-12-31') fail('Bitte das Datum prüfen.');
    const a = Number(x.amount), v = Number(x.vat_rate);
    if (!Number.isFinite(a) || a < 0 || a > 1e7) fail('Bitte den Betrag prüfen.');
    if (!Number.isFinite(v) || v < 0 || v > 30) fail('Bitte den MWST-Satz prüfen.');
    if (String(x.supplier ?? '').length > 120 || String(x.text ?? '').length > 200) fail('Text zu lang.');
    if (!x.file_path) x.file_name = null;
    else if (!old || x.file_path !== old.file_path) {
      const [c, kind, who] = String(x.file_path).split('/');
      if (c !== x.company_id || kind !== 'personal' || (uid() && who !== uid())) fail('Ungültiger Beleg.');
    }
  }
  // Biozid-Nachweis (wie biocides_guard, biocide_uses_guard, biocide_book, biocide_unbook und qualifications_guard in 0027_biozid.sql)
  const QUAL_KEYS: string[] = QUAL_KINDS.map((k) => k.key);
  const inCompany = (c: unknown, p: unknown) => p == null || (String(p).startsWith(`${String(c)}/`) && !String(p).includes('..'));
  const trimOrNull = (v: unknown) => (v == null ? null : String(v).trim() || null);
  const todayPlus1 = () => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function bioBook(co: unknown, biocide: unknown, q: number, job: unknown, note: string, profile: unknown): string | null {
    const b = rowsOf('biocides').find((y) => y.id === biocide && y.company_id === co);
    const item = b?.stock_item_id ? rowsOf('stock_items').find((y) => y.id === b.stock_item_id) : undefined;
    if (!item || !ctx.company(String(co)).modules.includes('lager')) return null;
    const m = { ...DEFAULTS.stock_moves, id: newId(), company_id: co, item_id: item.id, qty: -q, job_id: job ?? null, note: note.slice(0, 300), profile_id: profile, created_at: new Date().toISOString() } as Row;
    rowsOf('stock_moves').push(m);
    item.qty = Number(item.qty) - q;
    return m.id;
  }
  function bioUnbook(move: unknown, note: string) {
    const m = move ? rowsOf('stock_moves').find((y) => y.id === move) : undefined;
    const item = m && rowsOf('stock_items').find((y) => y.id === m.item_id);
    if (!m || !item) return;
    rowsOf('stock_moves').push({ ...DEFAULTS.stock_moves, id: newId(), company_id: m.company_id, item_id: m.item_id, qty: -Number(m.qty), job_id: m.job_id ?? null, note, profile_id: uid() || m.profile_id, created_at: new Date().toISOString() } as Row);
    item.qty = Number(item.qty) - Number(m.qty);
  }
  // Kontrollrundgänge (wie checkpoints_guard, patrol_routes_guard und die Funktionen in 0036_rundgaenge.sql)
  const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  function newPatrolCode() {
    for (;;) {
      const c = Array.from(crypto.getRandomValues(new Uint8Array(10)), (v) => CODE_ABC[v % 32]).join('');
      if (!rowsOf('checkpoint_codes').some((y) => y.code === c)) return c;
    }
  }
  // QR-Codes der Fallen (wie plan_item_new_qr, plan_item_qr und plan_qr_all in 0047_qr_fallen.sql)
  let planQrSet = false;
  function newPlanQr() {
    for (;;) {
      const c = Array.from(crypto.getRandomValues(new Uint8Array(10)), (v) => CODE_ABC[v % 32]).join('');
      if (!rowsOf('plan_items').some((y) => y.qr_code === c)) return c;
    }
  }
  const setPlanQr = (it: Row, code: string | null) => {
    planQrSet = true;
    try { it.qr_code = code; it.updated_at = new Date().toISOString(); } finally { planQrSet = false; }
  };
  async function planQrRpc(fn: string, a: Record<string, unknown>): Promise<unknown> {
    const co = myCo();
    if (!co || !has('monitoring', true)) fail('Keine Berechtigung für die Monitoringpläne.');
    if (fn === 'plan_item_qr') {
      if (!['erstellen', 'neu', 'loeschen'].includes(String(a.p_action))) fail('Ungültige Anfrage.');
      const it = rowsOf('plan_items').find((y) => y.id === a.p_item && y.company_id === co) ?? fail('Falle nicht gefunden.');
      if (a.p_action === 'loeschen') setPlanQr(it, null);
      else if (a.p_action === 'neu' || !it.qr_code) setPlanQr(it, newPlanQr());
      await ctx.done();
      return it.qr_code ?? null;
    }
    const plan = rowsOf('plans').find((y) => y.id === a.p_plan && y.company_id === co) ?? fail('Plan nicht gefunden.');
    let n = 0;
    for (const it of rowsOf('plan_items').filter((y) => y.plan_id === plan.id && !y.qr_code)) { setPlanQr(it, newPlanQr()); n++; }
    await ctx.done();
    return n;
  }
  function patrolGuard(t: Table, x: Row, old?: Row) {
    if (t !== 'checkpoints' && t !== 'patrol_routes') return;
    if (old) { x.created_by = old.created_by; x.created_at = old.created_at; } else x.created_by = uid();
    const name = String(x.name ?? '').trim();
    if (name.length < 2 || name.length > 120) fail('Bitte einen Namen mit 2 bis 120 Zeichen angeben.');
    x.name = name;
    if (x.customer_id && !rowsOf('customers').some((c) => c.id === x.customer_id && c.company_id === x.company_id)) fail('Kunde nicht gefunden.');
    if (t === 'checkpoints') {
      const place = String(x.place ?? '').trim(), task = String(x.task ?? '').trim();
      if (place.length > 200 || task.length > 1000) fail('Der Text ist zu lang.');
      x.place = place; x.task = task;
      return;
    }
    const pts = ids(x.points);
    if (pts.length > 200) fail('Höchstens 200 Kontrollpunkte pro Rundgang.');
    if (new Set(pts).size !== pts.length) fail('Jeder Kontrollpunkt darf nur einmal im Rundgang vorkommen.');
    if (pts.some((p) => !rowsOf('checkpoints').some((c) => c.id === p && c.company_id === x.company_id))) fail('Kontrollpunkt nicht gefunden.');
    if (x.minutes != null && !between(x.minutes, 1, 1440)) fail('Sollzeit zwischen 1 und 1440 Minuten.');
    if (String(x.notes ?? '').length > 1000) fail('Die Notiz ist zu lang.');
    x.points = pts;
  }
  async function patrolRpc(fn: string, a: Record<string, unknown>): Promise<unknown> {
    const co = myCo();
    const now = new Date().toISOString();
    const norm = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const codeOf = (v: unknown) => rowsOf('checkpoint_codes').find((y) => y.company_id === co && y.code === norm(v))?.checkpoint_id;
    if (fn === 'checkpoint_new_code') {
      if (!has('rundgaenge', true)) fail('Keine Berechtigung für die Kontrollrundgänge.');
      if (!rowsOf('checkpoints').some((c) => c.id === a.p_id && c.company_id === co)) fail('Kontrollpunkt nicht gefunden.');
      const code = newPatrolCode();
      const row = rowsOf('checkpoint_codes').find((y) => y.checkpoint_id === a.p_id);
      if (row) Object.assign(row, { code, created_at: now });
      else rowsOf('checkpoint_codes').push({ id: String(a.p_id), checkpoint_id: a.p_id, company_id: co!, code, created_at: now });
      await ctx.done();
      return code;
    }
    if (!has('rundgaenge')) fail('Kein Zugriff auf die Kontrollrundgänge.');
    if (fn === 'patrol_lookup') {
      const c = rowsOf('checkpoints').find((y) => y.id === codeOf(a.p_code));
      if (!c) return null;
      const routes = rowsOf('patrol_routes').filter((r) => r.company_id === co && r.active && ids(r.points).includes(c.id))
        .map((r) => ({ id: r.id, name: String(r.name) })).sort((x, y) => x.name.localeCompare(y.name, 'de'));
      return { id: c.id, name: c.name, place: c.place, task: c.task, active: c.active, routes };
    }
    if (fn === 'patrol_start') {
      const r = rowsOf('patrol_routes').find((y) => y.id === a.p_route && y.company_id === co) ?? fail('Rundgang nicht gefunden.');
      if (!r.active) fail('Dieser Rundgang ist ausgeschaltet.');
      if (rowsOf('patrol_runs').some((y) => y.profile_id === uid() && y.status === 'laeuft')) fail('Sie haben schon einen Rundgang gestartet. Schliessen Sie ihn zuerst ab.');
      const plan = ids(r.points).map((id) => rowsOf('checkpoints').find((c) => c.id === id && c.active))
        .filter((c): c is Row => !!c).map((c) => ({ id: c.id, name: c.name, place: c.place, task: c.task }));
      if (!plan.length) fail('Dieser Rundgang hat keine aktiven Kontrollpunkte.');
      const run: Row = {
        id: newId(), company_id: co!, created_at: now, route_id: r.id, route_name: r.name, customer_id: r.customer_id ?? null,
        customer_name: rowsOf('customers').find((c) => c.id === r.customer_id)?.name ?? null, profile_id: uid(), person_name: ctx.me()!.full_name ?? '',
        plan, in_order: !!r.in_order, minutes: r.minutes ?? null, started_at: now, finished_at: null, status: 'laeuft', note: '', closed_by: null
      };
      rowsOf('patrol_runs').push(run);
      await ctx.done();
      return run.id;
    }
    if (fn === 'patrol_scan') {
      const run = rowsOf('patrol_runs').find((y) => y.id === a.p_run);
      if (!run || run.profile_id !== uid() || run.company_id !== co) fail('Rundgang nicht gefunden.');
      if (run!.status !== 'laeuft') fail('Dieser Rundgang ist schon abgeschlossen.');
      const m = String(a.p_method ?? '');
      let cp: unknown = null;
      if (m === 'qr' || m === 'code') {
        cp = codeOf(a.p_code);
        if (!cp) fail('Unbekannter Code: Er gehört zu keinem Kontrollpunkt Ihrer Firma.');
      } else if (m === 'manuell') {
        cp = a.p_checkpoint;
        if (String(a.p_reason ?? '').trim().length < 3) fail('Bitte angeben, warum der Code nicht gescannt werden kann.');
      } else fail('Ungültige Art der Erfassung.');
      const c = rowsOf('checkpoints').find((y) => y.id === cp && y.company_id === co) ?? fail('Kontrollpunkt nicht gefunden.');
      const plan = run!.plan as { id: string; name: string }[];
      if (!plan.some((p) => p.id === c.id)) fail(`«${String(c.name)}» gehört nicht zu diesem Rundgang.`);
      const scans = rowsOf('patrol_scans').filter((y) => y.run_id === run!.id);
      let sc = scans.find((y) => y.checkpoint_id === c.id);
      const again = !!sc;
      if (!sc) {
        if (run!.in_order) {
          const next = plan.find((p) => rowsOf('checkpoints').some((z) => z.id === p.id) && !scans.some((y) => y.checkpoint_id === p.id));
          if (next && next.id !== c.id) fail(`Bitte die Reihenfolge einhalten: Als Nächstes ist «${next.name}» an der Reihe.`);
        }
        sc = {
          id: newId(), company_id: co!, created_at: now, run_id: run!.id, checkpoint_id: c.id, cp_name: c.name, cp_place: c.place ?? '', scanned_at: now,
          method: m, reason: m === 'manuell' ? String(a.p_reason).trim().slice(0, 500) : '', result: 'ok', note: '', photo_path: null
        };
        rowsOf('patrol_scans').push(sc);
      }
      await ctx.done();
      return { scan: sc.id, again, name: c.name, place: c.place, task: c.task, at: sc.scanned_at, done: rowsOf('patrol_scans').filter((y) => y.run_id === run!.id).length, total: plan.length };
    }
    if (fn === 'patrol_scan_set') {
      const sc = rowsOf('patrol_scans').find((y) => y.id === a.p_scan);
      const run = sc && rowsOf('patrol_runs').find((y) => y.id === sc.run_id);
      if (!sc || !run || run.profile_id !== uid() || run.company_id !== co) fail('Scan nicht gefunden.');
      if (run!.status !== 'laeuft') fail('Dieser Rundgang ist schon abgeschlossen.');
      const res = String(a.p_result), note = String(a.p_note ?? '');
      if (res !== 'ok' && res !== 'mangel') fail('Ungültiges Ergebnis.');
      if (res === 'mangel' && note.trim().length < 3) fail('Bitte den Mangel kurz beschreiben.');
      if (note.length > 1000) fail('Die Bemerkung ist zu lang (höchstens 1000 Zeichen).');
      const photo = a.p_photo == null ? null : String(a.p_photo);
      if (photo && (!photo.startsWith(co + '/') || photo.includes('..'))) fail('Ungültiges Foto.');
      Object.assign(sc!, { result: res, note: note.trim(), photo_path: photo });
      await ctx.done();
      return null;
    }
    if (fn === 'patrol_finish') {
      const run = rowsOf('patrol_runs').find((y) => y.id === a.p_run);
      const may = !!run && run.company_id === co
        && (run.profile_id === uid() || (has('rundgaenge', true) && (!run.profile_id || canPerson('rundgaenge', run.profile_id, 'bearbeiten'))));
      if (!may) fail('Rundgang nicht gefunden.');
      if (run!.status !== 'laeuft') fail('Dieser Rundgang ist schon abgeschlossen.');
      const abort = !!a.p_abort, note = String(a.p_note ?? '');
      if (abort && note.trim().length < 3) fail('Bitte den Grund für den Abbruch angeben.');
      if (note.length > 2000) fail('Die Bemerkung ist zu lang.');
      Object.assign(run!, { status: abort ? 'abgebrochen' : 'abgeschlossen', finished_at: now, note: note.trim(), closed_by: uid() });
      await ctx.done();
      return null;
    }
    return fail('Unbekannte Funktion.');
  }
  // Mängelmeldungen (wie defects_guard, defects_log, defect_photos_guard, defect_settings_guard und die Funktionen in 0037_maengel.sql)
  let defectFromScan = false, defectFromQr = false, pointTokenSet = false;
  const QR_ALPHA = 'abcdefghjkmnpqrstuvwxyz23456789';
  const qrToken = () => {
    for (;;) {
      const b = crypto.getRandomValues(new Uint8Array(16));
      const tk = Array.from(b, (v) => QR_ALPHA[v % 31]).join('');
      if (!rowsOf('defect_points').some((y) => y.token === tk)) return tk;
    }
  };
  const PRIO_TXT: Record<string, string> = { tief: 'Tief', normal: 'Normal', hoch: 'Hoch', dringend: 'Dringend' };
  const defectEvent = (d: Row, kind: string, text: string) => rowsOf('defect_events').push({ id: newId(), company_id: d.company_id, created_at: new Date().toISOString(),
    defect_id: d.id, profile_id: uid() || null, person_name: ctx.me()?.full_name ?? '', kind, text });
  function defectGuard(t: Table, x: Row, old?: Row) {
    if (t === 'defect_photos') {
      if (old) return;
      const d = rowsOf('defects').find((y) => y.id === x.defect_id) ?? fail('Meldung nicht gefunden.');
      Object.assign(x, { company_id: d.company_id, created_by: uid() });
      if (!x.path || !inCompany(d.company_id, x.path)) fail('Ungültiges Foto.');
      if (!['meldung', 'erledigt'].includes(String(x.phase))) fail('Ungültige Art.');
      if (rowsOf('defect_photos').filter((y) => y.defect_id === d.id && y.phase === x.phase).length >= 6) fail('Höchstens 6 Fotos pro Meldung (und 6 beim Erledigen).');
      return;
    }
    if (t === 'defect_settings') {
      if (old) { x.company_id = old.company_id; x.created_at = old.created_at; }
      else if (rowsOf('defect_settings').some((y) => y.company_id === x.company_id)) fail('Die Kategorien gibt es schon.');
      const cats = [...new Set(ids(x.categories).map((c) => c.trim()).filter(Boolean))];
      if (cats.length > 40) fail('Höchstens 40 Kategorien.');
      if (cats.some((c) => c.length > 60)) fail('Eine Kategorie hat höchstens 60 Zeichen.');
      x.categories = cats; x.updated_at = new Date().toISOString();
      return;
    }
    if (t === 'defect_points') {
      // wie defect_points_guard: Schlüssel setzt die Datenbank, Kunde und Einsatzort der eigenen Firma
      if (old) { for (const k of ['company_id', 'created_by', 'created_at']) x[k] = old[k]; if (!pointTokenSet) x.token = old.token; }
      else Object.assign(x, { token: qrToken(), created_by: uid(), created_at: new Date().toISOString() });
      x.updated_at = new Date().toISOString();
      const name = String(x.name ?? '').trim(), place = String(x.place ?? '').trim(), category = String(x.category ?? '').trim();
      Object.assign(x, { name, place, category, active: x.active !== false });
      if (name.length < 2 || name.length > 80) fail('Bitte einen Namen mit 2 bis 80 Zeichen angeben.');
      if (place.length > 200 || category.length > 60) fail('Der Text ist zu lang.');
      if ((x.lat == null) !== (x.lng == null)) fail('Bitte den Punkt auf der Karte neu setzen.');
      if (x.site_id) {
        const st = rowsOf('sites').find((y) => y.id === x.site_id && y.company_id === x.company_id) ?? fail('Einsatzort nicht gefunden.');
        if (!x.customer_id) x.customer_id = st.customer_id;
        else if (st.customer_id !== x.customer_id) fail('Der Einsatzort gehört nicht zu diesem Kunden.');
      }
      if (x.customer_id && !rowsOf('customers').some((c) => c.id === x.customer_id && c.company_id === x.company_id)) fail('Kunde nicht gefunden.');
      return;
    }
    if (t !== 'defects') return;
    const edit = has('maengel', true);
    if (!old) {
      // wie defect_counters: eine gelöschte Nummer wird nie wieder vergeben
      const ctr = (S().defectNo ??= {}), cid = String(x.company_id);
      x.no = ctr[cid] = Math.max(ctr[cid] ?? 0, ...rowsOf('defects').filter((y) => y.company_id === x.company_id).map((y) => Number(y.no))) + 1;
      x.created_by = uid(); x.created_at = new Date().toISOString();
      Object.assign(x, { done_at: null, done_by: null, done_note: '' });
      if (defectFromQr) Object.assign(x, { source: 'qr', patrol_scan_id: null, status: 'neu', assignee_id: null, due_on: null, job_id: null });
      else {
        Object.assign(x, { point_id: null, reporter_name: '', reporter_contact: '' });
        if (!defectFromScan) { x.source = 'intern'; x.patrol_scan_id = null; }
      }
      if (!edit && !defectFromQr) Object.assign(x, { status: 'neu', assignee_id: null, due_on: null, job_id: null });
      else if (['erledigt', 'abgelehnt'].includes(String(x.status))) x.status = 'neu';
    } else {
      for (const k of ['company_id', 'no', 'created_by', 'created_at', 'source', 'patrol_scan_id', 'point_id', 'reporter_name', 'reporter_contact']) x[k] = old[k];
      for (const k of ['status', 'done_at', 'done_by', 'done_note']) x[k] = old[k]; // Status nur über defect_status
    }
    x.updated_at = new Date().toISOString();
    const title = String(x.title ?? '').trim(), description = String(x.description ?? '').trim(), category = String(x.category ?? '').trim(), place = String(x.place ?? '').trim();
    Object.assign(x, { title, description, category, place });
    if (title.length < 3 || title.length > 120) fail('Bitte einen Titel mit 3 bis 120 Zeichen angeben.');
    if (description.length > 2000) fail('Die Beschreibung ist zu lang (höchstens 2000 Zeichen).');
    if (category.length > 60 || place.length > 200) fail('Der Text ist zu lang.');
    if (!['tief', 'normal', 'hoch', 'dringend'].includes(String(x.priority))) fail('Ungültige Priorität.');
    if ((x.lat == null) !== (x.lng == null)) fail('Bitte den Punkt auf der Karte neu setzen.');
    if (x.lat != null && (!between(x.lat, 45.7, 47.9) || !between(x.lng, 5.9, 10.6))) fail('Der Punkt liegt ausserhalb der Schweiz.');
    if (x.customer_id && (!old || x.customer_id !== old.customer_id) && !rowsOf('customers').some((c) => c.id === x.customer_id && c.company_id === x.company_id)) fail('Kunde nicht gefunden.');
    if (x.assignee_id && (!old || x.assignee_id !== old.assignee_id) && !ctx.people().some((p) => p.id === x.assignee_id && p.company_id === x.company_id && p.active)) fail('Diese Person gibt es in Ihrer Firma nicht (mehr).');
    if (x.job_id && (!old || x.job_id !== old.job_id) && !rowsOf('jobs').some((j) => j.id === x.job_id && j.company_id === x.company_id)) fail('Auftrag nicht gefunden.');
  }
  function defectLog(old: Row | null, d: Row) {
    const pname = (id: unknown) => ctx.people().find((p) => p.id === id)?.full_name ?? '';
    if (!old) {
      defectEvent(d, 'erfasst', d.source === 'rundgang' ? 'aus einem Kontrollrundgang' : '');
      if (d.assignee_id) defectEvent(d, 'zuteilung', pname(d.assignee_id));
      if (d.due_on) defectEvent(d, 'frist', String(d.due_on).split('-').reverse().join('.'));
      return;
    }
    if (d.status !== old.status) {
      const l = ({ neu: 'Wieder geöffnet', in_arbeit: 'In Arbeit', erledigt: 'Erledigt', abgelehnt: 'Abgelehnt' } as Record<string, string>)[String(d.status)];
      defectEvent(d, 'status', l + (['erledigt', 'abgelehnt'].includes(String(d.status)) && d.done_note ? ': ' + String(d.done_note) : ''));
    }
    if ((d.assignee_id ?? null) !== (old.assignee_id ?? null)) defectEvent(d, 'zuteilung', d.assignee_id ? pname(d.assignee_id) : 'Niemand zugeteilt');
    if ((d.due_on ?? null) !== (old.due_on ?? null)) defectEvent(d, 'frist', d.due_on ? String(d.due_on).split('-').reverse().join('.') : 'Keine Frist');
    if (d.priority !== old.priority) defectEvent(d, 'prioritaet', PRIO_TXT[String(d.priority)]);
    if (d.job_id && d.job_id !== old.job_id) {
      const j = rowsOf('jobs').find((y) => y.id === d.job_id);
      if (j) defectEvent(d, 'auftrag', `${String(j.date).split('-').reverse().join('.')} ${String(j.start_time ?? '')} · ${String(j.title)}`);
    }
  }
  async function defectRpc(fn: string, a: Record<string, unknown>): Promise<unknown> {
    const co = myCo();
    if (fn === 'defect_point_new_token') {
      // wie defect_point_new_token in 0047_qr_fallen.sql: neuer Schlüssel, das alte Plakat gilt nicht mehr
      if (!co || !has('maengel', true)) fail('Keine Berechtigung für die Mängelmeldungen.');
      const pt = rowsOf('defect_points').find((y) => y.id === a.p_id && y.company_id === co) ?? fail('Meldepunkt nicht gefunden.');
      const x = { ...pt, token: qrToken() };
      pointTokenSet = true;
      try { defectGuard('defect_points', x, pt); } finally { pointTokenSet = false; }
      Object.assign(pt, x);
      await ctx.done();
      return pt.token;
    }
    if (fn === 'defect_from_scan') {
      if (!has('maengel')) fail('Kein Zugriff auf die Mängelmeldungen.');
      const sc = rowsOf('patrol_scans').find((y) => y.id === a.p_scan && y.company_id === co);
      const run = sc && rowsOf('patrol_runs').find((y) => y.id === sc.run_id);
      if (!sc || !run || !has('rundgaenge') || !allowed('patrol_runs', 'r', run)) fail('Scan nicht gefunden.');
      if (sc!.result !== 'mangel') fail('An diesem Kontrollpunkt wurde kein Mangel festgehalten.');
      const had = rowsOf('defects').find((y) => y.patrol_scan_id === sc!.id);
      if (had) return had.id;
      const at = new Date(String(sc!.scanned_at));
      const when = `${at.toLocaleDateString('de-CH', { timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: 'numeric' })} ${at.toLocaleTimeString('de-CH', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit' })}`;
      const x = { ...DEFAULTS.defects, id: newId(), company_id: co!, created_at: new Date().toISOString(), title: `Mangel bei «${String(sc!.cp_name)}»`.slice(0, 120),
        description: `${String(sc!.note)}\n\nKontrollrundgang «${String(run!.route_name)}» vom ${when} Uhr, ${String(run!.person_name)}`.trim(),
        place: String(sc!.cp_place ?? '').slice(0, 200), customer_id: rowsOf('customers').some((c) => c.id === run!.customer_id) ? run!.customer_id : null,
        source: 'rundgang', patrol_scan_id: sc!.id } as Row;
      defectFromScan = true;
      try { defectGuard('defects', x); } finally { defectFromScan = false; }
      rowsOf('defects').push(x);
      defectLog(null, x);
      if (sc!.photo_path) rowsOf('defect_photos').push({ id: newId(), company_id: co!, created_at: new Date().toISOString(), defect_id: x.id, path: sc!.photo_path, phase: 'meldung', created_by: uid() });
      await ctx.done();
      return x.id;
    }
    const d = rowsOf('defects').find((y) => y.id === a.p_id && y.company_id === co);
    if (!d || !has('maengel')) fail('Meldung nicht gefunden.');
    if (fn === 'defect_comment') {
      const txt = String(a.p_text ?? '').trim();
      if (!txt) fail('Bitte einen Kommentar eingeben.');
      if (String(a.p_text).length > 2000) fail('Der Kommentar ist zu lang (höchstens 2000 Zeichen).');
      defectEvent(d!, 'kommentar', txt);
      await ctx.done();
      return null;
    }
    if (fn === 'defect_status') {
      const st = String(a.p_status ?? ''), note = String(a.p_note ?? '');
      if (!['neu', 'in_arbeit', 'erledigt', 'abgelehnt'].includes(st)) fail('Ungültiger Status.');
      if (!has('maengel', true) && !(d!.assignee_id === uid() && ['in_arbeit', 'erledigt'].includes(st) && ['neu', 'in_arbeit'].includes(String(d!.status))))
        fail('Diesen Status darf nur setzen, wer die Mängelmeldungen bearbeiten darf.');
      if (st === d!.status) return null;
      if (st === 'abgelehnt' && note.trim().length < 3) fail('Bitte den Grund für die Ablehnung angeben.');
      if (note.length > 2000) fail('Die Bemerkung ist zu lang (höchstens 2000 Zeichen).');
      const prev = clone(d!);
      const fin = ['erledigt', 'abgelehnt'].includes(st);
      Object.assign(d!, { status: st, done_note: fin ? note.trim() : '', done_at: fin ? new Date().toISOString() : null, done_by: fin ? uid() : null, updated_at: new Date().toISOString() });
      defectLog(prev, d!);
      await ctx.done();
      return null;
    }
    return fail('Unbekannte Funktion.');
  }
  // Wachbuch (wie guard_entries_guard, guard_entry_photos_guard, guard_orders_guard und die Funktionen in 0038_wachbuch.sql)
  const GUARD_KINDS = ['vorkommnis', 'feststellung', 'info', 'uebergabe', 'dienstbeginn', 'dienstende'];
  const guardNote = (e: Row, kind: string, text: string) => rowsOf('guard_entry_notes').push({ id: newId(), company_id: e.company_id, created_at: new Date().toISOString(),
    entry_id: e.id, profile_id: uid() || null, person_name: ctx.me()?.full_name ?? '', kind, text });
  function guardGuard(t: Table, x: Row, old?: Row) {
    if (t === 'guard_entry_photos') {
      if (old) return;
      const e = rowsOf('guard_entries').find((y) => y.id === x.entry_id) ?? fail('Eintrag nicht gefunden.');
      Object.assign(x, { company_id: e.company_id, created_by: uid(), created_at: new Date().toISOString() });
      if (!x.path || !inCompany(e.company_id, x.path)) fail('Ungültiges Foto.');
      if (rowsOf('guard_entry_photos').filter((y) => y.entry_id === e.id).length >= 6) fail('Höchstens 6 Fotos pro Eintrag.');
      return;
    }
    if (t === 'guard_orders') {
      const now = new Date().toISOString();
      if (!old) Object.assign(x, { version: 1, created_by: uid(), created_at: now });
      else {
        Object.assign(x, { company_id: old.company_id, created_by: old.created_by, created_at: old.created_at });
        x.version = Number(old.version) + (x.title !== old.title || x.body !== old.body || (x.file_path ?? null) !== (old.file_path ?? null) ? 1 : 0);
      }
      Object.assign(x, { updated_by: uid(), updated_at: now, title: String(x.title ?? '').trim(), body: String(x.body ?? '').trim() });
      if (String(x.title).length < 3 || String(x.title).length > 120) fail('Bitte einen Titel mit 3 bis 120 Zeichen angeben.');
      if (String(x.body).length > 20000) fail('Der Text ist zu lang (höchstens 20 000 Zeichen).');
      if ((x.file_path == null) !== (x.file_name == null)) fail('Ungültige Datei.');
      if (!rowsOf('customers').some((c) => c.id === x.customer_id && c.company_id === x.company_id)) fail('Kunde nicht gefunden.');
      if (x.site_id && !rowsOf('sites').some((y) => y.id === x.site_id && y.company_id === x.company_id && y.customer_id === x.customer_id)) fail('Einsatzort nicht gefunden.');
      if (x.file_path && x.file_path !== (old?.file_path ?? null) && !inCompany(x.company_id, x.file_path)) fail('Ungültige Datei.');
      return;
    }
    if (t !== 'guard_entries' || old) return;
    // wie guard_counters: eine Nummer wird nie zweimal vergeben
    const ctr = (S().guardNo ??= {}), cid = String(x.company_id);
    x.no = ctr[cid] = Math.max(ctr[cid] ?? 0, ...rowsOf('guard_entries').filter((y) => y.company_id === x.company_id).map((y) => Number(y.no))) + 1;
    const now = Date.now();
    Object.assign(x, { created_by: uid(), person_name: ctx.me()?.full_name ?? '', created_at: new Date(now).toISOString(), voided_at: null, voided_by: null, void_reason: '' });
    x.occurred_at = x.occurred_at ? new Date(String(x.occurred_at)).toISOString() : new Date(now).toISOString();
    if (Date.parse(String(x.occurred_at)) > now + 5 * 6e4) fail('Der Zeitpunkt liegt in der Zukunft. Bitte prüfen.');
    if (Date.parse(String(x.occurred_at)) < now - 7 * 864e5) fail('Der Zeitpunkt darf höchstens 7 Tage zurückliegen.');
    const title = String(x.title ?? '').trim(), body = String(x.body ?? '').trim(), category = String(x.category ?? '').trim();
    Object.assign(x, { title, body, category });
    if (!GUARD_KINDS.includes(String(x.kind))) fail('Ungültige Art.');
    if (!['normal', 'wichtig', 'kritisch'].includes(String(x.priority))) fail('Ungültige Priorität.');
    if (title.length < 3 || title.length > 120) fail('Bitte einen Titel mit 3 bis 120 Zeichen angeben.');
    if (body.length > 4000) fail('Der Text ist zu lang (höchstens 4000 Zeichen).');
    if (category.length > 60) fail('Die Kategorie ist zu lang.');
    const sv = [...new Set(ids(x.services))].sort();
    if (sv.some((v) => !['polizei', 'feuerwehr', 'sanitaet'].includes(v))) fail('Ungültige Angabe bei «Beigezogen».');
    x.services = sv;
    if ((x.lat == null) !== (x.lng == null)) fail('Ungültiger Standort.');
    if (x.lat != null && (!between(x.lat, 45.7, 47.9) || !between(x.lng, 5.9, 10.6))) fail('Der Standort liegt ausserhalb der Schweiz.');
    let cust = '', site = '';
    if (x.customer_id) cust = String((rowsOf('customers').find((c) => c.id === x.customer_id && c.company_id === x.company_id) ?? fail('Kunde nicht gefunden.')).name);
    if (x.site_id) site = String((rowsOf('sites').find((y) => y.id === x.site_id && y.company_id === x.company_id && y.customer_id === x.customer_id) ?? fail('Einsatzort nicht gefunden.')).name ?? '').trim();
    x.object_name = [cust, site].filter(Boolean).join(' · ').slice(0, 250);
  }
  async function guardRpc(fn: string, a: Record<string, unknown>): Promise<unknown> {
    const co = myCo();
    if (fn === 'guard_order_ack') {
      const o = rowsOf('guard_orders').find((y) => y.id === a.p_id && y.company_id === co);
      if (!o || !has('wachbuch')) fail('Dienstanweisung nicht gefunden.');
      const acks = rowsOf('guard_order_acks');
      if (!acks.some((y) => y.order_id === o!.id && y.profile_id === uid() && y.version === o!.version))
        acks.push({ order_id: o!.id, company_id: o!.company_id, profile_id: uid(), version: o!.version, person_name: ctx.me()?.full_name ?? '', acked_at: new Date().toISOString() } as unknown as Row);
      await ctx.done();
      return o!.version;
    }
    const e = rowsOf('guard_entries').find((y) => y.id === a.p_id && y.company_id === co);
    if (!e || !has('wachbuch')) fail('Eintrag nicht gefunden.');
    if (fn === 'guard_note') {
      const txt = String(a.p_text ?? '');
      if (txt.trim().length < 2) fail('Bitte den Nachtrag eingeben.');
      if (txt.length > 2000) fail('Der Nachtrag ist zu lang (höchstens 2000 Zeichen).');
      guardNote(e!, 'nachtrag', txt.trim());
    } else if (fn === 'guard_void') {
      const why = String(a.p_reason ?? '');
      if (e!.voided_at) fail('Dieser Eintrag ist schon storniert.');
      if (!has('wachbuch', true) && !(e!.created_by === uid() && Date.now() - Date.parse(String(e!.created_at)) < 30 * 6e4))
        fail('Eigene Einträge lassen sich nur in den ersten 30 Minuten stornieren. Schreiben Sie einen Nachtrag oder wenden Sie sich an die Einsatzleitung.');
      if (why.trim().length < 3) fail('Bitte den Grund für das Stornieren angeben.');
      if (why.length > 500) fail('Der Grund ist zu lang (höchstens 500 Zeichen).');
      Object.assign(e!, { voided_at: new Date().toISOString(), voided_by: uid(), void_reason: why.trim() });
      guardNote(e!, 'storno', why.trim());
    } else if (fn === 'guard_visible') {
      if (!has('wachbuch', true)) fail('Das darf nur, wer das Wachbuch bearbeiten darf.');
      const on = a.p_on === true;
      if (e!.customer_visible === on) return null;
      e!.customer_visible = on;
      guardNote(e!, on ? 'kunde_an' : 'kunde_aus', '');
    } else if (fn === 'guard_read') {
      if (e!.created_by === uid()) fail('Den eigenen Eintrag müssen Sie nicht bestätigen.');
      if (!rowsOf('guard_entry_notes').some((y) => y.entry_id === e!.id && y.profile_id === uid() && y.kind === 'gelesen')) guardNote(e!, 'gelesen', '');
    } else return fail('Unbekannte Funktion.');
    await ctx.done();
    return null;
  }
  // Schlüssel (wie key_items_guard, key_items_created, key_items_nodelete und die Funktionen in 0039_schluessel.sql)
  const KEY_KINDS = ['schluessel', 'bund', 'badge', 'karte', 'fernbedienung', 'code', 'andere'];
  const keyNo = (x: Row) => `S-${String(x.no)}`;
  function keyLog(k: Row, kind: string, o: { batch?: string | null; to?: unknown; toName?: string; from?: string; due?: unknown; note?: string; sign?: unknown; signer?: string }) {
    rowsOf('key_moves').push({ id: newId(), company_id: k.company_id, key_id: k.id, batch: o.batch ?? null, kind, to_id: o.to ?? null, to_name: String(o.toName ?? '').slice(0, 160),
      from_name: String(o.from ?? '').slice(0, 160), due_at: o.due ?? null, note: String(o.note ?? '').trim().slice(0, 1000), sign_path: o.sign ?? null,
      signer: String(o.signer ?? '').trim().slice(0, 120), profile_id: uid() || null, person_name: ctx.me()?.full_name ?? '', created_at: new Date().toISOString() });
  }
  function keyGuard(t: Table, x: Row, old?: Row) {
    if (t !== 'key_items') return;
    const now = new Date().toISOString();
    if (old) {
      // Bearbeiten: nur Angaben zum Schlüssel, nie wer ihn hat
      for (const k of ['company_id', 'no', 'status', 'holder_id', 'holder_name', 'out_at', 'due_at', 'checked_at', 'created_by', 'created_at', 'object_name']) x[k] = old[k];
    } else {
      // wie key_counters: eine Nummer wird nie zweimal vergeben
      const ctr = (S().keyNo ??= {}), cid = String(x.company_id);
      x.no = ctr[cid] = Math.max(ctr[cid] ?? 0, ...rowsOf('key_items').filter((y) => y.company_id === x.company_id).map((y) => Number(y.no))) + 1;
      Object.assign(x, { status: 'da', holder_id: null, holder_name: '', out_at: null, due_at: null, checked_at: null, created_by: uid(), created_at: now });
    }
    x.updated_at = now;
    Object.assign(x, { label: String(x.label ?? '').trim(), storage: String(x.storage ?? '').trim(), notes: String(x.notes ?? '').trim() });
    if (String(x.label).length < 2 || String(x.label).length > 120) fail('Bitte eine Bezeichnung mit 2 bis 120 Zeichen angeben.');
    if (!KEY_KINDS.includes(String(x.kind))) fail('Ungültige Art.');
    if (!Number.isInteger(Number(x.qty)) || Number(x.qty) < 1 || Number(x.qty) > 99) fail('Die Anzahl liegt zwischen 1 und 99.');
    x.qty = Number(x.qty);
    if (String(x.storage).length > 120) fail('Die Aufbewahrung ist zu lang (höchstens 120 Zeichen).');
    if (String(x.notes).length > 2000) fail('Die Notiz ist zu lang (höchstens 2000 Zeichen).');
    if (x.site_id && !x.customer_id) x.customer_id = rowsOf('sites').find((y) => y.id === x.site_id && y.company_id === x.company_id)?.customer_id ?? null;
    let cust = '', site = '';
    if (x.customer_id) cust = String((rowsOf('customers').find((c) => c.id === x.customer_id && c.company_id === x.company_id) ?? fail('Kunde nicht gefunden.')).name);
    if (x.site_id) site = String((rowsOf('sites').find((y) => y.id === x.site_id && y.company_id === x.company_id && y.customer_id === x.customer_id) ?? fail('Einsatzort nicht gefunden.')).name ?? '').trim();
    if (!old || (x.customer_id ?? null) !== (old.customer_id ?? null) || (x.site_id ?? null) !== (old.site_id ?? null)) x.object_name = [cust, site].filter(Boolean).join(' · ').slice(0, 250);
    if (x.photo_path && x.photo_path !== (old?.photo_path ?? null) && !inCompany(x.company_id, x.photo_path)) fail('Ungültiges Foto.');
  }
  /** «geändert» im Verlauf, wie im Trigger */
  function keyChanged(o: Row, n: Row) {
    const what: string[] = [];
    const or = (v: unknown) => String(v ?? '') || 'ohne';
    if (o.label !== n.label) what.push(`Bezeichnung: ${String(o.label)} → ${String(n.label)}`);
    if (o.object_name !== n.object_name) what.push(`Objekt: ${or(o.object_name)} → ${or(n.object_name)}`);
    if (o.storage !== n.storage) what.push(`Aufbewahrung: ${or(o.storage)} → ${or(n.storage)}`);
    if (Number(o.qty) !== Number(n.qty)) what.push(`Anzahl: ${String(o.qty)} → ${String(n.qty)}`);
    if (o.kind !== n.kind) what.push('Art geändert');
    if ((o.photo_path ?? null) !== (n.photo_path ?? null)) what.push('Foto geändert');
    if (what.length) keyLog(n, 'geaendert', { note: what.join('; ') });
  }
  // Zählerstände (wie meters_guard, meter_readings_guard und meter_readings_after in 0041_zaehler.sql)
  const METER_KINDS = ['strom', 'wasser', 'warmwasser', 'gas', 'waerme', 'kaelte', 'oel', 'pv', 'andere'];
  const METER_CYCLES = ['woche', 'monat', 'quartal', 'halbjahr', 'jahr', 'keins'];
  /** Zahl wie in den Fehlermeldungen der Datenbank: 12’345.6 */
  const mNum = (v: unknown) => { const [i, f = ''] = Math.abs(Number(v)).toFixed(3).split('.'); const fr = f.replace(/0+$/, ''); return i.replace(/\B(?=(\d{3})+(?!\d))/g, '’') + (fr ? '.' + fr : ''); };
  const mWhen = (iso: unknown) => new Date(String(iso)).toLocaleString('de-CH', { timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '');
  function meterGuard(t: Table, x: Row, old?: Row) {
    if (t === 'meters') {
      const now = new Date().toISOString();
      if (old) {
        for (const k of ['company_id', 'no', 'last_value', 'last_at', 'created_by', 'created_at', 'object_name']) x[k] = old[k];
        if (x.mode !== old.mode && rowsOf('meter_readings').some((r) => r.meter_id === old.id)) fail('Zählwerk oder Füllstand lässt sich nach der ersten Ablesung nicht mehr umstellen.');
      } else {
        const ctr = (S().meterNo ??= {}), cid = String(x.company_id);
        x.no = ctr[cid] = Math.max(ctr[cid] ?? 0, ...rowsOf('meters').filter((y) => y.company_id === x.company_id).map((y) => Number(y.no))) + 1;
        Object.assign(x, { last_value: null, last_at: null, created_by: uid(), created_at: now });
      }
      x.updated_at = now;
      for (const k of ['label', 'unit', 'meter_no', 'location', 'notes']) x[k] = String(x[k] ?? '').trim();
      if (String(x.label).length < 2 || String(x.label).length > 120) fail('Bitte eine Bezeichnung mit 2 bis 120 Zeichen angeben.');
      if (!METER_KINDS.includes(String(x.kind))) fail('Ungültige Art.');
      if (x.mode !== 'zaehler' && x.mode !== 'bestand') fail('Ungültige Messart.');
      if (!METER_CYCLES.includes(String(x.cycle))) fail('Ungültiges Intervall.');
      if (String(x.unit).length < 1 || String(x.unit).length > 12) fail('Bitte eine Einheit angeben (höchstens 12 Zeichen).');
      const fac = Number(x.factor ?? 1);
      x.factor = fac;
      if (!(fac > 0 && fac <= 100000)) fail('Der Faktor liegt zwischen 0 und 100’000.');
      if (String(x.meter_no).length > 60 || String(x.location).length > 120) fail('Zählernummer oder Standort ist zu lang.');
      if (String(x.notes).length > 2000) fail('Die Notiz ist zu lang (höchstens 2000 Zeichen).');
      x.capacity = x.mode === 'zaehler' || x.capacity == null || x.capacity === '' ? null : Number(x.capacity);
      if (x.capacity != null && !(Number(x.capacity) > 0 && Number(x.capacity) < 1e9)) fail('Bitte einen gültigen Tankinhalt angeben.');
      x.active = x.active !== false;
      if (x.site_id && !x.customer_id) x.customer_id = rowsOf('sites').find((y) => y.id === x.site_id && y.company_id === x.company_id)?.customer_id ?? null;
      let cust = '', site = '';
      if (x.customer_id) cust = String((rowsOf('customers').find((c) => c.id === x.customer_id && c.company_id === x.company_id) ?? fail('Kunde nicht gefunden.')).name);
      if (x.site_id) site = String((rowsOf('sites').find((y) => y.id === x.site_id && y.company_id === x.company_id && y.customer_id === x.customer_id) ?? fail('Einsatzort nicht gefunden.')).name ?? '').trim();
      if (!old || (x.customer_id ?? null) !== (old.customer_id ?? null) || (x.site_id ?? null) !== (old.site_id ?? null)) x.object_name = [cust, site].filter(Boolean).join(' · ').slice(0, 250);
      return;
    }
    if (t !== 'meter_readings') return;
    if (old) {
      for (const k of ['company_id', 'meter_id', 'profile_id', 'person_name', 'created_at']) x[k] = old[k];
      if (x.kind !== old.kind) fail('Die Art der Ablesung lässt sich nicht ändern.');
      x.updated_at = new Date().toISOString();
    }
    const m = rowsOf('meters').find((y) => y.id === x.meter_id && y.company_id === myCo());
    if (!m || !has('zaehler')) return fail('Messstelle nicht gefunden.');
    if (!old) {
      Object.assign(x, { company_id: m.company_id, profile_id: uid(), person_name: ctx.me()?.full_name ?? '', created_at: new Date().toISOString(), updated_at: null });
      if (!m.active) fail('Diese Messstelle ist stillgelegt.');
    }
    if (!['ablesung', 'wechsel', 'lieferung'].includes(String(x.kind))) fail('Ungültige Art.');
    x.note = String(x.note ?? '').trim(); x.new_meter_no = String(x.new_meter_no ?? '').trim();
    if (String(x.note).length > 500 || String(x.new_meter_no).length > 60) fail('Die Notiz ist zu lang (höchstens 500 Zeichen).');
    const v = Number(x.value);
    x.value = v;
    if (!Number.isFinite(v) || v < 0 || v >= 1e12) fail('Bitte einen gültigen Stand angeben.');
    x.read_at = new Date(x.read_at ? String(x.read_at) : Date.now()).toISOString();
    const t0 = Date.parse(String(x.read_at));
    if (t0 > Date.now() + 10 * 6e4) fail('Der Zeitpunkt der Ablesung liegt in der Zukunft.');
    if (t0 < Date.parse('2000-01-01T00:00:00Z')) fail('Bitte einen gültigen Zeitpunkt angeben.');
    if (x.photo_path && x.photo_path !== (old?.photo_path ?? null) && !inCompany(x.company_id, x.photo_path)) fail('Ungültiges Foto.');
    const mine = rowsOf('meter_readings').filter((r) => r.meter_id === x.meter_id && r.id !== x.id);
    if (mine.some((r) => Date.parse(String(r.read_at)) === t0 && (r.kind === 'lieferung') === (x.kind === 'lieferung'))) fail('Für diesen Zeitpunkt gibt es schon eine Ablesung.');
    if (x.kind === 'lieferung') {
      if (m.mode !== 'bestand') fail('Lieferungen gibt es nur bei einem Füllstand (z. B. Heizöltank).');
      if (!(v > 0)) fail('Bitte die gelieferte Menge angeben.');
      x.old_value = null; x.new_meter_no = '';
      return;
    }
    if (x.kind === 'wechsel') {
      if (!has('zaehler', true)) fail('Einen Zählerwechsel erfasst nur, wer die Zählerstände bearbeiten darf.');
      if (m.mode !== 'zaehler') fail('Einen Zählerwechsel gibt es nur bei einem Zählwerk.');
      if (x.old_value == null || x.old_value === '') fail('Bitte den Endstand des alten Zählers angeben.');
      const ov = Number(x.old_value);
      x.old_value = ov;
      if (!Number.isFinite(ov) || ov < 0 || ov >= 1e12) fail('Bitte den Endstand des alten Zählers angeben.');
    } else { x.old_value = null; x.new_meter_no = ''; }
    if (m.mode === 'bestand') return;
    const line = mine.filter((r) => r.kind !== 'lieferung').sort((a, b) => Date.parse(String(a.read_at)) - Date.parse(String(b.read_at)));
    const prev = [...line].reverse().find((r) => Date.parse(String(r.read_at)) < t0), next = line.find((r) => Date.parse(String(r.read_at)) > t0);
    const base = x.kind === 'wechsel' ? Number(x.old_value) : Number(x.value);
    if (prev && base < Number(prev.value)) {
      fail(`Der Stand ${mNum(base)} ist kleiner als die Ablesung vom ${mWhen(prev.read_at)} (${mNum(prev.value)}). Ein Zählwerk läuft nicht rückwärts. Bei einem neuen Zähler «Zählerwechsel» wählen.`);
    }
    const nv = next ? Number(next.kind === 'wechsel' ? next.old_value : next.value) : null;
    if (next && nv != null && Number(x.value) > nv) fail(`Der Stand ${mNum(x.value)} ist grösser als die spätere Ablesung vom ${mWhen(next.read_at)} (${mNum(nv)}).`);
  }
  /** Letzten Stand der Messstelle nachführen; nach einem Zählerwechsel die neue Zählernummer übernehmen */
  function meterSync(meterId: unknown, wechsel?: Row) {
    const m = rowsOf('meters').find((y) => y.id === meterId);
    if (!m) return;
    const last = rowsOf('meter_readings').filter((r) => r.meter_id === meterId && r.kind !== 'lieferung')
      .sort((a, b) => Date.parse(String(b.read_at)) - Date.parse(String(a.read_at)) || String(b.created_at).localeCompare(String(a.created_at)))[0];
    m.last_value = last ? Number(last.value) : null;
    m.last_at = last ? last.read_at : null;
    if (wechsel?.kind === 'wechsel' && wechsel.new_meter_no) m.meter_no = wechsel.new_meter_no;
  }
  // Objektbuch (wie obj_books_guard, obj_rooms_guard, obj_tasks_guard und obj_calc_guard in 0042_objektbuch.sql)
  const OBJ_KINDS = ['buero', 'sitzung', 'empfang', 'korridor', 'treppe', 'lift', 'sanitaer', 'garderobe', 'kueche', 'aufenthalt', 'lager', 'technik', 'schule', 'praxis', 'wohnen', 'aussen', 'garage', 'andere'];
  const OBJ_COVERS = ['', 'teppich', 'elastisch', 'stein', 'holz', 'beton', 'andere'];
  const OBJ_FREQS = ['woche', 'monat', 'quartal', 'jahr', 'bedarf'];
  const objNum = (v: unknown, what: string, min: number, max: number, open = false) => {
    const n = Number(v);
    if (!Number.isFinite(n) || (open ? n <= min : n < min) || n > max) fail(what);
    return n;
  };
  function objGuard(t: Table, x: Row, old?: Row) {
    const trim = (...ks: string[]) => { for (const k of ks) x[k] = String(x[k] ?? '').trim(); };
    if (t === 'obj_books') {
      const now = new Date().toISOString();
      if (old) for (const k of ['company_id', 'created_by', 'created_at', 'object_name']) x[k] = old[k];
      else Object.assign(x, { created_by: uid(), created_at: now });
      x.updated_at = now;
      trim('title', 'contact', 'access', 'work_hours', 'waste', 'storage', 'notes');
      const lim: [string, number][] = [['contact', 500], ['access', 1000], ['work_hours', 300], ['waste', 1000], ['storage', 500], ['notes', 4000]];
      if (String(x.title).length < 2 || String(x.title).length > 120) fail('Bitte einen Titel mit 2 bis 120 Zeichen angeben.');
      for (const [k, n] of lim) if (String(x[k]).length > n) fail(`Der Text ist zu lang (höchstens ${n} Zeichen).`);
      x.active = x.active !== false;
      if (x.site_id && !x.customer_id) x.customer_id = rowsOf('sites').find((y) => y.id === x.site_id && y.company_id === x.company_id)?.customer_id ?? null;
      let cust = '', site = '';
      if (x.customer_id) cust = String((rowsOf('customers').find((c) => c.id === x.customer_id && c.company_id === x.company_id) ?? fail('Kunde nicht gefunden.')).name);
      if (x.site_id) site = String((rowsOf('sites').find((y) => y.id === x.site_id && y.company_id === x.company_id && y.customer_id === x.customer_id) ?? fail('Einsatzort nicht gefunden.')).name ?? '').trim();
      if (!old || (x.customer_id ?? null) !== (old.customer_id ?? null) || (x.site_id ?? null) !== (old.site_id ?? null)) x.object_name = [cust, site].filter(Boolean).join(' · ').slice(0, 250);
      return;
    }
    if (t !== 'obj_rooms' && t !== 'obj_tasks' && t !== 'obj_calc') return;
    if (old) for (const k of ['book_id', 'company_id', 'created_at']) x[k] = old[k];
    const b = rowsOf('obj_books').find((y) => y.id === x.book_id && y.company_id === myCo());
    if (!b) return fail('Objektbuch nicht gefunden.');
    x.company_id = b.company_id;
    if (t === 'obj_rooms') {
      trim('floor', 'name', 'notes');
      if (!String(x.name) || String(x.name).length > 120 || String(x.floor).length > 40) fail('Bitte den Raum angeben (höchstens 120 Zeichen).');
      if (!OBJ_KINDS.includes(String(x.kind))) fail('Ungültige Raumart.');
      x.cover = String(x.cover ?? '');
      if (!OBJ_COVERS.includes(String(x.cover))) fail('Ungültiger Bodenbelag.');
      x.area = x.area == null || x.area === '' ? null : objNum(x.area, 'Bitte eine gültige Fläche angeben.', 0, 999999.99, true);
      if (String(x.notes).length > 500) fail('Die Bemerkung ist zu lang (höchstens 500 Zeichen).');
      x.sort = Math.round(Number(x.sort) || 0);
      return;
    }
    if (t === 'obj_calc') {
      if (!old && rowsOf('obj_calc').some((y) => y.book_id === x.book_id)) fail('Für dieses Objektbuch gibt es schon eine Kalkulation.');
      x.rate = objNum(x.rate ?? 0, 'Der Stundensatz liegt zwischen 0 und 1000 Franken.', 0, 1000);
      x.extra_pct = objNum(x.extra_pct ?? 0, 'Der Zuschlag liegt zwischen −50 und 300 %.', -50, 300);
      x.material = objNum(x.material ?? 0, 'Bitte einen gültigen Betrag für Material angeben.', 0, 1000000);
      trim('notes');
      if (String(x.notes).length > 1000) fail('Die Notiz ist zu lang (höchstens 1000 Zeichen).');
      x.updated_by = uid(); x.updated_at = new Date().toISOString();
      return;
    }
    trim('title', 'notes');
    x.updated_at = new Date().toISOString();
    if (String(x.title).length < 2 || String(x.title).length > 200) fail('Bitte die Leistung mit 2 bis 200 Zeichen beschreiben.');
    if (String(x.notes).length > 500) fail('Die Bemerkung ist zu lang (höchstens 500 Zeichen).');
    if (!OBJ_FREQS.includes(String(x.freq))) fail('Ungültiges Intervall.');
    if (x.room_kind != null && !OBJ_KINDS.includes(String(x.room_kind))) fail('Ungültige Raumart.');
    if (x.room_id) {
      if (!rowsOf('obj_rooms').some((r) => r.id === x.room_id && r.book_id === x.book_id)) fail('Raum nicht gefunden.');
      x.room_kind = null;
    } else x.room_id = null;
    x.room_kind ??= null;
    x.times = objNum(x.times ?? 1, 'Die Anzahl liegt zwischen 1 und 31.', 1, 31);
    x.every = objNum(x.every ?? 1, 'Der Rhythmus liegt zwischen 1 und 12.', 1, 12);
    x.minutes = objNum(x.minutes ?? 0, 'Die Minuten liegen zwischen 0 und 6000.', 0, 6000);
    x.perf = x.perf == null || x.perf === '' ? null : objNum(x.perf, 'Der Leistungswert ist grösser als 0.', 0, 100000, true);
    const days = (Array.isArray(x.days) ? x.days : []).map(Number);
    if (days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) fail('Ungültiger Wochentag.');
    if (x.freq === 'woche') {
      x.days = [...new Set(days)].sort((a, b) => a - b);
      if ((x.days as number[]).length) x.times = (x.days as number[]).length;
      if (Number(x.times) > 7) fail('Höchstens 7 Mal pro Woche.');
    } else x.days = [];
    if (x.freq === 'bedarf') { x.times = 1; x.every = 1; }
    x.sort = Math.round(Number(x.sort) || 0);
  }
  // Qualitätskontrolle (wie qc_list, qc_score, qc_clean_items, qc_templates_guard und qc_checks_guard in 0043_qualitaet.sql)
  const QC_KINDS = ['reinigung', 'abnahme', 'allgemein'];
  type QcRowD = { c: string; r: string | null; n: string; p: string | null };
  type QcAreaD = { name: string; rows: QcRowD[] };
  const qcList = (v: unknown, what: string) => {
    const out: string[] = [];
    for (const y of Array.isArray(v) ? v : []) { const s = String(y ?? '').trim(); if (s && !out.includes(s)) out.push(s); }
    if (out.some((y) => y.length > 120)) fail(`${what}: höchstens 120 Zeichen pro Eintrag.`);
    return out;
  };
  const qcScore = (items: QcAreaD[]) => {
    const w = items.flatMap((a) => a.rows).map((r): number | null => (r.r === 'ok' ? 1 : r.r === 'leicht' ? 0.5 : r.r === 'schwer' ? 0 : null)).filter((y): y is number => y !== null);
    return w.length ? Math.round((1000 * w.reduce((s, y) => s + y, 0)) / w.length) / 10 : null;
  };
  const qcObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  function qcItems(co: unknown, items: unknown, old: unknown): QcAreaD[] {
    if (!Array.isArray(items)) return fail('Ungültige Bewertung.');
    if (items.length > 80) fail('Höchstens 80 Räume oder Bereiche pro Kontrolle.');
    // Fotos, die schon in der Kontrolle waren, bleiben gültig
    const oldP = new Set((Array.isArray(old) ? old : []).flatMap((a) => (qcObj(a) && Array.isArray(a.rows) ? a.rows : []))
      .map((r) => (qcObj(r) && typeof r.p === 'string' ? r.p : null)).filter(Boolean));
    let all = 0;
    const out = items.map((a): QcAreaD => {
      if (!qcObj(a) || typeof a.name !== 'string' || !Array.isArray(a.rows)) return fail('Ungültige Bewertung.');
      const name = a.name.trim();
      if (name.length < 1 || name.length > 120) fail('Jeder Raum braucht einen Namen (höchstens 120 Zeichen).');
      if (!a.rows.length) fail(`Raum «${name}»: mindestens ein Kriterium.`);
      if (a.rows.length > 40) fail(`Raum «${name}»: höchstens 40 Kriterien.`);
      const rows = a.rows.map((x): QcRowD => {
        if (!qcObj(x) || typeof x.c !== 'string') return fail('Ungültige Bewertung.');
        const c = x.c.trim();
        if (c.length < 1 || c.length > 120) fail('Jedes Kriterium braucht einen Namen (höchstens 120 Zeichen).');
        const r = typeof x.r === 'string' ? x.r : null;
        if (r !== null && !['ok', 'leicht', 'schwer', 'na'].includes(r)) fail('Ungültige Bewertung.');
        const n = typeof x.n === 'string' ? x.n.trim() : '';
        if (n.length > 500) fail('Bemerkung: höchstens 500 Zeichen.');
        const ph = typeof x.p === 'string' ? x.p : null;
        if (ph !== null && (ph.length > 300 || (!oldP.has(ph) && !inCompany(co, ph)))) fail('Ungültiges Foto.');
        return { c, r, n, p: ph };
      });
      all += rows.length;
      return { name, rows };
    });
    if (all > 1500) fail('Höchstens 1500 Punkte pro Kontrolle.');
    return out;
  }
  function qcGuard(t: Table, x: Row, old?: Row) {
    const now = new Date().toISOString();
    const trim = (...ks: string[]) => { for (const k of ks) x[k] = String(x[k] ?? '').trim(); };
    const target = () => { const n = Number(x.target ?? 85); if (!Number.isInteger(n) || n < 50 || n > 100) fail('Der Zielwert liegt zwischen 50 und 100 %.'); x.target = n; };
    if (t === 'qc_templates') {
      if (old) for (const k of ['company_id', 'created_by', 'created_at']) x[k] = old[k];
      else Object.assign(x, { created_by: uid(), created_at: now });
      trim('name', 'notes');
      if (String(x.name).length < 2 || String(x.name).length > 120) fail('Bitte einen Namen mit 2 bis 120 Zeichen angeben.');
      if (String(x.notes).length > 1000) fail('Der Hinweis ist zu lang (höchstens 1000 Zeichen).');
      if (!QC_KINDS.includes(String(x.kind))) fail('Ungültige Art.');
      target();
      x.areas = qcList(x.areas, 'Räume');
      x.criteria = qcList(x.criteria, 'Kriterien');
      if (!(x.criteria as string[]).length) fail('Bitte mindestens ein Kriterium angeben.');
      if ((x.criteria as string[]).length > 30) fail('Höchstens 30 Kriterien pro Vorlage.');
      if ((x.areas as string[]).length > 80) fail('Höchstens 80 Räume pro Vorlage.');
      x.active = x.active !== false;
      x.updated_at = now;
      return;
    }
    if (t !== 'qc_checks') return;
    if (old && old.status === 'abgeschlossen') {
      // Abgeschlossen: gesperrt, nur die Nacharbeit (Auftrag) lässt sich verknüpfen; wieder öffnen nur mit «bearbeiten»
      const job = x.job_id ?? null;
      if (x.status === 'offen') {
        if (!has('qualitaet', true)) fail('Eine abgeschlossene Kontrolle öffnet nur, wer die Qualitätskontrolle bearbeiten darf.');
        Object.assign(x, old, { status: 'offen', score: null, closed_at: null, closed_by: null, sign_path: null, signer_name: '' });
      } else Object.assign(x, old);
      if (job !== (old.job_id ?? null) && job !== null && !rowsOf('jobs').some((j) => j.id === job && j.company_id === old.company_id)) fail('Auftrag nicht gefunden.');
      x.job_id = job; x.updated_at = now;
      return;
    }
    if (old) {
      for (const k of ['company_id', 'created_by', 'created_at', 'inspector_id', 'inspector_name', 'template_id', 'kind', 'object_name', 'job_id']) x[k] = old[k];
    } else {
      Object.assign(x, { created_by: uid(), inspector_id: uid(), inspector_name: ctx.me()?.full_name ?? '', created_at: now, job_id: null });
      if (x.template_id && !rowsOf('qc_templates').some((y) => y.id === x.template_id && y.company_id === x.company_id)) fail('Vorlage nicht gefunden.');
      if (!QC_KINDS.includes(String(x.kind))) fail('Ungültige Art.');
    }
    trim('title', 'present', 'note', 'signer_name');
    if (String(x.title).length < 2 || String(x.title).length > 120) fail('Bitte einen Titel mit 2 bis 120 Zeichen angeben.');
    if (String(x.present).length > 200 || String(x.note).length > 2000 || String(x.signer_name).length > 120) fail('Der Text ist zu lang.');
    target();
    const lim = new Date(); lim.setDate(lim.getDate() + 366);
    const max = `${lim.getFullYear()}-${String(lim.getMonth() + 1).padStart(2, '0')}-${String(lim.getDate()).padStart(2, '0')}`;
    if (!x.checked_on) { const d = new Date(); x.checked_on = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x.checked_on)) || String(x.checked_on) < '2000-01-01' || String(x.checked_on) > max) fail('Bitte ein gültiges Datum angeben.');
    if (x.site_id && !x.customer_id) x.customer_id = rowsOf('sites').find((y) => y.id === x.site_id && y.company_id === x.company_id)?.customer_id ?? null;
    let cust = '', site = '';
    if (x.customer_id) cust = String((rowsOf('customers').find((c) => c.id === x.customer_id && c.company_id === x.company_id) ?? fail('Kunde nicht gefunden.')).name);
    if (x.site_id) site = String((rowsOf('sites').find((y) => y.id === x.site_id && y.company_id === x.company_id && y.customer_id === x.customer_id) ?? fail('Einsatzort nicht gefunden.')).name ?? '').trim();
    if (!old || (x.customer_id ?? null) !== (old.customer_id ?? null) || (x.site_id ?? null) !== (old.site_id ?? null)) x.object_name = [cust, site].filter(Boolean).join(' · ').slice(0, 250);
    const items = qcItems(x.company_id, x.items ?? [], old ? old.items : null);
    x.items = items;
    if (x.status === 'abgeschlossen') {
      const open = items.flatMap((a) => a.rows).filter((r) => r.r === null).length;
      if (!items.length) fail('Die Kontrolle hat noch keine Räume.');
      if (open) fail(`Bitte zuerst alle Punkte bewerten (${open} offen).`);
      x.score = qcScore(items);
      if (x.score == null) fail('Mindestens ein Punkt muss bewertet sein (nicht alles «nicht vorhanden»).');
      if (x.sign_path) {
        if (!inCompany(x.company_id, x.sign_path)) fail('Ungültige Unterschrift.');
        if (!x.signer_name) fail('Bitte den Namen der Person angeben, die unterschreibt.');
      } else { x.sign_path = null; x.signer_name = ''; }
      x.closed_at = now; x.closed_by = uid();
    } else if (x.status === 'offen') {
      Object.assign(x, { score: null, closed_at: null, closed_by: null, sign_path: null, signer_name: '' });
    } else fail('Ungültiger Status.');
    x.updated_at = now;
  }
  // Anlagen beim Kunden (wie machines_place_guard, jobs_machine_guard, service_logs_job_guard und jobs_machine_done in 0045_anlagen.sql)
  function plantGuard(t: Table, x: Row, old?: Row) {
    if (t === 'machines') {
      x.maker = squash(x.maker) || null; x.model = squash(x.model) || null;
      if (String(x.maker ?? '').length > 120 || String(x.model ?? '').length > 120) fail('Hersteller und Modell: höchstens 120 Zeichen.');
      if (x.built_year != null && !(Number.isInteger(Number(x.built_year)) && Number(x.built_year) >= 1900 && Number(x.built_year) <= 2100)) fail('Baujahr: 1900 bis 2100.');
      if (x.built_year != null) x.built_year = Number(x.built_year);
      x.customer_id ||= null; x.site_id ||= null; x.warranty_until ||= null;
      if (old && x.customer_id === (old.customer_id ?? null) && x.site_id === (old.site_id ?? null)) return;
      if (x.customer_id && !rowsOf('customers').some((c) => c.id === x.customer_id && c.company_id === x.company_id)) fail('Kunde nicht gefunden.');
      if (x.site_id) {
        const s = rowsOf('sites').find((y) => y.id === x.site_id && y.company_id === x.company_id) ?? fail('Einsatzort nicht gefunden.');
        if (!x.customer_id) x.customer_id = s.customer_id;
        else if (x.customer_id !== s.customer_id) fail('Der Einsatzort gehört zu einem anderen Kunden.');
      }
      return;
    }
    if (t === 'jobs') {
      x.machine_id ||= null;
      if (!x.machine_id || (old && x.machine_id === (old.machine_id ?? null) && (x.customer_id ?? null) === (old.customer_id ?? null))) return;
      const m = rowsOf('machines').find((y) => y.id === x.machine_id && y.company_id === x.company_id) ?? fail('Anlage nicht gefunden.');
      if (uid() && (!old || x.machine_id !== old.machine_id) && !(has('maschinen') && assetVisible('maschinen', m))) fail('Anlage nicht gefunden.');
      if (m.customer_id && x.customer_id && m.customer_id !== x.customer_id) fail('Die Anlage gehört zu einem anderen Kunden.');
      return;
    }
    if (t === 'service_logs' && x.job_id && (!old || x.job_id !== (old.job_id ?? null))) fail('Der Auftrag wird beim Erledigen automatisch eingetragen.');
  }
  const plusMonths = (iso: string, n: number) => {
    const [y, mo, d] = iso.split('-').map(Number);
    const last = new Date(Date.UTC(y, mo - 1 + n + 1, 0)).getUTCDate();
    const r = new Date(Date.UTC(y, mo - 1 + n, Math.min(d, last)));
    return r.toISOString().slice(0, 10);
  };
  function plantDone(o: Row | null, x: Row) {
    if (x.status !== 'erledigt' || !x.machine_id || (o && o.status === 'erledigt')) return;
    if (rowsOf('service_logs').some((l) => l.job_id === x.id)) return;
    const m = rowsOf('machines').find((y) => y.id === x.machine_id && y.company_id === x.company_id);
    if (!m) return;
    const date = String(x.date);
    rowsOf('service_logs').push({ ...DEFAULTS.service_logs, id: newId(), company_id: x.company_id, created_at: new Date().toISOString(), machine_id: m.id, job_id: x.id,
      kind: 'service', date, note: ('Auftrag: ' + String(x.title)).slice(0, 300), created_by: uid() || null });
    if (m.interval_months != null) {
      const nxt = plusMonths(date, Number(m.interval_months));
      if (!m.service_date || nxt > String(m.service_date)) m.service_date = nxt;
    } else if (m.service_date && String(m.service_date) <= date) m.service_date = null;
  }
  // Ferien und Abwesenheiten (wie absences_guard, absences_book, absence_decide und absent_people in 0044_abwesenheiten.sql)
  const ABS_KINDS = ['ferien', 'kompensation', 'krank', 'unfall', 'militaer', 'weiterbildung', 'frei', 'unbezahlt'];
  let absDecide = false;
  const absDay = (v: unknown) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? '')); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5 : NaN; };
  const absCh = (v: unknown) => String(v).split('-').reverse().join('.');
  function absGuard(t: Table, x: Row, old?: Row) {
    if (t !== 'absences') return;
    const now = new Date().toISOString();
    if (old) {
      for (const k of ['company_id', 'profile_id', 'created_by', 'created_at']) x[k] = old[k];
      if (!absDecide) {
        for (const k of ['status', 'reply', 'decided_by', 'decided_at', 'leave_id']) x[k] = old[k];
        if (old.status !== 'offen' && ['kind', 'date_from', 'date_to', 'days', 'note'].some((k) => String(x[k] ?? '') !== String(old[k] ?? ''))) fail('Nur offene Anträge lassen sich ändern.');
      }
    } else {
      Object.assign(x, { created_by: uid(), created_at: now, leave_id: null });
      // Wer die Person plant, erfasst die Abwesenheit gleich bewilligt (z. B. Krankmeldung am Telefon)
      if (x.status === 'bewilligt' && canPlanPerson(x.profile_id)) Object.assign(x, { decided_by: uid(), decided_at: now, reply: '' });
      else Object.assign(x, { status: 'offen', decided_by: null, decided_at: null, reply: '' });
    }
    x.updated_at = now;
    x.note = String(x.note ?? '').trim();
    if (!personIn(x.company_id, x.profile_id)) fail('Diese Person gehört nicht zur Firma.');
    if (!old && !ctx.people().some((p) => p.id === x.profile_id && p.active)) fail('Für geschlossene Konten lassen sich keine Abwesenheiten erfassen.');
    if (!ABS_KINDS.includes(String(x.kind))) fail('Ungültige Art.');
    if (String(x.note).length > 300) fail('Die Bemerkung ist zu lang (höchstens 300 Zeichen).');
    const a = absDay(x.date_from), b = absDay(x.date_to);
    if (!Number.isFinite(a) || !Number.isFinite(b)) fail('Bitte Beginn und Ende angeben.');
    if (b < a) fail('Das Enddatum liegt vor dem Beginn.');
    if (b - a > 366) fail('Eine Abwesenheit dauert höchstens ein Jahr.');
    const d = Number(x.days);
    if (!(d > 0) || !Number.isInteger(d * 2) || d > b - a + 1) fail('Ungültige Anzahl Tage (in halben Tagen, höchstens so viele wie Kalendertage).');
    x.days = d;
    // Keine zwei offenen oder bewilligten Abwesenheiten derselben Person zur gleichen Zeit
    if (['offen', 'bewilligt'].includes(String(x.status))) {
      const o = rowsOf('absences').filter((y) => y.profile_id === x.profile_id && y.id !== x.id && ['offen', 'bewilligt'].includes(String(y.status))
        && String(y.date_from) <= String(x.date_to) && String(y.date_to) >= String(x.date_from)).sort((p, q) => String(p.date_from).localeCompare(String(q.date_from)))[0];
      if (o) fail(`Für diese Zeit gibt es schon eine Abwesenheit (${absCh(o.date_from)} – ${absCh(o.date_to)}).`);
    }
  }
  /** Bewilligte Ferien als Ferientage bei den Löhnen buchen; beim Widerrufen entfernen */
  function absBook(prev: Row | null, x: Row) {
    if (x.status === 'bewilligt' && x.kind === 'ferien' && !x.leave_id && (!prev || prev.status !== 'bewilligt')) {
      const le = { id: newId(), company_id: x.company_id, profile_id: x.profile_id, kind: 'ferien', date: x.date_from, date_to: x.date_to, amount: Number(x.days),
        note: ('Ferien bewilligt' + (x.note ? `: ${String(x.note)}` : '')).slice(0, 300), created_by: x.decided_by ?? null, created_at: new Date().toISOString() } as Row;
      rowsOf('leave_entries').push(le);
      x.leave_id = le.id;
    } else if (prev && prev.status === 'bewilligt' && x.status !== 'bewilligt' && prev.leave_id) {
      removeRow('leave_entries', String(prev.leave_id));
    }
  }
  async function absenceDecide(a: Record<string, unknown>) {
    await ctx.wait();
    const co = myCo();
    const x = rowsOf('absences').find((y) => y.id === a.p_id && y.company_id === co);
    if (!x || !(x.profile_id === uid() || canPlanPerson(x.profile_id))) return fail('Abwesenheit nicht gefunden.');
    const st = String(a.p_status ?? ''), reply = String(a.p_reply ?? '').trim();
    if (!['bewilligt', 'abgelehnt', 'zurueckgezogen'].includes(st)) fail('Ungültiger Status.');
    if (reply.length > 300) fail('Die Antwort ist zu lang (höchstens 300 Zeichen).');
    if (st === 'zurueckgezogen') {
      if (x.profile_id !== uid()) fail('Zurückziehen kann nur die Person selbst.');
      if (x.status !== 'offen') fail('Nur offene Anträge lassen sich zurückziehen.');
    } else {
      if (!canPlanPerson(x.profile_id)) fail('Bewilligen dürfen der Admin und wer die Person in der Personalplanung plant.');
      if (st === 'bewilligt' && x.status !== 'offen') fail('Nur offene Anträge lassen sich bewilligen.');
      if (st === 'abgelehnt' && !['offen', 'bewilligt'].includes(String(x.status))) fail('Dieser Antrag ist schon erledigt.');
      if (st === 'abgelehnt' && reply.length < 3) fail('Bitte den Grund angeben.');
    }
    const prev = clone(x), now = new Date().toISOString();
    const next = { ...x, status: st, reply, decided_by: st === 'zurueckgezogen' ? null : uid(), decided_at: st === 'zurueckgezogen' ? null : now } as Row;
    absDecide = true;
    try { absGuard('absences', next, x); } finally { absDecide = false; }
    Object.assign(x, next);
    absBook(prev, x);
    await ctx.done();
  }
  function absentPeople(a: Record<string, unknown>) {
    const co = myCo(), from = String(a.p_from ?? ''), to = String(a.p_to ?? ''), span = absDay(to) - absDay(from);
    if (!co || !(has('einsatzplanung') || has('personalplanung')) || !(span >= 0 && span <= 400)) return [];
    return rowsOf('absences')
      .filter((x) => x.company_id === co && ctx.people().some((p) => p.id === x.profile_id && p.active) && String(x.date_from) <= to && String(x.date_to) >= from
        && (x.status === 'bewilligt' || (x.status === 'offen' && canPlanPerson(x.profile_id))))
      .sort((p, q) => String(p.date_from).localeCompare(String(q.date_from)))
      .map((x) => ({ profile_id: x.profile_id, date_from: x.date_from, date_to: x.date_to, status: x.status,
        kind: x.profile_id === uid() || canPlanPerson(x.profile_id) || canPayroll() ? x.kind : 'abwesend' }));
  }

  async function keyRpc(fn: string, a: Record<string, unknown>): Promise<unknown> {
    const co = myCo();
    const edit = has('schluessel', true);
    const get = (id: unknown) => {
      const k = rowsOf('key_items').find((y) => y.id === id && y.company_id === co);
      if (!k || !has('schluessel')) fail('Schlüssel nicht gefunden.');
      return k!;
    };
    const many = (v: unknown, max = 50) => {
      const list = [...new Set(ids(v))];
      if (!list.length) fail('Bitte mindestens einen Schlüssel wählen.');
      if (list.length > max) fail('Höchstens 50 Schlüssel auf einmal.');
      return list;
    };
    const noteOk = (v: unknown) => { if (String(v ?? '').length > 1000) fail('Die Notiz ist zu lang (höchstens 1000 Zeichen).'); };
    const canHold = (p: unknown) => ctx.people().some((x) => x.id === p && x.company_id === co && x.active && !(x as { closed_at?: string | null }).closed_at
      && x.role !== 'superadmin' && (x.role === 'admin' || !!x.perms?.schluessel));
    const nameOf = (p: unknown) => ctx.people().find((x) => x.id === p)?.full_name ?? '';
    const signOk = (sign: unknown, signer: unknown) => {
      if (sign == null) return;
      if (String(sign).length > 300 || !inCompany(co, sign)) fail('Ungültige Unterschrift.');
      if (String(signer ?? '').trim().length < 2) fail('Bitte den Namen der Person angeben, die unterschreibt.');
    };
    const set = (k: Row, status: string, holder: unknown, name: string, out: string | null, due: unknown) =>
      Object.assign(k, { status, holder_id: holder ?? null, holder_name: name.slice(0, 160), out_at: out, due_at: due ?? null, updated_at: new Date().toISOString() });
    const now = Date.now(), iso = new Date(now).toISOString(), batch = newId();
    let out: unknown = null;
    if (fn === 'key_out') {
      if (!edit) fail('Ausgeben darf nur, wer die Schlüssel bearbeiten darf.');
      const list = many(a.p_ids);
      let name: string;
      if (a.p_to != null) {
        if (!canHold(a.p_to)) fail('Diese Person kann keine Schlüssel erhalten (kein Zugriff auf die Schlüssel).');
        name = nameOf(a.p_to);
      } else {
        name = String(a.p_name ?? '').trim();
        if (name.length < 2) fail('Bitte angeben, wer den Schlüssel erhält.');
        if (name.length > 160) fail('Der Name ist zu lang.');
      }
      const due = a.p_due == null ? null : new Date(String(a.p_due)).toISOString();
      if (due && Date.parse(due) < now - 5 * 6e4) fail('Die Rückgabe liegt in der Vergangenheit. Bitte prüfen.');
      if (due && Date.parse(due) > now + 400 * 864e5) fail('Die Rückgabe liegt zu weit in der Zukunft.');
      noteOk(a.p_note); signOk(a.p_sign, a.p_signer);
      const keys = list.map(get);
      for (const k of keys) {
        if (k.status === 'aus') fail(`${keyNo(k)} ist schon ausgegeben (${String(k.holder_name)}).`);
        if (k.status !== 'da') fail(`${keyNo(k)} ist nicht im Tresor.`);
      }
      for (const k of keys) {
        set(k, 'aus', a.p_to, name, iso, due);
        keyLog(k, 'ausgabe', { batch, to: a.p_to, toName: name, due, note: String(a.p_note ?? ''), sign: a.p_sign, signer: String(a.p_signer ?? '') });
      }
      out = batch;
    } else if (fn === 'key_back') {
      const k = get(a.p_id);
      if (k.status !== 'aus') fail(`${keyNo(k)} ist nicht ausgegeben.`);
      if (!edit && k.holder_id !== uid()) fail('Zurücklegen darf nur, wer den Schlüssel hat, oder wer die Schlüssel bearbeiten darf.');
      noteOk(a.p_note);
      const from = String(k.holder_name);
      set(k, 'da', null, '', null, null);
      keyLog(k, 'rueckgabe', { from, note: String(a.p_note ?? '') });
    } else if (fn === 'key_pass') {
      const list = many(a.p_ids);
      if (a.p_to == null || !canHold(a.p_to)) fail('Diese Person kann keine Schlüssel erhalten (kein Zugriff auf die Schlüssel).');
      noteOk(a.p_note);
      const name = nameOf(a.p_to);
      const keys = list.map(get);
      for (const k of keys) {
        if (k.status !== 'aus') fail(`${keyNo(k)} ist nicht ausgegeben. Schlüssel aus dem Tresor gibt die Einsatzleitung aus.`);
        if (!edit && k.holder_id !== uid()) fail('Übergeben darf nur, wer den Schlüssel hat, oder wer die Schlüssel bearbeiten darf.');
        if (k.holder_id === a.p_to) fail(`${keyNo(k)} hat diese Person schon.`);
      }
      for (const k of keys) {
        const from = String(k.holder_name);
        set(k, 'aus', a.p_to, name, iso, k.due_at);
        keyLog(k, 'uebergabe', { batch, to: a.p_to, toName: name, from, due: k.due_at, note: String(a.p_note ?? '') });
      }
      out = batch;
    } else if (fn === 'key_lost') {
      const k = get(a.p_id);
      if (k.status === 'verloren') fail(`${keyNo(k)} ist schon als verloren gemeldet.`);
      if (k.status === 'kunde') fail(`${keyNo(k)} ist beim Kunden.`);
      if (!edit && !(k.status === 'aus' && k.holder_id === uid())) fail('Verloren melden darf nur, wer den Schlüssel hat, oder wer die Schlüssel bearbeiten darf.');
      if (String(a.p_note ?? '').trim().length < 3) fail('Bitte kurz beschreiben, wann und wo der Schlüssel verloren ging.');
      noteOk(a.p_note);
      const from = String(k.holder_name);
      set(k, 'verloren', null, '', null, null);
      keyLog(k, 'verloren', { from, note: String(a.p_note) });
    } else if (fn === 'key_found') {
      if (!edit) fail('Das darf nur, wer die Schlüssel bearbeiten darf.');
      const k = get(a.p_id);
      if (k.status !== 'verloren') fail(`${keyNo(k)} ist nicht als verloren gemeldet.`);
      noteOk(a.p_note);
      set(k, 'da', null, '', null, null);
      keyLog(k, 'gefunden', { note: String(a.p_note ?? '') });
    } else if (fn === 'key_customer') {
      if (!edit) fail('Das darf nur, wer die Schlüssel bearbeiten darf.');
      if (a.p_dir !== 'vom' && a.p_dir !== 'an') fail('Ungültige Richtung.');
      const list = many(a.p_ids);
      noteOk(a.p_note); signOk(a.p_sign, a.p_signer);
      const who = String(a.p_signer ?? '').trim();
      const keys = list.map(get);
      for (const k of keys) {
        if (a.p_dir === 'vom' && !['da', 'kunde'].includes(String(k.status))) fail(`${keyNo(k)} ist nicht beim Kunden und nicht im Tresor.`);
        if (a.p_dir === 'an' && k.status !== 'da') fail(`${keyNo(k)} ist nicht im Tresor.`);
      }
      for (const k of keys) {
        const o = { batch, note: String(a.p_note ?? ''), sign: a.p_sign, signer: String(a.p_signer ?? '') };
        if (a.p_dir === 'vom') { set(k, 'da', null, '', null, null); keyLog(k, 'vom_kunden', { ...o, from: who }); }
        else { set(k, 'kunde', null, who, iso, null); keyLog(k, 'an_kunde', { ...o, toName: who }); }
      }
      out = batch;
    } else if (fn === 'key_check') {
      if (!edit) fail('Die Inventur darf nur, wer die Schlüssel bearbeiten darf.');
      const list = [...new Set(ids(a.p_ids))];
      if (!list.length) fail('Bitte mindestens einen Schlüssel bestätigen.');
      const keys = list.map(get);
      for (const k of keys) if (k.status !== 'da') fail(`${keyNo(k)} ist nicht im Tresor.`);
      for (const k of keys) { k.checked_at = iso; keyLog(k, 'kontrolle', { batch }); }
      out = keys.length;
    } else return fail('Unbekannte Funktion.');
    await ctx.done();
    return out;
  }
  function bioGuard(t: Table, x: Row, old?: Row) {
    if (t === 'biocides') {
      if (old) { x.company_id = old.company_id; x.created_at = old.created_at; }
      x.name = String(x.name ?? '').trim(); x.unit = String(x.unit ?? '').trim();
      if (!x.name || String(x.name).length > 120) fail('Bitte den Namen des Mittels eingeben.');
      if (rowsOf('biocides').some((y) => y.id !== x.id && y.company_id === x.company_id && String(y.name).trim().toLowerCase() === String(x.name).toLowerCase())) fail('Dieses Mittel gibt es bereits.');
      x.approval_no = trimOrNull(x.approval_no)?.toUpperCase() ?? null;
      x.active_substance = trimOrNull(x.active_substance); x.product_type = trimOrNull(x.product_type); x.notes = trimOrNull(x.notes);
      if (x.stock_item_id) {
        const it = rowsOf('stock_items').find((y) => y.id === x.stock_item_id && y.company_id === x.company_id) ?? fail('Lagerartikel nicht gefunden.');
        x.unit = it.unit;
      }
      if (!x.unit) x.unit = 'g';
      if (!inCompany(x.company_id, x.sds_path)) fail('Ungültige Datei.');
      if (!x.sds_path) { x.sds_name = null; x.sds_date = null; }
      if (x.sds_date && (String(x.sds_date) < '1990-01-01' || String(x.sds_date) > todayPlus1())) fail('Bitte das Datum des Sicherheitsdatenblatts prüfen.');
      return;
    }
    if (t === 'qualifications') {
      if (old) { x.company_id = old.company_id; x.profile_id = old.profile_id; x.created_at = old.created_at; }
      else { x.profile_id ??= uid(); if (!personIn(x.company_id, x.profile_id)) fail('Diese Person gehört nicht zur Firma.'); }
      if (!QUAL_KEYS.includes(String(x.kind))) fail('Bitte die Art wählen.');
      x.title = String(x.title ?? '').trim();
      if (!x.title || String(x.title).length > 150) fail('Bitte die Bezeichnung eingeben.');
      x.number = trimOrNull(x.number); x.note = trimOrNull(x.note);
      if (!inCompany(x.company_id, x.file_path)) fail('Ungültige Datei.');
      if (!x.file_path) x.file_name = null;
      if (x.issued_on && (String(x.issued_on) < '1950-01-01' || String(x.issued_on) > todayPlus1())) fail('Bitte das Ausstellungsdatum prüfen.');
      if (x.valid_until && String(x.valid_until) < '1950-01-01') fail('Bitte das Ablaufdatum prüfen.');
      if (x.issued_on && x.valid_until && String(x.valid_until) < String(x.issued_on)) fail('Das Ablaufdatum liegt vor dem Ausstellungsdatum.');
      return;
    }
    if (t !== 'biocide_uses') return;
    const ch = (k: string) => !old || (x[k] ?? null) !== (old[k] ?? null);
    if (old) {
      x.company_id = old.company_id; x.created_at = old.created_at; x.created_by = old.created_by; x.stock_move_id = old.stock_move_id;
    } else {
      if (uid()) x.created_by = uid();
      x.profile_id ??= uid(); x.stock_move_id = null;
      if (!x.biocide_id) fail('Bitte ein Mittel wählen.');
    }
    const q = Number(x.qty);
    if (!Number.isFinite(q) || q <= 0 || q > 1e6) fail('Bitte die Menge prüfen.');
    x.qty = q;
    // Mittel festhalten
    if (x.biocide_id && ch('biocide_id')) {
      const b = rowsOf('biocides').find((y) => y.id === x.biocide_id && y.company_id === x.company_id) ?? fail('Mittel nicht gefunden.');
      Object.assign(x, { product: b.name, approval_no: b.approval_no ?? null, active_substance: b.active_substance ?? null, unit: b.unit });
    } else if (old) Object.assign(x, { product: old.product, approval_no: old.approval_no, active_substance: old.active_substance, unit: old.unit });
    // Auftrag: Kunde und Einsatzort übernehmen
    if (x.job_id && ch('job_id')) {
      const j = rowsOf('jobs').find((y) => y.id === x.job_id && y.company_id === x.company_id) ?? fail('Auftrag nicht gefunden.');
      x.customer_id ??= j.customer_id ?? null; x.site_id ??= j.site_id ?? null;
    }
    if (x.site_id && ch('site_id')) {
      const st = rowsOf('sites').find((y) => y.id === x.site_id && y.company_id === x.company_id) ?? fail('Einsatzort nicht gefunden.');
      if (!x.customer_id) x.customer_id = st.customer_id;
      else if (x.customer_id !== st.customer_id) fail('Der Einsatzort gehört nicht zu diesem Kunden.');
    } else if (x.site_id && x.customer_id && ch('customer_id') && rowsOf('sites').some((y) => y.id === x.site_id && y.customer_id !== x.customer_id)) fail('Der Einsatzort gehört nicht zu diesem Kunden.');
    if (x.customer_id && ch('customer_id') && !rowsOf('customers').some((y) => y.id === x.customer_id && y.company_id === x.company_id)) fail('Kunde nicht gefunden.');
    // Ort festhalten
    if (x.customer_id && (ch('customer_id') || ch('site_id'))) {
      const c = rowsOf('customers').find((y) => y.id === x.customer_id), st = x.site_id ? rowsOf('sites').find((y) => y.id === x.site_id) : undefined;
      const sn = st ? [st.name !== st.street ? st.name : null, st.street, [st.zip, st.city].filter(Boolean).join(' ').trim() || null].filter(Boolean).join(', ') : '';
      x.place = [c?.name, sn || null].filter(Boolean).join(', ').slice(0, 300);
    } else if (old) x.place = old.place;
    // Anwender/in
    if (x.profile_id && ch('profile_id')) {
      if (!personIn(x.company_id, x.profile_id)) fail('Diese Person gehört nicht zur Firma.');
      x.applicator = ctx.people().find((p) => p.id === x.profile_id)?.full_name ?? null;
    } else if (old) x.applicator = old.applicator;
    x.location = trimOrNull(x.location); x.pest = trimOrNull(x.pest); x.method = trimOrNull(x.method); x.note = trimOrNull(x.note);
    if (!old && !x.customer_id && !x.location) fail('Bitte einen Kunden oder die Einsatzstelle angeben.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x.date ?? '')) || String(x.date) < '2000-01-01' || String(x.date) > todayPlus1()) fail('Bitte das Datum prüfen.');
    // Lager: Menge aus- bzw. umbuchen
    const note = 'Biozid-Nachweis' + (x.location ? `: ${String(x.location)}` : '');
    if (!old) x.stock_move_id = bioBook(x.company_id, x.biocide_id, q, x.job_id, note, uid() || x.profile_id);
    else if (q !== Number(old.qty) || (x.biocide_id && x.biocide_id !== old.biocide_id)) {
      bioUnbook(old.stock_move_id, 'Korrektur Biozid-Nachweis');
      x.stock_move_id = bioBook(x.company_id, x.biocide_id, q, x.job_id, note, uid() || x.profile_id);
    } else if (x.job_id !== old.job_id && old.stock_move_id) {
      const m = rowsOf('stock_moves').find((y) => y.id === old.stock_move_id);
      if (m) m.job_id = x.job_id ?? null;
    }
  }
  // wie invoices_dunning_guard, dunnings_guard, payments_guard und cs_dunning in 0016_mahnwesen.sql
  const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const addDaysISO = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  function dunGuard(t: Table, x: Row, old?: Row) {
    if (t === 'company_settings') {
      const v = (k: string, lo: number, hi: number) => x[k] === undefined || between(x[k], lo, hi);
      if (!(v('dun_days', 0, 90) && v('dun_terms', 1, 60) && v('dun_fee1', 0, 500) && v('dun_fee2', 0, 500) && v('dun_fee3', 0, 500))) fail('Bitte die Angaben zum Mahnwesen prüfen.');
      for (const k of ['dun_days', 'dun_terms', 'dun_fee1', 'dun_fee2', 'dun_fee3']) if (x[k] !== undefined) x[k] = Number(x[k]);
      return;
    }
    if (t === 'invoices') {
      if (!old) { x.dunning_level = 0; x.dunning_due = null; return; }
      x.dunning_level = old.dunning_level ?? 0; x.dunning_due = old.dunning_due ?? null;
      if (x.status === 'entwurf' && old.status !== 'entwurf') {
        if (rowsOf('payments').some((y) => y.invoice_id === x.id)) fail('Diese Rechnung hat schon Zahlungen. Bitte zuerst die Zahlungen löschen.');
        if (rowsOf('dunnings').some((y) => y.invoice_id === x.id)) fail('Diese Rechnung wurde schon gemahnt. Bitte zuerst die Mahnungen löschen.');
      }
      return;
    }
    if (t === 'dunnings') {
      if (old) { for (const k of ['company_id', 'invoice_id', 'level', 'date', 'due_date', 'fee', 'created_by', 'created_at']) x[k] = old[k]; }
      else {
        x.date ??= todayISO();
        const inv = rowsOf('invoices').find((y) => y.id === x.invoice_id);
        if (!inv || inv.company_id !== x.company_id) fail('Rechnung nicht gefunden.');
        if (inv!.kind !== 'rechnung' || inv!.status !== 'versendet') fail('Mahnen lassen sich nur versendete, offene Rechnungen.');
        const lvl = Number(x.level);
        if (![1, 2, 3].includes(lvl)) fail('Unbekannte Mahnstufe.');
        if (lvl <= Number(inv!.dunning_level ?? 0) || rowsOf('dunnings').some((y) => y.invoice_id === x.invoice_id && Number(y.level) === lvl)) fail('Diese Mahnstufe hat die Rechnung schon.');
        if (!ISO.test(String(x.date)) || String(x.date) < String(inv!.date) || String(x.date) > plusDays(1)) fail('Bitte das Datum der Mahnung prüfen.');
        if (!ISO.test(String(x.due_date ?? '')) || String(x.due_date) < String(x.date) || String(x.due_date) > addDaysISO(String(x.date), 90)) fail('Bitte die Zahlungsfrist prüfen.');
        if (!between(x.fee, 0, 500)) fail('Die Mahngebühr liegt zwischen Fr. 0.– und Fr. 500.–.');
        x.level = lvl; x.fee = Number(x.fee);
        if (uid()) x.created_by = uid();
      }
      if (!['pdf', 'mail'].includes(String(x.sent))) fail('Ungültige Versandart.');
      return;
    }
    if (t !== 'payments') return;
    if (old) { for (const k of ['company_id', 'created_by', 'created_at', 'source', 'bank_key']) x[k] = old[k]; }
    else if (uid()) x.created_by = uid();
    x.debtor = squash(x.debtor) || null; x.message = squash(x.message) || null;
    x.reference = String(x.reference ?? '').replace(/\s+/g, '').toUpperCase() || null;
    if (!['camt', 'hand'].includes(String(x.source))) fail('Unbekannte Quelle.');
    if (!/^[A-Z]{3}$/.test(String(x.currency))) fail('Ungültige Währung.');
    if (!ISO.test(String(x.date ?? '')) || String(x.date) < '2000-01-01') fail('Bitte das Zahlungsdatum prüfen.');
    if (String(x.date) > plusDays(1)) fail('Das Zahlungsdatum liegt in der Zukunft.');
    const a = Number(x.amount);
    if (!Number.isFinite(a) || a <= 0 || a > 1e8) fail('Bitte den Betrag prüfen.');
    x.amount = Math.round(a * 100) / 100;
    if (String(x.reference ?? '').length > 40 || String(x.debtor ?? '').length > 140 || String(x.message ?? '').length > 280 || String(x.bank_key ?? '').length > 300) fail('Text zu lang.');
    if (x.invoice_id) {
      const inv = rowsOf('invoices').find((y) => y.id === x.invoice_id);
      if (!inv || inv.company_id !== x.company_id || inv.kind !== 'rechnung') fail('Rechnung nicht gefunden.');
      if (x.currency !== 'CHF') fail('Nur Zahlungen in Franken lassen sich einer Rechnung zuordnen.');
      if (!['versendet', 'bezahlt'].includes(String(inv!.status)) && (!old || x.invoice_id !== old.invoice_id)) fail('Zahlungen lassen sich nur versendeten Rechnungen zuordnen.');
    }
    if (x.bank_key && rowsOf('payments').some((y) => y.id !== x.id && y.company_id === x.company_id && y.bank_key === x.bank_key)) fail('Diese Gutschrift ist schon eingelesen.');
  }
  // wie expense_claims_guard und die Prüfungen in 0017_spesen.sql
  const CLAIM_CATS = ['verpflegung', 'uebernachtung', 'oev', 'parkieren', 'material', 'telefon', 'uebriges', 'km', 'pauschale'];
  const LIMIT_CATS = CLAIM_CATS.slice(0, 7);
  const isObj = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
  const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
  function claimSettings(x: Row) {
    if (x.km_rate !== undefined && !between(x.km_rate, 0, 5)) fail('Bitte den Kilometer-Ansatz prüfen (Fr. 0.00 bis 5.00).');
    if (x.exp_receipt_min != null && !between(x.exp_receipt_min, 0, 10000)) fail('Bitte den Betrag für die Belegpflicht prüfen (Fr. 0 bis 10 000).');
    if (x.exp_limits !== undefined && (!isObj(x.exp_limits) || Object.entries(x.exp_limits).some(([k, v]) => !LIMIT_CATS.includes(k) || typeof v !== 'number' || !between(v, 0, 100000)))) fail('Bitte die Höchstbeträge prüfen.');
    if (x.exp_flats !== undefined) {
      const f = x.exp_flats;
      if (!Array.isArray(f) || f.length > 20 || f.some((e) => !isObj(e) || typeof e.label !== 'string' || typeof e.amount !== 'number' || String(e.label).trim().length < 1 || String(e.label).trim().length > 60 || !between(e.amount, 0, 1000))
        || new Set(f.map((e) => String((e as Row).label).trim().toLowerCase())).size !== f.length) fail('Bitte die Pauschalen prüfen (Name 1 bis 60 Zeichen, jeder Name einmal, Betrag bis Fr. 1000).');
    }
    if (x.km_rate !== undefined) x.km_rate = Number(x.km_rate);
    if (x.exp_receipt_min != null) x.exp_receipt_min = Number(x.exp_receipt_min);
  }
  function claimGuard(t: Table, x: Row, old?: Row) {
    if (t === 'company_settings') return claimSettings(x);
    if (t !== 'expense_claims') return;
    const me = uid(), now = new Date().toISOString();
    if (!Number.isFinite(Number(x.amount ?? 0)) || !Number.isFinite(Number(x.vat_rate ?? 0)) || (x.km != null && x.km !== '' && !Number.isFinite(Number(x.km)))) fail('Bitte den Betrag prüfen.');
    let content: boolean, resubmit = false;
    if (old) {
      x.company_id = old.company_id; x.profile_id = old.profile_id; x.created_at = old.created_at;
      x.payslip_id = old.payslip_id; x.km_rate = old.km_rate;
      content = ['date', 'category', 'text', 'job_id', 'customer_id', 'file_path'].some((k) => (x[k] ?? null) !== (old[k] ?? null))
        || num(x.amount) !== num(old.amount) || num(x.km) !== num(old.km);
    } else {
      if (me) x.profile_id = me;
      if (!personIn(x.company_id, x.profile_id)) fail('Diese Person gehört nicht zur Firma.');
      Object.assign(x, { status: 'offen', reason: null, decided_by: null, decided_at: null, payout: null, payslip_id: null, paid_at: null, km_rate: null, created_at: now });
      content = true;
    }
    x.amount = num(x.amount) ?? 0; x.vat_rate = num(x.vat_rate) ?? 0; x.km = num(x.km);
    const cs = rowsOf('company_settings').find((y) => y.company_id === x.company_id);
    const rate = Number(cs?.km_rate ?? 0.7), min = !cs || cs.exp_receipt_min === undefined ? 0 : (cs.exp_receipt_min as number | null);
    const flats = Array.isArray(cs?.exp_flats) ? cs!.exp_flats as Row[] : [];

    if (content) {
      if (old && me) {
        if (old.profile_id !== me) fail('Spesen ändert nur die Person, die sie erfasst hat.');
        if (!['offen', 'abgelehnt'].includes(String(old.status))) fail('Genehmigte oder ausbezahlte Spesen lassen sich nicht mehr ändern.');
      }
      // Abgelehnte Spesen korrigiert: wieder offen zur Freigabe
      if (old && old.status === 'abgelehnt') {
        resubmit = true;
        Object.assign(x, { status: 'offen', reason: null, decided_by: null, decided_at: null, payout: null, paid_at: null });
      }
      x.text = squash(x.text) || null;
      if (!CLAIM_CATS.includes(String(x.category))) fail('Bitte eine Kategorie wählen.');
      if (!ISO.test(String(x.date ?? '')) || String(x.date) < '2000-01-01' || String(x.date) > plusDays(1)) fail('Bitte das Datum prüfen (nicht in der Zukunft).');
      if (x.category === 'km') {
        if (x.km == null || !(Number(x.km) > 0)) fail('Bitte die gefahrenen Kilometer angeben.');
        if (!x.text) fail('Bitte die Strecke angeben (z. B. Winterthur – Zürich und zurück).');
        if (x.km_rate == null) x.km_rate = rate;
        x.km = Math.round(Number(x.km) * 10) / 10;
        x.amount = Math.round(Number(x.km) * Number(x.km_rate) * 100) / 100; x.vat_rate = 0;
      } else { x.km = null; x.km_rate = null; }
      if (x.category === 'pauschale' && (!old || x.category !== old.category || x.text !== old.text || Number(x.amount) !== Number(old.amount))) {
        const f = flats.find((e) => String(e?.label ?? '').trim().toLowerCase() === String(x.text ?? '').toLowerCase()) ?? fail('Diese Pauschale gibt es im Spesenreglement nicht.');
        x.text = String(f.label).trim(); x.amount = Number(f.amount);
      }
      if (x.category === 'pauschale') x.vat_rate = 0;
      // Beleg: nur aus dem eigenen Ordner; Pflicht nach Reglement (nicht bei Kilometern und Pauschalen)
      if (!x.file_path) { x.file_path = null; x.file_name = null; }
      else if (!old || x.file_path !== old.file_path) {
        const f = String(x.file_path);
        if (!f.startsWith(`${String(x.company_id)}/personal/${String(x.profile_id)}/`) || f.includes('..')) fail('Ungültiger Beleg.');
      }
      if (!['km', 'pauschale'].includes(String(x.category)) && !x.file_path && min != null && Number(x.amount) > Number(min))
        fail(Number(min) === 0 ? 'Bitte den Beleg fotografieren oder hochladen.' : `Über Fr. ${Number(min).toFixed(2)} braucht es einen Beleg. Bitte fotografieren oder hochladen.`);
      // Auftrag und Kunde aus der eigenen Firma (der Auftrag bringt seinen Kunden mit)
      if (x.job_id && (!old || x.job_id !== old.job_id)) {
        const j = rowsOf('jobs').find((y) => y.id === x.job_id && y.company_id === x.company_id) ?? fail('Auftrag nicht gefunden.');
        if (!x.customer_id) x.customer_id = j.customer_id ?? null;
      }
      if (x.customer_id && (!old || x.customer_id !== old.customer_id) && !rowsOf('customers').some((y) => y.id === x.customer_id && y.company_id === x.company_id)) fail('Kunde nicht gefunden.');
    }

    if (old) {
      // MWST-Satz (für die Vorsteuer): die Person, solange offen, oder wer freigibt, bis ausbezahlt
      if (Number(x.vat_rate) !== Number(old.vat_rate) && !['km', 'pauschale'].includes(String(x.category)) && me
        && !((old.profile_id === me && ['offen', 'abgelehnt'].includes(String(old.status))) || (has('spesen', true) && ['offen', 'genehmigt'].includes(String(old.status)) && !old.payslip_id)))
        fail('Den MWST-Satz ändern die Person (solange offen) und wer Spesen freigibt.');
      if (x.status !== old.status && !resubmit) {
        if (me) {
          if (!has('spesen', true)) fail('Spesen freigeben dürfen der Admin und Personen mit «Spesen bearbeiten».');
          if (old.profile_id === me && !isAdmin()) fail('Eigene Spesen gibt eine andere Person frei.');
        }
        if (old.payslip_id) fail('Diese Spesen sind in einer Lohnabrechnung. Bitte zuerst dort entfernen (neu berechnen).');
        if (x.status === 'ausbezahlt' && old.status !== 'genehmigt') fail('Auszahlen lassen sich nur genehmigte Spesen.');
        if (old.status === 'ausbezahlt' && x.status !== 'genehmigt') fail('Ausbezahlte Spesen lassen sich nur auf «genehmigt» zurücksetzen.');
        const keep = { decided_by: old.decided_by ?? null, decided_at: old.decided_at ?? null, reason: old.reason ?? null };
        if (x.status === 'genehmigt') Object.assign(x, old.status !== 'ausbezahlt' ? { decided_by: me || null, decided_at: now, reason: null } : keep, { payout: null, paid_at: null });
        else if (x.status === 'abgelehnt') {
          x.reason = squash(x.reason) || null;
          if (!x.reason) fail('Bitte einen Grund für die Ablehnung angeben.');
          Object.assign(x, { decided_by: me || null, decided_at: now, payout: null, paid_at: null });
        } else if (x.status === 'offen') Object.assign(x, { decided_by: null, decided_at: null, reason: null, payout: null, paid_at: null });
        else if (x.status === 'ausbezahlt') {
          Object.assign(x, keep, { payout: 'separat', paid_at: x.paid_at || todayISO() });
          if (!ISO.test(String(x.paid_at)) || String(x.paid_at) < String(x.date) || String(x.paid_at) > plusDays(1)) fail('Bitte das Datum der Auszahlung prüfen.');
        } else fail('Ungültiger Status.');
      } else if (!resubmit) {
        Object.assign(x, { decided_by: old.decided_by ?? null, decided_at: old.decided_at ?? null, reason: old.reason ?? null, payout: old.payout ?? null, paid_at: old.paid_at ?? null });
      }
    }
    // Spalten wie in der Tabelle
    if (!between(x.amount, 0, 100000)) fail('Bitte den Betrag prüfen.');
    if (!between(x.vat_rate, 0, 30)) fail('Bitte den MWST-Satz prüfen.');
    if (x.km != null && !between(x.km, 0.1, 10000)) fail('Bitte die Kilometer prüfen.');
    if (String(x.text ?? '').length > 200 || String(x.reason ?? '').length > 300 || String(x.file_path ?? '').length > 300 || String(x.file_name ?? '').length > 200) fail('Text zu lang.');
    x.amount = Math.round(Number(x.amount) * 100) / 100; x.vat_rate = Math.round(Number(x.vat_rate) * 100) / 100;
    x.updated_at = now;
  }
  // wie payslip_claims_fix: Lohnzeilen mit «claims» nur aus genehmigten Spesen der Person bis Ende des Lohnmonats, Betrag = Summe
  function claimFix(t: Table, x: Row, old?: Row) {
    if (t !== 'payslips' || !Array.isArray(x.lines) || !(x.lines as unknown[]).some((l) => isObj(l) && 'claims' in l)) return;
    const month = String(old ? old.month : x.month);
    if (!ISO.test(month)) return;   // payGuard meldet den Fehler
    const [y, m] = month.split('-').map(Number), mEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const seen = new Set<unknown>(), out: unknown[] = [];
    for (const l of x.lines as unknown[]) {
      if (!isObj(l) || !('claims' in l)) { out.push(l); continue; }
      const ids = Array.isArray(l.claims) ? (l.claims as unknown[]).filter((e) => typeof e === 'string') : [];
      const ok = rowsOf('expense_claims').filter((c) => ids.includes(c.id) && !seen.has(c.id) && c.company_id === x.company_id && c.profile_id === x.profile_id
        && ['genehmigt', 'ausbezahlt'].includes(String(c.status)) && (c.payslip_id == null || c.payslip_id === x.id) && (c.payout ?? 'lohn') === 'lohn' && String(c.date) <= mEnd)
        .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)));
      if (!ok.length) continue;
      ok.forEach((c) => seen.add(c.id));
      out.push({ ...l, kind: 'spesen', claims: ok.map((c) => c.id), amount: Math.round(ok.reduce((a, c) => a + Number(c.amount), 0) * 100) / 100 });
    }
    x.lines = out;
  }
  // wie payslip_claims_sync: Spesen mit der Abrechnung verknüpfen; mit der Freigabe des Lohns «ausbezahlt»
  function claimSync(s: Row) {
    const ids = new Set((s.lines as Row[]).flatMap((l) => (isObj(l) && Array.isArray(l.claims) ? l.claims as unknown[] : [])));
    const now = new Date().toISOString(), done = s.status === 'freigegeben';
    for (const c of rowsOf('expense_claims')) {
      if (c.payslip_id === s.id && !ids.has(c.id)) Object.assign(c, { payslip_id: null, payout: null, paid_at: null, status: 'genehmigt', updated_at: now });
      else if (ids.has(c.id) && c.company_id === s.company_id && c.profile_id === s.profile_id)
        Object.assign(c, { payslip_id: s.id, payout: 'lohn', status: done ? 'ausbezahlt' : 'genehmigt', paid_at: done ? zurichDay(s.released_at ?? now) : null, updated_at: now });
    }
  }
  // wie payslip_claims_free: Abrechnung gelöscht, ihre Spesen warten wieder auf den nächsten Lohn
  const claimFree = (slipId: unknown) => rowsOf('expense_claims').filter((c) => c.payslip_id === slipId)
    .forEach((c) => Object.assign(c, { payslip_id: null, payout: null, paid_at: null, status: 'genehmigt', updated_at: new Date().toISOString() }));
  /** wie dunnings_sync: Stufe und Frist am Beleg aus der höchsten Mahnung */
  function dunSync(invId: unknown) {
    const inv = rowsOf('invoices').find((y) => y.id === invId);
    if (!inv) return;
    const last = rowsOf('dunnings').filter((y) => y.invoice_id === invId).sort((a, b) => Number(b.level) - Number(a.level))[0];
    inv.dunning_level = last ? Number(last.level) : 0; inv.dunning_due = last ? last.due_date : null;
  }
  /** wie invoice_payment_sync: bezahlt, sobald die Zahlungen Total und Mahngebühren decken; wieder offen, wenn sie nicht mehr reichen */
  function paySync(invId: unknown, removal: boolean) {
    if (!invId) return;
    const inv = rowsOf('invoices').find((y) => y.id === invId);
    if (!inv || inv.kind !== 'rechnung') return;
    const pays = rowsOf('payments').filter((y) => y.invoice_id === invId);
    const paid = pays.reduce((a, y) => a + Number(y.amount), 0);
    const last = pays.map((y) => String(y.date)).sort().pop() ?? null;
    const due = totals(inv as never).total + rowsOf('dunnings').filter((y) => y.invoice_id === invId).reduce((a, y) => a + Number(y.fee), 0);
    if (paid > 0 && paid >= due - 0.05 && inv.status === 'versendet') { inv.status = 'bezahlt'; inv.paid_at = last; leadsFromInvoice(inv); }
    else if (removal && paid < due - 0.05 && inv.status === 'bezahlt') { inv.status = 'versendet'; inv.paid_at = null; leadsFromInvoice(inv); }
  }
  // wie contracts_guard, contract_link_guard und die eindeutigen Indizes in 0014_vertraege.sql
  const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
  function contractGuard(t: Table, x: Row, old?: Row) {
    if (t === 'jobs' || t === 'invoices') {
      if (x.contract_id === undefined) x.contract_id = null;
      if (x.contract_id && (!old || x.contract_id !== old.contract_id)
        && (!rowsOf('contracts').some((y) => y.id === x.contract_id && y.company_id === x.company_id) || (uid() && !has('vertraege')))) fail('Vertrag nicht gefunden.');
      if (t === 'invoices') {
        if (!x.contract_id) x.contract_period = null;
        if (x.contract_id && x.kind !== 'rechnung') fail('Nur Rechnungen gehören zu einem Vertrag.');
        if (x.contract_id && x.contract_period && rowsOf('invoices').some((y) => y.id !== x.id && y.contract_id === x.contract_id && y.contract_period === x.contract_period)) fail('Diese Periode des Vertrags ist schon verrechnet.');
      }
      if (t === 'jobs' && x.contract_id && rowsOf('jobs').some((y) => y.id !== x.id && y.contract_id === x.contract_id && y.date === x.date)) fail('Für diesen Vertrag ist an diesem Tag schon ein Einsatz geplant.');
      return;
    }
    if (t !== 'contracts') return;
    if (old) { x.company_id = old.company_id; x.created_at = old.created_at; x.created_by = old.created_by; } else x.created_by = uid() || null;
    x.title = squash(x.title); x.bill_text = squash(x.bill_text) || null; x.notes = String(x.notes ?? '').trim() || null;
    x.updated_at = new Date().toISOString();
    for (const k of ['site_id', 'end_date', 'cancel_date', 'next_visit', 'next_bill', 'assignee_id']) if (x[k] === '' || x[k] === undefined) x[k] = null;
    if (!x.title || String(x.title).length > 120) fail('Bitte die Leistung angeben (höchstens 120 Zeichen).');
    if (!['aktiv', 'pausiert', 'gekuendigt'].includes(String(x.status))) fail('Unbekannter Status.');
    if (!['woche', 'monat'].includes(String(x.visit_unit))) fail('Unbekanntes Intervall.');
    if (!['monat', 'quartal', 'halbjahr', 'jahr', 'einsatz', 'keine'].includes(String(x.bill_every))) fail('Unbekannte Abrechnung.');
    if (!between(x.price, 0, 1e7)) fail('Bitte den Preis prüfen.');
    if (!Number.isInteger(Number(x.visit_every)) || !between(x.visit_every, 1, 520)) fail('Bitte das Intervall prüfen.');
    if (!between(x.visit_minutes, 15, 720) || !TIME.test(String(x.visit_time))) fail('Bitte Uhrzeit und Dauer prüfen.');
    if (!between(x.renew_months, 0, 60) || !between(x.notice_months, 0, 24)) fail('Bitte Verlängerung und Kündigungsfrist prüfen.');
    for (const k of ['price', 'visit_every', 'visit_minutes', 'renew_months', 'notice_months']) x[k] = Number(x[k]);
    for (const k of ['start_date', 'end_date', 'cancel_date', 'next_visit', 'next_bill']) if (x[k] != null && !ISO.test(String(x[k]))) fail('Ungültiges Datum.');
    if (!x.start_date) fail('Bitte den Beginn angeben.');
    if (!rowsOf('customers').some((y) => y.id === x.customer_id && y.company_id === x.company_id)) fail('Kunde nicht gefunden.');
    if (x.site_id && !rowsOf('sites').some((y) => y.id === x.site_id && y.company_id === x.company_id && y.customer_id === x.customer_id)) fail('Der Einsatzort gehört nicht zu diesem Kunden.');
    if (x.assignee_id && (!old || x.assignee_id !== old.assignee_id) && !activeHere(x.assignee_id)) fail('Mitarbeiter nicht gefunden.');
    if (x.end_date && String(x.end_date) < String(x.start_date)) fail('Das Ende liegt vor dem Beginn.');
    if (x.status === 'gekuendigt') {
      if (!x.cancel_date) fail('Bitte angeben, auf wann der Vertrag endet.');
      if (String(x.cancel_date) < String(x.start_date)) fail('Das Vertragsende liegt vor dem Beginn.');
    } else x.cancel_date = null;
    if (x.next_visit && String(x.next_visit) < String(x.start_date)) fail('Der nächste Einsatz liegt vor dem Vertragsbeginn.');
    if (x.bill_every === 'einsatz' || x.bill_every === 'keine') x.next_bill = null;
    else if (!x.next_bill) x.next_bill = x.start_date;
    else if (String(x.next_bill) < String(x.start_date)) fail('Die nächste Rechnung liegt vor dem Vertragsbeginn.');
  }
  // wie leads_from_invoice und leads_from_job in 0013_anfragen.sql
  function leadsFromInvoice(inv: Row) {
    const total = clampValue(totals(inv as never).total);
    if (inv.kind === 'offerte') {
      for (const l of rowsOf('leads').filter((y) => y.invoice_id === inv.id && y.company_id === inv.company_id)) {
        l.value = total;
        if (['angenommen', 'bezahlt'].includes(String(inv.status)) && !['gewonnen', 'verloren'].includes(String(l.status))) setLeadStatus(l, 'gewonnen');
        else if (inv.status === 'abgelehnt' && l.status === 'offerte') { setLeadStatus(l, 'verloren'); l.lost_reason = 'Offerte abgelehnt'; }
      }
    } else if (inv.job_id) {
      for (const l of rowsOf('leads').filter((y) => y.job_id === inv.job_id && y.company_id === inv.company_id)) {
        l.value = total;
        if (l.status !== 'verloren') setLeadStatus(l, 'gewonnen');
      }
    }
  }
  function leadsFromJob(j: Row, before: unknown) {
    if (j.status === 'erledigt' && before !== 'erledigt' && j.billing === 'rechnung') {
      for (const l of rowsOf('leads').filter((y) => y.job_id === j.id && y.company_id === j.company_id && !['gewonnen', 'verloren'].includes(String(y.status)))) setLeadStatus(l, 'gewonnen');
    }
  }
  const receiptKm = (x: Row) => {
    const v = rowsOf('vehicles').find((y) => y.id === x.vehicle_id && y.company_id === x.company_id);
    if (v && (v.km == null || Number(v.km) < Number(x.km))) v.km = Number(x.km);
  };
  // wie cockpit_data in 0015_cockpit.sql: alle Zahlen für das Cockpit in einem Aufruf
  const zurichDay = (iso: unknown) => new Date(String(iso)).toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
  function cockpitData(from: string, to: string) {
    const co = myCo();
    if (!co || !has('cockpit')) fail('Kein Zugriff auf das Cockpit.');
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    const span = (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 864e5;
    if (!iso.test(from) || !iso.test(to) || !(span >= 0) || span > 1200) fail('Ungültiger Zeitraum.');
    const inRange = (d: unknown) => d != null && String(d).slice(0, 10) >= from && String(d).slice(0, 10) <= to;
    const mine = (t: Table) => rowsOf(t).filter((x) => x.company_id === co);
    const byDate = (a: Row, b: Row) => String(a.date ?? '').localeCompare(String(b.date ?? ''));
    const inv = mine('invoices').filter((i) => inRange(i.date) || (i.kind === 'rechnung' && i.status === 'versendet') || inRange(i.paid_at)).sort(byDate);
    const invJobs = new Set(inv.map((i) => i.job_id).filter(Boolean));
    const jb = mine('jobs').filter((j) => inRange(j.date) || invJobs.has(j.id)).sort(byDate);
    const jobIds = new Set<unknown>(jb.map((j) => j.id));
    const pick = (x: Row, keys: string[]) => Object.fromEntries(keys.map((k) => [k, x[k] ?? null]));
    const items = new Map<unknown, number>(mine('stock_items').map((s) => [s.id, Number(s.price ?? 0)]));
    const ps = new Map(mine('pay_settings').map((p) => [p.profile_id, p]));
    const wages = new Map<string, { month: string; gross: number; extra: number; n: number }>();
    for (const p of mine('payslips')) {
      const w = wages.get(String(p.month)) ?? { month: String(p.month), gross: 0, extra: 0, n: 0 };
      const sp = (Array.isArray(p.lines) ? p.lines as Row[] : []).filter((l) => l.kind === 'spesen' && !('claims' in l)).reduce((a, l) => a + Number(l.amount ?? 0), 0);
      w.gross += Number(p.gross ?? 0); w.extra += sp + Number(ps.get(p.profile_id)?.bvg_amount ?? 0); w.n += 1;
      wages.set(w.month, w);
    }
    const pc = mine('pay_company')[0], cs = mine('company_settings')[0];
    const custIds = new Set([...inv, ...jb].map((x) => x.customer_id));
    const r2 = (n: number) => Math.round(n * 100) / 100;
    return {
      invoices: inv.map((i) => pick(i, ['id', 'kind', 'number', 'title', 'status', 'date', 'due_date', 'paid_at', 'customer_id', 'job_id', 'seller_id', 'contract_id', 'vat_rate', 'lines'])),
      jobs: jb.map((j) => pick(j, ['id', 'title', 'customer_id', 'assignee_id', 'team_ids', 'date', 'start_time', 'end_time', 'status', 'contract_id'])),
      time: mine('time_entries').filter((t) => inRange(t.date) || jobIds.has(t.job_id)).map((t) => pick(t, ['profile_id', 'date', 'start_time', 'end_time', 'break_min', 'job_id'])),
      material: mine('stock_moves').filter((m) => Number(m.qty) < 0 && items.has(m.item_id) && (inRange(zurichDay(m.created_at)) || jobIds.has(m.job_id)))
        .map((m) => ({ date: zurichDay(m.created_at), job_id: m.job_id ?? null, cost: r2(-Number(m.qty) * items.get(m.item_id)!) })),
      wages: [...wages.values()].sort((a, b) => a.month.localeCompare(b.month)),
      vehicles: [
        ...mine('vehicle_receipts').filter((r) => r.amount != null && inRange(r.date)).map((r) => ({ date: r.date, cost: Number(r.amount) })),
        ...mine('service_logs').filter((l) => l.vehicle_id && l.cost != null && inRange(l.date)).map((l) => ({ date: l.date, cost: Number(l.cost) }))
      ],
      machines: mine('service_logs').filter((l) => l.machine_id && l.cost != null && inRange(l.date)).map((l) => ({ date: l.date, cost: Number(l.cost) })),
      ads: mine('ad_costs').filter((a) => String(a.month) >= from.slice(0, 7) + '-01' && String(a.month) <= to).map((a) => ({ month: a.month, amount: Number(a.amount) })),
      expenses: mine('expenses').filter((e) => inRange(e.date)).map((e) => ({ date: e.date, category: e.category, amount: Number(e.amount), vat_rate: Number(e.vat_rate) })),
      spesen: mine('expense_claims').filter((c) => ['genehmigt', 'ausbezahlt'].includes(String(c.status)) && inRange(c.date))
        .map((c) => ({ date: c.date, category: c.category, amount: Number(c.amount), vat_rate: Number(c.vat_rate) })),
      customers: mine('customers').filter((c) => custIds.has(c.id)).map((c) => ({ id: c.id, name: c.name })),
      people: ctx.people().filter((p) => p.company_id === co && p.active && p.role !== 'superadmin')
        .map((p) => ({ id: p.id, full_name: p.full_name, workload: Number(ps.get(p.id)?.workload ?? 100) }))
        .sort((a, b) => a.full_name.localeCompare(b.full_name)),
      settings: { weekly_hours: Number(cs?.weekly_hours ?? 42), hour_cost: cs?.hour_cost ?? null, employer_pct: pc ? Number(pc.ahv_pct) + Number(pc.alv_pct) : 6.4 }
    };
  }
  function nextNumber(co: string, kind: 'rechnung' | 'offerte') {
    const pre = `${kind === 'rechnung' ? 'R' : 'O'}-${new Date().getFullYear()}-`;
    const n = rowsOf('invoices').filter((y) => y.company_id === co && String(y.number).startsWith(pre)).map((y) => Number(String(y.number).slice(pre.length)) || 0);
    return pre + String(Math.max(0, ...n) + 1).padStart(3, '0');
  }

  return {
    async list(t, q = {}) {
      await ctx.wait();
      let out = rowsOf(t).filter((x) => allowed(t, 'r', x) && match(x, q));
      if (q.order) { const [k, dir] = q.order; out = [...out].sort((a, b) => String(a[k] ?? '').localeCompare(String(b[k] ?? ''), 'de', { numeric: true }) * (dir === 'desc' ? -1 : 1)); }
      if (q.limit) out = out.slice(0, q.limit);
      return clone(out) as never[];
    },
    async insert(t, row) {
      const co = myCo() ?? fail('Nicht erlaubt.');
      const x = { ...DEFAULTS[t], id: newId(), company_id: co, created_at: new Date().toISOString(), ...row } as Row;
      if (['time_entries', 'documents', 'stock_moves'].includes(t)) x.profile_id ??= uid();
      if (t === 'messages') x.sender_id ??= uid();
      if (t === 'jobs' || t === 'channels' || t === 'service_logs' || t === 'shifts') x.created_by ??= uid();
      if (t === 'pay_company' || t === 'stock_aliases') x.company_id = co;
      if (t === 'planner_prefs') { x.profile_id ??= uid(); if (rowsOf(t).some((y) => y.profile_id === x.profile_id)) fail('Pro Person nur eine Reihenfolge.'); }
      if (t === 'service_logs' && [x.vehicle_id, x.machine_id].filter(Boolean).length !== 1) fail('Fahrzeug oder Maschine angeben.');
      if (t === 'channel_members') x.last_read ??= new Date().toISOString();
      if (t === 'vehicle_receipts' || t === 'expense_claims') x.profile_id = uid();
      if (t === 'biocide_uses' || t === 'qualifications') x.profile_id ??= uid();
      if (!allowed(t, 'i', x)) fail('Dafür fehlen Ihnen die Rechte.');
      if (t === 'customers') noDupCustomer(x);
      claimFix(t, x); planGuard(t, x); mapGuard(t, x); monGuard(t, x); payGuard(t, x); receiptGuard(t, x); flatGuard(t, x); layoutGuard(t, x); leadGuard(t, x); contractGuard(t, x); expenseGuard(t, x); dunGuard(t, x); claimGuard(t, x); bioGuard(t, x); tplGuard(t, x); patrolGuard(t, x); defectGuard(t, x); guardGuard(t, x); keyGuard(t, x); meterGuard(t, x); objGuard(t, x); qcGuard(t, x); absGuard(t, x); plantGuard(t, x);
      if (t === 'invoices' && rowsOf(t).some((y) => y.company_id === co && y.number === x.number)) fail(`Die Nummer ${String(x.number)} gibt es schon.`);
      rowsOf(t).push(x);
      pushHook(t, null, x);
      if (t === 'vehicle_receipts') receiptKm(x);
      if (t === 'invoices') leadsFromInvoice(x);
      if (t === 'dunnings') dunSync(x.invoice_id);
      if (t === 'payments') paySync(x.invoice_id, false);
      if (t === 'payslips') claimSync(x);
      if (t === 'checkpoints') rowsOf('checkpoint_codes').push({ id: x.id, checkpoint_id: x.id, company_id: co, code: newPatrolCode(), created_at: x.created_at });
      if (t === 'defects') defectLog(null, x);
      if (t === 'key_items') keyLog(x, 'neu', {});
      if (t === 'meter_readings') meterSync(x.meter_id, x);
      if (t === 'absences') absBook(null, x);
      if (t === 'jobs') plantDone(null, x);
      if (t === 'stock_moves') { const item = rowsOf('stock_items').find((y) => y.id === x.item_id); if (item) item.qty = Number(item.qty) + Number(x.qty); }
      await ctx.done();
      return clone(x) as never;
    },
    async update(t, id, patch) {
      const x = rowsOf(t).find((y) => y.id === id);
      if (!x || !allowed(t, 'r', x) || !allowed(t, 'u', x)) fail('Dafür fehlen Ihnen die Rechte.');
      const next = { ...x!, ...patch, id: x!.id, company_id: x!.company_id } as Row;
      if (!allowed(t, 'u', next)) fail('Dafür fehlen Ihnen die Rechte.');
      if (t === 'customers') noDupCustomer(next);
      claimFix(t, next, x!); planGuard(t, next); mapGuard(t, next, x!); monGuard(t, next, x!); payGuard(t, next, x!); receiptGuard(t, next, x!); flatGuard(t, next, x!); layoutGuard(t, next, x!); leadGuard(t, next, x!); contractGuard(t, next, x!); expenseGuard(t, next, x!); dunGuard(t, next, x!); claimGuard(t, next, x!); bioGuard(t, next, x!); tplGuard(t, next, x!); patrolGuard(t, next, x!); defectGuard(t, next, x!); guardGuard(t, next, x!); keyGuard(t, next, x!); meterGuard(t, next, x!); objGuard(t, next, x!); qcGuard(t, next, x!); absGuard(t, next, x!); plantGuard(t, next, x!);
      if (t === 'jobs' && !has('einsatzplanung', true) && [...JOB_FIXED, 'contract_id', 'machine_id'].some((k) => JSON.stringify(next[k] ?? null) !== JSON.stringify(x![k] ?? null))) fail('Nur Status und Rapport dürfen geändert werden.');
      const before = x!.status, prevInv = x!.invoice_id, prevAmt = Number(x!.amount);
      const prev = clone(x!);
      Object.assign(x!, next);
      pushHook(t, prev, x!);
      if (t === 'payments') { if (prevInv !== x!.invoice_id) paySync(prevInv, true); paySync(x!.invoice_id, Number(x!.amount) < prevAmt); }
      if (t === 'vehicle_receipts') receiptKm(x!);
      if (t === 'invoices') leadsFromInvoice(x!);
      if (t === 'jobs') leadsFromJob(x!, before);
      if (t === 'payslips') claimSync(x!);
      if (t === 'defects') defectLog(prev, x!);
      if (t === 'key_items') keyChanged(prev, x!);
      if (t === 'meter_readings') meterSync(x!.meter_id);
      if (t === 'absences') absBook(prev, x!);
      if (t === 'jobs') plantDone(prev, x!);
      planRefSync(t, x!);
      await ctx.done();
    },
    async remove(t, id) {
      const x = rowsOf(t).find((y) => y.id === id);
      if (!x || !allowed(t, 'd', x)) fail('Dafür fehlen Ihnen die Rechte.');
      if (t === 'plan_articles' && rowsOf('plan_items').some((y) => y.company_id === x!.company_id && y.article === x!.key)) fail('Dieser Artikel ist in Plänen eingetragen. Blenden Sie ihn stattdessen aus.');
      if (t === 'payslips') claimFree(id);
      if (t === 'biocide_uses') bioUnbook(x!.stock_move_id, 'Storno Biozid-Nachweis');
      if (t === 'key_items' && x!.status === 'aus') fail(`Der Schlüssel ist ausgegeben (${String(x!.holder_name)}). Nehmen Sie ihn zuerst zurück.`);
      if (t === 'checkpoints') for (const r of rowsOf('patrol_routes')) if (r.company_id === x!.company_id) r.points = ids(r.points).filter((p) => p !== id);
      pushHook(t, x!, null);
      removeRow(t, id);
      if (t === 'dunnings') { dunSync(x!.invoice_id); paySync(x!.invoice_id, false); }
      if (t === 'payments') paySync(x!.invoice_id, true);
      if (t === 'meter_readings') meterSync(x!.meter_id);
      if (t === 'absences' && x!.leave_id) removeRow('leave_entries', String(x!.leave_id));
      await ctx.done();
    },
    async rpc(fn, args) {
      if (fn.startsWith('patrol_') || fn === 'checkpoint_new_code') return (await patrolRpc(fn, args)) as never;
      if (fn === 'plan_item_qr' || fn === 'plan_qr_all') return (await planQrRpc(fn, args)) as never;
      if (fn.startsWith('defect_')) return (await defectRpc(fn, args)) as never;
      if (fn.startsWith('guard_')) return (await guardRpc(fn, args)) as never;
      if (fn.startsWith('key_')) return (await keyRpc(fn, args)) as never;
      if (fn === 'job_notify_info') return jobNotifyInfo(args.p_job) as never;
      if (fn === 'absence_decide') return (await absenceDecide(args)) as never;
      if (fn === 'absent_people') { await ctx.wait(); return clone(absentPeople(args)) as never; }
      // Zonenplan an die zuständigen Personen verteilen (wie zone_plan_deliver in 0030_zonen_zuweisen.sql)
      if (fn === 'zone_plan_deliver') {
        const co = myCo();
        if (!co || !has('monitoring', true)) fail('Keine Berechtigung für das Monitoring.');
        const plan = rowsOf('plans').find((y) => y.id === args.p_plan && y.company_id === co) ?? fail('Plan nicht gefunden.');
        const push = args.p_push == null ? 'changed' : String(args.p_push);
        if (!['changed', 'all', 'none'].includes(push)) fail('Ungültige Auswahl für die Push-Nachricht.');
        const file = args.p_file == null ? null : String(args.p_file);
        const name = String(args.p_name ?? '').trim().slice(0, 200);
        if (file) {
          if (!name || !/\.pdf$/i.test(name)) fail('Ungültiger Dateiname.');
          if (!file.startsWith(`${co}/shared/`) || !freshFiles.has(file) || !S().files[file]) fail('Ungültige Datei.');
        }
        const mine = rowsOf('documents').filter((d) => d.plan_id === plan.id && d.kind === 'zonenplan');
        const old = [...new Set(mine.map((d) => String(d.file_path)))];
        const prevNote = new Map(mine.map((d) => [String(d.profile_id), d.note]));
        mine.forEach((d) => removeRow('documents', d.id));
        const sent: { id: string; name: string; docs: boolean }[] = [];
        if (file) {
          const people = ctx.people().filter((p) => p.company_id === co && p.active && p.role !== 'superadmin').sort((a, b) => a.full_name.localeCompare(b.full_name));
          const mod = ctx.company(co!).modules.includes('mitarbeiterbereich');
          zoneMode = true;
          try {
            for (const p of people) {
              const zones = rowsOf('plan_areas').filter((a) => a.plan_id === plan.id && a.assignee_id === p.id).map((a) => String(a.name)).sort((a, b) => a.localeCompare(b, 'de'));
              if (!zones.length) continue;
              const row = { ...DEFAULTS.documents, id: newId(), company_id: co, created_at: new Date().toISOString(), profile_id: p.id, kind: 'zonenplan', file_path: file, file_name: name,
                note: `Plan «${String(plan.name)}» · Ihre Flächen: ${zones.join(', ')}`.slice(0, 500), plan_id: plan.id } as Row;
              monGuard('documents', row);
              rowsOf('documents').push(row);
              sent.push({ id: p.id, name: p.full_name, docs: mod && (p.role === 'admin' || !!p.perms?.mitarbeiterbereich) });
            }
          } finally { zoneMode = false; }
        }
        // Push-Nachrichten wie in 0031_push.sql: neu oder geänderte Flächen (oder an alle), zurückgezogen an alle ohne Fläche
        if (push !== 'none') {
          const now = rowsOf('documents').filter((d) => d.plan_id === plan.id && d.kind === 'zonenplan');
          for (const d of now) {
            const pid = String(d.profile_id);
            if (push === 'all' || prevNote.get(pid) !== d.note) {
              pushAdd(co, pid, 'zone', prevNote.has(pid) ? 'changed' : 'new', plan.id, { plan: plan.name, zones: String(d.note ?? '').replace(/^.*Ihre Flächen: /, '') });
            }
          }
          for (const pid of prevNote.keys()) if (!now.some((d) => d.profile_id === pid)) pushAdd(co, pid, 'zone', 'removed', plan.id, { plan: plan.name });
        }
        await ctx.done();
        return { sent, old: old.filter((f) => f !== file && !fileInUse(f)) } as never;
      }
      // Push-Nachrichten: die Demo meldet kein Gerät an und versendet nichts
      if (fn === 'push_public_key') return null as never;
      if (fn === 'push_subscribe' || fn === 'push_unsubscribe' || fn === 'push_test') fail('In der Demo werden keine Push-Nachrichten versendet.');
      if (fn === 'next_invoice_number') {
        const co = myCo() ?? fail('Nicht erlaubt.');
        return nextNumber(co, args.k === 'offerte' ? 'offerte' : 'rechnung') as never;
      }
      if (fn === 'cockpit_data') return cockpitData(String(args.p_from ?? ''), String(args.p_to ?? '')) as never;
      if (fn === 'complete_job') {
        const co = myCo() ?? fail('Nicht erlaubt.');
        const jb = rowsOf('jobs').find((y) => y.id === args.j && y.company_id === co) ?? fail('Auftrag nicht gefunden.');
        if (!((has('einsatzplanung', true) && jobVisible(jb)) || (onCrew(jb) && has('einsatzplanung')))) fail('Nicht erlaubt.');
        const path = args.path as string | null;
        if (path && path.split('/')[0] !== co) fail('Ungültige Datei.');
        const bill = (args.bill ?? null) as Row | null;
        if (bill !== null && (typeof bill !== 'object' || Array.isArray(bill))) fail('Ungültige Abrechnung.');
        // Rechnungszeilen zuerst prüfen: ein Fehler lässt den Auftrag offen (wie die Transaktion in der Datenbank)
        const lines: { text: string; qty: number; unit: string; price: number }[] = [];
        let open = false;
        const billNow = jb.billing === 'rechnung' && !!jb.customer_id && !rowsOf('invoices').some((y) => y.job_id === jb.id && y.kind === 'rechnung');
        const st = { ...SETTINGS_DEFAULT, ...(rowsOf('company_settings').find((y) => y.company_id === co) ?? {}) } as Record<string, unknown>;
        const mode = String(bill?.mode ?? 'stunden');
        if (billNow) {
          if (!['pauschal', 'stunden'].includes(mode)) fail('Unbekannte Abrechnung.');
          if (mode === 'stunden') {
            const mins = Math.max(15, toMin(args.t_end) - toMin(args.t_start) || 60);
            // Arbeitszeit pro Person: zu zweit doppelt so viele Stunden
            const n = 1 + (Array.isArray(jb.team_ids) ? jb.team_ids.length : 0);
            lines.push({ text: `Arbeitszeit ${String(jb.title)} (${String(args.t_start)}–${String(args.t_end)}${n > 1 ? `, ${n} Mitarbeitende` : ''})`, qty: Math.round(mins / 60 * n * 100) / 100, unit: 'Std.', price: Number(st.hourly_rate) });
          } else {
            const items = bill?.items;
            if (!Array.isArray(items) || !items.length) fail('Bitte mindestens eine Pauschale wählen oder auf «Stundensatz» umschalten.');
            if ((items as unknown[]).length > 20) fail('Höchstens 20 Pauschalen pro Einsatz.');
            const free = canPriceFree();
            for (const it of items as Row[]) {
              if (!it || typeof it !== 'object') fail('Ungültige Pauschale.');
              const okNum = (v: unknown, re: RegExp) => v == null || re.test(String(v));
              if (!okNum(it.qty, /^[0-9]{1,3}(\.[0-9]{1,2})?$/) || !okNum(it.price, /^[0-9]{1,7}(\.[0-9]{1,2})?$/)) fail('Bitte Anzahl und Preis prüfen.');
              const qty = it.qty == null ? 1 : Number(it.qty);
              let price = it.price == null ? null : Number(it.price);
              if (qty <= 0 || (price != null && price > 1e6)) fail('Bitte Anzahl und Preis prüfen.');
              let text: string;
              if (it.rate) {
                const r = rowsOf('flat_rates').find((y) => y.id === it.rate && y.company_id === co) ?? fail('Pauschale nicht gefunden.');
                text = flatLabel(String(r.name), r.label as string | null);
                // Ohne Recht gilt immer der Preis der Pauschale
                if (!free || price == null) price = r.price == null ? null : Number(r.price);
              } else {
                if (!free) fail('Eigene Pauschalen nur mit dem Recht «Preise selbst eintragen».');
                text = squash(it.text);
                if (!text || text.length > 120) fail('Bitte die Pauschale benennen (höchstens 120 Zeichen).');
                if (price == null) fail(`Bitte einen Preis für «${text}» eintragen.`);
              }
              if (price == null) { open = true; price = 0; }
              lines.push({ text, qty, unit: 'Pauschal', price });
            }
          }
          if (Number(st.travel_fee) > 0 && (mode === 'stunden' || bill?.travel === true)) lines.push({ text: 'Anfahrtspauschale', qty: 1, unit: 'Pauschal', price: Number(st.travel_fee) });
          if (mode === 'stunden' || bill?.material === true) {
            const used = new Map<string, number>();
            rowsOf('stock_moves').filter((m) => m.job_id === jb.id).forEach((m) => used.set(String(m.item_id), (used.get(String(m.item_id)) ?? 0) - Number(m.qty)));
            for (const [itemId, qty] of used) {
              const it = rowsOf('stock_items').find((y) => y.id === itemId);
              if (it && qty > 0) lines.push({ text: String(it.name), qty, unit: String(it.unit), price: Number(it.sale_price ?? 0) });
            }
          }
        }
        const now = new Date().toISOString();
        const wasStatus = jb.status;
        Object.assign(jb, { status: 'erledigt', report: String(args.rep ?? '').trim() || null, done_at: now });
        leadsFromJob(jb, wasStatus);
        plantDone({ ...jb, status: wasStatus }, jb);
        const site = rowsOf('sites').find((y) => y.id === jb.site_id);
        const d = String(jb.date).split('-').reverse().join('.');
        const title = `Rapport ${String(site?.street ?? '').trim() || site?.name || jb.title} – ${d}`;
        let doc: string | null = null, inv: string | null = null, num: string | null = null;
        if (jb.customer_id && path) {
          doc = newId();
          rowsOf('customer_documents').push({ id: doc, company_id: co, created_at: now, customer_id: jb.customer_id, site_id: jb.site_id ?? null, job_id: jb.id, kind: 'rapport', title, file_path: path, file_name: String(args.fname ?? 'rapport.pdf'), created_by: uid() });
        }
        if (billNow) {
          num = nextNumber(co, 'rechnung'); inv = newId();
          const due = new Date(); due.setDate(due.getDate() + Number(st.payment_days));
          const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
          rowsOf('invoices').push({ ...DEFAULTS.invoices, id: inv, company_id: co, created_at: now, kind: 'rechnung', number: num, title: `${String(jb.title)}${site?.street ? ', ' + String(site.street) : ''}`, customer_id: jb.customer_id, job_id: jb.id, date: iso(new Date()), due_date: iso(due), status: 'entwurf', lines, vat_rate: Number(st.vat_rate), notes: title, seller_id: jb.assignee_id ?? null });
          leadsFromInvoice(rowsOf('invoices')[rowsOf('invoices').length - 1]);
        }
        await ctx.done();
        return { document_id: doc, invoice_id: inv, invoice_number: num, price_open: open } as never;
      }
      if (fn !== 'start_direct_chat') fail('Unbekannte Funktion.');
      const co = myCo(), other = String(args.other);
      if (!co || !has('nachrichten') || other === uid()) fail('Nicht erlaubt.');
      const mine = rowsOf('channel_members').filter((m) => m.profile_id === uid()).map((m) => m.channel_id);
      const found = rowsOf('channels').find((c) => c.kind === 'direkt' && mine.includes(c.id) && rowsOf('channel_members').some((m) => m.channel_id === c.id && m.profile_id === other));
      if (found) return found.id as never;
      const now = new Date().toISOString();
      const ch: Row = { id: newId(), company_id: co!, created_at: now, kind: 'direkt', name: null, created_by: uid() };
      rowsOf('channels').push(ch);
      for (const p of [uid(), other]) rowsOf('channel_members').push({ id: newId(), company_id: co!, created_at: now, channel_id: ch.id, profile_id: p, last_read: now });
      await ctx.done();
      return ch.id as never;
    },
    async upload(file, name, personal = false) {
      const co = myCo() ?? fail('Nicht erlaubt.');
      if (file.size > 2.5e6) fail('Im Demo-Modus sind Dateien bis 2.5 MB möglich. Mit dem echten Server bis 10 MB.');
      const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('Datei konnte nicht gelesen werden.')); r.readAsDataURL(file); });
      const who = typeof personal === 'string' ? personal : uid();
      if (personal && who !== uid() && !canPerson('mitarbeiterbereich', who, 'bearbeiten')) fail('Nicht erlaubt.');
      const path = `${co}/${personal ? 'personal/' + who : 'shared'}/${newId()}-${name.replace(/[^\w.-]+/g, '_')}`;
      S().files[path] = url;
      freshFiles.add(path);
      await ctx.done();
      return path;
    },
    async fileUrl(path) {
      const parts = path.split('/'), m = ctx.me();
      if (!m || parts[0] !== myCo()) fail('Nicht erlaubt.');
      // Wie files_read in 0026: Die Datei gehört zu einem sichtbaren Datensatz (die Regeln prüfen Modul und Rechte).
      // Sonst nur die eigene frische Datei oder eine ohne Datensatz, beide nur im Ordner, den man sehen darf.
      const folder = parts[1] === 'shared' || (parts[1] === 'personal' && (parts[2] === uid() || canPerson('mitarbeiterbereich', parts[2])));
      if (!fileVisible(path) && !(folder && (freshFiles.has(path) || !fileInUse(path)))) fail('Nicht erlaubt.');
      return S().files[path] ?? fail('Datei nicht gefunden.');
    },
    async removeFile(path) {
      // wie claim_file_locked: der Beleg genehmigter oder ausbezahlter Spesen bleibt (die Ablage meldet dann keinen Fehler)
      const locked = rowsOf('expense_claims').some((c) => c.file_path === path && ['genehmigt', 'ausbezahlt'].includes(String(c.status)));
      // wie files_delete in 0026: eine Datei mit Datensatz löscht man über diesen; Tankbelege und Ausgaben mit ihren eigenen Regeln
      const own = rowsOf('vehicle_receipts').some((r) => r.file_path === path && allowed('vehicle_receipts', 'd', r))
        || rowsOf('expenses').some((r) => r.file_path === path && allowed('expenses', 'u', r));
      if (!locked && (freshFiles.has(path) || own || !fileInUse(path)) && S().files[path]) {
        ctx.fileGone?.(path, S().files[path]);
        delete S().files[path];
      }
      await ctx.done();
    },
    async geocode(p) {
      const hit = DEMO_GEO[placeKey(p)];
      return hit ? { ...hit } : cachedGeocode(p, geocodeSwiss);
    },
    // Öffentliches Anfrageformular wie die Edge Function trick2-anfrage (ohne Login, ohne E-Mails)
    publicLeadApi(): FormApi {
      const formOf = (slug: string) => {
        const f = rowsOf('lead_forms').find((y) => y.slug === String(slug).trim().toLowerCase() && y.enabled === true);
        if (!f) return null;
        const c = ctx.company(String(f.company_id));
        return c.status === 'gesperrt' || !c.modules.includes('anfragen') ? null : { f, c };
      };
      return {
        async load(slug) {
          await ctx.wait();
          const hit = formOf(slug);
          if (!hit) return null;
          const st = rowsOf('company_settings').find((y) => y.company_id === hit.f.company_id) ?? {} as Row;
          const logo = st.logo_path ? S().files[String(st.logo_path)] ?? null : null;
          return { company: hit.c.name, logo, title: String(hit.f.title), intro: (hit.f.intro as string) ?? null, problems: hit.f.problems as string[], privacy_url: (hit.f.privacy_url as string) ?? null,
            phone: (st.phone as string) ?? null, website: (st.website as string) ?? null, confirm: hit.f.confirm_customer === true } satisfies PublicForm;
        },
        async submit(p) {
          await ctx.wait();
          const hit = formOf(p.firma) ?? fail('Dieses Anfrageformular gibt es nicht oder es ist ausgeschaltet.');
          if (p.website || p.t < 2500) return;          // Spam-Programm: still verwerfen
          const t = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
          const name = t(p.name, 120), phone = t(p.phone, 40), email = t(p.email, 200).toLowerCase();
          if (!name) fail('Bitte Ihren Namen angeben.');
          if (!phone && !email) fail('Bitte Telefon oder E-Mail angeben, damit wir Sie erreichen.');
          if (email && !validMail(email)) fail('Bitte die E-Mail-Adresse prüfen.');
          if (!t(p.problem, 80) && !String(p.description ?? '').trim()) fail('Bitte ein Problem wählen oder kurz beschreiben, worum es geht.');
          const co = String(hit!.f.company_id);
          const photos = (Array.isArray(p.photos) ? p.photos : []).slice(0, 3).map((b64) => {
            const path = `${co}/shared/anfrage-${newId()}.jpg`;
            S().files[path] = 'data:image/jpeg;base64,' + String(b64);
            return path;
          });
          const now = new Date().toISOString();
          const source = (SOURCES as string[]).includes(p.source) && p.source !== 'telefon' ? p.source : 'andere';
          rowsOf('leads').push({ ...DEFAULTS.leads, id: newId(), company_id: co, created_at: now, status: 'neu', sort: -Math.round(Date.now() / 1000), status_at: now,
            problem: t(p.problem, 80), description: String(p.description ?? '').trim().slice(0, 3000) || null, name, org: t(p.org, 120) || null, phone: phone || null, email: email || null,
            street: t(p.street, 120) || null, zip: t(p.zip, 10) || null, city: t(p.city, 80) || null, wish: t(p.wish, 200) || null,
            source, source_detail: t(p.source_detail, 300) || null, photos, created_by: null });
          await ctx.done();
        }
      };
    },
    // Mangel per QR-Code melden wie die Edge Function trick2-meldung und defect_qr_report in 0046_qr_meldung.sql (ohne Login)
    publicDefectApi(): QrApi {
      const GONE = 'Dieser QR-Code ist nicht (mehr) aktiv. Bitte melden Sie den Mangel direkt bei der Verwaltung.';
      const pointOf = (token: string) => {
        const pt = rowsOf('defect_points').find((y) => y.token === String(token).trim().toLowerCase() && y.active === true);
        if (!pt) return null;
        const c = ctx.company(String(pt.company_id));
        return c.status === 'gesperrt' || !c.modules.includes('maengel') ? null : { pt, c };
      };
      const cats = (co: unknown) => (rowsOf('defect_settings').find((y) => y.company_id === co)?.categories as string[] | undefined)
        ?? (DEFAULTS.defect_settings!.categories as string[]);
      return {
        async load(token) {
          await ctx.wait();
          const hit = pointOf(token);
          if (!hit) return null;
          const st = rowsOf('company_settings').find((y) => y.company_id === hit.pt.company_id) ?? {} as Row;
          const logo = st.logo_path ? S().files[String(st.logo_path)] ?? null : null;
          return { company: hit.c.name, logo, phone: (st.phone as string) ?? null, name: String(hit.pt.name), place: String(hit.pt.place ?? ''),
            category: String(hit.pt.category ?? ''), categories: cats(hit.pt.company_id) } satisfies QrForm;
        },
        async submit(p) {
          await ctx.wait();
          const hit = pointOf(p.p) ?? fail(GONE);
          if (p.website || !(p.t >= 2000)) return { no: null };          // Spam-Programm: still verwerfen
          const t = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
          const pay = { title: t(p.title, 120), description: String(p.description ?? '').trim().slice(0, 2000), room: t(p.room, 80), name: t(p.name, 80),
            contact: t(p.contact, 120), photos: (Array.isArray(p.photos) ? p.photos : []).filter((b) => typeof b === 'string' && b.length > 0) };
          const e = formError(pay);
          if (e) fail(e);
          const pt = hit!.pt, co = String(pt.company_id), now = Date.now();
          // Grenzen wie defect_qr_report: 5 pro Stunde und Absender (Demo: dieses Gerät), 30 pro Tag und Meldepunkt
          const rate = (S().qrRate ?? []).filter((r) => r.at > now - 864e5);
          S().qrRate = rate;
          if (rate.filter((r) => r.at > now - 36e5).length >= 5) fail('Sie haben in der letzten Stunde schon mehrere Meldungen gesendet. Bitte später erneut versuchen.');
          if (rate.filter((r) => r.p === pt.id).length >= 30) fail('Heute sind hier schon sehr viele Meldungen eingegangen. Bitte morgen erneut versuchen oder die Verwaltung direkt kontaktieren.');
          rate.push({ p: String(pt.id), at: now });
          let category = t(p.category, 60);
          if (!category || !(cats(co).includes(category) || category === pt.category)) category = String(pt.category ?? '');
          const at = new Date().toISOString();
          const x = { ...DEFAULTS.defects, id: newId(), company_id: co, created_at: at, title: pay.title, description: pay.description, category, priority: 'normal',
            customer_id: pt.customer_id ?? null, place: reportPlace(String(pt.place ?? ''), String(pt.name), pay.room), lat: pt.lat ?? null, lng: pt.lng ?? null,
            point_id: pt.id, reporter_name: pay.name, reporter_contact: pay.contact } as Row;
          defectFromQr = true;
          try { defectGuard('defects', x); } finally { defectFromQr = false; }
          x.created_by = null;
          rowsOf('defects').push(x);
          rowsOf('defect_events').push({ id: newId(), company_id: co, created_at: at, defect_id: x.id, profile_id: null, person_name: pay.name || 'Ohne Namen',
            kind: 'erfasst', text: `per QR-Code «${String(pt.name)}»` });
          for (const b64 of pay.photos.slice(0, 3)) {
            const path = `${co}/shared/${newId()}-qr-meldung.jpg`;
            S().files[path] = 'data:image/jpeg;base64,' + b64;
            rowsOf('defect_photos').push({ id: newId(), company_id: co, created_at: at, defect_id: x.id, path, phase: 'meldung', created_by: null });
          }
          await ctx.done();
          return { no: Number(x.no) };
        }
      };
    },
    // QR-Code ohne Zugriff gescannt: Firma und Ziel der Weiterleitung (wie qr_landing in 0047_qr_fallen.sql, auch ohne Login)
    async qrLanding(kind, code) {
      await ctx.wait();
      const c = normCode(code);
      const hit = kind === 'f' ? rowsOf('plan_items').find((y) => QR_CODE_RE.test(c) && y.qr_code === c)
        : kind === 'k' ? rowsOf('checkpoint_codes').find((y) => QR_CODE_RE.test(c) && y.code === c)
          : rowsOf(kind === 's' ? 'key_items' : 'meters').find((y) => y.id === code.trim());
      if (!hit) return null;
      const co = String(hit.company_id);
      return { company: ctx.company(co).name, url: qrTargetUrl(rowsOf('company_settings').find((y) => y.company_id === co) as { qr_url?: string | null; website?: string | null } | undefined) };
    },
    // E-Mail-Versand wie die Edge Function trick2-mail, aber ohne echte E-Mail
    async setMailPassword(pw) {
      if (!isAdmin()) fail('Nicht erlaubt.');
      const co = myCo()!, list = mailSecrets(), i = list.findIndex((x) => x.company_id === co);
      if (!pw) { if (i >= 0) list.splice(i, 1); await ctx.done(); return false; }
      if (pw.length > 200 || /[\r\n]/.test(pw)) fail('Das Passwort ist zu lang oder enthält einen Zeilenumbruch.');
      if (i < 0) list.push({ id: newId(), company_id: co, created_at: new Date().toISOString() });
      await ctx.done();
      return true;
    },
    async mailPasswordSet() {
      await ctx.wait();
      const co = myCo();
      return !!co && mailSecrets().some((x) => x.company_id === co);
    },
    async testMail() {
      const { co, from } = mailSetup(true);
      await ctx.wait();
      mailLog(co, null, 'test', [from], 'Test-E-Mail');
      await ctx.done();
      return { from, to: [from], bcc: false, demo: true };
    },
    async notifyJob(input) {
      const info = jobNotifyInfo(input.job_id) as unknown as NotifyInfo;
      const tg = readTargets(input.targets, info);
      const targets = typeof tg === 'string' ? fail(tg) : tg;
      if (input.message.length > MAX_MESSAGE) fail(`Die Nachricht ist zu lang (höchstens ${MAX_MESSAGE} Zeichen).`);
      const co = info.company_id;
      const person = (id: string) => ctx.people().find((p) => p.id === id && p.company_id === co && p.active && p.role !== 'superadmin')
        ?? fail('Eine gewählte Person gehört nicht (mehr) zur Firma.');
      targets.forEach((t) => { if (t.type === 'person') person(t.id); });
      if (targets.some((t) => t.type === 'kunde' && t.rechnung) && !input.invoice_pdf?.size) fail('Das PDF der Rechnung fehlt oder ist zu gross (höchstens 4.5 MB).');
      await ctx.wait();
      const jb = rowsOf('jobs').find((y) => y.id === input.job_id)!;
      const sender = ctx.me()?.full_name ?? '', company = ctx.company(co).name;
      // Push wie job_notify_push: nicht an sich selbst, höchstens eine pro Person und Auftrag in 10 Minuten
      const box = rowsOf('push_outbox'), before = box.length, soon = Date.now() - 600e3;
      targets.forEach((t) => {
        if (t.type !== 'person' || box.some((b) => b.profile_id === t.id && b.kind === 'job' && b.op === 'done' && b.ref === jb.id && Date.parse(String(b.created_at)) > soon)) return;
        pushAdd(co, t.id, 'job', 'done', jb.id, { ...jobData(jb), by: sender });
      });
      const sent: { label: string; to: string[] }[] = [];
      for (const t of targets) {
        const rapport = t.rapport && !!info.rapport;
        let to: string[], label: string, m: { subject: string };
        if (t.type === 'kunde') {
          to = t.to; label = `Kunde (${info.customer?.name ?? ''})`;
          m = customerMail(info, { sender, company, message: input.message, rapport, rechnung: t.rechnung });
        } else if (t.type === 'zentrale') {
          to = [info.central_email.trim().toLowerCase()]; label = 'Zentrale';
          m = internalMail(info, { greet: '', sender, company, message: input.message, rapport });
        } else {
          const p = person(t.id);
          if (!validMail(String(p.email ?? ''))) continue;
          to = [String(p.email).toLowerCase()]; label = p.full_name;
          m = internalMail(info, { greet: firstName(p.full_name), sender, company, message: input.message, rapport });
        }
        const withInv = t.type === 'kunde' && t.rechnung;
        mailLog(co, withInv ? info.invoice!.id : null, withInv ? 'rechnung' : 'meldung', to, m.subject, jb.id);
        if (withInv) {
          const inv = rowsOf('invoices').find((y) => y.id === info.invoice!.id);
          if (inv && inv.status === 'entwurf') Object.assign(inv, { status: 'versendet', sent_at: todayISO() });
        }
        sent.push({ label, to });
      }
      await ctx.done();
      return { mail: true, pushed: box.length - before, sent, failed: [], from: 'info@muster-sb.example', demo: true };
    },
    async sendMail(input) {
      const { co, from, bcc } = mailSetup(false);
      if (!['rechnung', 'offerte', 'erinnerung'].includes(input.kind)) fail('Unbekannte Belegart.');
      const inv = rowsOf('invoices').find((y) => y.id === input.invoice_id && allowed('invoices', 'r', y)) ?? fail('Beleg nicht gefunden.');
      if ((input.kind === 'erinnerung' ? 'rechnung' : input.kind) !== inv.kind) fail('Die Belegart passt nicht zum Beleg.');
      const to = [...new Set(input.to.map((x) => x.trim().toLowerCase()).filter(Boolean))];
      if (!to.length) fail('Bitte eine Empfänger-Adresse angeben.');
      if (to.length > 5) fail('Höchstens 5 Empfänger.');
      const bad = to.find((a) => !validMail(a));
      if (bad) fail(`«${bad}» ist keine gültige E-Mail-Adresse.`);
      const subject = input.subject.trim();
      if (!subject || subject.length > 200 || /[\r\n]/.test(subject)) fail('Bitte einen Betreff angeben (höchstens 200 Zeichen, eine Zeile).');
      if (!input.text.trim() || input.text.length > 20000) fail('Bitte eine Nachricht schreiben (höchstens 20 000 Zeichen).');
      if (!input.pdf.size || input.pdf.size > 4.5e6) fail('Das PDF fehlt oder ist zu gross (höchstens 4.5 MB).');
      await ctx.wait();
      mailLog(co, String(inv.id), input.kind, to, subject);
      await ctx.done();
      return { from, to, bcc: bcc && !to.includes(from.toLowerCase()), demo: true };
    }
  };
}
