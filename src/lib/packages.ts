import type { ModuleKey, ModulePackage } from './types';
import { MODULES } from './modules';

// Startpakete wie in der Migration branchenpakete. Danach sind es freie Vorlagen.
const presets: { name: string; excluded: ModuleKey[] }[] = [
  { name: 'Schädlingsbekämpfung', excluded: ['maschinen'] },
  { name: 'Facility Management', excluded: ['biozid', 'anfragen'] },
  { name: 'Transport & Logistik', excluded: ['biozid', 'monitoring', 'maschinen', 'vertraege'] },
  { name: 'Handwerksbetriebe', excluded: ['biozid', 'monitoring'] },
  { name: 'Sicherheitsdienst', excluded: ['biozid', 'maschinen'] }
];
export const INDUSTRIES = presets.map((p) => p.name);

export function sameModules(a: ModuleKey[], b: ModuleKey[]) {
  return a.length === b.length && a.every((key) => b.includes(key));
}

export function demoPackages(): ModulePackage[] {
  return presets.map(({ name, excluded }, i) => ({
    id: 'pkg-' + i, name, modules: MODULES.map((m) => m.key).filter((key) => !excluded.includes(key))
  }));
}
