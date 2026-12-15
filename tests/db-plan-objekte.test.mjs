// Prüft Fahrzeuge und Maschinen im Monitoringplan (0035_plan_objekte.sql) gegen PGlite: Ein Punkt verweist auf ein Fahrzeug
// oder eine Maschine der eigenen Firma, die die Person selbst sieht. Den Namen für die Beschriftung setzt die Datenbank selbst und
// führt ihn beim Umbenennen nach. Jedes Fahrzeug und jede Maschine höchstens einmal pro Plan. Gelöscht: Punkt bleibt mit Namen.
// Kein Befall bei Fahrzeugen und Maschinen, keine Umwandlung in einen Artikel. Bisherige Artikel-Punkte unverändert.
// Start: node tests/db-plan-objekte.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite();
const dir = new URL('../supabase/migrations/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, dir), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users(id uuid primary key, email text, encrypted_password text, recovery_token text, created_at timestamptz default now());
  create table auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now());
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated;
  create schema vault;
  create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, description text, secret text, updated_at timestamptz default now());
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid
    language plpgsql as $$ declare i uuid; begin insert into vault.secrets(secret, name, description) values (new_secret, new_name, new_description) returning id into i; return i; end $$;
  create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null) returns void
    language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret), updated_at = now() where id = secret_id $$;
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  revoke all on schema vault from public;
`);
const before = fs.readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f) && f < '0035').sort();
for (const f of before) {
  try { await db.exec(read(f)); } catch (e) { console.log('Hinweis: ' + f + ' in PGlite nicht vollständig: ' + e.message.slice(0, 80)); }
}

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin · T Technikerin (Monitoring bearbeiten, Fahrzeuge nur eigene, Maschinen alle) · L nur lesen (nur Monitoring) · B Admin Firma 2
const A = id('a1'), T = id('e1'), L = id('e2'), B = id('b1');
const C1 = id('c1'), C2 = id('c2'), P = id('a01'), P2 = id('a02'), PX = id('a09');
const V1 = id('f1'), V2 = id('f2'), VX = id('f9'), M1 = id('d1'), M2 = id('d2'), MX = id('d9');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${T}','t'),('${L}','l'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',5),('${C2}','Firma 2',5);
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Anna Admin','a',true), ('${T}','${C1}','mitarbeiter','Tina Technik','t',true),
    ('${L}','${C1}','mitarbeiter','Leo Lesen','l',true), ('${B}','${C2}','admin','Bea Fremd','b',true);
  insert into company_modules(company_id, module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into permissions(profile_id,module_key,can_edit,scope) values
    ('${T}','monitoring',true,'eigene'), ('${T}','fahrzeuge',false,'eigene'), ('${T}','maschinen',false,'alle'),
    ('${L}','monitoring',false,'eigene');
  insert into plans(id,company_id,name,file_path,width,height) values
    ('${P}','${C1}','Werkhof','${C1}/shared/plan.jpg',1200,800), ('${P2}','${C1}','Halle 2','${C1}/shared/p2.jpg',1200,800),
    ('${PX}','${C2}','Fremder Plan','${C2}/shared/p.jpg',1000,800);
  insert into plan_articles(company_id,key,name,prefix) values ('${C1}','kp','Kontrollpunkt','KP');
  insert into vehicles(id,company_id,plate,make,model,driver_id) values
    ('${V1}','${C1}','ZH 123 456','VW','Caddy','${T}'), ('${V2}','${C1}','ZH 777 001',null,null,'${A}'), ('${VX}','${C2}','BE 1','Fiat','Ducato',null);
  insert into machines(id,company_id,name,assignee_id) values ('${M1}','${C1}','Kompressor Keller','${A}'), ('${M2}','${C1}','Hebebühne',null), ('${MX}','${C2}','Fremde Maschine',null);
  insert into plan_items(company_id,plan_id,article,code,x,y) values ('${C1}','${P}','kp','KP001',100,100);
`);
const mig = read('0035_plan_objekte.sql');
await db.exec(mig);
ok(true, 'Migration 0035 läuft ohne Fehler');
await db.exec(mig);
ok(true, 'Migration 0035 läuft auch ein zweites Mal');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re) {
  try { const r = await as(uid, q); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 120)); }
}
const item = async (where) => (await db.query(`select * from plan_items where ${where}`)).rows[0];
const pin = (uid, kind, ref, plan = P, code = 'FZ001', extra = '') =>
  rows(uid, `insert into plan_items(plan_id,article,code,x,y,${kind === '_fz' ? 'vehicle_id' : 'machine_id'}${extra ? ',' + extra.split('=')[0] : ''})
    values ('${plan}','${kind}','${code}',300,200,'${ref}'${extra ? ",'" + extra.split('=')[1] + "'" : ''}) returning id, ref_name`);

// 1) Bisherige Punkte unverändert
const kp = await item(`code = 'KP001'`);
ok(kp.ref_name === null && kp.vehicle_id === null && kp.machine_id === null, 'Bisheriger Punkt (Kontrollpunkt) bleibt ohne Fahrzeug, Maschine und Namen');
await as(T, `update plan_items set x = 120 where code = 'KP001'`);
ok((await item(`code = 'KP001'`)).x === 120, 'Artikel-Punkt lässt sich weiter verschieben');
await as(T, `update plan_items set ref_name = 'Falsch' where code = 'KP001'`);
ok((await item(`code = 'KP001'`)).ref_name === null, 'Artikel-Punkt: ein mitgeschickter Name wird nicht gespeichert');

// 2) Fahrzeug setzen
const r1 = (await pin(T, '_fz', V1))[0];
ok(r1?.ref_name === 'ZH 123 456 · VW Caddy', 'Technikerin setzt ihr Fahrzeug, Name aus Kennzeichen und Marke: ' + r1?.ref_name);
await as(T, `insert into plan_items(plan_id,article,code,x,y,vehicle_id,ref_name) values ('${P2}','_fz','FZ001',1,1,'${V1}','Erfunden')`);
ok((await item(`plan_id = '${P2}' and vehicle_id = '${V1}'`))?.ref_name === 'ZH 123 456 · VW Caddy', 'Mitgeschickter eigener Name zählt nicht: die Datenbank setzt den Namen des Fahrzeugs');
await denied(T, `insert into plan_items(plan_id,article,code,x,y,vehicle_id) values ('${P}','_fz','FZ002',5,5,'${V2}')`, 'Fahrzeug, das die Technikerin nicht sieht, lässt sich nicht setzen', /Fahrzeug nicht gefunden/);
await denied(A, `insert into plan_items(plan_id,article,code,x,y,vehicle_id) values ('${P}','_fz','FZ002',5,5,'${VX}')`, 'Fahrzeug einer anderen Firma lässt sich nicht setzen', /Fahrzeug nicht gefunden/);
await denied(A, `insert into plan_items(plan_id,article,code,x,y,vehicle_id) values ('${P}','_fz','FZ003',5,5,'${V1}')`, 'Dasselbe Fahrzeug nicht zweimal im selben Plan', /plan_items_vehicle_uq|duplicate|unique/i);
await denied(A, `insert into plan_items(plan_id,article,code,x,y) values ('${P}','_fz','FZ004',5,5)`, 'Fahrzeug-Punkt ohne Fahrzeug abgelehnt', /Bitte ein Fahrzeug/);
await denied(A, `insert into plan_items(plan_id,article,code,x,y,vehicle_id) values ('${P}','kp','KP002',5,5,'${V2}')`, 'Artikel-Punkt mit Fahrzeug abgelehnt', /plan_items_ref_kind|check/i);
await denied(A, `insert into plan_items(plan_id,article,code,x,y,vehicle_id,machine_id) values ('${P}','_fz','FZ005',5,5,'${V2}','${M1}')`, 'Fahrzeug und Maschine zugleich abgelehnt', /entweder|plan_items_ref_kind|check/i);
await denied(L, `insert into plan_items(plan_id,article,code,x,y,vehicle_id) values ('${P}','_fz','FZ006',5,5,'${V1}')`, 'Nur lesen: kein Fahrzeug setzen');
await denied(B, `insert into plan_items(company_id,plan_id,article,code,x,y,vehicle_id) values ('${C1}','${P}','_fz','FZ007',5,5,'${V2}')`, 'Fremde Firma setzt nichts in den Plan');
const r2 = (await pin(A, '_fz', V2, P, 'FZ002'))[0];
ok(r2?.ref_name === 'ZH 777 001', 'Admin setzt ein Fahrzeug ohne Marke: Name nur das Kennzeichen');

// 3) Maschinen
const r3 = (await pin(T, '_ma', M1, P, 'MA001'))[0];
ok(r3?.ref_name === 'Kompressor Keller', 'Technikerin mit «Maschinen: Alle» setzt die Maschine einer anderen Person');
await denied(A, `insert into plan_items(plan_id,article,code,x,y,machine_id) values ('${P}','_ma','MA002',5,5,'${MX}')`, 'Maschine einer anderen Firma abgelehnt', /Maschine nicht gefunden/);
await denied(A, `insert into plan_items(plan_id,article,code,x,y) values ('${P}','_ma','MA003',5,5)`, 'Maschinen-Punkt ohne Maschine abgelehnt', /Bitte eine Maschine/);
await denied(A, `insert into plan_items(plan_id,article,code,x,y,machine_id) values ('${P}','_ma','MA004',5,5,'${M1}')`, 'Dieselbe Maschine nicht zweimal im selben Plan', /plan_items_machine_uq|duplicate|unique/i);
await denied(A, `insert into plan_items(plan_id,article,code,x,y,machine_id) values ('${P}','_fz','FZ008',5,5,'${M2}')`, 'Maschine als Fahrzeug-Punkt abgelehnt', /Bitte ein Fahrzeug|plan_items_ref_kind|check/i);

// 4) Lesen: Leo (nur Monitoring) sieht die Punkte samt Namen, aber kein Fahrzeug
const seen = await rows(L, `select code, ref_name from plan_items where plan_id = '${P}' order by code`);
ok(seen.length === 4 && seen.some((x) => x.ref_name === 'ZH 123 456 · VW Caddy'), 'Leo sieht alle 4 Punkte samt Beschriftung des Fahrzeugs');
ok((await rows(L, `select id from vehicles`)).length === 0, 'Leo sieht die Fahrzeuge selbst nicht (kein Zugriff auf die Fahrzeugverwaltung)');
ok((await rows(B, `select id from plan_items`)).length === 0, 'Fremde Firma sieht keine Punkte');

// 5) Kontrolle: OK und Defekt, kein Befall
await as(T, `update plan_items set status = 'defekt', checked_at = now() where machine_id = '${M1}'`);
ok((await item(`machine_id = '${M1}'`)).status === 'defekt', 'Maschine als Defekt erfasst');
await denied(T, `update plan_items set status = 'befall' where vehicle_id = '${V1}' and plan_id = '${P}'`, 'Kein Befall bei einem Fahrzeug', /keinen Befall/);
await as(T, `update plan_items set x = 400, y = 250, lx = -150, note = 'Parkplatz 3' where vehicle_id = '${V1}' and plan_id = '${P}'`);
const moved = await item(`vehicle_id = '${V1}' and plan_id = '${P}'`);
ok(moved.x === 400 && moved.note === 'Parkplatz 3' && moved.ref_name === 'ZH 123 456 · VW Caddy', 'Fahrzeug-Punkt verschieben und Bemerkung, Name bleibt');
await as(T, `update plan_items set ref_name = 'Anders' where vehicle_id = '${V1}' and plan_id = '${P}'`);
ok((await item(`vehicle_id = '${V1}' and plan_id = '${P}'`)).ref_name === 'ZH 123 456 · VW Caddy', 'Name lässt sich nicht von Hand ändern, er bleibt der des Fahrzeugs');
await denied(A, `update plan_items set article = 'kp', vehicle_id = null where vehicle_id = '${V1}' and plan_id = '${P}'`, 'Fahrzeug-Punkt lässt sich nicht in einen Artikel umwandeln', /nicht in einen Artikel/);
await denied(A, `update plan_items set article = '_fz' where code = 'KP001'`, 'Artikel-Punkt lässt sich nicht in ein Fahrzeug umwandeln', /nicht in einen Artikel/);
await denied(T, `update plan_items set vehicle_id = '${V2}' where vehicle_id = '${V1}' and plan_id = '${P2}'`, 'Auf ein nicht sichtbares Fahrzeug umhängen abgelehnt', /Fahrzeug nicht gefunden/);

// 6) Umbenennen: Beschriftung in allen Plänen nachgeführt (auch durch jemanden ohne Monitoring)
await db.exec(`update vehicles set plate = 'ZH 123 457', model = 'Caddy Maxi' where id = '${V1}'`);
const both = (await db.query(`select ref_name from plan_items where vehicle_id = '${V1}'`)).rows;
ok(both.length === 2 && both.every((x) => x.ref_name === 'ZH 123 457 · VW Caddy Maxi'), 'Neues Kennzeichen und Modell: Beschriftung in beiden Plänen nachgeführt');
await as(A, `update machines set name = 'Kompressor Untergeschoss' where id = '${M1}'`);
ok((await item(`machine_id = '${M1}'`)).ref_name === 'Kompressor Untergeschoss', 'Maschine umbenannt (Admin): Beschriftung nachgeführt');
await as(A, `update vehicles set km = 120000 where id = '${V1}'`);
ok((await item(`vehicle_id = '${V1}' and plan_id = '${P}'`)).ref_name === 'ZH 123 457 · VW Caddy Maxi', 'Anderes Feld geändert (Kilometer): Name unverändert');

// 7) Gelöscht: Punkt bleibt mit Namen, Fotos bleiben
const vid = (await item(`vehicle_id = '${V2}'`)).id;
await db.exec(`insert into plan_item_photos(company_id,item_id,plan_id,file_path) values ('${C1}','${vid}','${P}','${C1}/shared/foto.jpg')`);
await as(A, `delete from vehicles where id = '${V2}'`);
const orphan = (await db.query(`select * from plan_items where id = '${vid}'`)).rows[0];
ok(orphan && orphan.vehicle_id === null && orphan.article === '_fz' && orphan.ref_name === 'ZH 777 001', 'Fahrzeug gelöscht: Punkt bleibt mit Namen im Plan');
ok(Number((await db.query(`select count(*)::int n from plan_item_photos where item_id = '${vid}'`)).rows[0].n) === 1, '… samt Foto');
await as(A, `update plan_items set x = 50, ref_name = 'Neu' where id = '${vid}'`);
const o2 = (await db.query(`select x, ref_name from plan_items where id = '${vid}'`)).rows[0];
ok(o2.x === 50 && o2.ref_name === 'ZH 777 001', 'Punkt lässt sich verschieben, der Name bleibt der des gelöschten Fahrzeugs');
await as(A, `delete from machines where id = '${M1}'`);
const om = (await db.query(`select machine_id, ref_name, status from plan_items where code = 'MA001'`)).rows[0];
ok(om && om.machine_id === null && om.ref_name === 'Kompressor Untergeschoss' && om.status === 'defekt', 'Maschine gelöscht: Punkt bleibt mit Namen und Befund');
await as(A, `delete from plan_items where id = '${vid}'`);
ok(!(await db.query(`select 1 from plan_items where id = '${vid}'`)).rows.length, 'Admin entfernt den Punkt des gelöschten Fahrzeugs');
ok(Number((await db.query(`select count(*)::int n from plan_item_photos where item_id = '${vid}'`)).rows[0].n) === 0, '… sein Foto ist mitgelöscht');

// 8) Plan gelöscht: Fahrzeug bleibt, nur der Punkt verschwindet
await as(A, `delete from plans where id = '${P2}'`);
ok((await db.query(`select 1 from vehicles where id = '${V1}'`)).rows.length === 1 && !(await db.query(`select 1 from plan_items where plan_id = '${P2}'`)).rows.length, 'Plan gelöscht: Punkte weg, das Fahrzeug bleibt in der Fahrzeugverwaltung');

// 9) Modul Fahrzeuge abgeschaltet: kein neues Fahrzeug im Plan, bestehende Punkte bleiben sichtbar
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'fahrzeuge'`);
await db.exec(`insert into plans(id,company_id,name,file_path,width,height) values ('${P2}','${C1}','Halle 3','${C1}/shared/p3.jpg',100,100)`);
await denied(A, `insert into plan_items(plan_id,article,code,x,y,vehicle_id) values ('${P2}','_fz','FZ001',5,5,'${V1}')`, 'Ohne Modul Fahrzeugverwaltung: kein Fahrzeug in einem neuen Plan', /Fahrzeug nicht gefunden/);
ok((await rows(T, `select ref_name from plan_items where vehicle_id = '${V1}'`)).length === 1, 'Bestehender Fahrzeug-Punkt bleibt im Plan sichtbar');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen.` : '\nAlle Plan-Objekt-Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
