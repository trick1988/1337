// Abrechnung beim Abschliessen eines Einsatzes: Pauschalbetrag (mit einem Klick übernehmen) oder Stundensatz (0010_pauschalen.sql)
import { Icon } from '../../components/Icon';
import { Check } from '../../components/ui';
import { BILL_MODES, flatLabel, type BillMode, type FlatRate } from '../../lib/data';
import { chf } from '../../lib/format';

/** Gewählte Pauschale. rate leer = eigene Pauschale (nur mit Recht). price = Eingabe, fixed = Preis der Pauschale */
export interface BillItem { key: string; rate: string | null; name: string; label: string; qty: string; price: string; fixed: number | null }
export interface BillState { mode: BillMode; items: BillItem[]; travel: boolean; material: boolean }

const num = (s: string) => Number(String(s).replace(/['’\s]/g, '').replace(',', '.'));
const r2 = (n: number) => Math.round(n * 100) / 100;
const key = () => Math.random().toString(36).slice(2);
const okQty = (s: string) => { const n = num(s); return s.trim() !== '' && Number.isFinite(n) && n > 0 && n <= 999; };
const okPrice = (s: string) => { const n = num(s); return Number.isFinite(n) && n >= 0 && n <= 1e6; };

/** Start: Abrechnung des Auftrags, sonst Standard der Firma. Ohne Pauschalen und ohne Recht für eigene Preise bleibt nur der Stundensatz. */
export function startBill(rates: FlatRate[], free: boolean, jobMode?: BillMode | null, companyMode?: BillMode | null): BillState {
  const canFlat = rates.length > 0 || free;
  return { mode: canFlat ? jobMode ?? companyMode ?? 'pauschal' : 'stunden', items: [], travel: false, material: false };
}

/** Prüfen, bevor der Rapport hochgeladen wird (dieselben Regeln prüft die Datenbank nochmals) */
export function billError(b: BillState, free: boolean): string | null {
  if (b.mode !== 'pauschal') return null;
  if (!b.items.length) return 'Bitte eine Pauschale wählen oder auf «Stundensatz» umschalten.';
  for (const it of b.items) {
    const what = it.rate ? it.name : it.label.trim() || 'die eigene Pauschale';
    if (!it.rate && !it.label.trim()) return 'Bitte bei der eigenen Pauschale den Text für die Rechnung eintragen.';
    if (!okQty(it.qty)) return `Bitte die Anzahl bei «${what}» prüfen.`;
    if (free) {
      if (it.price.trim() === '' && (!it.rate || it.fixed == null)) return `Bitte den Preis für «${what}» eintragen.`;
      if (it.price.trim() !== '' && !okPrice(it.price)) return `Bitte den Preis für «${what}» prüfen.`;
    }
  }
  return null;
}

/** Für complete_job: ohne Recht schickt die App keinen Preis (die Datenbank nimmt den Preis der Pauschale) */
export function billPayload(b: BillState, free: boolean) {
  if (b.mode === 'stunden') return { mode: 'stunden' };
  return {
    mode: 'pauschal', travel: b.travel, material: b.material,
    items: b.items.map((it) => ({
      rate: it.rate, ...(it.rate ? {} : { text: it.label.trim() }), qty: r2(num(it.qty)),
      price: free && it.price.trim() !== '' ? r2(num(it.price)) : null
    }))
  };
}

/** Kurz für den Rapport (PDF): was der Kunde auf der Rechnung sieht, ohne Preise */
export function billSummary(b: BillState): string {
  if (b.mode === 'stunden') return 'Die Rechnung folgt separat.';
  const what = b.items.map((it) => `${num(it.qty) !== 1 ? `${r2(num(it.qty))} × ` : ''}${it.label.trim()}`).join(', ');
  return `Pauschal: ${what}. Die Rechnung folgt separat.`;
}

interface Props {
  value: BillState; onChange: (b: BillState) => void;
  rates: FlatRate[]; free: boolean; hourly: number; travel: number; mins: number; crew: number; hasMaterial: boolean;
}

export function BillPicker({ value: b, onChange, rates, free, hourly, travel, mins, crew, hasMaterial }: Props) {
  const set = (p: Partial<BillState>) => onChange({ ...b, ...p });
  const setItem = (k: string, p: Partial<BillItem>) => set({ items: b.items.map((it) => (it.key === k ? { ...it, ...p } : it)) });
  const toggle = (r: FlatRate) => {
    if (b.items.some((it) => it.rate === r.id)) { set({ items: b.items.filter((it) => it.rate !== r.id) }); return; }
    const fixed = r.price == null ? null : Number(r.price);
    set({ items: [...b.items, { key: key(), rate: r.id, name: r.name, label: flatLabel(r.name, r.label), qty: '1', price: fixed == null ? '' : String(fixed), fixed }] });
  };
  const addOwn = () => set({ items: [...b.items, { key: key(), rate: null, name: '', label: '', qty: '1', price: '', fixed: null }] });
  const priceOf = (it: BillItem) => (free && it.price.trim() !== '' && okPrice(it.price) ? num(it.price) : it.fixed ?? 0);
  const open = b.items.some((it) => !(free && it.price.trim() !== '') && it.fixed == null);
  const sum = b.items.reduce((s, it) => s + (okQty(it.qty) ? num(it.qty) : 0) * priceOf(it), 0) + (b.travel && travel > 0 ? travel : 0);
  const h = Math.round((Math.max(15, mins) / 60) * 100) / 100;

  return (
    <div className="fl bill" role="group" aria-label="Abrechnung">
      <span className="flab" id="rp-bm">Abrechnung</span>
      <div className="seg" role="radiogroup" aria-labelledby="rp-bm">
        {BILL_MODES.map(([k, l]) => <button type="button" key={k} role="radio" aria-checked={b.mode === k} className={b.mode === k ? 'on' : ''} onClick={() => set({ mode: k })}>{l}</button>)}
      </div>
      {b.mode === 'stunden' ? (
        <span className="muted small">Rechnungsentwurf mit Arbeitszeit {h} Std.{crew > 1 ? ` × ${crew} Mitarbeitende` : ''} à {chf(hourly)}{travel > 0 ? `, Anfahrt ${chf(travel)}` : ''}{hasMaterial ? ' und dem gebuchten Material' : ''}.</span>
      ) : (
        <>
          {rates.length ? (
            <>
              <span className="muted small">Pauschale mit einem Klick übernehmen:</span>
              <div className="dr-chips flatpick" role="group" aria-label="Pauschalen">
                {rates.map((r) => {
                  const on = b.items.some((it) => it.rate === r.id);
                  return <button type="button" key={r.id} aria-pressed={on} className={on ? 'on' : ''} onClick={() => toggle(r)}>{on && <Icon name="check" size={14} />}{r.name} · {r.price == null ? 'Preis vor Ort' : chf(Number(r.price))}</button>;
                })}
              </div>
            </>
          ) : <span className="muted small">Noch keine Pauschalen erfasst{free ? ': unten eine eigene Pauschale eintragen' : ' (der Admin legt sie unter Einstellungen an)'} oder auf «Stundensatz» umschalten.</span>}
          {!!b.items.length && (
            <ul className="flatsel" aria-label="Gewählte Pauschalen">
              {b.items.map((it) => {
                const what = it.rate ? it.name : 'Eigene Pauschale';
                return (
                  <li key={it.key}>
                    <span className="flatname">
                      {it.rate ? <><b>{it.name}</b><span className="muted small">Kunde sieht: «{it.label}»</span></>
                        : <input aria-label="Eigene Pauschale: Text auf der Rechnung" value={it.label} maxLength={120} placeholder="Text auf der Rechnung, z. B. Wespennest" onChange={(e) => setItem(it.key, { label: e.target.value })} />}
                    </span>
                    <span className="flatnums">
                      <input className="fqty" aria-label={`Anzahl ${what}`} inputMode="decimal" value={it.qty} onChange={(e) => setItem(it.key, { qty: e.target.value })} />
                      <span className="muted">{free ? '× Fr.' : '×'}</span>
                      {free
                        ? <input className="fprice" aria-label={`Preis ${what} (Fr.)`} inputMode="decimal" value={it.price} placeholder="Preis Fr." onChange={(e) => setItem(it.key, { price: e.target.value })} />
                        : <span className="flatprice">{it.fixed == null ? 'Preis offen' : chf(it.fixed)}</span>}
                    </span>
                    <button type="button" className="iconbtn" aria-label={`${what} entfernen`} onClick={() => set({ items: b.items.filter((x) => x.key !== it.key) })}><Icon name="x" size={16} /></button>
                  </li>
                );
              })}
            </ul>
          )}
          {free && <div><button type="button" className="btn sm" onClick={addOwn}><Icon name="plus" size={16} />Eigene Pauschale</button></div>}
          {travel > 0 && <label className="row billopt"><Check on={b.travel} onChange={(v) => set({ travel: v })} label={`Anfahrt ${chf(travel)} dazu verrechnen`} />Anfahrt {chf(travel)} dazu verrechnen</label>}
          {hasMaterial && <label className="row billopt"><Check on={b.material} onChange={(v) => set({ material: v })} label="Gebuchtes Material dazu verrechnen" />Gebuchtes Material dazu verrechnen</label>}
          {!!b.items.length && <p className="billsum">Total {chf(r2(sum))} exkl. MWST{b.material && hasMaterial ? ', dazu Material' : ''}{open ? ' · Preis noch offen: trägt das Büro in der Rechnung ein' : ''}</p>}
        </>
      )}
    </div>
  );
}
