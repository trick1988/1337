// Prüft eigene Artikel und Fotos pro Falle (0007_monitoring_artikel_fotos.sql) und neue Firmen ohne Artikel (0032_artikel_eigene.sql) gegen PGlite.
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite();
const read = (f) => fs.readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users(id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated; grant select, insert, delete on storage.objects to authenticated;
`);
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql']) await db.exec(read(f));

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const E = id('e1'), L = id('e2'), N = id('e3'), X = id('91'), C1 = id('c1'), C2 = id('c2');
const P = id('a1'), P2 = id('a2'), I1 = id('11'), I2 = id('12');
await db.exec(`
  insert into auth.users(id,email) values ('${E}','e'),('${L}','l'),('${N}','n'),('${X}','x');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',50),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${E}','${C1}','mitarbeiter','Marco','e',true), ('${L}','${C1}','mitarbeiter','Daniel','l',true),
    ('${N}','${C1}','mitarbeiter','Nina','n',true), ('${X}','${C2}','mitarbeiter','Fremd','x',true);
  insert into permissions(profile_id,module_key,can_edit) values ('${E}','monitoring',true), ('${L}','monitoring',false), ('${N}','einsatzplanung',false), ('${X}','monitoring',true);
  insert into plans(id,company_id,name,file_path,width,height) values ('${P}','${C1}','Bäckerei','${C1}/shared/plan.jpg',1200,800), ('${P2}','${C2}','Fremder Plan','${C2}/shared/p.jpg',1000,800);
  insert into plan_items(id,company_id,plan_id,article,code,x,y) values ('${I1}','${C1}','${P}','kbm','KBM001',100,100), ('${I2}','${C2}','${P2}','kbk','KBK001',50,50);
`);
await db.exec(read('0007_monitoring_artikel_fotos.sql'));
await db.exec(read('0007_monitoring_artikel_fotos.sql'));
ok(true, 'Migration 0007 läuft ohne Fehler, auch zweimal');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re) {
  try { await as(uid, q); ok(false, m + ' (kein Fehler)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 80)); }
}

// ---------- Artikel ----------
const arts = await rows(E, `select key, name, prefix, shape from plan_articles order by sort`);
ok(arts.length === 1 && arts[0].key === 'kbm' && arts[0].name === 'Köderbox mittel' && arts[0].prefix === 'KBM', 'Bestehende Falle behält ihren Artikel (Köderbox mittel = KBM), sonst kein Grundbestand');
const X2 = await rows(X, `select key from plan_articles`);
ok(X2.length === 1 && X2[0].key === 'kbk', 'Andere Firma: nur der Artikel ihrer bestehenden Falle (Köderbox klein)');
const C3 = id('c3');
await db.exec(`insert into companies(id,name,license_count) values ('${C3}','Neue Firma',3)`);
ok(Number((await db.query(`select count(*) n from plan_articles where company_id='${C3}'`)).rows[0].n) === 0, 'Neue Firma startet ohne Artikel (keine Köderboxen vorgegeben)');
ok(Number((await db.query(`select count(*) n from pg_trigger where tgname='companies_articles'`)).rows[0].n) === 0, 'Kein Auslöser mehr, der neuen Firmen Artikel anlegt');
ok((await rows(X, `select company_id from plan_articles`)).every((r) => r.company_id === C2), 'Andere Firma sieht nur ihre eigenen Artikel');
ok((await rows(N, `select key from plan_articles`)).length === 1, 'Einsatzplanung (Rapport) liest die Artikelnamen');

const neu = (await rows(E, `insert into plan_articles(name,prefix,color,shape) values ('  Insektenmonitor ','im','#9333ea','triangle') returning key, prefix, name, company_id`))[0];
ok(/^a[0-9a-f]{12}$/.test(neu.key) && neu.prefix === 'IM' && neu.name === 'Insektenmonitor' && neu.company_id === C1, `Marco legt «Insektenmonitor» an (Schlüssel ${neu.key}, Kürzel IM in Grossbuchstaben)`);
await rows(E, `insert into plan_articles(name,prefix,shape,color) values ('Fliegenlampe','FL','star','#d97706'), ('Klebefalle','KF','cross','#0e7490'), ('Pheromonfalle','PH','hexagon','#16a34a')`);
ok((await rows(E, `select count(*) n from plan_articles`))[0].n == 5, 'Beliebig viele eigene Artikel (jetzt 5)');
await denied(L, `insert into plan_articles(name,prefix) values ('Versuch','VS')`, 'Daniel (nur lesen) legt keinen Artikel an');
await denied(E, `insert into plan_articles(name,prefix) values ('insektenmonitor','IX')`, 'Gleicher Name (gross/klein egal) wird abgelehnt', /plan_articles_name_uq|duplicate|unique/i);
await denied(E, `insert into plan_articles(name,prefix) values ('Andere Box','KBM')`, 'Gleiches Kürzel wird abgelehnt', /plan_articles_prefix|duplicate|unique/i);
await denied(E, `insert into plan_articles(name,prefix) values ('Lange Box','ABCDEF')`, 'Kürzel länger als 5 Zeichen wird abgelehnt', /prefix_ok/);
await denied(E, `insert into plan_articles(name,prefix,color) values ('Rot','RT','red')`, 'Ungültige Farbe wird abgelehnt', /color_ok/);
await denied(E, `insert into plan_articles(name,prefix,shape) values ('Form','FO','blob')`, 'Unbekannte Form wird abgelehnt', /shape_ok/);
await denied(E, `insert into plan_articles(company_id,name,prefix) values ('${C2}','Fremd','FR')`, 'Kein Artikel für eine andere Firma');
const upd = (await rows(E, `update plan_articles set name='Köderbox M', key='hack', color='#000000' where key='kbm' returning key, name, color`))[0];
ok(upd.key === 'kbm' && upd.name === 'Köderbox M' && upd.color === '#000000', 'Artikel umbenennen und umfärben, der Schlüssel bleibt fest');
ok((await rows(X, `update plan_articles set name='weg' where company_id='${C1}' returning id`)).length === 0, 'Andere Firma ändert keine fremden Artikel');
await denied(E, `delete from plan_articles where key='kbm'`, 'Artikel, der im Plan steht, lässt sich nicht löschen', /Blenden Sie ihn stattdessen aus/);
ok((await rows(E, `update plan_articles set active=false where key='kbm' returning active`))[0].active === false, 'Er lässt sich aber ausblenden');
ok((await rows(E, `delete from plan_articles where prefix='KF' returning id`)).length === 1, 'Unbenutzter Artikel lässt sich löschen');

// ---------- Fallen: Artikel und Plan der eigenen Firma ----------
ok((await rows(E, `insert into plan_items(plan_id,article,code,x,y,lx,ly) values ('${P}','${neu.key}','IM001',300,200,-900,-700) returning code`))[0].code === 'IM001', 'Eigener Artikel lässt sich im Plan setzen, Beschriftung weit ausserhalb des Plans');
await denied(E, `insert into plan_items(plan_id,article,code,x,y) values ('${P}','gibtsnicht','X001',1,1)`, 'Unbekannter Artikel wird abgelehnt', /Unbekannter Artikel/);
await denied(E, `insert into plan_items(plan_id,article,code,x,y) values ('${P2}','kbk','KBK009',1,1)`, 'Falle im Plan einer anderen Firma wird abgelehnt', /Plan nicht gefunden/);
await denied(E, `update plan_items set lx=50000 where id='${I1}'`, 'Beschriftung beliebig weit weg wird abgelehnt', /zu weit/);
ok((await rows(E, `update plan_items set lx=-1500, ly=900, status='ok' where id='${I1}' returning lx, ly, x, y`)).map((r) => [r.lx, r.ly, r.x, r.y].join())[0] === '-1500,900,100,100', 'Beschriftung verschoben, Punkt bleibt an Ort und Stelle');

// ---------- Fotos ----------
const ph = (await rows(E, `insert into plan_item_photos(item_id,file_path,taken_on) values ('${I1}','${C1}/shared/f1.jpg','2026-09-01'), ('${I1}','${C1}/shared/f2.jpg','2026-12-01'), ('${I1}','${C1}/shared/f3.jpg','2026-12-01') returning plan_id, company_id, created_by`));
ok(ph.length === 3 && ph.every((r) => r.plan_id === P && r.company_id === C1 && r.created_by === E), 'Marco lädt 3 Fotos an zwei Daten hoch (Plan und Person werden eingetragen)');
const hist = await rows(L, `select taken_on::text d, count(*) n from plan_item_photos where item_id='${I1}' group by 1 order by 1 desc`);
ok(hist.map((r) => `${r.d}:${r.n}`).join() === '2026-12-01:2,2026-09-01:1', 'Daniel (nur lesen) sieht den Verlauf nach Datum');
await denied(L, `insert into plan_item_photos(item_id,file_path) values ('${I1}','${C1}/shared/x.jpg')`, 'Daniel (nur lesen) lädt keine Fotos hoch');
ok((await rows(N, `select id from plan_item_photos`)).length === 0, 'Ohne Monitoring keine Fotos');
ok((await rows(X, `select id from plan_item_photos`)).length === 0, 'Andere Firma sieht keine Fotos');
await denied(X, `insert into plan_item_photos(item_id,file_path) values ('${I1}','${C2}/shared/x.jpg')`, 'Andere Firma hängt kein Foto an fremde Falle', /Falle nicht gefunden/);
await denied(E, `insert into plan_item_photos(item_id,file_path) values ('${I1}','${C2}/shared/x.jpg')`, 'Datei aus fremdem Ordner wird abgelehnt', /Ungültige Datei/);
await denied(E, `insert into plan_item_photos(item_id,file_path) values ('${I1}','${C1}/personal/${E}/x.jpg')`, 'Datei aus persönlichem Ordner wird abgelehnt', /Ungültige Datei/);
await denied(E, `insert into plan_item_photos(item_id,file_path,taken_on) values ('${I1}','${C1}/shared/z.jpg', current_date + 10)`, 'Aufnahmedatum in der Zukunft wird abgelehnt', /Zukunft/);
const u = (await rows(E, `update plan_item_photos set taken_on='2026-11-30', note='Köder ersetzt', file_path='${C2}/shared/hack.jpg', item_id='${I2}' where file_path='${C1}/shared/f3.jpg' returning taken_on::text d, note, file_path, item_id`))[0];
ok(u.d === '2026-11-30' && u.note === 'Köder ersetzt' && u.file_path === `${C1}/shared/f3.jpg` && u.item_id === I1, 'Datum und Bemerkung lassen sich ändern, Datei und Falle bleiben fest');
await db.exec(`delete from plan_items where id='${I1}'`);
ok(Number((await db.query(`select count(*) n from plan_item_photos`)).rows[0].n) === 0, 'Falle gelöscht: ihre Fotos verschwinden mit');

// ---------- 0032: Datenbank, in der die frühere Fassung von 0007 neuen Firmen 6 Artikel anlegte ----------
await db.exec(`
  create function public.plan_articles_seed(c uuid) returns void language sql security definer set search_path = public as $$
    insert into public.plan_articles (company_id, key, name, prefix, sort) values (c, 'kbk', 'Köderbox klein', 'KBK', 10) on conflict do nothing $$;
  create function public.companies_articles() returns trigger language plpgsql security definer set search_path = public as $$
    begin perform public.plan_articles_seed(new.id); return new; end $$;
  create trigger companies_articles after insert on public.companies for each row execute function public.companies_articles();
`);
const C4 = id('c4');
await db.exec(`insert into companies(id,name,license_count) values ('${C4}','Firma vor 0032',3)`);
ok(Number((await db.query(`select count(*) n from plan_articles where company_id='${C4}'`)).rows[0].n) === 1, 'Vorher: neue Firma bekam Köderboxen');
const before = (await db.query(`select company_id, key, name from plan_articles order by 1, 2`)).rows.map((r) => Object.values(r).join()).join(';');
await db.exec(read('0032_artikel_eigene.sql'));
await db.exec(read('0032_artikel_eigene.sql'));
ok(true, 'Migration 0032 läuft ohne Fehler, auch zweimal');
const fn = (await db.query(`select count(*) n from pg_proc where proname in ('plan_articles_seed','companies_articles')`)).rows[0].n;
ok(Number(fn) === 0 && Number((await db.query(`select count(*) n from pg_trigger where tgname='companies_articles'`)).rows[0].n) === 0, 'Auslöser und Funktionen für den Grundbestand sind weg');
ok((await db.query(`select company_id, key, name from plan_articles order by 1, 2`)).rows.map((r) => Object.values(r).join()).join(';') === before, 'Bestehende Artikel aller Firmen bleiben unverändert (nichts gelöscht)');
const C5 = id('c5');
await db.exec(`insert into companies(id,name,license_count) values ('${C5}','Wachdienst nach 0032',3)`);
ok(Number((await db.query(`select count(*) n from plan_articles where company_id='${C5}'`)).rows[0].n) === 0, 'Nach 0032: neue Firma startet ohne Artikel');
await db.exec(read('0007_monitoring_artikel_fotos.sql'));
ok(Number((await db.query(`select count(*) n from plan_articles where company_id in ('${C3}','${C5}')`)).rows[0].n) === 0, '0007 nochmals ausgeführt: legt Firmen ohne Fallen keine Artikel an');

// ---------- Firma löschen: alles geht mit, auch benutzte Artikel ----------
await db.exec(`delete from companies where id='${C2}'`);
ok(Number((await db.query(`select count(*) n from plan_articles where company_id='${C2}'`)).rows[0].n) === 0, 'Firma löschen nimmt Artikel, Pläne und Fallen mit (kein Löschschutz im Weg)');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Regeln für Artikel und Fotos bestanden.');
process.exit(fails ? 1 : 0);
