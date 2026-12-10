// Vorlagen für Offerten und Rechnungen (0028_vorlagen.sql): aus einem Beleg festhalten und beim Erstellen mit einem Klick übernehmen.
// Reine Logik ohne Abhängigkeiten zur Laufzeit (Tests: tests/vorlagen.test.mjs). Bilder kopiert der Editor (eigene Kopien pro Vorlage und Beleg).
import type { CompanySettings, DocTemplate, Invoice, InvoiceLine, OfferLayout } from '../../lib/data';

type Kind = 'offerte' | 'rechnung';
type Settings = Pick<CompanySettings, 'payment_days' | 'vat_rate'> | null | undefined;

/** Ohne Angabe in der Vorlage: Zahlungsfrist aus den Einstellungen, Offerten 30 Tage gültig */
export const defaultDays = (kind: Kind, st: Settings): number => (kind === 'rechnung' ? Number(st?.payment_days ?? 30) : 30);
/** Ohne Angabe in der Vorlage: MWST-Satz aus den Einstellungen */
export const defaultVat = (st: Settings): number => Number(st?.vat_rate ?? 8.1);

const DAY = 86400000;
const utc = (d: string) => Date.parse(d.slice(0, 10) + 'T00:00:00Z');
/** Tage von a bis b (Kalendertage, ohne Zeitzonen-Sprünge) */
export const daysBetween = (a: string, b: string): number => Math.round((utc(b) - utc(a)) / DAY);
export const plusDays = (d: string, n: number): string => new Date(utc(d) + n * DAY).toISOString().slice(0, 10);

/** Gespeicherte Positionen: leere weg, Mengen und Preise als Zahl, Abschnitt nur, wenn es ihn gibt */
export function cleanLines(lines: InvoiceLine[], secIds: Set<string>): InvoiceLine[] {
  return lines.filter((l) => String(l.text ?? '').trim()).map(({ sec, ...l }) => ({
    ...l, text: String(l.text), qty: Number(l.qty), price: Number(l.price), unit: String(l.unit ?? ''), ...(sec && secIds.has(sec) ? { sec } : {}),
  }));
}

export interface TemplateData { kind: Kind; title: string | null; lines: InvoiceLine[]; vat_rate: number | null; due_days: number | null; notes: string | null; layout: OfferLayout | null }

/** Vorlage aus einem Beleg: MWST-Satz und Frist nur, wenn sie vom Standard abweichen (sonst gilt später der dann aktuelle Standard) */
export function fromDoc(inv: Pick<Invoice, 'kind' | 'title' | 'lines' | 'vat_rate' | 'date' | 'due_date' | 'notes'>, st: Settings, secIds: Set<string>, layout: OfferLayout | null): TemplateData {
  const vat = Number(inv.vat_rate);
  const days = inv.due_date && inv.date ? daysBetween(inv.date, inv.due_date) : null;
  return {
    kind: inv.kind,
    title: inv.title?.trim() || null,
    lines: cleanLines(inv.lines, secIds),
    vat_rate: Number.isFinite(vat) && vat !== defaultVat(st) ? vat : null,
    due_days: days != null && days >= 0 && days <= 365 && days !== defaultDays(inv.kind, st) ? days : null,
    notes: inv.notes?.trim() || null,
    layout: inv.kind === 'offerte' ? layout : null,
  };
}

/** Vorlage in einen Beleg übernehmen: Titel (falls vorhanden), Positionen, Bemerkung, MWST und Frist ab dem Belegdatum. Kunde und Datum bleiben. */
export function applyTemplate(inv: Pick<Invoice, 'kind' | 'title' | 'date'>, tpl: Pick<DocTemplate, 'kind' | 'title' | 'lines' | 'vat_rate' | 'due_days' | 'notes'>, st: Settings, layout: OfferLayout | null = null): Partial<Invoice> {
  return {
    title: tpl.title?.trim() || inv.title,
    lines: (Array.isArray(tpl.lines) ? tpl.lines : []).map((l) => ({ ...l })),
    notes: tpl.notes ?? null,
    vat_rate: tpl.vat_rate ?? defaultVat(st),
    due_date: plusDays(inv.date, tpl.due_days ?? defaultDays(inv.kind, st)),
    ...(inv.kind === 'offerte' ? { layout } : {}),
  };
}

const key = (s: string) => s.trim().toLowerCase();
/** Gibt es schon eine Vorlage dieser Art mit dem Namen (ohne Rücksicht auf Gross- und Kleinschreibung)? */
export const findByName = <T extends Pick<DocTemplate, 'id' | 'kind' | 'name'>>(list: T[], kind: Kind, name: string, exceptId?: string): T | undefined =>
  list.find((t) => t.kind === kind && t.id !== exceptId && key(t.name) === key(name));

/** Vorschlag für den Namen: der Titel, sonst «Offerte» bzw. «Rechnung»; schon vergeben → «… (2)» */
export function suggestName(list: Pick<DocTemplate, 'id' | 'kind' | 'name'>[], kind: Kind, title: string | null | undefined): string {
  const base = (title?.trim() || (kind === 'offerte' ? 'Offerte' : 'Rechnung')).slice(0, 72);
  if (!findByName(list, kind, base)) return base;
  for (let n = 2; ; n++) if (!findByName(list, kind, `${base} (${n})`)) return `${base} (${n})`;
}

/** Kurzbeschreibung in der Liste: Positionen, Gestaltung, Frist */
export function summary(tpl: Pick<DocTemplate, 'kind' | 'lines' | 'layout' | 'due_days'>): string {
  const n = Array.isArray(tpl.lines) ? tpl.lines.length : 0;
  const pages = tpl.layout?.pages?.length ?? 0;
  return [
    n === 1 ? '1 Position' : `${n} Positionen`,
    pages > 1 ? `${pages} Seiten gestaltet` : tpl.layout ? 'gestaltet' : null,
    tpl.due_days != null ? (tpl.kind === 'rechnung' ? `zahlbar in ${tpl.due_days} Tagen` : `${tpl.due_days} Tage gültig`) : null,
  ].filter(Boolean).join(' · ');
}
