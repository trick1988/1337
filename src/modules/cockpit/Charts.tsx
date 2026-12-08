// Diagramme des Cockpits: schlichtes HTML (keine Bibliothek), mit Tooltip bei Maus und Tastatur und einer Tabellenansicht.
// Farben: Umsatz Blau, Kosten Orange (geprüft auf Weiss, auch für Farbsehschwäche); Ranglisten und Auslastung nur in Blau.
import { useState } from 'react';
import { chf, intCH } from '../../lib/format';

export interface MonthRow { month: string; label: string; long: string; revenue: number; cost: number; profit: number; estimated: boolean }

/** Runde Achsenschritte (1, 2, 2.5, 5 × 10ⁿ) */
function niceStep(raw: number) {
  if (!(raw > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].find((f) => f * p >= raw) ?? 10) * p;
}
const pct = (v: number, max: number) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;

/** Umsatz und Kosten pro Monat als gruppierte Säulen (eine Achse, Basis 0) */
export function MonthChart({ rows, current }: { rows: MonthRow[]; current: string }) {
  const [tip, setTip] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const top = Math.max(1, ...rows.flatMap((r) => [r.revenue, r.cost]));
  const step = niceStep(top / 4);
  const max = Math.ceil(top / step) * step;
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const est = rows.some((r) => r.estimated);
  const t = tip == null ? null : rows[tip];
  const tipPos = tip == null ? {} : tip < 2 ? { left: `${(tip / rows.length) * 100}%` } : tip > rows.length - 3 ? { right: `${((rows.length - 1 - tip) / rows.length) * 100}%` } : { left: `${((tip + 0.5) / rows.length) * 100}%`, transform: 'translateX(-50%)' };

  return (
    <div className="ckchart">
      <div className="cklegend">
        <span><i className="cksw rev" />Umsatz</span>
        <span><i className="cksw cost" />Kosten</span>
        <button type="button" className="btn sm" aria-pressed={table} onClick={() => setTable((x) => !x)}>{table ? 'Als Diagramm' : 'Als Tabelle'}</button>
      </div>
      {table ? (
        <div className="tblwrap">
          <table className="ltbl">
            <thead><tr><th>Monat</th><th>Umsatz</th><th>Kosten</th><th>Gewinn</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.month}><td>{r.long}{r.month === current ? ' (bis heute)' : ''}{r.estimated ? ' *' : ''}</td><td>{chf(r.revenue)}</td><td>{chf(r.cost)}</td><td className={r.profit < 0 ? 'ckneg' : ''}>{chf(r.profit)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="ckplot">
            <div className="ckgrid" aria-hidden="true">
              {ticks.map((v) => <div key={v} style={{ bottom: pct(v, max) }}><span>{intCH(v)}</span></div>)}
            </div>
            <div className="ckcols" onMouseLeave={() => setTip(null)}>
              {rows.map((r, i) => (
                <div key={r.month} className={'ckcol' + (tip === i ? ' on' : '')} tabIndex={0} role="img"
                  aria-label={`${r.long}: Umsatz ${chf(r.revenue)}, Kosten ${chf(r.cost)}, Gewinn ${chf(r.profit)}${r.estimated ? ', Löhne geschätzt' : ''}`}
                  onMouseEnter={() => setTip(i)} onFocus={() => setTip(i)} onBlur={() => setTip(null)}>
                  <i className="ckbar rev" style={{ height: pct(r.revenue, max) }} />
                  <i className="ckbar cost" style={{ height: pct(r.cost, max) }} />
                </div>
              ))}
              {t && (
                <div className="cktip" style={tipPos} role="status">
                  <b>{t.long}{t.month === current ? ' (bis heute)' : ''}</b>
                  <span><i className="cksw rev" />Umsatz {chf(t.revenue)}</span>
                  <span><i className="cksw cost" />Kosten {chf(t.cost)}</span>
                  <span>Gewinn {chf(t.profit)}</span>
                  {t.estimated && <span className="muted">Löhne geschätzt</span>}
                </div>
              )}
            </div>
          </div>
          <div className="ckx" aria-hidden="true">{rows.map((r) => <span key={r.month}>{r.label}{r.estimated ? '*' : ''}</span>)}</div>
        </>
      )}
      {est && <p className="muted small">* Löhne geschätzt: Für diesen Monat gibt es noch keine Lohnabrechnung. Gerechnet wird mit der letzten Abrechnung davor.</p>}
    </div>
  );
}

export interface RankItem { key: string; label: string; amount: number; note?: string; hint?: string }
/** Rangliste als waagrechte Balken (eine Farbe), Betrag und Anteil direkt daneben */
export function RankBars({ items, empty }: { items: RankItem[]; empty: string }) {
  const max = Math.max(1, ...items.map((x) => x.amount));
  const total = items.reduce((s, x) => s + x.amount, 0);
  if (!items.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="ckrank">
      {items.map((x) => (
        <li key={x.key} title={x.hint}>
          <span className="cklbl">{x.label}{x.note && <em className="muted small"> {x.note}</em>}</span>
          <span className="cktrack" aria-hidden="true"><i style={{ width: pct(x.amount, max) }} /></span>
          <span className="ckval"><b>{chf(x.amount)}</b><span className="muted small">{total > 0 ? `${Math.round((x.amount / total) * 100)} %` : ''}</span></span>
        </li>
      ))}
    </ul>
  );
}

export interface LoadRow { id: string; name: string; target: number; hours: number; jobs: number; jobHours: number; load: number | null; revenue: number }
/** Auslastung pro Person als Balken mit Spur (100 % = ganze erfasste Arbeitszeit im Einsatz) */
export function LoadList({ rows }: { rows: LoadRow[] }) {
  if (!rows.length) return <p className="muted">Keine erfasste Arbeitszeit und keine erledigten Einsätze in diesem Zeitraum.</p>;
  const h = (n: number) => `${n.toLocaleString('de-CH', { maximumFractionDigits: 1 })} h`;
  return (
    <ul className="ckload">
      {rows.map((r) => (
        <li key={r.id}>
          <span className="cklbl"><b>{r.name}</b>
            <span className="muted small">{r.jobs} {r.jobs === 1 ? 'Einsatz' : 'Einsätze'} · {h(r.jobHours)} im Einsatz · {r.hours > 0 ? `${h(r.hours)} erfasst` : 'keine Zeiterfassung'} · Soll {h(r.target)}{r.revenue > 0 ? ` · Verkauf ${chf(r.revenue)}` : ''}</span>
          </span>
          <span className="cktrack" role="meter" aria-label={`Auslastung ${r.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, r.load ?? 0)}>
            <i style={{ width: `${Math.min(100, r.load ?? 0)}%` }} />
          </span>
          <span className="ckval"><b>{r.load == null ? '–' : `${r.load} %`}</b></span>
        </li>
      ))}
    </ul>
  );
}
