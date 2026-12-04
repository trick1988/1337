// Startseite: nächste eigene Schicht (nur mit Zugriff auf die Personalplanung)
import { Link } from 'react-router-dom';
import type { Shift, ShiftType } from '../../lib/data';
import { localISO } from '../../lib/format';
import { useRows } from '../../lib/hooks';
import { addDays, breaksText, nextShift, timeText, whenText } from '../../lib/shifts';

export function NextShiftCard({ uid }: { uid: string }) {
  const from = addDays(localISO(new Date()), -1);
  const shifts = useRows<Shift>('shifts', { eq: { profile_id: uid }, gte: ['date', from], order: ['date', 'asc'], limit: 12 });
  const types = useRows<ShiftType>('shift_types');
  const s = nextShift(shifts.rows ?? []);
  if (!s) return null;
  const t = s.type_id ? (types.rows ?? []).find((x) => x.id === s.type_id) : undefined;
  return (
    <Link to="/m/personalplanung" className="card nextshift" aria-label="Nächste Schicht">
      <span className="muted small">Nächste Schicht</span>
      <b>{whenText(s.date)} · {s.label || t?.name || 'Schicht'} <span className="nowrap">{timeText(s)}</span></b>
      <span className="muted small">Pausen: {breaksText(s.breaks)}</span>
    </Link>
  );
}
