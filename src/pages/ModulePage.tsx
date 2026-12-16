import { lazy, Suspense, type ComponentType } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useMe } from '../auth/AuthContext';
import { AppShell } from '../components/AppShell';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/ui';
import { canDelete, canUse, moduleByKey } from '../lib/modules';
import type { ModuleKey } from '../lib/types';

/** edit: darf bearbeiten; del: darf löschen (Recht «Löschen», Admin immer) */
export interface ModProps { edit: boolean; del: boolean }

// Jedes Modul wird erst geladen, wenn es geöffnet wird (schneller Start auf dem Handy).
const VIEWS: Partial<Record<ModuleKey, ComponentType<ModProps>>> = {
  anfragen: lazy(() => import('../modules/anfragen/Anfragen')),
  kunden: lazy(() => import('../modules/kunden/Kunden')),
  vertraege: lazy(() => import('../modules/vertraege/Vertraege')),
  einsatzplanung: lazy(() => import('../modules/einsatz/Einsatz')),
  monitoring: lazy(() => import('../modules/monitoring/Monitoring')),
  biozid: lazy(() => import('../modules/biozid/Biozid')),
  rundgaenge: lazy(() => import('../modules/rundgaenge/Rundgaenge')),
  maengel: lazy(() => import('../modules/maengel/Maengel')),
  wachbuch: lazy(() => import('../modules/wachbuch/Wachbuch')),
  schluessel: lazy(() => import('../modules/schluessel/Schluessel')),
  zaehler: lazy(() => import('../modules/zaehler/Zaehler')),
  objektbuch: lazy(() => import('../modules/objektbuch/Objektbuch')),
  qualitaet: lazy(() => import('../modules/qualitaet/Qualitaet')),
  zeiterfassung: lazy(() => import('../modules/zeit/Zeit')),
  spesen: lazy(() => import('../modules/spesen/Spesen')),
  personalplanung: lazy(() => import('../modules/planung/Personalplanung')),
  lager: lazy(() => import('../modules/lager/Lager')),
  nachrichten: lazy(() => import('../modules/chat/Chat')),
  fahrzeuge: lazy(() => import('../modules/flotte/Fahrzeuge')),
  maschinen: lazy(() => import('../modules/flotte/Maschinen')),
  mitarbeiterbereich: lazy(() => import('../modules/personal/Personal')),
  buchhaltung: lazy(() => import('../modules/buchhaltung/Buchhaltung')),
  cockpit: lazy(() => import('../modules/cockpit/Cockpit'))
};

export default function ModulePage() {
  const { key = '' } = useParams();
  const me = useMe();
  const m = moduleByKey(key);
  if (!m) return <Navigate to="/" replace />;
  if (!canUse(me, m.key)) {
    return (
      <AppShell title={m.label} back="/">
        <div className="empty"><Icon name="lock" size={28} /><p><b>Kein Zugriff.</b> Dieses Modul ist für Sie nicht freigegeben.</p></div>
      </AppShell>
    );
  }
  const edit = canUse(me, m.key, true);
  const View = VIEWS[m.key];
  if (View) return <Suspense fallback={<AppShell title={m.label} back="/"><Spinner /></AppShell>}><View edit={edit} del={canDelete(me, m.key)} /></Suspense>;
  return (
    <AppShell title={m.label} back="/">
      <div className="card modph">
        <span className="tic big"><Icon d={m.icon} size={30} /></span>
        <div>
          <h2>{m.label}</h2>
          <p className="muted">{m.desc}</p>
          <p><span className={'pill ' + (edit ? 'blue' : '')}>{edit ? 'Sie dürfen bearbeiten' : 'Sie dürfen ansehen'}</span></p>
          <p className="muted small">Dieses Modul ist in Arbeit und folgt in Kürze.</p>
        </div>
      </div>
    </AppShell>
  );
}
