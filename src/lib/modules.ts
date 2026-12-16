import type { Me, ModuleKey, Perm, Scope } from './types';

// Posteingang (Anfragen)
const ICON_INBOX = 'M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z';

export interface ModuleDef { key: ModuleKey; label: string; short: string; icon: string; desc: string }

// Reihenfolge = Reihenfolge der Kacheln. Icons: 24×24, Strich.
export const MODULES: ModuleDef[] = [
  { key: 'anfragen', label: 'Anfragen', short: 'Anfragen', icon: ICON_INBOX, desc: 'Neue Kunden aus Website und Google, Verkaufschancen' },
  { key: 'einsatzplanung', label: 'Einsatzplanung', short: 'Einsatz­planung', icon: 'M3 5h18v16H3zM3 10h18M8 3v4M16 3v4', desc: 'Routenplaner, Termine und neue Aufträge' },
  { key: 'monitoring', label: 'Monitoringpläne & Karten', short: 'Monitoring', icon: 'M3 6h11v14H3zM3 12.5h6V20M18 3.2a2.6 2.6 0 0 1 2.6 2.6c0 2.1-2.6 4.6-2.6 4.6s-2.6-2.5-2.6-4.6A2.6 2.6 0 0 1 18 3.2z', desc: 'Gebäudepläne mit Fallen, Karten mit Kontrollflächen' },
  { key: 'biozid', label: 'Biozid-Nachweis', short: 'Biozid-Nachweis', icon: 'M9 3h6M10 3v6.5L4.6 18.2A2 2 0 0 0 6.3 21h11.4a2 2 0 0 0 1.7-2.8L14 9.5V3M7 15h10', desc: 'Eingesetzte Mittel pro Kunde, Sicherheitsdatenblätter, Fachbewilligungen' },
  { key: 'rundgaenge', label: 'Kontrollrundgänge', short: 'Kontroll­rundgänge', icon: 'M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4M18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4M8 18h7.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H16', desc: 'QR-Codes an Kontrollpunkten scannen, Protokoll mit Uhrzeit als PDF' },
  { key: 'maengel', label: 'Mängelmeldungen', short: 'Mängel­meldungen', icon: 'M10.3 4.2 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0zM12 9.5v4.5M12 17.5h.01', desc: 'Mängel mit Foto und Standort melden, zuteilen und erledigen' },
  { key: 'wachbuch', label: 'Wachbuch', short: 'Wachbuch', icon: 'M12 2.5l7.5 3v6c0 4.6-3.2 8.6-7.5 10-4.3-1.4-7.5-5.4-7.5-10v-6zM9 9.5h6M9 13h6M9 16.5h3.5', desc: 'Vorkommnisse, Schichtübergaben und Dienstanweisungen pro Objekt' },
  { key: 'schluessel', label: 'Schlüssel', short: 'Schlüssel', icon: 'M15.5 7.5a3.5 3.5 0 1 1-4.9 3.2L3 18.3V21h2.7v-1.8h1.8v-1.8h1.8l2.6-2.6a3.5 3.5 0 0 1 3.6-7.3zM16.5 7.5h.01', desc: 'Wer welchen Schlüssel hat: Ausgabe mit Quittung, Rückgabe, Inventur' },
  { key: 'zaehler', label: 'Zählerstände', short: 'Zählerstände', icon: 'M12 21a8.5 8.5 0 1 1 0-17 8.5 8.5 0 0 1 0 17M12 12.5l3.5-3.5M7.5 15.5h9M12 7v1.2M7.3 9.2l.9.7M16.7 9.2l-.9.7', desc: 'Strom, Wasser, Wärme und Tank ablesen: Verbrauch, Ausreisser, Bericht' },
  { key: 'objektbuch', label: 'Objektbuch', short: 'Objektbuch', icon: 'M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5zM5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7h6M9 10.5h6M9 14h3.5', desc: 'Raumbuch, Leistungen mit Intervallen, Wochenplan und Kalkulation pro Objekt' },
  { key: 'qualitaet', label: 'Qualitätskontrolle', short: 'Qualitäts­kontrolle', icon: 'M9 3.5h6v3H9zM7 5H5v16h14V5h-2M8.5 13.5l2.5 2.5 4.5-5', desc: 'Objekte Raum für Raum prüfen: Bewertung, Fotos, Unterschrift, Nacharbeit' },
  { key: 'kunden', label: 'Kunden', short: 'Kunden', icon: 'M16 21v-2a4 4 0 0 0-8 0v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8', desc: 'Rechnungsnehmer, Einsatzorte, Kontakte' },
  { key: 'vertraege', label: 'Serviceverträge', short: 'Service­verträge', icon: 'M4 5h16v15H4zM4 10h16M8 3v4M16 3v4M9 15a3 3 0 1 0 .9-2.1M9.5 11l.4 1.9 1.9-.4', desc: 'Wiederkehrende Einsätze, Laufzeit, Abo-Rechnungen' },
  { key: 'zeiterfassung', label: 'Zeiterfassung', short: 'Zeit­erfassung', icon: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18', desc: 'Stempeln und Wochenübersicht' },
  { key: 'spesen', label: 'Spesen', short: 'Spesen', icon: 'M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l12-4v4M16.5 13.5h1', desc: 'Belege fotografieren, Kilometer, Freigabe und Auszahlung mit dem Lohn' },
  { key: 'personalplanung', label: 'Personalplanung', short: 'Personal­planung', icon: 'M3 4h18v16H3zM3 9h18M3 14.5h18M9 4v16M15 4v16', desc: 'Gruppen, Schichten und Pausen planen' },
  { key: 'lager', label: 'Lagerverwaltung', short: 'Lager', icon: 'M3 8l9-5 9 5v10l-9 5-9-5zM3 8l9 5 9-5M12 13v10', desc: 'Bestände, Mindestmengen, Buchungen' },
  { key: 'fahrzeuge', label: 'Fahrzeugverwaltung', short: 'Fahrzeuge', icon: 'M3 16V9l3-4h9l4 4h2v7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4', desc: 'Flotte, MFK, Fahrzeugausweise' },
  { key: 'maschinen', label: 'Maschinenverwaltung', short: 'Maschinen', icon: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19 12h2M3 12h2M12 3v2M12 19v2', desc: 'Geräte, Anlagen beim Kunden, Wartung' },
  { key: 'nachrichten', label: 'Interne Nachrichten', short: 'Nachrichten', icon: 'M21 12a8 8 0 0 1-12 7l-6 2 2-6A8 8 0 1 1 21 12', desc: 'Direktnachrichten, Gruppen, Firmenchat' },
  { key: 'mitarbeiterbereich', label: 'Mitarbeiterbereich', short: 'Meine Dokumente', icon: 'M14 3H6v18h12V7zM14 3v4h4M9 13h6M9 17h6', desc: 'Ausweise, Auszüge und Verträge hochladen' },
  { key: 'buchhaltung', label: 'Buchhaltung', short: 'Buchhaltung', icon: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', desc: 'Offerten, Rechnungen, Schnittstellen zu bexio & Co.' },
  { key: 'cockpit', label: 'Cockpit', short: 'Cockpit', icon: 'M3 3v18h18M7 16v-3M11 16V9M15 16v-5M19 16V6', desc: 'Umsatz, Kosten, Gewinn und Auslastung' }
];
export const moduleByKey = (k: string) => MODULES.find((m) => m.key === k);
export const ICON_SETTINGS = 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z';
export const ICON_ADMIN = 'M12 3l7.5 3v5.5c0 4.5-3.2 8-7.5 9.5-4.3-1.5-7.5-5-7.5-9.5V6zM9 12l2.2 2.2L15.5 10';

/** Darf der Benutzer das Modul sehen (bzw. bearbeiten)? Admin: alle gebuchten Module. */
export function canUse(me: Me | null, key: ModuleKey, needEdit = false): boolean {
  if (!me || !me.company) return false;
  if (!me.company.modules.includes(key)) return false;
  if (me.profile.role === 'admin') return true;
  const p = me.perms[key];
  return !!p && (!needEdit || p.edit);
}
export const visibleModules = (me: Me | null) => MODULES.filter((m) => canUse(me, m.key));

// ---------- Rechte pro Person (wie 0018_rechte_personen.sql) ----------
/** Module mit persönlichen Einträgen: dort wählt der Admin, wessen Einträge jemand sieht */
export const PERSON_MODULES: ModuleKey[] = ['einsatzplanung', 'zeiterfassung', 'spesen', 'personalplanung', 'fahrzeuge', 'maschinen', 'mitarbeiterbereich', 'rundgaenge'];
export const isPersonModule = (k: ModuleKey) => PERSON_MODULES.includes(k);
export const SCOPE_LABEL: Record<Scope, string> = { eigene: 'Nur eigene', personen: 'Ausgewählte Personen', alle: 'Alle' };
/** Recht beim Anlegen oder neu Freigeben: nur eigene, ohne Bearbeiten und Löschen */
export const newPerm = (p: Partial<Perm> = {}): Perm => ({ edit: false, del: false, scope: 'eigene', people: [], ...p });

/** Darf der Benutzer im Modul löschen? Admin: immer. */
export function canDelete(me: Me | null, key: ModuleKey): boolean {
  return canUse(me, key) && (me!.profile.role === 'admin' || !!me!.perms[key]?.del);
}
/** Sieht der Benutzer die Einträge aller (Admin, «alle» oder ein Modul der ganzen Firma)? */
export function seesAll(me: Me | null, key: ModuleKey): boolean {
  if (!canUse(me, key)) return false;
  if (me!.profile.role === 'admin' || !isPersonModule(key)) return true;
  return me!.perms[key]?.scope === 'alle';
}
/** Sieht der Benutzer neben den eigenen auch Einträge anderer? */
export function seesOthers(me: Me | null, key: ModuleKey): boolean {
  if (seesAll(me, key)) return true;
  const p = me?.perms[key];
  return !!p && p.scope === 'personen' && p.people.length > 0;
}
/** Sieht (bzw. bearbeitet, löscht) der Benutzer die Einträge dieser Person? */
export function canPerson(me: Me | null, key: ModuleKey, pid: string | null | undefined, need: 'sehen' | 'bearbeiten' | 'loeschen' = 'sehen'): boolean {
  if (!pid || !canUse(me, key)) return false;
  if (me!.profile.role === 'admin') return true;
  const p = me!.perms[key]!;
  if (need === 'bearbeiten' && !p.edit) return false;
  if (need === 'loeschen' && !p.del) return false;
  return p.scope === 'alle' || pid === me!.profile.id || (p.scope === 'personen' && p.people.includes(pid));
}
/** Fahrzeug oder Maschine: sichtbar, wenn die zuständige Person oder eine aus «freigegeben für» sichtbar ist */
export const assetVisible = (me: Me | null, key: 'fahrzeuge' | 'maschinen', owner: string | null | undefined, shared: string[] | undefined) =>
  seesAll(me, key) || canPerson(me, key, owner) || (shared ?? []).some((x) => canPerson(me, key, x));
