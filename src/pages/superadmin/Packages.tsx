import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppShell } from '../../components/AppShell';
import { Icon, PATHS } from '../../components/Icon';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { MODULES, moduleByKey } from '../../lib/modules';
import { INDUSTRIES, sameModules } from '../../lib/packages';
import type { Company, ModuleKey, ModulePackage } from '../../lib/types';

function usePackages() {
  const [list, setList] = useState<ModulePackage[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function load() {
    try { setList(await backend.listModulePackages()); setErr(null); }
    catch (e) { setErr((e as Error).message); }
  }
  useEffect(() => { void load(); }, []);
  return { list, err, load };
}

const count = (n: number) => n === 1 ? '1 Modul' : n + ' Module';
const labels = (keys: ModuleKey[]) => keys.map((k) => moduleByKey(k)?.label ?? k).join(', ');
const icons = new Map([
  ['Schädlingsbekämpfung', 'M9 6a3 3 0 0 1 6 0M5 4l3 3m11-3-3 3M3 12h4m10 0h4M4 20l4-4m12 4-4-4M7 8h10v7a5 5 0 0 1-10 0zM12 8v12'],
  ['Sicherheitsdienst', 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5'],
  ['Facility Management', PATHS.building],
  ['Transport & Logistik', 'M2 6h12v11H7M3 17H2V6M14 9h4l4 5v3h-2M14 17h2M7 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0M20 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0'],
  ['Handwerksbetriebe', 'M14 4a6 6 0 0 0-3 7L3 19l2 2 8-8a6 6 0 0 0 7-7l-4 4-3-3 4-4z']
]);

export function ModuleChecks({ value, onChange, query = '' }: {
  value: ModuleKey[]; onChange: (keys: ModuleKey[]) => void; query?: string;
}) {
  const matches = MODULES.filter((m) => m.label.toLowerCase().includes(query.trim().toLowerCase()));
  if (!matches.length) return <p className="muted small" role="status">Kein passendes Modul gefunden.</p>;
  return (
    <div className="modlist" role="group" aria-label="Module auswählen">
      {matches.map((m) => (
        <label key={m.key} className="row">
          <input type="checkbox" checked={value.includes(m.key)}
            onChange={(e) => onChange(e.target.checked ? [...value, m.key] : value.filter((k) => k !== m.key))} />
          <Icon d={m.icon} size={18} />{m.label}
        </label>
      ))}
    </div>
  );
}

type PackageDraft = { pkg?: ModulePackage; initialModules?: ModuleKey[]; source?: string };

// Die freie Zusammenstellung bleibt direkt nach den Branchen erreichbar.
function packageChoices(list: ModulePackage[]) {
  return [...list.filter((p) => INDUSTRIES.includes(p.name)), null, ...list.filter((p) => !INDUSTRIES.includes(p.name))];
}

function ComposeButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button className="pkg-compose" type="button" onClick={onClick} disabled={disabled}>
      <Icon name="plus" size={22} />Paket modular zusammensetzen
    </button>
  );
}

export default function Packages() {
  const { list, err, load } = usePackages();
  const [editing, setEditing] = useState<PackageDraft | null>(null);
  const [remove, setRemove] = useState<ModulePackage | null>(null);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ before: ModulePackage; after: ModulePackage } | null>(null);

  async function undoEdit() {
    if (!undo || busy) return;
    setBusy(true);
    try {
      await backend.saveModulePackage(undo.before, undo.after);
      setUndo(null);
      toast('Vorheriger Paketstand wiederhergestellt.');
      await load();
    } catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); }
  }

  async function deletePackage(pkg: ModulePackage) {
    setBusy(true);
    try {
      await backend.deleteModulePackage(pkg.id);
      setRemove(null);
      if (undo?.after.id === pkg.id) setUndo(null);
      toast('Paket gelöscht. Firmen behalten ihre Module.');
      await load();
    } catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); }
  }

  return (
    <AppShell title="Pakete" back="/superadmin" actions={
      <button className="btn pri" onClick={() => setEditing({})}><Icon name="plus" size={18} />Neues Paket</button>
    }>
      <p className="muted">Über «Bearbeiten» können Sie jederzeit Module hinzufügen oder entfernen. Die Freischaltungen bestehender Firmen bleiben unverändert.</p>
      <ErrorBox msg={err} />
      {!err && !list && <Spinner />}
      <div className="pkg-grid">
        {list && packageChoices(list).map((pkg) => !pkg ? (
          <ComposeButton key="compose" onClick={() => setEditing({})} />
        ) : (
          <article className="card pkg-card" key={pkg.id}>
            <header>
              <span className="pkg-icon"><Icon d={icons.get(pkg.name) ?? PATHS.package} size={24} /></span>
              <div><h2>{pkg.name}</h2><span className="small muted">{count(pkg.modules.length)}</span></div>
            </header>
            <ul>
              {MODULES.filter((m) => pkg.modules.includes(m.key)).map((m) => (
                <li key={m.key}><Icon d={m.icon} size={16} />{m.label}</li>
              ))}
            </ul>
            {undo?.after.id === pkg.id && (
              <div className="pkg-undo row" role="status">
                <span>Änderung gespeichert</span>
                <button className="btn sm" disabled={busy} onClick={() => void undoEdit()}>Rückgängig</button>
              </div>
            )}
            <footer className="row">
              <button className="btn sm" disabled={busy} onClick={() => setEditing({ pkg })}>Bearbeiten</button>
              <button className="btn sm" onClick={() => setEditing({ initialModules: pkg.modules, source: 'Vorlage «' + pkg.name + '»' })}>Als Vorlage nutzen</button>
              <button className="iconbtn" aria-label="Löschen" title="Paket löschen" disabled={busy} onClick={() => setRemove(pkg)}><Icon name="trash" size={18} /></button>
            </footer>
          </article>
        ))}
      </div>
      {editing && <PackageEditor {...editing} onClose={() => setEditing(null)}
        onSaved={(saved) => {
          if (editing.pkg) setUndo({ before: editing.pkg, after: saved });
          setEditing(null);
          void load();
        }} />}
      {remove && <Modal title="Paket löschen?" onClose={() => !busy && setRemove(null)} footer={<>
        <button className="btn" disabled={busy} onClick={() => setRemove(null)}>Abbrechen</button>
        <button className="btn danger" disabled={busy} onClick={() => void deletePackage(remove)}>Paket löschen</button>
      </>}>
        <p className="pkg-text">«{remove.name}» als Vorlage löschen? Die Module und Rechte aller Firmen bleiben erhalten.</p>
      </Modal>}
    </AppShell>
  );
}

function PackageEditor({ pkg, initialModules, source, onClose, onSaved }: PackageDraft & {
  onClose: () => void; onSaved: (saved: ModulePackage) => void;
}) {
  const [name, setName] = useState(pkg?.name ?? '');
  const [mods, setMods] = useState<ModuleKey[]>(pkg?.modules ?? initialModules ?? []);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const all = mods.length === MODULES.length;
  const added = pkg ? mods.filter((key) => !pkg.modules.includes(key)) : [];
  const removed = pkg ? pkg.modules.filter((key) => !mods.includes(key)) : [];
  const changed = !pkg || name.trim() !== pkg.name || added.length > 0 || removed.length > 0;
  const canSave = !busy && changed && !!name.trim() && mods.length > 0;
  function reset(original: ModulePackage) {
    setName(original.name);
    setMods(original.modules);
    setQuery('');
    setErr(null);
  }
  return (
    <Modal title={pkg ? 'Paket bearbeiten' : 'Neues Paket'} wide onClose={() => !busy && onClose()} footer={<>
      {pkg && <div className="pkg-summary small">
        <div aria-live="polite">
          {added.length > 0 && <div className="pkg-added"><b>Hinzugefügt</b> · {labels(added)}</div>}
          {removed.length > 0 && <div className="amber"><b>Entfernt</b> · {labels(removed)}</div>}
          {!mods.length && <b>Mindestens ein Modul muss ausgewählt sein.</b>}
          <div>Nur das Paket ändert sich. Firmen und Rechte bleiben unverändert.</div>
        </div>
        <button type="button" className="linkbtn" onClick={() => reset(pkg)} disabled={busy || !changed}>Zurücksetzen</button>
      </div>}
      <ErrorBox msg={err} />
      <button className="btn" disabled={busy} onClick={onClose}>Abbrechen</button>
      <button className="btn pri" form="pkg-edit" disabled={!canSave}>Speichern</button>
    </>}>
      <form id="pkg-edit" inert={busy} className="form" onSubmit={async (e) => {
        e.preventDefault();
        // Beim Anlegen innerhalb des Firmendialogs nur das Paket speichern.
        e.stopPropagation();
        if (!canSave) return;
        setBusy(true); setErr(null);
        try {
          const modules = MODULES.map((m) => m.key).filter((key) => mods.includes(key));
          const saved = await backend.saveModulePackage({ name: name.trim(), modules }, pkg);
          if (!pkg) toast('Paket gespeichert.');
          onSaved(saved);
        } catch (x) { setErr((x as Error).message); }
        finally { setBusy(false); }
      }}>
        {source && <p className="note pkg-text small">Auswahl aus {source} übernommen. Sie können die Module für das neue Paket frei ändern.</p>}
        <div className="fl"><label htmlFor="pkg-name">Paketname</label>
          <input id="pkg-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Gebäudereinigung" />
        </div>
        <div className="row">
          <b aria-live="polite">{mods.length} von {MODULES.length} gewählt</b><span className="sp" />
          {query.trim() ? <button type="button" className="btn sm" onClick={() => setQuery('')}>Alle anzeigen</button>
            : <button type="button" className="btn sm" onClick={() => setMods(all ? [] : MODULES.map((m) => m.key))}>{all ? 'Alle abwählen' : 'Alle auswählen'}</button>}
        </div>
        <div className="search">
          <Icon name="search" size={18} />
          <input type="search" aria-label="Module suchen" placeholder="Module suchen" value={query}
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
            onChange={(e) => setQuery(e.target.value)} />
        </div>
        <ModuleChecks value={mods} onChange={setMods} query={query} />
        {!pkg && <p className="muted small">Wählen Sie mindestens ein Modul. Firmen behalten ihre bisherigen Freischaltungen und Preise.</p>}
      </form>
    </Modal>
  );
}

/** Neue Firma: Auswahl ins Formular kopieren. Bestehende Firma: Änderungen vorab anzeigen. */
export function PackagePicker({ onPick, selected, disabled, current }: {
  onPick: (pkg: ModulePackage) => void; selected?: string; disabled?: boolean; current?: ModuleKey[];
}) {
  const { list, err, load } = usePackages();
  const [editor, setEditor] = useState<'compose' | 'selection' | null>(null);
  if (err) return <ErrorBox msg={'Pakete konnten nicht geladen werden. ' + err} />;
  if (!list) return <Spinner label="Pakete werden geladen …" />;
  return (
    <>
      <div className="pkg-picker" role="group" aria-label="Branchenpakete">
        {packageChoices(list).map((pkg) => !pkg ? (
          <ComposeButton key="compose" disabled={disabled} onClick={() => setEditor('compose')} />
        ) : (
          <button type="button" key={pkg.id} disabled={disabled} aria-label={pkg.name}
            aria-pressed={selected === undefined ? undefined : selected === pkg.id} onClick={() => onPick(pkg)}>
            <Icon d={icons.get(pkg.name) ?? PATHS.package} />
            <span><b>{pkg.name}</b><span className="small muted">{count(pkg.modules.length)}
              {current && sameModules(current, pkg.modules) && ' · Entspricht der Auswahl'}
            </span></span>
          </button>
        ))}
      </div>
      {current && <button type="button" className="btn sm pkg-save" disabled={disabled || !current.length}
        onClick={() => setEditor('selection')}><Icon name="package" size={16} />Als Paket speichern</button>}
      {editor && createPortal(
        <PackageEditor initialModules={editor === 'selection' ? current : undefined}
          source={editor === 'selection' ? 'den freigeschalteten Firmenmodulen' : undefined}
          onClose={() => setEditor(null)} onSaved={(saved) => {
            setEditor(null);
            void load();
            if (editor === 'compose') onPick(saved);
          }} />,
        document.body
      )}
    </>
  );
}

export function ApplyPackage({ pkg, company, onClose, onDone }: {
  pkg: ModulePackage; company: Company; onClose: () => void; onDone: () => void;
}) {
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const extra = company.modules.filter((k) => !pkg.modules.includes(k));
  const added = pkg.modules.filter((k) => !company.modules.includes(k));
  const unchanged = !added.length && !replace;
  async function apply() {
    setBusy(true); setErr(null);
    try {
      await backend.applyModulePackage(company, pkg, replace);
      toast('Module für ' + company.name + ' gespeichert.'); onDone();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <Modal title="Paket anwenden" onClose={() => !busy && onClose()} footer={<>
      <button className="btn" disabled={busy} onClick={onClose}>{sameModules(company.modules, pkg.modules) ? 'Schliessen' : 'Abbrechen'}</button>
      <button className={'btn ' + (replace ? 'danger' : 'pri')} disabled={busy || unchanged} onClick={() => void apply()}>Paket anwenden</button>
    </>}>
      <div className="form pkg-text pkg-apply">
        <h3>{company.name} · {pkg.name}</h3>
        <div className="note">
          <b>{count(pkg.modules.length)} im Paket</b>
          <div className="small">{labels(pkg.modules)}</div>
        </div>
        {added.length ? <div><b>Neu freigeschaltet</b><div>{labels(added)}</div></div> : <div>Alle Module dieses Pakets sind bereits freigeschaltet.</div>}
        {extra.length > 0 && <>
          <div><b>{replace ? 'Wird abgeschaltet' : 'Bleibt zusätzlich aktiv'}</b><div>{labels(extra)}</div></div>
          <label className="row"><input type="checkbox" disabled={busy} checked={replace} onChange={(e) => setReplace(e.target.checked)} />Weitere Module abschalten und nur das Paket verwenden</label>
          {replace && <p className="err" role="alert">Die Mitarbeitenden verlieren ihre Rechte in den abgeschalteten Modulen. Diese Rechte müssen später neu vergeben werden. Firmendaten bleiben erhalten.</p>}
        </>}
        <div className="muted small">Danach aktiv · {count(pkg.modules.length + (replace ? 0 : extra.length))}. Lizenzpreis und Lizenzanzahl bleiben gleich.</div>
        <ErrorBox msg={err} />
      </div>
    </Modal>
  );
}
