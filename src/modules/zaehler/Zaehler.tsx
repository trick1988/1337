// Modul «Zählerstände»: Messstellen pro Objekt (Strom, Wasser, Wärme, Gas, PV, Heizöltank …) mit Etikett und QR-Code. Mitarbeitende
// lesen vor Ort ab (auch mehrere fällige nacheinander), auf Wunsch mit Foto. Trick2 rechnet den Verbrauch (mit Wandlerfaktor,
// Zählerwechsel und Lieferungen), meldet Ausreisser gegenüber dem Vorjahr, fällige Ablesungen, Eichfristen und fast leere Tanks und
// erstellt den Bericht für einen Zeitraum (PDF, CSV). Die Regeln setzt die Datenbank: supabase/migrations/0041_zaehler.sql.
// Link auf eine Messstelle: #/m/zaehler?id=… (der QR-Code des Etiketts führt über #/z/ID hierher und öffnet gleich das Ablesen).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox } from '../../components/kit';
import { ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { appBase } from '../../lib/qrlink';
import type { CompanySettings, Customer, Meter, MeterKind, MeterReading, ReadingKind, Site } from '../../lib/data';
import { openBlob } from '../../lib/files';
import { useRows } from '../../lib/hooks';
import type { ModProps } from '../../pages/ModulePage';
import { Scanner } from '../rundgaenge/Scanner';
import { today } from '../shared';
import { MeterDetail, MeterDialog, MeterPills, ReadingDialog, ReportDialog } from './dialogs';
import {
  KIND, KINDS, NO_FILTER, STATUS_FILTERS, byObject, dateCH, dtCH, dueState, dueText, filterMeters, flagText, fmtMeter, fmtQty, meterInfo, meterStats,
  readMeter, readingsCsv, report, shiftDay, type MeterFilter, type MeterInfo, type StatusFilter
} from './zaehler';

export const METER_ICON = 'M12 21a8.5 8.5 0 1 1 0-17 8.5 8.5 0 0 1 0 17M12 12.5l3.5-3.5M7.5 15.5h9M12 7v1.2M7.3 9.2l.9.7M16.7 9.2l-.9.7';
const PDF_ICON = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6';
const QR_ICON = 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z';
const READ_ICON = 'M4 20h4l10.5-10.5-4-4L4 16zM13.5 6.5l4 4';
const msg = (e: unknown) => (e as Error).message;
const fileSafe = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Zaehler';

/** Ablesungen mehrerer Messstellen laden: in Gruppen zu 25 Messstellen (so bleibt jede Abfrage unter der Grenze von 1000 Zeilen) */
async function loadReadings(ids: string[], since?: string, until?: string): Promise<MeterReading[]> {
  const out: MeterReading[] = [];
  for (let i = 0; i < ids.length; i += 25) {
    out.push(...await backend.list<MeterReading>('meter_readings', {
      in: ['meter_id', ids.slice(i, i + 25)], ...(since ? { gte: ['read_at', since] as [string, string] } : {}), ...(until ? { lte: ['read_at', until] as [string, string] } : {}),
      order: ['read_at', 'asc']
    }));
  }
  return out;
}

type ReadState = { ids: string[]; idx: number; kind: ReadingKind; initial?: MeterReading };

export default function Zaehler({ edit, del }: ModProps) {
  const me = useMe();
  const [sp, setSp] = useSearchParams();
  const openId = sp.get('id');
  const quick = sp.get('ablesen') === '1';
  const setOpen = (id: string | null) => { const n = new URLSearchParams(sp); n.delete('ablesen'); if (id) n.set('id', id); else n.delete('id'); setSp(n, { replace: true }); };

  const meters = useRows<Meter>('meters', { order: ['no', 'asc'] });
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  const [recent, setRecent] = useState<MeterReading[] | null>(null);

  const [f, setF] = useState<MeterFilter>(NO_FILTER);
  const [editing, setEditing] = useState<{ m?: Meter; has: boolean } | null>(null);
  const [read, setRead] = useState<ReadState | null>(null);
  const [scan, setScan] = useState(false);
  const [rep, setRep] = useState(false);
  const [ver, setVer] = useState(0);

  const all = useMemo(() => meters.rows ?? [], [meters.rows]);
  const now = today();
  // Für «Auffällig» genügen die Ablesungen der letzten gut 14 Monate (Vergleich mit dem Vorjahr)
  const loadRecent = useCallback(async (list: Meter[]) => {
    try { setRecent(await loadReadings(list.map((m) => m.id), new Date(Date.now() - 430 * 864e5).toISOString())); }
    catch { setRecent([]); }
  }, []);
  useEffect(() => { if (meters.rows) void loadRecent(meters.rows); }, [meters.rows, loadRecent]);
  const infos = useMemo(() => new Map<string, MeterInfo>(all.map((m) => [m.id, meterInfo(m, recent ?? [])])), [all, recent]);
  const stats = meterStats(all, infos, now);
  const shown = useMemo(() => filterMeters(all, f, infos, now), [all, f, infos, now]);
  const objects = useMemo(() => (customers.rows ?? []).filter((c) => all.some((m) => m.customer_id === c.id) || f.object === c.id), [customers.rows, all, f.object]);
  const kinds = useMemo(() => KINDS.filter((k) => all.some((m) => m.kind === k)), [all]);
  const filtered = f.status !== NO_FILTER.status || !!f.object || !!f.kind || !!f.q.trim();
  const reload = () => { void meters.reload(); setVer((n) => n + 1); };
  const setStatus = (status: StatusFilter) => setF({ ...NO_FILTER, status });

  // QR-Code gescannt (#/z/ID): gleich ablesen, die Messstelle ist darunter offen
  useEffect(() => {
    if (!quick || !openId || !meters.rows) return;
    const m = meters.rows.find((x) => x.id === openId);
    const n = new URLSearchParams(sp); n.delete('ablesen'); setSp(n, { replace: true });
    if (m?.active) setRead({ ids: [m.id], idx: 0, kind: 'ablesung' });
  }, [quick, openId, meters.rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const head = async () => {
    const [{ loadLogo }, settings] = await Promise.all([import('../../lib/logo'), backend.list<CompanySettings>('company_settings').catch(() => [] as CompanySettings[])]);
    const cs = settings[0] ?? null;
    return { company: { name: me.company?.name ?? 'Firma', address: me.company?.address ?? null }, cs, logo: await loadLogo(cs?.logo_path), by: me.profile.full_name, created: dateCH(now) };
  };
  const scope = () => (f.object && f.object !== 'ohne' ? customers.rows?.find((c) => c.id === f.object)?.name ?? 'Objekt' : f.object === 'ohne' ? 'Ohne Objekt' : 'Alle Objekte')
    + (f.kind ? ` · ${KIND[f.kind]}` : '');
  /** Ablesungen für den Bericht: der Zeitraum und ein Jahr davor (für den Vergleich) */
  const reportRows = async (from: string, to: string) => {
    const since = new Date(Date.parse(`${shiftDay(from, -400)}T00:00:00Z`)).toISOString(), until = new Date(Date.parse(`${shiftDay(to, 1)}T23:59:59Z`)).toISOString();
    return report(shown, await loadReadings(shown.map((m) => m.id), since, until), from, to);
  };
  async function pdf(from: string, to: string) {
    await openBlob(async () => {
      const [rows, h, { buildMeterReportPdf }] = await Promise.all([reportRows(from, to), head(), import('./zaehlerPdf')]);
      return buildMeterReportPdf({ ...h, rows, from, to, scope: scope() });
    }, `Zaehlerstaende_${fileSafe(scope())}_${from}_${to}.pdf`);
  }
  async function csv(from: string, to: string) {
    const rows = await reportRows(from, to);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([readingsCsv(rows)], { type: 'text/csv;charset=utf-8' }));
    a.download = `Zaehlerstaende_${fileSafe(scope())}_${from}_${to}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async function labels() {
    try {
      await openBlob(async () => {
        const { buildMeterLabelsPdf } = await import('./zaehlerPdf');
        return buildMeterLabelsPdf({ company: me.company?.name ?? 'Firma', base: appBase(), meters: shown });
      }, `Zaehler_Etiketten_${now}.pdf`);
    } catch (e) { toast(msg(e), true); }
  }
  /** QR-Code oder eingetippte Nummer: gleich ablesen */
  async function found(code: string): Promise<string | null> {
    const r = readMeter(code);
    const m = r && ('id' in r ? all.find((x) => x.id === r.id) : all.find((x) => x.no === r.no));
    if (!m) return 'Diese Messstelle gibt es nicht (oder sie gehört zu einer anderen Firma).';
    setScan(false); setOpen(m.id);
    if (m.active) setRead({ ids: [m.id], idx: 0, kind: 'ablesung' });
    return null;
  }
  const readMeterOf = read ? all.find((m) => m.id === read.ids[read.idx]) : undefined;
  const nextRead = () => setRead((r) => (r && r.idx + 1 < r.ids.length ? { ...r, idx: r.idx + 1 } : null));

  return (
    <AppShell title="Zählerstände" back="/">
      <div className="toolbar row wrap kybar">
        {edit && <button className="btn pri" onClick={() => setEditing({ has: false })}><Icon name="plus" size={18} />Neue Messstelle</button>}
        <button className="btn" onClick={() => setScan(true)}><Icon d={QR_ICON} size={18} />Etikett scannen</button>
      </div>
      <ErrorBox msg={meters.err ?? customers.err} />
      {!meters.rows && !meters.err && <Spinner />}
      {meters.rows && (
        <>
          {all.length > 0 && (
            <div className="kpis zmkpis">
              <button className="kpi" onClick={() => setStatus('aktiv')} aria-label={`${stats.active} aktive Messstellen anzeigen`}><span>Messstellen</span><b>{stats.active}</b></button>
              <button className={'kpi' + (stats.due ? ' bad' : '')} onClick={() => setStatus('faellig')} disabled={!stats.due}
                aria-label={`${stats.due} fällige Messstellen anzeigen`}><span>Ablesung fällig</span><b>{stats.due}</b>{stats.soon > 0 && <small className="muted">{stats.soon} bald</small>}</button>
              <button className={'kpi' + (stats.odd ? ' bad' : '')} onClick={() => setStatus('auffaellig')} disabled={!stats.odd}
                aria-label={`${stats.odd} auffällige Messstellen anzeigen`}><span>Auffällig</span><b>{recent ? stats.odd : '…'}</b></button>
              <button className={'kpi' + (stats.calib ? ' bad' : '')} onClick={() => setStatus('eichung')} disabled={!stats.calib}
                aria-label={`${stats.calib} Messstellen mit fälliger Eichung anzeigen`}><span>Eichung fällig</span><b>{stats.calib}</b></button>
            </div>
          )}
          {all.length > 0 && (
            <div className="rfilter" aria-label="Filter">
              <label className="sr" htmlFor="zf-status">Status</label>
              <select id="zf-status" value={f.status} onChange={(e) => setF((o) => ({ ...o, status: e.target.value as StatusFilter }))}>
                {STATUS_FILTERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
              <label className="sr" htmlFor="zf-obj">Objekt</label>
              <select id="zf-obj" value={f.object} onChange={(e) => setF((o) => ({ ...o, object: e.target.value }))}>
                <option value="">Alle Objekte</option>
                <option value="ohne">Ohne Objekt</option>
                {objects.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <label className="sr" htmlFor="zf-kind">Art</label>
              <select id="zf-kind" value={f.kind} onChange={(e) => setF((o) => ({ ...o, kind: e.target.value as '' | MeterKind }))}>
                <option value="">Alle Arten</option>
                {kinds.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}
              </select>
              <SearchBox id="zf-q" value={f.q} onChange={(q) => setF((o) => ({ ...o, q }))} placeholder="Nr., Bezeichnung, Standort" />
              {filtered && <button className="linkbtn" onClick={() => setF(NO_FILTER)}>Filter zurücksetzen</button>}
            </div>
          )}
          {!all.length
            ? <Empty icon={METER_ICON}>
              <p><b>Noch keine Messstellen erfasst.</b> {edit
                ? 'Erfassen Sie die Zähler Ihrer Objekte: Strom, Wasser, Wärme, Gas, PV oder den Heizöltank. Trick2 vergibt Nummern für die Etiketten mit QR-Code, rechnet den Verbrauch und meldet Ausreisser.'
                : 'Die Einsatzleitung erfasst die Messstellen. Danach lesen Sie hier ab, am schnellsten über den QR-Code auf dem Etikett.'}</p>
              {edit && <button className="btn pri" onClick={() => setEditing({ has: false })}><Icon name="plus" size={18} />Neue Messstelle</button>}
            </Empty>
            : <Liste list={shown} infos={infos} now={now} edit={edit} onOpen={setOpen}
              onRead={(ids) => setRead({ ids, idx: 0, kind: 'ablesung' })} onReport={() => setRep(true)} onLabels={() => void labels()} />}
        </>
      )}

      {openId && <MeterDetail key={openId} id={openId} ver={ver} edit={edit} del={del} onClose={() => setOpen(null)} onChanged={() => { void meters.reload(); }}
        onEdit={(m, has) => setEditing({ m, has })} onRead={(m, kind, initial) => setRead({ ids: [m.id], idx: 0, kind, initial })} />}
      {/* nach dem Detail, damit «Bearbeiten» darüber liegt */}
      {editing && <MeterDialog initial={editing.m} hasReadings={editing.has} customers={customers.rows ?? []} sites={sites.rows ?? []} onClose={() => setEditing(null)}
        onDone={(m, t) => { const neu = !editing.m; setEditing(null); toast(t); reload(); if (neu) setOpen(m.id); }} />}
      {read && readMeterOf && <ReadingDialog key={`${readMeterOf.id}-${read.idx}-${read.kind}-${read.initial?.id ?? ''}`} meter={readMeterOf} kind={read.kind} initial={read.initial}
        step={read.ids.length > 1 ? [read.idx + 1, read.ids.length] : undefined} onClose={() => setRead(null)} onSkip={nextRead}
        onSaved={(t) => { toast(t); reload(); void loadRecent(all); nextRead(); }} />}
      {rep && <ReportDialog meters={shown} onClose={() => setRep(false)} onPdf={async (a, b) => { await pdf(a, b); }} onCsv={async (a, b) => { await csv(a, b); setRep(false); toast('CSV erstellt.'); }} />}
      {scan && <Scanner title="Zähler-Etikett scannen" hint="QR-Code auf dem Etikett scannen oder die Nummer eintippen (z. B. Z-12)." read={(t) => (readMeter(t) ? t.trim() : null)}
        wrong="Dieser QR-Code gehört zu keiner Messstelle." typedLabel="Oder Nummer vom Etikett eintippen" typedPlaceholder="Z-12" typedError="Bitte die Nummer vom Etikett eingeben, z. B. Z-12."
        onCode={(c) => found(c)} onClose={() => setScan(false)} />}
    </AppShell>
  );
}

// ---------- Liste nach Objekt ----------
function Liste({ list, infos, now, edit, onOpen, onRead, onReport, onLabels }: {
  list: Meter[]; infos: Map<string, MeterInfo>; now: string; edit: boolean; onOpen: (id: string) => void; onRead: (ids: string[]) => void; onReport: () => void; onLabels: () => void;
}) {
  const groups = byObject(list);
  return (
    <>
      <div className="toolbar row wrap">
        <span className="muted small">{list.length} {list.length === 1 ? 'Messstelle' : 'Messstellen'}</span>
        <span className="sp" />
        <button className="btn" onClick={onReport} disabled={!list.length}><Icon d={PDF_ICON} size={18} />Bericht (PDF, CSV)</button>
        {edit && <button className="btn" onClick={onLabels} disabled={!list.length}><Icon d={QR_ICON} size={18} />Etiketten (PDF)</button>}
      </div>
      {!list.length && <Empty icon={METER_ICON}><p><b>Keine Messstellen für diese Auswahl.</b> Ändern Sie den Filter.</p></Empty>}
      {groups.map((g) => {
        const due = g.meters.filter((m) => dueState(m, now) === 'faellig');
        return (
          <section key={g.object} className="card kyobj" aria-label={g.object || 'Ohne Objekt'}>
            <h2 className="wbdayh">{g.object || 'Ohne Objekt'}
              {due.length > 1 ? <button className="btn sm zmall" onClick={() => onRead(due.map((m) => m.id))}><Icon d={READ_ICON} size={16} />{due.length} fällige ablesen</button>
                : <span className="muted small">{g.meters.length} {g.meters.length === 1 ? 'Messstelle' : 'Messstellen'}</span>}
            </h2>
            <ul className="kylist zmlist">
              {g.meters.map((m) => {
                const info = infos.get(m.id);
                const flag = info?.last?.flag ? flagText(info.last, m.kind) : '';
                const late = m.active && dueState(m, now) === 'faellig';
                return (
                  <li key={m.id} className={!m.active ? 'off' : flag ? 'crit' : ''}>
                    <span className="kyno">{fmtMeter(m.no)}</span>
                    <div className="kymain">
                      <button className="linkbtn" onClick={() => onOpen(m.id)}><b>{m.label}</b></button>
                      <MeterPills m={m} flag={flag} now={now} />
                      <div className="muted small">
                        {m.last_at ? <>Letzter Stand <b className="zmnum">{fmtQty(m.last_value, m.unit)}</b> am {dtCH(m.last_at)}</> : 'Noch keine Ablesung'}
                        {m.location ? ` · ${m.location}` : ''}
                      </div>
                      {flag && <div className="small kylate">{flag}</div>}
                      {m.active && m.cycle !== 'keins' && <div className={'muted small' + (late ? ' kylate' : '')}>{dueText(m, now)}</div>}
                    </div>
                    {m.active
                      ? <button className="btn sm" onClick={() => onRead([m.id])} aria-label={`${fmtMeter(m.no)} ablesen`}><Icon d={READ_ICON} size={16} />Ablesen</button>
                      : <button className="iconbtn" aria-label={`${fmtMeter(m.no)} öffnen`} title="Öffnen" onClick={() => onOpen(m.id)}><Icon name="list" size={16} /></button>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}
