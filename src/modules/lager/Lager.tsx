import { useMemo, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs, useConfirm } from '../../components/kit';
import { ErrorBox, Spinner, toast } from '../../components/ui';
import type { StockItem, StockMove } from '../../lib/data';
import { backend } from '../../lib/backend';
import { chf, dateCH } from '../../lib/format';
import { useRows, usePeople } from '../../lib/hooks';
import { moduleByKey } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { BookDialog, ItemDialog, qtyFmt } from './dialogs';
import { Import } from './Import';

export default function Lager(p: ModProps) {
  return (
    <Routes>
      <Route index element={<List {...p} />} />
      <Route path="einlesen" element={<Import {...p} />} />
      <Route path=":id" element={<Detail {...p} />} />
    </Routes>
  );
}

const low = (i: StockItem) => Number(i.qty) <= Number(i.min_qty) && Number(i.min_qty) > 0;

function List({ edit }: ModProps) {
  const nav = useNavigate();
  const { rows, err, reload } = useRows<StockItem>('stock_items', { order: ['name', 'asc'] });
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'alle' | 'tief'>('alle');
  const [book, setBook] = useState<{ item: StockItem; dir: 1 | -1 } | null>(null);
  const [add, setAdd] = useState(false);
  const lows = (rows ?? []).filter(low);
  const shown = (tab === 'tief' ? lows : rows ?? []).filter((i) => !q || `${i.name} ${i.sku} ${i.location}`.toLowerCase().includes(q.toLowerCase()));
  const value = useMemo(() => (rows ?? []).reduce((s, i) => s + Math.max(0, Number(i.qty)) * Number(i.price ?? 0), 0), [rows]);

  return (
    <AppShell title="Lagerverwaltung" back="/" actions={edit && <><Link className="btn" to="einlesen" aria-label="Lieferschein oder Bestellliste einlesen"><Icon name="camera" size={18} /><span className="hide-s">Lieferschein / Bestellliste</span></Link><button className="btn pri" onClick={() => setAdd(true)}><Icon name="plus" size={18} /><span className="hide-s">Neuer Artikel</span></button></>}>
      <div className="toolbar">
        <Tabs label="Filter" value={tab} onChange={setTab} items={[['alle', 'Alle Artikel', rows?.length], ['tief', 'Nachbestellen', lows.length]]} />
        <SearchBox id="l-q" value={q} onChange={setQ} placeholder="Artikel, Nummer oder Lagerort" />
      </div>
      {edit && rows && rows.length > 0 && <p className="muted small">Lagerwert (Einstandspreis): <b>{chf(value)}</b>{lows.length > 0 && <> · <span className="neg">{lows.length} Artikel unter Mindestbestand</span></>}</p>}
      <ErrorBox msg={err} />
      {!rows && !err && <Spinner />}
      {rows && !rows.length && <Empty icon={moduleByKey('lager')!.icon}>Noch keine Artikel im Lager.{edit && <> Legen Sie oben rechts den ersten an oder <Link to="einlesen">fotografieren Sie einen Lieferschein oder eine Bestellliste</Link>.</>}</Empty>}
      {rows && rows.length > 0 && (
        <div className="list stock">
          {shown.map((i) => (
            <div key={i.id} className={'li' + (low(i) ? ' low' : '')}>
              <Link to={i.id} className="lmain"><b>{i.name}</b><span className="muted small">{[i.sku, i.location].filter(Boolean).join(' · ') || '–'}</span></Link>
              <span className="qty"><b>{qtyFmt(i.qty)}</b> <span className="muted small">{i.unit}</span>{low(i) && <span className="pill red">Mindestbestand {qtyFmt(i.min_qty)}</span>}</span>
              <span className="row">
                <button className="btn sm" onClick={() => setBook({ item: i, dir: -1 })} aria-label={`${i.name} entnehmen`}>− Entnahme</button>
                <button className="btn sm" onClick={() => setBook({ item: i, dir: 1 })} aria-label={`${i.name} Zugang buchen`}>+ Zugang</button>
              </span>
            </div>
          ))}
          {!shown.length && <p className="muted">{tab === 'tief' ? 'Alle Artikel sind über dem Mindestbestand.' : `Keine Treffer für «${q}».`}</p>}
        </div>
      )}
      {tab === 'tief' && lows.length > 0 && <div className="noprint"><button className="btn" onClick={() => window.print()}>Bestellliste drucken</button></div>}
      {book && <BookDialog item={book.item} dir={book.dir} onClose={() => setBook(null)} onDone={() => { setBook(null); void reload(); }} />}
      {add && <ItemDialog onClose={() => setAdd(false)} onSaved={(i) => { setAdd(false); toast(`${i.name} erfasst.`); nav(i.id); }} />}
    </AppShell>
  );
}

function Detail({ edit, del: mayDel }: ModProps) {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { name } = usePeople();
  const item = useRows<StockItem>('stock_items', { eq: { id } });
  const moves = useRows<StockMove>('stock_moves', { eq: { item_id: id }, order: ['created_at', 'desc'], limit: 100 });
  const [dlg, setDlg] = useState<null | 'edit' | 'count' | 1 | -1>(null);
  const { confirm, dialog } = useConfirm();
  const i = item.rows?.[0];
  if (item.rows && !i) return <AppShell title="Artikel" back="/m/lager"><Empty>Artikel nicht gefunden.</Empty></AppShell>;
  if (!i) return <AppShell title="Artikel" back="/m/lager"><ErrorBox msg={item.err} />{!item.err && <Spinner />}</AppShell>;
  const reload = () => { void item.reload(); void moves.reload(); };
  async function del() {
    if (!(await confirm(`Artikel «${i!.name}» mit allen Buchungen löschen?`))) return;
    try { await backend.remove('stock_items', i!.id); toast('Artikel gelöscht.'); nav('/m/lager'); } catch (e) { toast((e as Error).message, true); }
  }
  return (
    <AppShell title={i.name} back="/m/lager" actions={edit && <button className="btn" onClick={() => setDlg('edit')}>Bearbeiten</button>}>
      <section className="card">
        <div className="stockhead">
          <div>
            <span className="muted small">{[i.sku, i.location].filter(Boolean).join(' · ')}</span>
            <div className="bigqty"><b>{qtyFmt(i.qty)}</b> {i.unit}</div>
            {low(i) ? <span className="pill red">Unter Mindestbestand ({qtyFmt(i.min_qty)} {i.unit})</span> : <span className="muted small">Mindestbestand {qtyFmt(i.min_qty)} {i.unit}</span>}
            {edit && i.price != null && <p className="muted small">Einstandspreis {chf(Number(i.price))} pro {i.unit}</p>}
          </div>
          <div className="row wrap">
            <button className="btn" onClick={() => setDlg(-1)}>− Entnahme</button>
            <button className="btn" onClick={() => setDlg(1)}>+ Zugang</button>
            {edit && <button className="btn" onClick={() => setDlg('count')}>Inventur</button>}
          </div>
        </div>
        {i.notes && <p className="note">{i.notes}</p>}
      </section>
      <section className="card">
        <h2>Buchungen</h2>
        <ErrorBox msg={moves.err} />
        {moves.rows && !moves.rows.length && <p className="muted">Noch keine Buchungen.</p>}
        <div className="moves">
          {(moves.rows ?? []).map((m) => (
            <div key={m.id} className="move">
              <span className={'mq ' + (Number(m.qty) < 0 ? 'neg' : 'pos')}>{Number(m.qty) > 0 ? '+' : '−'}{qtyFmt(Math.abs(Number(m.qty)))}</span>
              <span className="lmain"><span>{m.note || (Number(m.qty) < 0 ? 'Entnahme' : 'Zugang')}{m.job_id && <> · <Link to={`/m/einsatzplanung/auftrag/${m.job_id}`}>Auftrag</Link></>}</span><span className="muted small">{dateCH(m.created_at.slice(0, 10))} · {name(m.profile_id)}</span></span>
            </div>
          ))}
        </div>
      </section>
      {edit && mayDel && <div><button className="btn danger" onClick={() => void del()}>Artikel löschen</button></div>}
      {(dlg === 1 || dlg === -1) && <BookDialog item={i} dir={dlg} onClose={() => setDlg(null)} onDone={() => { setDlg(null); reload(); }} />}
      {dlg === 'count' && <BookDialog item={i} dir={0} onClose={() => setDlg(null)} onDone={() => { setDlg(null); reload(); }} />}
      {dlg === 'edit' && <ItemDialog initial={i} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); toast('Gespeichert.'); reload(); }} />}
      {dialog}
    </AppShell>
  );
}
