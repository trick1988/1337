import { useEffect, useState } from 'react';
import { AppShell } from '../../components/AppShell';
import { ErrorBox, Spinner } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { AuditEntry } from '../../lib/types';
import { AuditList } from '../admin/Team';

export default function Audit() {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { backend.listAudit().then(setRows).catch((x) => setErr((x as Error).message)); }, []);
  return (
    <AppShell title="Protokoll">
      <p className="muted">Alle Änderungen an Firmen, Lizenzen, Benutzern und Rechten. Die letzten 100 Einträge.</p>
      <ErrorBox msg={err} />
      {!rows && !err && <Spinner />}
      {rows && <div className="card"><AuditList rows={rows} /></div>}
    </AppShell>
  );
}
