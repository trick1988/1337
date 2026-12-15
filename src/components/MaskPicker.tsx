import { Icon } from './Icon';
import { MASKS, type MaskDef } from '../lib/masks';

/** Lange Wörter nur bei Platzmangel sauber trennen (weiches Trennzeichen): «Schädlings-» / «bekämpfung» */
const soft = (t: string) => t.replace('Schädlingsbekämpfung', 'Schädlings\u00adbekämpfung');

/** Auswahl der Maske (Branchenpaket) als Kacheln: Symbol, Name in der Mitte der Kachel, Auswahlkreis */
export function MaskPicker({ value, onChange, masks = MASKS, name, id, label = 'Maske' }: {
  value: string | null; onChange: (m: MaskDef) => void; masks?: MaskDef[]; name: string; id?: string; label?: string;
}) {
  return (
    <div className="maskpick" id={id} role="radiogroup" aria-label={label}>
      {masks.map((m) => {
        const on = value === m.key;
        return (
          <label key={m.key} className={'mask' + (on ? ' on' : '')}>
            <input className="mrad" type="radio" name={name} checked={on} onChange={() => onChange(m)} aria-label={m.label} />
            <span className="mic" aria-hidden="true"><Icon d={m.icon} size={20} /></span>
            <span className="mtx"><b>{soft(m.label)}</b></span>
            <span className="mck" aria-hidden="true">{on && <Icon name="check" size={13} />}</span>
          </label>
        );
      })}
    </div>
  );
}
