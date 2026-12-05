// Lohnabrechnung als PDF öffnen (Buchhaltung und Mitarbeiterbereich). Das PDF-Modul wird erst beim Klick geladen.
import { backend } from '../../lib/backend';
import type { CompanySettings, PaySettings, Payslip } from '../../lib/data';
import { openBlob } from '../../lib/files';
import type { Me } from '../../lib/types';

export function openPayslipPdf(slip: Payslip, person: { full_name: string; job_title?: string | null }, settings: Pick<PaySettings, 'ahv_no' | 'iban'> | null | undefined, me: Me) {
  return openBlob(async () => {
    const [{ buildPayslipPdf }, { loadLogo }] = await Promise.all([import('./payslipPdf'), import('../../lib/logo')]);
    const cs = (await backend.list<CompanySettings>('company_settings').catch(() => [] as CompanySettings[]))[0] ?? null;
    return buildPayslipPdf({ slip, person, settings, company: { name: me.company?.name ?? 'Trick2', address: me.company?.address ?? null }, cs, logo: await loadLogo(cs?.logo_path) });
  }, `Lohnabrechnung-${slip.month.slice(0, 7)}-${person.full_name.trim().replace(/\s+/g, '-')}.pdf`);
}
