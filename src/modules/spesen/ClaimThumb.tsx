// Vorschaubild einer Spese: der Beleg (ein Klick öffnet ihn gross), sonst ein Zeichen für Kilometer oder Pauschale
import { Icon } from '../../components/Icon';
import { toast } from '../../components/ui';
import type { ExpenseClaim } from '../../lib/data';
import { isImagePath, openFile } from '../../lib/files';
import { dateCH } from '../../lib/format';
import { useFileUrl } from '../../lib/hooks';

const CAR = 'M3 16V9l3-4h9l4 4h2v7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4';
const TAG = 'M3 12V4h8l10 10-8 8zM7.5 8.5h.01';

export function ClaimThumb({ c }: { c: Pick<ExpenseClaim, 'file_path' | 'file_name' | 'date' | 'category'> }) {
  const img = !!c.file_path && isImagePath(c.file_path);
  const url = useFileUrl(img ? c.file_path : null);
  if (!c.file_path) {
    return <span className="rthumb spthumb" aria-hidden="true"><Icon d={c.category === 'km' ? CAR : c.category === 'pauschale' ? TAG : 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6'} size={22} /></span>;
  }
  return (
    <button type="button" className="rthumb" aria-label={`Beleg vom ${dateCH(c.date)} öffnen`}
      onClick={() => void openFile(c.file_path!, c.file_name ?? undefined).catch((e) => toast((e as Error).message, true))}>
      {url ? <img src={url} alt="" /> : <span>{img ? '…' : 'PDF'}</span>}
    </button>
  );
}
