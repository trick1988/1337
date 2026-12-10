// Trick2 · Edge Function "trick2-sicherung"
// Sichert die ganze Datenbank als JSON (Logins ohne Passwörter) und alle Dateien des Speichers «files» in den privaten
// Speicher «sicherung» (0029_sicherung.sql). Kopiert nur neue oder geänderte Dateien; gelöschte oder ersetzte bleiben
// 90 Tage, Datenbank-Stände 30 Tage und danach einer pro Monat für 12 Monate.
// Aufruf: jede Nacht von pg_cron mit dem Schlüssel aus dem Vault (Kopfzeile x-sicherung) oder von einem Superadmin.
// Aktionen: run (Sicherung starten) · download (Datenbank-Stand herunterladen) · restore_file (gelöschte Datei zurücklegen)
//           bundle (Links zum letzten Datenbank-Stand und zu allen gesicherten Dateien für «Alles herunterladen»; die ZIP packt der Browser)
// Deploy: supabase functions deploy trick2-sicherung --no-verify-jwt   (die Function prüft Schlüssel bzw. Login selbst)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { backupPath, companyOfPath, countOf, expiredSnapshots, fileKey, KEEP_FILE_DAYS, KEEP_RUN_DAYS, pickTodo, snapshotPath, type RunRow, type SrcFile } from './plan.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const fail = (msg: string, status = 400) => json({ error: msg }, status);

const URL_ = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });

const SRC = 'files', DST = 'sicherung';
/** Grenzen pro Lauf; was übrig bleibt, folgt beim nächsten Lauf */
const MAX_FILES = 400, MAX_BYTES = 300 * 1024 * 1024, TIME_BUDGET_MS = 110_000;
const iso = (ms = Date.now()) => new Date(ms).toISOString();

/** RPC als Text (ohne das JSON zu verarbeiten, spart Rechenzeit bei grossen Tabellen) */
async function rpcText(fn: string, args: Record<string, unknown> = {}): Promise<string> {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(args)
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${fn}: ${t.slice(0, 300)}`);
  return t;
}

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function backup(id: number) {
  const t0 = Date.now(), started = new Date();
  const patch: Record<string, unknown> = {};
  try {
    // ---------- 1. Datenbank: alle Tabellen als JSON, gepackt ----------
    const { data: tl, error: te } = await admin.rpc('backup_table_list');
    if (te) throw new Error('Tabellen: ' + te.message);
    const tables = (tl ?? []) as string[];
    const parts: string[] = [];
    let rows = 0;
    for (const t of tables) {
      const txt = await rpcText('backup_table_json', { t });
      rows += countOf(txt);
      parts.push(JSON.stringify(t) + ':' + txt);
    }
    const users = await rpcText('backup_auth_users');
    const doc = `{"format":"trick2-sicherung-1","created_at":${JSON.stringify(started.toISOString())},"tables":{${parts.join(',')}},"auth_users":${users}}`;
    const gz = await gzip(doc);
    const dbPath = snapshotPath(started);
    const up = await admin.storage.from(DST).upload(dbPath, gz, { contentType: 'application/gzip', upsert: true });
    if (up.error) throw new Error('Datenbank-Stand speichern: ' + up.error.message);
    Object.assign(patch, { db_path: dbPath, db_bytes: gz.byteLength, tables: tables.length, rows });
    await admin.from('backup_runs').update(patch).eq('id', id);

    // ---------- 2. Dateien: neue oder geänderte kopieren ----------
    const src = JSON.parse(await rpcText('backup_storage_list')) as SrcFile[];
    const have = new Set<string>();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from('backup_files').select('path, etag').order('path').order('etag').range(from, from + 999);
      if (error) throw new Error('Kopien lesen: ' + error.message);
      for (const r of data ?? []) have.add(fileKey(r.path, r.etag));
      if (!data || data.length < 1000) break;
    }
    const { todo, pending } = pickTodo(src, have, MAX_FILES, MAX_BYTES);
    let copied = 0, left = pending, failed = 0;
    for (let i = 0; i < todo.length; i++) {
      if (Date.now() - t0 > TIME_BUDGET_MS) { left += todo.length - i; break; }
      const f = todo[i];
      const dl = await admin.storage.from(SRC).download(f.p);
      if (dl.error || !dl.data) { failed++; continue; }
      const bp = backupPath(f.p, f.e);
      const u = await admin.storage.from(DST).upload(bp, dl.data, { contentType: f.m || 'application/octet-stream', upsert: true });
      if (u.error) { failed++; continue; }
      const ins = await admin.from('backup_files').upsert({ path: f.p, etag: f.e, size: f.s || 0, mime: f.m, backup_path: bp, copied_at: iso(), gone_at: null });
      if (ins.error) { failed++; continue; }
      copied++;
    }

    // ---------- 3. Gelöschte und ersetzte Dateien markieren, Abgelaufenes entfernen ----------
    const { data: goneCount, error: ge } = await admin.rpc('backup_sync_gone');
    if (ge) throw new Error('Gelöschte Dateien: ' + ge.message);
    const fileCut = iso(Date.now() - KEEP_FILE_DAYS * 864e5);
    for (let round = 0; round < 20; round++) {
      const { data: old } = await admin.from('backup_files').select('path, etag, backup_path').lt('gone_at', fileCut).limit(500);
      if (!old?.length) break;
      await admin.storage.from(DST).remove(old.map((o) => o.backup_path));
      for (const o of old) await admin.from('backup_files').delete().eq('path', o.path).eq('etag', o.etag);
      if (old.length < 500) break;
    }
    const { data: runs } = await admin.from('backup_runs').select('id, started_at, ok, db_path').not('db_path', 'is', null);
    const exp = expiredSnapshots((runs ?? []) as RunRow[], new Date()).filter((r) => r.id !== id);
    if (exp.length) {
      await admin.storage.from(DST).remove(exp.map((r) => r.db_path!));
      await admin.from('backup_runs').update({ db_path: null }).in('id', exp.map((r) => r.id));
    }
    await admin.from('backup_runs').delete().is('db_path', null).lt('started_at', iso(Date.now() - KEEP_RUN_DAYS * 864e5));

    const notes: string[] = [];
    if (left > 0) notes.push(`${left} Dateien folgen beim nächsten Lauf.`);
    if (failed > 0) notes.push(`${failed} Dateien konnten nicht kopiert werden (z. B. gerade gelöscht); nächster Versuch beim nächsten Lauf.`);
    await admin.from('backup_runs').update({
      ok: true, finished_at: iso(), files_total: src.length, files_bytes: src.reduce((a, f) => a + (f.s || 0), 0),
      files_new: copied, files_pending: left + failed, files_deleted: Number(goneCount ?? 0), note: notes.join(' ') || null, error: null
    }).eq('id', id);
  } catch (e) {
    await admin.from('backup_runs').update({ ...patch, ok: false, finished_at: iso(), error: String((e as Error)?.message ?? e).slice(0, 500) }).eq('id', id);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('Nur POST.', 405);
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* ohne Inhalt: Sicherung starten */ }
  const action = String(body.action ?? 'run');

  // ---------- Wer ruft auf? pg_cron mit Schlüssel oder ein Superadmin ----------
  let me: { id: string; full_name: string } | null = null;
  const token = req.headers.get('x-sicherung');
  if (token) {
    const { data, error } = await admin.rpc('backup_check_token', { t: token });
    if (error || data !== true || action !== 'run') return fail('Nicht erlaubt.', 403);
  } else {
    const caller = createClient(URL_, ANON, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }, auth: { persistSession: false } });
    const { data: u } = await caller.auth.getUser();
    if (!u?.user) return fail('Nicht angemeldet.', 401);
    const { data: p } = await admin.from('profiles').select('id, role, active, full_name').eq('id', u.user.id).single();
    if (!p || !p.active || p.role !== 'superadmin') return fail('Nur für Trick2.', 403);
    me = { id: p.id, full_name: p.full_name };
  }
  const log = (company_id: string | null, text: string) =>
    admin.from('audit_log').insert({ company_id, actor_id: me?.id ?? null, actor_name: me?.full_name ?? 'Trick2', action: text });

  // ---------- Sicherung starten ----------
  if (action === 'run') {
    // Läufe, die der Server abgebrochen hat, abschliessen
    await admin.from('backup_runs').update({ finished_at: iso(), ok: false, error: 'Abgebrochen (Zeitlimit des Servers). Der nächste Lauf holt das Fehlende nach.' })
      .is('finished_at', null).lt('started_at', iso(Date.now() - 15 * 60e3));
    const { data: run, error } = await admin.from('backup_runs').insert({ kind: token ? 'auto' : 'manuell', by_name: me?.full_name ?? null }).select('id').single();
    if (error || !run) return fail(/duplicate|unique/i.test(error?.message ?? '') ? 'Es läuft bereits eine Sicherung.' : 'Die Sicherung konnte nicht starten: ' + (error?.message ?? ''), 409);
    const job = backup(run.id);
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) {
      EdgeRuntime.waitUntil(job);
      return json({ ok: true, id: run.id }, 202);
    }
    await job;
    return json({ ok: true, id: run.id });
  }

  // ---------- Datenbank-Stand herunterladen (Link 2 Minuten gültig) ----------
  if (action === 'download') {
    const { data: r } = await admin.from('backup_runs').select('db_path').eq('id', Number(body.id) || 0).maybeSingle();
    if (!r?.db_path) return fail('Diesen Stand gibt es nicht mehr.', 404);
    const name = 'trick2-sicherung-' + r.db_path.split('/').pop();
    const { data, error } = await admin.storage.from(DST).createSignedUrl(r.db_path, 120, { download: name });
    if (error || !data?.signedUrl) return fail('Herunterladen nicht möglich: ' + (error?.message ?? ''), 500);
    await log(null, `Datenbank-Stand heruntergeladen: ${name}`);
    return json({ url: data.signedUrl });
  }

  // ---------- Alles herunterladen: letzter Datenbank-Stand und alle gesicherten Dateien (Links 1 Stunde gültig) ----------
  if (action === 'bundle') {
    const { data: r } = await admin.from('backup_runs').select('id, started_at, finished_at, db_path, db_bytes')
      .eq('ok', true).not('db_path', 'is', null).order('started_at', { ascending: false }).limit(1).maybeSingle();
    if (!r?.db_path) return fail('Es gibt noch keine erfolgreiche Sicherung. Bitte zuerst «Jetzt sichern».', 404);
    const dbName = 'trick2-sicherung-' + r.db_path.split('/').pop();
    const ttl = 3600;
    const { data: dbUrl, error: de } = await admin.storage.from(DST).createSignedUrl(r.db_path, ttl);
    if (de || !dbUrl?.signedUrl) return fail('Herunterladen nicht möglich: ' + (de?.message ?? ''), 500);
    // Alle Dateien, die zurzeit im Speicher «files» liegen und gesichert sind (gelöschte nicht)
    const rows: { path: string; size: number; mime: string | null; backup_path: string }[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from('backup_files').select('path, size, mime, backup_path').is('gone_at', null)
        .order('path').order('copied_at', { ascending: false }).range(from, from + 999);
      if (error) return fail('Dateien lesen: ' + error.message, 500);
      rows.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    // Pro Pfad nur die neueste Kopie
    const seen = new Set<string>();
    const list = rows.filter((x) => (seen.has(x.path) ? false : (seen.add(x.path), true)));
    const files: { path: string; url: string; size: number; mime: string | null }[] = [];
    for (let i = 0; i < list.length; i += 200) {
      const part = list.slice(i, i + 200);
      const { data, error } = await admin.storage.from(DST).createSignedUrls(part.map((x) => x.backup_path), ttl);
      if (error) return fail('Herunterladen nicht möglich: ' + error.message, 500);
      part.forEach((x, k) => { const u = data?.[k]?.signedUrl; if (u) files.push({ path: x.path, url: u, size: Number(x.size) || 0, mime: x.mime }); });
    }
    await log(null, `Alles heruntergeladen: ${dbName} und ${files.length} Dateien`);
    return json({ at: r.finished_at ?? r.started_at, db: { name: dbName, url: dbUrl.signedUrl, size: Number(r.db_bytes) || 0 }, files });
  }

  // ---------- Gelöschte Datei an ihren Ort zurücklegen (überschreibt nie) ----------
  if (action === 'restore_file') {
    const path = String(body.path ?? ''), etag = String(body.etag ?? '');
    const { data: f } = await admin.from('backup_files').select('path, etag, mime, backup_path').eq('path', path).eq('etag', etag).maybeSingle();
    if (!f) return fail('Diese Datei ist nicht in der Sicherung.', 404);
    const dl = await admin.storage.from(DST).download(f.backup_path);
    if (dl.error || !dl.data) return fail('Die Kopie fehlt in der Sicherung.', 500);
    const up = await admin.storage.from(SRC).upload(f.path, dl.data, { contentType: f.mime || 'application/octet-stream', upsert: false });
    if (up.error) {
      return fail(/exist|duplicate|already/i.test(up.error.message) ? 'Am Ort der Datei liegt bereits eine Datei. Sie wurde nicht überschrieben.' : 'Zurücklegen fehlgeschlagen: ' + up.error.message, 409);
    }
    await admin.rpc('backup_sync_gone');
    await log(companyOfPath(f.path), `Datei aus der Sicherung zurückgelegt: ${f.path.split('/').pop()}`);
    return json({ ok: true });
  }

  return fail('Unbekannte Aktion.');
});
