// Zonenplan an die zuständigen Personen: Plan mit allen Markierungen als PDF erstellen, hochladen und über
// zone_plan_deliver (0030_zonen_zuweisen.sql) bei allen Zuständigen unter «Dokumente» ablegen.
// Ohne zuständige Person wird nichts erstellt; vorhandene Zonenpläne des Plans werden zurückgezogen.
import { backend } from '../../lib/backend';
import type { ArticleLook, Customer, Plan, PlanArea, PlanItem, Site } from '../../lib/data';
import { localISO } from '../../lib/format';
import { companyLogo } from '../../lib/logo';

export interface ZoneResult { sent: { id: string; name: string; docs: boolean }[]; old: string[] }

const cleanup = (r: ZoneResult) => Promise.all(r.old.map((f) => backend.removeFile(f).catch(() => undefined)));

/** Dateiname des Zonenplans, z. B. «Zonenplan Lagerhalle Nord 2026-12-10.pdf» */
export const zoneFileName = (plan: Plan, day = localISO(new Date())) =>
  `Zonenplan ${plan.name} ${day}`.replace(/[^\wäöüÄÖÜ .-]+/g, ' ').replace(/\s+/g, ' ').trim() + '.pdf';

export async function deliverZonePlan(o: {
  plan: Plan; items: PlanItem[]; areas: PlanArea[]; of: (k: string) => ArticleLook;
  company: { name: string; address: string | null }; person: (id: string | null | undefined) => string | null;
}): Promise<ZoneResult> {
  if (!o.areas.some((a) => a.assignee_id)) return withdrawZonePlan(o.plan.id);
  const [cs, ss, logo] = await Promise.all([
    o.plan.customer_id ? backend.list<Customer>('customers', { eq: { id: o.plan.customer_id } }).catch(() => [] as Customer[]) : Promise.resolve([] as Customer[]),
    o.plan.site_id ? backend.list<Site>('sites', { eq: { id: o.plan.site_id } }).catch(() => [] as Site[]) : Promise.resolve([] as Site[]),
    companyLogo()
  ]);
  const { buildPlanPdf } = await import('./planPdf');
  const blob = await buildPlanPdf({
    plan: o.plan, items: o.items, areas: o.areas, photos: [], of: o.of, logo, withList: o.items.length > 0, withPhotos: false,
    company: o.company, customer: cs[0] ?? null, site: ss[0] ?? null, person: o.person, title: 'Zonenplan'
  });
  const name = zoneFileName(o.plan);
  const path = await backend.upload(blob, name);
  let r: ZoneResult;
  try { r = await backend.rpc<ZoneResult>('zone_plan_deliver', { p_plan: o.plan.id, p_file: path, p_name: name }); }
  catch (e) { await backend.removeFile(path).catch(() => undefined); throw e; }
  await cleanup(r);
  // niemand mehr aktiv (z. B. deaktiviert): das neue PDF braucht es nicht
  if (!r.sent.length) await backend.removeFile(path).catch(() => undefined);
  return r;
}

/** Alle Zonenpläne eines Plans zurückziehen (keine Zuständigen mehr oder der Plan wird gelöscht) */
export async function withdrawZonePlan(planId: string): Promise<ZoneResult> {
  const r = await backend.rpc<ZoneResult>('zone_plan_deliver', { p_plan: planId, p_file: null, p_name: null });
  await cleanup(r);
  return r;
}

const names = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} und ${l[l.length - 1]}`);

/** Rückmeldung nach dem Versand; warn: jemand sieht «Dokumente» nicht */
export function zoneMessage(r: ZoneResult): { text: string; warn: boolean } {
  if (!r.sent.length) return { text: 'Keine zuständige Person mehr: der Zonenplan wurde zurückgezogen.', warn: false };
  const blind = r.sent.filter((x) => !x.docs).map((x) => x.name);
  const text = `Zonenplan an ${names(r.sent.map((x) => x.name))} gesendet (unter «Dokumente»).`
    + (blind.length ? ` ${names(blind)} ${blind.length > 1 ? 'sehen' : 'sieht'} ihn erst mit Zugriff auf den Mitarbeiterbereich.` : '');
  return { text, warn: blind.length > 0 };
}
