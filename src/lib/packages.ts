import type { ModuleKey, ModulePackage } from './types';
import { MODULES } from './modules';

export const INDUSTRIES = ['Schädlingsbekämpfung', 'Facility Management', 'Transport & Logistik', 'Handwerk'];

export function sameModules(a: ModuleKey[], b: ModuleKey[]) {
  return a.length === b.length && a.every((key) => b.includes(key));
}

// Wie in der Migration branchenpakete. Nach dem ersten Speichern sind es freie Vorlagen.
export function demoPackages(): ModulePackage[] {
  const excluded: ModuleKey[][] = [
    ['maschinen'],
    ['biozid', 'anfragen'],
    ['biozid', 'monitoring', 'maschinen', 'vertraege'],
    ['biozid', 'monitoring']
  ];
  return INDUSTRIES.map((name, i) => ({
    id: 'pkg-' + i, name, modules: MODULES.map((m) => m.key).filter((key) => !excluded[i].includes(key))
  }));
}
