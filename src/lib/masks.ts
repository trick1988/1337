import { MODULES } from './modules';
import type { ModuleKey } from './types';

/** Maske = Branchenpaket: welche Module eine neue Firma erhält.
 *  Der Superadmin wählt beim Anlegen eine Maske (Pflicht) und kann die Module danach jederzeit einzeln
 *  ein- und ausschalten. «Anderes» startet ohne Module: dort wählt der Superadmin alles von Hand. */
export interface MaskDef { key: string; label: string; branch: string; icon: string; modules: ModuleKey[] }

// Für alle Betriebe mit Kunden, Aufträgen und Personal
const BASIS: ModuleKey[] = ['anfragen', 'einsatzplanung', 'kunden', 'vertraege', 'zeiterfassung', 'spesen', 'personalplanung',
  'nachrichten', 'mitarbeiterbereich', 'buchhaltung', 'cockpit'];

export const MASKS: MaskDef[] = [
  { key: 'schaedling', icon: 'M8.5 9.5a3.5 3.5 0 0 1 7 0v4.5a3.5 3.5 0 0 1-7 0zM12 10v7.5M4.5 12.5h4M15.5 12.5h4M5.5 7.5 8.6 9M18.5 7.5 15.4 9M5.5 18l3.3-1.6M18.5 18l-3.3-1.6M10 6.3 9 4M14 6.3 15 4', label: 'Schädlingsbekämpfung', branch: 'Schädlingsbekämpfung',
    modules: [...BASIS, 'monitoring', 'biozid', 'rundgaenge', 'maengel', 'wachbuch', 'schluessel', 'zaehler', 'objektbuch', 'qualitaet', 'lager', 'fahrzeuge', 'maschinen'] },
  { key: 'facility', icon: 'M4 21V6l8-3 8 3v15M2.5 21h19M9.5 21v-4.5h5V21M8 8.5h2M14 8.5h2M8 12.5h2M14 12.5h2', label: 'Facility Management', branch: 'Facility Management',
    modules: [...BASIS, 'monitoring', 'rundgaenge', 'maengel', 'wachbuch', 'schluessel', 'zaehler', 'objektbuch', 'qualitaet', 'lager', 'fahrzeuge', 'maschinen'] },
  { key: 'sicherheit', icon: 'M12 3l7.5 3v5.5c0 4.5-3.2 8-7.5 9.5-4.3-1.5-7.5-5-7.5-9.5V6zM9 12l2.2 2.2L15.5 10', label: 'Sicherheitsdienst', branch: 'Sicherheitsdienst',
    modules: [...BASIS, 'monitoring', 'rundgaenge', 'maengel', 'wachbuch', 'schluessel', 'qualitaet', 'fahrzeuge'] },
  { key: 'handwerk', icon: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3.5 17.5a2.1 2.1 0 0 0 3 3l5.8-5.8a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z', label: 'Handwerk', branch: 'Handwerk',
    modules: [...BASIS, 'maengel', 'lager', 'fahrzeuge', 'maschinen'] },
  { key: 'transport', icon: 'M2.5 6.5h11v9.5h-11zM13.5 9.5h4l3.5 3.5v3h-7.5M6.5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4', label: 'Transport & Logistik', branch: 'Transport & Logistik',
    modules: [...BASIS, 'lager', 'fahrzeuge', 'maschinen'] },
  { key: 'anderes', icon: 'M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM16.5 13.5v6M13.5 16.5h6', label: 'Anderes', branch: '', modules: [] }
];
export const maskByKey = (k: string) => MASKS.find((m) => m.key === k);

/** Module der Maske in der Reihenfolge der Kacheln (nur Module, die es gibt) */
export const maskModules = (m: MaskDef): ModuleKey[] => MODULES.map((x) => x.key).filter((k) => m.modules.includes(k));

/** Branchen zur Auswahl; die Masken setzen ihre Branche selbst */
export const BRANCHES = ['Schädlingsbekämpfung', 'Facility Management', 'Sicherheitsdienst', 'Handwerk', 'Transport & Logistik',
  'Gemeindeverwaltung', 'Werkhof', 'Hauswartung', 'Reinigung', 'Gartenbau', 'Andere'];
