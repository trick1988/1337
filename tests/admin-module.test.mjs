// Echte Edge Function und supabase-js mit nachgebildeten HTTP-Antworten, ohne Netzwerk.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createClient } from '@supabase/supabase-js';
import ts from 'typescript';

const source = readFileSync(new URL('../supabase/functions/trick2-admin/index.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const catalog = [{ key: 'kunden', label: 'Kunden' }, { key: 'lager', label: 'Lager' }, { key: 'biozid', label: 'Biozid-Nachweis' }];
const adminId = '6c423ce6-48b3-4226-9057-038da7fbf87d';

async function call(input, { role = 'superadmin', active = true, failure } = {}) {
  const writes = [];
  const fetch = async (url, options) => {
    const route = options.method + ' ' + new URL(url).pathname;
    if (options.method !== 'GET') writes.push([route, options.body ? JSON.parse(options.body) : null]);
    if (route === failure) return Response.json({ message: 'Testfehler' }, { status: 400 });
    switch (route) {
      case 'GET /auth/v1/user': return Response.json({ id: 'sa' });
      case 'GET /rest/v1/profiles': return Response.json({ id: 'sa', role, active, full_name: 'Test' });
      case 'GET /rest/v1/modules': return Response.json(catalog);
      case 'POST /rest/v1/companies': return Response.json({ id: 'c1' });
      case 'POST /auth/v1/admin/users': return Response.json({ id: adminId });
      case 'GET /auth/v1/admin/users/' + adminId:
      case 'DELETE /auth/v1/admin/users/' + adminId: return Response.json({ id: adminId });
      default: return new Response(null, { status: 204 });
    }
  };
  let handler;
  runInNewContext(code, {
    Response, exports: {},
    require: () => ({ createClient: (url, key, config) => createClient(url, key, { ...config, global: { ...config.global, fetch } }) }),
    Deno: { env: { get: (key) => key === 'SUPABASE_URL' ? 'https://test.invalid' : 'test' }, serve: (fn) => { handler = fn; } }
  });
  const response = await handler(new Request('https://test.invalid', {
    method: 'POST', headers: { Authorization: 'Bearer test' },
    body: JSON.stringify({ action: 'create_company_with_modules', name: 'Test AG', admin_email: 'info@test.invalid',
      admin_name: 'Test Admin', admin_password: 'test-password', ...input })
  }));
  return { status: response.status, result: await response.json(), writes, routes: writes.map(([route]) => route) };
}

const choice = { modules: ['biozid', 'kunden'], price_per_license: 0 };
for (const caller of [{ role: 'admin' }, { role: 'mitarbeiter' }, { active: false }]) {
  const r = await call(choice, caller);
  assert.equal(r.status, 403);
  assert.deepEqual(r.writes, []);
}
for (const modules of [undefined, null, [], 'kunden', ['kunden', 'unbekannt'], ['kunden', 'kunden'], [42]]) {
  const r = await call({ modules });
  assert.equal(r.status, 400);
  assert.deepEqual(r.writes, []);
}
for (const price_per_license of [-1, '35', null, 100000000]) {
  const r = await call({ ...choice, price_per_license });
  assert.equal(r.status, 400);
  assert.deepEqual(r.writes, []);
}
const r = await call(choice);
assert.equal(r.status, 200, JSON.stringify(r.result));
assert.equal(r.result.id, 'c1');
assert.deepEqual(r.routes, ['POST /rest/v1/companies', 'POST /rest/v1/company_modules', 'POST /auth/v1/admin/users',
  'POST /rest/v1/profiles', 'POST /rest/v1/audit_log']);
assert.equal(r.writes[0][1].price_per_license, 0);
assert.deepEqual(r.writes[1][1], [{ company_id: 'c1', module_key: 'kunden' }, { company_id: 'c1', module_key: 'biozid' }]);
assert.equal(r.writes[3][1].id, adminId);
assert.match(r.writes[4][1].action, /Kunden, Biozid-Nachweis/);
assert.equal(r.writes[4][1].actor_id, 'sa');
const legacy = await call({ action: 'create_company' });
assert.equal(legacy.status, 200);
assert.deepEqual(legacy.writes[1][1].map((m) => m.module_key), catalog.map((m) => m.key));
assert.ok(!('price_per_license' in legacy.writes[0][1]));

for (const failure of ['GET /rest/v1/modules', ...r.routes]) {
  const failed = await call(choice, { failure });
  assert.ok(failed.status >= 400, failure);
  const index = r.routes.indexOf(failure);
  const expected = r.routes.slice(0, index + 1);
  if (index > 2) expected.push('DELETE /auth/v1/admin/users/' + adminId);
  if (index > 0) expected.push('DELETE /rest/v1/companies');
  assert.deepEqual(failed.routes, expected);
}
console.log('ok   trick2-admin: Superadmin, Modulauswahl, Preis, Protokoll, bisherige Firmenanlage und Rückabwicklung');
