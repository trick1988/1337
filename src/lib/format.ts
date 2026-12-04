export const chf = (n: number) => {
  const [i, f] = Math.abs(n).toFixed(2).split('.');
  const s = i.replace(/\B(?=(\d{3})+(?!\d))/g, '’');
  return `${n < 0 ? '−' : ''}Fr. ${s}${f === '00' ? '.–' : '.' + f}`;
};
export const dateCH = (iso: string | null | undefined) => {
  if (!iso) return '–';
  const d = iso.length === 10 ? new Date(iso + 'T00:00:00') : new Date(iso);
  return d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric' });
};
export const dateTimeCH = (iso: string) =>
  new Date(iso).toLocaleString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const daysUntil = (iso: string | null) => {
  if (!iso) return Infinity;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((new Date(iso + 'T00:00:00').getTime() - t.getTime()) / 864e5);
};
/** Ganze Zahl mit Schweizer Tausendertrennung: 112’950 */
export const intCH = (n: number) => `${n < 0 ? '−' : ''}${String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '’')}`;
export const localISO = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const initials = (n: string) => n.split(/\s+/).map((x) => x[0] ?? '').join('').slice(0, 2).toUpperCase();
export const firstName = (n: string) => n.split(/\s+/)[0] ?? n;
export const greeting = () => { const h = new Date().getHours(); return h < 11 ? 'Guten Morgen' : h < 17 ? 'Guten Tag' : 'Guten Abend'; };
export const randomPassword = () => {
  const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const r = crypto.getRandomValues(new Uint32Array(10));
  return Array.from(r, (x) => a[x % a.length]).join('').replace(/(.{5})/, '$1-');
};
