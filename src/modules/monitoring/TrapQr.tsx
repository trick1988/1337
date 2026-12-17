// QR-Code einer Falle im Monitoringplan (auch Fahrzeug oder Maschine): erstellen, Etikett drucken, neuen Code, löschen (0047_qr_fallen.sql).
// Die Handykamera öffnet mit dem Code die Falle in Trick2 – nur für Mitarbeitende dieser Firma mit Zugriff auf das Monitoring.
// Alle anderen landen auf der Website der Firma (Einstellungen → «Weiterleitung für QR-Codes»).
import { useState } from 'react';
import { Icon } from '../../components/Icon';
import { useConfirm } from '../../components/kit';
import { toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { PlanItem } from '../../lib/data';
import { openBlob } from '../../lib/files';
import { appBase } from '../../lib/qrlink';
import { fmtCode } from '../rundgaenge/rundgaenge';

const fileSafe = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Plan';
const ICON_PRINT = 'M6 9V3h12v6M6 18H4v-7h16v7h-2M7 14h10v7H7z';

/** Etikett einer Falle: Name (z. B. «KB-3 Köderbox»), Überschrift (Artikel) */
export interface TrapLabel { code: string; name: string; heading: string }

/** Etiketten als PDF (8 pro A4-Seite, wie bei den Kontrollpunkten): Plan als Ort, Kunde und Firma unten.
 *  load läuft erst im neuen Fenster (sonst blockiert der Browser das Fenster nach dem Warten auf den Server). */
export async function trapLabels(o: { company: string; plan: string; customer: string | null; file: string; load: () => Promise<TrapLabel[]> }) {
  try {
    await openBlob(async () => {
      const pts = (await o.load()).filter((x) => x.code).map((x) => ({ name: x.name, place: o.plan, code: x.code, customer: o.customer, heading: x.heading }));
      if (!pts.length) throw new Error('Noch keine QR-Codes vorhanden.');
      return (await import('../rundgaenge/labelsPdf')).buildLabelsPdf({ company: o.company, base: appBase(), kind: 'f', points: pts });
    }, `${fileSafe(o.file)}.pdf`);
  } catch (e) { toast((e as Error).message, true); }
}

export function TrapQr({ item, edit, onCode, onLabel }: { item: PlanItem; edit: boolean; onCode: (code: string | null) => void; onLabel: () => void }) {
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const code = item.qr_code ?? null;

  async function run(action: 'erstellen' | 'neu' | 'loeschen') {
    if (action === 'neu' && !(await confirm('Neuen QR-Code erstellen? Das bisherige Etikett an der Falle funktioniert danach nicht mehr.', 'Neuen Code erstellen'))) return;
    if (action === 'loeschen' && !(await confirm('QR-Code löschen? Das Etikett an der Falle funktioniert danach nicht mehr.', 'QR-Code löschen'))) return;
    setBusy(true);
    try {
      const next = await backend.rpc<string | null>('plan_item_qr', { p_item: item.id, p_action: action });
      onCode(next ?? null);
      toast(action === 'loeschen' ? 'QR-Code gelöscht.' : action === 'neu' ? 'Neuer QR-Code erstellt. Bitte das neue Etikett anbringen.' : 'QR-Code erstellt.');
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  }

  return (
    <div className="trapqr" aria-label="QR-Code">
      <span className="muted small">QR-Code</span>
      {code ? <>
        <div className="trapqr-code"><Icon d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18h2v2" size={18} /><code className="rgcode" id="trap-qr">{fmtCode(code)}</code></div>
        <p className="muted small">Mit der Handykamera scannen: öffnet diese Falle in Trick2. Nur Mitarbeitende Ihrer Firma mit Zugriff auf das Monitoring sehen die Angaben.</p>
        <div className="row wrap">
          <button className="btn sm" onClick={onLabel} disabled={busy}><Icon d={ICON_PRINT} size={16} />Etikett (PDF)</button>
          {edit && <button className="btn sm" onClick={() => void run('neu')} disabled={busy}>Neuer Code</button>}
          {edit && <button className="btn sm danger" onClick={() => void run('loeschen')} disabled={busy}>QR-Code löschen</button>}
        </div>
      </> : <>
        <p className="muted small">{edit ? 'Noch kein QR-Code. Mit einem Etikett an der Falle öffnen Mitarbeitende sie direkt in Trick2.' : 'Für diese Falle gibt es keinen QR-Code.'}</p>
        {edit && <div className="row wrap"><button className="btn sm" onClick={() => void run('erstellen')} disabled={busy}>{busy ? 'Wird erstellt …' : 'QR-Code erstellen'}</button></div>}
      </>}
      {dialog}
    </div>
  );
}
