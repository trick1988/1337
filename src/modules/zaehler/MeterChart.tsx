// Verbrauch pro Monat: dieses Jahr (Blau) neben dem Vorjahr (helles Blau), eine Achse ab 0. Teilweise abgelesene Monate schraffiert.
// Tooltip bei Maus und Tastatur, dazu eine Tabellenansicht. Farben mit dem Palettenprüfer geprüft (auch für Farbsehschwäche);
// das helle Blau hat auf Weiss weniger als 3:1 Kontrast, darum gibt es immer die Legende und die Tabelle.
import { useState } from 'react';
import { MONTHS, MONTHS_LONG, change, changeText, fmtNum, type Period } from './zaehler';

function niceStep(raw: number) {
  if (!(raw > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].find((f) => f * p >= raw) ?? 10) * p;
}
const pct = (v: number, max: number) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;

export function MeterChart({ year, cur, prev, unit, word }: { year: number; cur: Period[]; prev: Period[]; unit: string; word: string }) {
  const [tip, setTip] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const top = Math.max(0, ...cur.map((p) => p.value ?? 0), ...prev.map((p) => p.value ?? 0));
  const step = niceStep((top || 1) / 4);
  const max = Math.ceil((top || 1) / step) * step;
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const dg = step < 1 ? 2 : step < 10 ? 1 : 0;
  const v = (p: Period) => (p.value == null ? '–' : `${fmtNum(p.value, p.value >= 100 ? 0 : 1)} ${unit}${p.partial ? ' (teilweise)' : ''}`);
  const anyPrev = prev.some((p) => p.value != null), anyPart = [...cur, ...prev].some((p) => p.value != null && p.partial);
  const n = 12;
  const tipPos = tip == null ? {} : tip < 2 ? { left: `${(tip / n) * 100}%` } : tip > n - 3 ? { right: `${((n - 1 - tip) / n) * 100}%` } : { left: `${((tip + 0.5) / n) * 100}%`, transform: 'translateX(-50%)' };

  return (
    <div className="ckchart zmchart">
      <div className="cklegend">
        <span><i className="cksw zmcur" />{year}</span>
        {anyPrev && <span><i className="cksw zmprev" />{year - 1}</span>}
        {anyPart && <span><i className="cksw zmcur part" />nur teilweise abgelesen</span>}
        <button type="button" className="btn sm" aria-pressed={table} onClick={() => setTable((x) => !x)}>{table ? 'Als Diagramm' : 'Als Tabelle'}</button>
      </div>
      {table ? (
        <div className="tblwrap">
          <table className="ltbl">
            <thead><tr><th>Monat</th><th>{word} {year}</th><th>{word} {year - 1}</th><th>Veränderung</th></tr></thead>
            <tbody>
              {MONTHS_LONG.map((m, i) => (
                <tr key={m}><td>{m}</td><td>{v(cur[i])}</td><td>{v(prev[i])}</td>
                  <td>{cur[i].partial || prev[i].partial ? '–' : changeText(change(cur[i].value, prev[i].value))}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="ckplot">
            <div className="ckgrid" aria-hidden="true">
              {ticks.map((t) => <div key={t} style={{ bottom: pct(t, max) }}><span>{fmtNum(t, dg)}</span></div>)}
            </div>
            <div className="ckcols" onMouseLeave={() => setTip(null)}>
              {MONTHS.map((m, i) => (
                <div key={m} className={'ckcol' + (tip === i ? ' on' : '')} tabIndex={0} role="img"
                  aria-label={`${MONTHS_LONG[i]}: ${year} ${v(cur[i])}${anyPrev ? `, ${year - 1} ${v(prev[i])}` : ''}`}
                  onMouseEnter={() => setTip(i)} onFocus={() => setTip(i)} onBlur={() => setTip(null)}>
                  {anyPrev && <i className={'ckbar zmprev' + (prev[i].partial ? ' part' : '')} style={{ height: pct(prev[i].value ?? 0, max) }} />}
                  <i className={'ckbar zmcur' + (cur[i].partial ? ' part' : '')} style={{ height: pct(cur[i].value ?? 0, max) }} />
                </div>
              ))}
              {tip != null && (
                <div className="cktip" style={tipPos} role="status">
                  <b>{MONTHS_LONG[tip]}</b>
                  <span><i className="cksw zmcur" />{year}: {v(cur[tip])}</span>
                  {anyPrev && <span><i className="cksw zmprev" />{year - 1}: {v(prev[tip])}</span>}
                  {anyPrev && !cur[tip].partial && !prev[tip].partial && change(cur[tip].value, prev[tip].value) != null
                    && <span>Veränderung {changeText(change(cur[tip].value, prev[tip].value))}</span>}
                </div>
              )}
            </div>
          </div>
          <div className="ckx" aria-hidden="true">{MONTHS.map((m) => <span key={m}>{m}</span>)}</div>
        </>
      )}
    </div>
  );
}
