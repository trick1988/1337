// Modul «Schlüssel»: Schlüssel, Bunde, Badges und Karten der Kunden pro Objekt. Wer welchen Schlüssel hat, steht jederzeit fest:
// im Tresor, ausgegeben (mit Rückgabe bis), verloren oder beim Kunden. Ausgabe, Übergabe, Rückgabe, Verlust und die Übergabe mit dem
// Kunden stehen lückenlos im Verlauf, mit Unterschrift als Schlüsselquittung (PDF). Dazu Inventur, Schlüsselliste (PDF, CSV) und
// Etiketten mit QR-Code ohne Adresse. Die Regeln setzt die Datenbank: supabase/migrations/0039_schluessel.sql.
// Link auf einen Schlüssel: #/m/schluessel?id=… (der QR-Code des Etiketts führt über #/s/ID hierher).
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox } from '../../components/kit';
import { ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { appBase } from '../../lib/qrlink';
import type { CompanySettings, Customer, KeyItem, KeyMove, Site } from '../../lib/data';
import { openBlob } from '../../lib/files';
import { usePeople, useRows } from '../../lib/hooks';
import type { ModProps } from '../../pages/ModulePage';
import { Scanner } from '../rundgaenge/Scanner';
import { today } from '../shared';
import { HandDialog, InventoryDialog, KeyDetail, KeyDialog, type HandMode } from './dialogs';
import {
  KIND, NO_FILTER, STATUS, STATUS_FILTERS, byObject, dateCH, fmtKey, filterKeys, keyStats, keysCsv, overdue, readKey, whereText, type KeyFilter, type StatusFilter
} from './schluessel';

export const KEY_ICON = 'M15.5 7.5a3.5 3.5 0 1 1-4.9 3.2L3 18.3V21h2.7v-1.8h1.8v-1.8h1.8l2.6-2.6a3.5 3.5 0 0 1 3.6-7.3zM16.5 7.5h.01';
const PDF_ICON = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6';
const CSV_ICON = 'M12 3v12M7 10l5 5 5-5M5 21h14';
const QR_ICON = 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z';
const OUT = 'M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5M10 16l-4-4 4-4M6 12h10';
const IN = 'M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M14 8l4 4-4 4M18 12H8';
const CHECK = 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9';
const msg = (e: unknown) => (e as Error).message;
const fileSafe = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Schluessel';

export default function Schluessel({ edit, del }: ModProps) {
  const me = useMe();
  const [sp, setSp] = useSearchParams();
  const openId = sp.get('id');
  const setOpen = (id: string | null) => { const n = new URLSearchParams(sp); if (id) n.set('id', id); else n.delete('id'); setSp(n, { replace: true }); };

  const keys = useRows<KeyItem>('key_items', { order: ['no', 'asc'] });
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  const { people } = usePeople();

  const [f, setF] = useState<KeyFilter>(NO_FILTER);
  const [editing, setEditing] = useState<'neu' | KeyItem | null>(null);
  const [hand, setHand] = useState<{ mode: HandMode; ids: string[] } | null>(null);
  const [inventory, setInventory] = useState(false);
  const [scan, setScan] = useState(false);

  const all = keys.rows ?? [];
  const now = Date.now();
  const stats = keyStats(all, me.profile.id, now);
  const shown = useMemo(() => filterKeys(all, f, me.profile.id, now), [all, f, me.profile.id, now]);
  const mine = all.filter((k) => k.status === 'aus' && k.holder_id === me.profile.id);
  const objects = useMemo(() => (customers.rows ?? []).filter((c) => all.some((k) => k.customer_id === c.id) || f.object === c.id), [customers.rows, all, f.object]);
  const filtered = f.status !== NO_FILTER.status || !!f.object || !!f.q.trim();
  // ver: das offene Schlüssel-Fenster lädt neu, wenn ein anderes Fenster (Ausgeben, Bearbeiten …) etwas geändert hat
  const [ver, setVer] = useState(0);
  const reload = () => { void keys.reload(); setVer((n) => n + 1); };
  const setStatus = (status: StatusFilter) => setF({ ...NO_FILTER, status });

  function csv() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([keysCsv(shown, now)], { type: 'text/csv;charset=utf-8' }));
    a.download = `Schluessel_${fileSafe(me.company?.name ?? '')}_${today()}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const head = async () => {
    const [{ loadLogo }, settings] = await Promise.all([import('../../lib/logo'), backend.list<CompanySettings>('company_settings').catch(() => [] as CompanySettings[])]);
    const cs = settings[0] ?? null;
    return { company: { name: me.company?.name ?? 'Firma', address: me.company?.address ?? null }, cs, logo: await loadLogo(cs?.logo_path), by: me.profile.full_name, created: dateCH(today()) };
  };
  async function listPdf() {
    const obj = f.object && f.object !== 'ohne' ? customers.rows?.find((c) => c.id === f.object)?.name ?? 'Objekt' : f.object === 'ohne' ? 'Ohne Objekt' : 'Alle Objekte';
    try {
      await openBlob(async () => {
        const { buildKeyListPdf } = await import('./keysPdf');
        return buildKeyListPdf({ ...await head(), keys: shown, object: obj, now: Date.now(), withHolder: true });
      }, `Schluesselliste_${fileSafe(obj)}_${today()}.pdf`);
    } catch (e) { toast(msg(e), true); }
  }
  async function labelsPdf() {
    try {
      await openBlob(async () => {
        const { buildKeyLabelsPdf } = await import('./keysPdf');
        return buildKeyLabelsPdf({ company: me.company?.name ?? 'Firma', base: appBase(), keys: shown });
      }, `Schluessel_Etiketten_${today()}.pdf`);
    } catch (e) { toast(msg(e), true); }
  }
  async function receipt(batch: string) {
    try {
      await openBlob(async () => {
        const moves = await backend.list<KeyMove>('key_moves', { eq: { batch }, order: ['created_at', 'asc'] });
        const ids = [...new Set(moves.map((m) => m.key_id))];
        const items = ids.length ? await backend.list<KeyItem>('key_items', { in: ['id', ids] }) : [];
        const list = moves.map((move) => ({ move, key: items.find((k) => k.id === move.key_id)! })).filter((x) => x.key).sort((a, b) => a.key.no - b.key.no);
        const { buildQuittungPdf } = await import('./keysPdf');
        return buildQuittungPdf({ ...await head(), moves: list, signUrl: (p) => backend.fileUrl(p) });
      }, `Schluesselquittung_${today()}.pdf`);
    } catch (e) { toast(msg(e), true); }
  }
  /** QR-Code oder eingetippte Nummer: Schlüssel öffnen */
  async function found(code: string): Promise<string | null> {
    const r = readKey(code);
    const k = r && ('id' in r ? all.find((x) => x.id === r.id) : all.find((x) => x.no === r.no));
    if (!k) return 'Diesen Schlüssel gibt es nicht (oder er gehört zu einer anderen Firma).';
    setScan(false); setOpen(k.id);
    return null;
  }

  return (
    <AppShell title="Schlüssel" back="/">
      <div className="toolbar row wrap kybar">
        {edit && <button className="btn pri" onClick={() => setEditing('neu')}><Icon name="plus" size={18} />Neuer Schlüssel</button>}
        {edit && <button className="btn" onClick={() => setHand({ mode: 'aus', ids: [] })}><Icon d={OUT} size={18} />Ausgeben</button>}
        {edit && <button className="btn" onClick={() => setHand({ mode: 'vom', ids: [] })}><Icon d={IN} size={18} />Vom Kunden</button>}
        {edit && <button className="btn" onClick={() => setInventory(true)}><Icon d={CHECK} size={18} />Inventur</button>}
        <button className="btn" onClick={() => setScan(true)}><Icon d={QR_ICON} size={18} />Etikett scannen</button>
      </div>
      <ErrorBox msg={keys.err ?? customers.err} />
      {!keys.rows && !keys.err && <Spinner />}
      {keys.rows && (
        <>
          <div className="kpis kykpis">
            <button className="kpi" onClick={() => setStatus('da')} aria-label={`${stats.da} Schlüssel im Tresor anzeigen`}><span>Im Tresor</span><b>{stats.da}</b></button>
            <button className="kpi" onClick={() => setStatus('aus')} aria-label={`${stats.aus} ausgegebene Schlüssel anzeigen`}><span>Ausgegeben</span><b>{stats.aus}</b></button>
            <button className={'kpi' + (stats.overdue ? ' bad' : '')} onClick={() => setStatus('ueberfaellig')} disabled={!stats.overdue}
              aria-label={`${stats.overdue} überfällige Schlüssel anzeigen`}><span>Überfällig</span><b>{stats.overdue}</b></button>
            <button className={'kpi' + (stats.lost ? ' bad' : '')} onClick={() => setStatus('verloren')} disabled={!stats.lost}
              aria-label={`${stats.lost} verlorene Schlüssel anzeigen`}><span>Verloren</span><b>{stats.lost}</b></button>
          </div>
          {mine.length > 0 && f.status !== 'mine' && (
            <p className="dfmine">
              <span><b>Sie haben {mine.length === 1 ? '1 Schlüssel' : `${mine.length} Schlüssel`}:</b> {mine.map((k) => `${fmtKey(k.no)} ${k.label}`).join(', ')}
                {mine.some((k) => overdue(k, now)) && <b className="kylate"> · Rückgabe überfällig</b>}</span>
              <button className="btn sm" onClick={() => setStatus('mine')}>Anzeigen</button>
            </p>
          )}
          {all.length > 0 && (
            <div className="rfilter" aria-label="Filter">
              <label className="sr" htmlFor="kf-status">Status</label>
              <select id="kf-status" value={f.status} onChange={(e) => setF((o) => ({ ...o, status: e.target.value as StatusFilter }))}>
                {STATUS_FILTERS.map(([k, l]) => <option key={k || 'alle'} value={k}>{l}</option>)}
              </select>
              <label className="sr" htmlFor="kf-obj">Objekt</label>
              <select id="kf-obj" value={f.object} onChange={(e) => setF((o) => ({ ...o, object: e.target.value }))}>
                <option value="">Alle Objekte</option>
                <option value="ohne">Ohne Objekt</option>
                {objects.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <SearchBox id="kf-q" value={f.q} onChange={(q) => setF((o) => ({ ...o, q }))} placeholder="Nr., Bezeichnung, Person, Fach" />
              {filtered && <button className="linkbtn" onClick={() => setF(NO_FILTER)}>Filter zurücksetzen</button>}
            </div>
          )}
          {!all.length
            ? <Empty icon={KEY_ICON}>
              <p><b>Noch keine Schlüssel erfasst.</b> {edit
                ? 'Erfassen Sie die Schlüssel Ihrer Kunden pro Objekt. Trick2 vergibt neutrale Nummern für die Etiketten und hält fest, wer welchen Schlüssel hat.'
                : 'Die Einsatzleitung erfasst die Schlüssel. Hier sehen Sie danach, wer welchen Schlüssel hat.'}</p>
              {edit && <button className="btn pri" onClick={() => setEditing('neu')}><Icon name="plus" size={18} />Neuer Schlüssel</button>}
            </Empty>
            : <Liste list={shown} edit={edit} now={now} me={me.profile.id} onOpen={setOpen} onCsv={csv} onPdf={() => void listPdf()} onLabels={() => void labelsPdf()} />}
        </>
      )}

      {editing && <KeyDialog initial={editing === 'neu' ? undefined : editing} customers={customers.rows ?? []} sites={sites.rows ?? []} onClose={() => setEditing(null)}
        onDone={(k, m, rec) => { setEditing(null); toast(m); reload(); if (rec) setHand({ mode: 'vom', ids: [k.id] }); else if (editing === 'neu') setOpen(k.id); }} />}
      {openId && <KeyDetail key={openId} id={openId} ver={ver} edit={edit} del={del} onClose={() => setOpen(null)} onChanged={reload}
        onEdit={(k) => setEditing(k)} onHand={(mode, k) => setHand({ mode, ids: [k.id] })} onReceipt={(b) => void receipt(b)} />}
      {hand && <HandDialog key={hand.mode + hand.ids.join()} mode={hand.mode} keys={all} start={hand.ids} people={people} edit={edit} customers={customers.rows ?? []}
        onClose={() => setHand(null)} onDone={reload} onReceipt={(b) => void receipt(b)} />}
      {inventory && <InventoryDialog keys={all} onClose={() => setInventory(false)} onDone={(m) => { setInventory(false); toast(m); reload(); }} />}
      {scan && <Scanner title="Schlüssel-Etikett scannen" hint="QR-Code auf dem Etikett scannen oder die Nummer eintippen (z. B. S-12)." read={(t) => (readKey(t) ? t.trim() : null)}
        wrong="Dieser QR-Code gehört zu keinem Schlüssel." typedLabel="Oder Nummer vom Etikett eintippen" typedPlaceholder="S-12" typedError="Bitte die Nummer vom Etikett eingeben, z. B. S-12."
        onCode={(c) => found(c)} onClose={() => setScan(false)} />}
    </AppShell>
  );
}

// ---------- Liste nach Objekt ----------
function Liste({ list, edit, now, me, onOpen, onCsv, onPdf, onLabels }: {
  list: KeyItem[]; edit: boolean; now: number; me: string; onOpen: (id: string) => void; onCsv: () => void; onPdf: () => void; onLabels: () => void;
}) {
  const groups = byObject(list);
  return (
    <>
      <div className="toolbar row wrap">
        <span className="muted small">{list.length} {list.length === 1 ? 'Schlüssel' : 'Schlüssel'}</span>
        <span className="sp" />
        {edit && <button className="btn" onClick={onCsv} disabled={!list.length}><Icon d={CSV_ICON} size={18} />CSV</button>}
        <button className="btn" onClick={onPdf} disabled={!list.length}><Icon d={PDF_ICON} size={18} />Liste (PDF)</button>
        {edit && <button className="btn" onClick={onLabels} disabled={!list.length}><Icon d={QR_ICON} size={18} />Etiketten (PDF)</button>}
      </div>
      {!list.length && <Empty icon={KEY_ICON}><p><b>Keine Schlüssel für diese Auswahl.</b> Ändern Sie den Filter.</p></Empty>}
      {groups.map((g) => (
        <section key={g.object} className="card kyobj" aria-label={g.object || 'Ohne Objekt'}>
          <h2 className="wbdayh">{g.object || 'Ohne Objekt'}<span className="muted small">{g.keys.length} {g.keys.length === 1 ? 'Schlüssel' : 'Schlüssel'}</span></h2>
          <ul className="kylist">
            {g.keys.map((k) => {
              const late = overdue(k, now);
              return (
                <li key={k.id} className={k.status === 'verloren' || late ? 'crit' : k.status === 'kunde' ? 'off' : ''}>
                  <span className="kyno">{fmtKey(k.no)}</span>
                  <div className="kymain">
                    <button className="linkbtn" onClick={() => onOpen(k.id)}><b>{k.label}</b></button>
                    <div className="wbpills">
                      <span className={'pill ' + STATUS[k.status][1]}>{STATUS[k.status][0]}</span>
                      {late && <span className="pill red">Überfällig</span>}
                      {k.status === 'aus' && k.holder_id === me && <span className="pill blue">Bei mir</span>}
                      <span className="pill">{KIND[k.kind]}{k.qty > 1 ? ` · ${k.qty}` : ''}</span>
                    </div>
                    <div className={'muted small' + (late ? ' kylate' : '')}>{whereText(k, now)}</div>
                  </div>
                  <button className="iconbtn" aria-label={`Schlüssel ${fmtKey(k.no)} öffnen`} title="Öffnen" onClick={() => onOpen(k.id)}><Icon name="list" size={16} /></button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}
