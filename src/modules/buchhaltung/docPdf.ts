// Angaben für das PDF eines Belegs zusammentragen (Kunde, Einsatzort, Logo, Bilder): Beleg, Erinnerung, Mahnung, Mahnlauf.
import { backend } from '../../lib/backend';
import type { CompanySettings, Customer, Invoice, Job, Site } from '../../lib/data';
import { imageForPdf } from '../../lib/files';
import type { PdfDunning, PdfInput } from './pdf';

export async function pdfInput(inv: Invoice, o: {
  customer?: Customer | null; site?: Site | null; settings: CompanySettings | null; company: { name: string; address: string | null };
  reminder?: boolean; dunning?: PdfDunning | null;
}): Promise<PdfInput> {
  const { loadLogo } = await import('../../lib/logo');
  // Kunde und Einsatzort direkt laden, falls sie noch nicht da sind (z. B. PDF gleich nach dem Öffnen angeklickt)
  const customer = o.customer !== undefined && (o.customer || !inv.customer_id) ? o.customer
    : inv.customer_id ? (await backend.list<Customer>('customers', { eq: { id: inv.customer_id } }).catch(() => [] as Customer[]))[0] ?? null : null;
  let site = o.site ?? null;
  if (!site && inv.job_id) {
    const j = (await backend.list<Job>('jobs', { eq: { id: inv.job_id } }).catch(() => [] as Job[]))[0];
    if (j?.site_id) site = (await backend.list<Site>('sites', { eq: { id: j.site_id } }).catch(() => [] as Site[]))[0] ?? null;
  }
  return {
    inv, customer, site, company: o.company, settings: o.settings, reminder: o.reminder, dunning: o.dunning ?? null,
    logo: await loadLogo(o.settings?.logo_path),
    images: async (path, px) => imageForPdf(await backend.fileUrl(path), px, 0.82)
  };
}

/** Dateiname: «Zahlungserinnerung-R-2026-038.pdf», «Mahnung-1-R-2026-038.pdf», «Mahnung-2-…» */
export const dunFileName = (level: number, number: string) => `${level >= 2 ? `Mahnung-${level - 1}` : 'Zahlungserinnerung'}-${number}.pdf`;
