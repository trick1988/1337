// Zonenplan an die zuständigen Personen: Plan mit allen Markierungen als PDF erstellen, hochladen und über
// zone_plan_deliver (0030_zonen_zuweisen.sql) bei allen Zuständigen unter «Dokumente» ablegen.
// Ohne zuständige Person wird nichts erstellt; vorhandene Zonenpläne des Plans werden zurückgezogen.
import { backend } from '../../lib/backend';
import type { ArticleLook, Customer, Plan, PlanArea, PlanItem, Site } from '../../lib/data';
import { localISO } from '../../lib/format';
import { companyLogo } from '../../lib/logo';

export interface ZoneResult { sent: { id: string; name: string; docs: boolean }[]; old: string[] }
/**
 * Push-Nachricht an die Zuständigen (0031_push.sql): 'changed' = an alle, deren Flächen neu sind oder sich geändert haben
 * (und an alle, die keine Fläche mehr haben), 'all' = an alle Zuständigen, 'none' = keine Push-Nachricht.
 */
export type ZonePush = 'changed' | 'all' | 'none';

const cleanup = (r: ZoneResult) => Promise.all(r.old.map((f) => backend.removeFile(f).catch(() => undefined)));

/** Dateiname des Zonenplans, z. B. «Zonenplan Lagerhalle Nord 2026-12-10.pdf» */
export const zoneFileName = (plan: Plan, day = localISO(new Date())) =>
  `Zonenplan ${plan.name} ${day}`.replace(/[^\wäöüÄÖÜ .-]+/g, ' ').replace(/\s+/g, ' ').trim() + '.pdf';

export async function deliverZonePlan(o: {
  plan: Plan; items: PlanItem[]; areas: PlanArea[]; of: (k: string) => ArticleLook;
  company: { name: string; address: string | null }; person: (id: string | null | undefined) => string | null; push?: ZonePush;
}): Promise<ZoneResult> {
  const push = o.push ?? 'changed';
  if (!o.areas.some((a) => a.assignee_id)) return withdrawZonePlan(o.plan.id, push);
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
  try { r = await backend.rpc<ZoneResult>('zone_plan_deliver', { p_plan: o.plan.id, p_file: path, p_name: name, p_push: push }); }
  catch (e) { await backend.removeFile(path).catch(() => undefined); throw e; }
  await cleanup(r);
  // niemand mehr aktiv (z. B. deaktiviert): das neue PDF braucht es nicht
  if (!r.sent.length) await backend.removeFile(path).catch(() => undefined);
  return r;
}

/** Alle Zonenpläne eines Plans zurückziehen (keine Zuständigen mehr oder der Plan wird gelöscht) */
export async function withdrawZonePlan(planId: string, push: ZonePush = 'changed'): Promise<ZoneResult> {
  const r = await backend.rpc<ZoneResult>('zone_plan_deliver', { p_plan: planId, p_file: null, p_name: null, p_push: push });
  await cleanup(r);
  return r;
}

const names = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} und ${l[l.length - 1]}`);

/** Rückmeldung nach dem Versand; warn: jemand sieht «Dokumente» nicht */
export function zoneMessage(r: ZoneResult, push: ZonePush = 'changed'): { text: string; warn: boolean } {
  if (!r.sent.length) return { text: 'Keine zuständige Person mehr: der Zonenplan wurde zurückgezogen.', warn: false };
  const blind = r.sent.filter((x) => !x.docs).map((x) => x.name);
  const text = `Zonenplan an ${names(r.sent.map((x) => x.name))} gesendet (unter «Dokumente»${push === 'none' ? ', ohne Push-Nachricht' : ''}).`
    + (blind.length ? ` ${names(blind)} ${blind.length > 1 ? 'sehen' : 'sieht'} ihn erst mit Zugriff auf den Mitarbeiterbereich.` : '');
  return { text, warn: blind.length > 0 };
}
