// Anlagen beim Kunden (0045_anlagen.sql): Hilfen für die Maschinenverwaltung, den Kunden und den Auftrag
import type { Machine } from '../../lib/data';
import { dateCH, daysUntil } from '../../lib/format';

/** Vorschläge für die Art einer Anlage (frei ergänzbar) */
export const PLANT_KINDS = ['Heizung', 'Lüftung / Klima', 'Lift', 'Brandschutz / Feuerlöscher', 'Sanitär / Wasser', 'Elektro / Notbeleuchtung', 'Tor / Türantrieb',
  'Wasseraufbereitung', 'Kältetechnik', 'Photovoltaik', 'Spielplatzgerät'];

/** Steht beim Kunden (hat einen Kunden) – sonst eigenes Gerät */
export const isPlant = (m: Pick<Machine, 'customer_id'>) => !!m.customer_id;

/** «Hoval UltraGas 2 (250)» */
export const makerModel = (m: Pick<Machine, 'maker' | 'model'>) => [m.maker, m.model].filter(Boolean).join(' ');

/** Garantie: noch gültig (in Tagen) oder abgelaufen */
export function warranty(iso: string | null | undefined) {
  if (!iso) return null;
  const d = daysUntil(iso);
  if (d < 0) return { text: `Garantie abgelaufen (${dateCH(iso)})`, cls: '' };
  return { text: `Garantie bis ${dateCH(iso)}`, cls: d <= 60 ? 'amber' : 'blue' };
}
