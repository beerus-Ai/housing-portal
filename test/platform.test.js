// NerdiQ SaaS layer (docs/saas-platform.md): owner console, tenant provisioning, isolation, suspension, and '/' still
// serving Sahyadri Heights. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { createPlatform } = require('../platform');
const { totp: TOTP } = require('../auth-2fa');

const OWNER = { email: 'owner@nerdiq.example', password: 'correct-horse-battery-9' };
const TOTP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

const servers = [];
async function boot(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerdiq-'));
  const app = createPlatform({
    dbFile: path.join(dir, 'portal.db'), uploadDir: path.join(dir, 'up'), platformDb: path.join(dir, 'platform.db'),
    tenantsDir: path.join(dir, 'tenants'), owner: OWNER, noTimers: true, mailer: async () => true, ...extra,
  });
  // fetch() refuses a few "bad ports" (WHATWG fetch spec); if the OS hands one out, listen again.
  const BAD = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
  let server;
  for (;;) {
    server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
    if (!BAD.has(server.address().port)) break;
    server.close();
  }
  servers.push(server);
  return { app, dir, base: `http://localhost:${server.address().port}` };
}
test.after(() => servers.forEach(s => s.close()));

// A cookie jar per client (keeps every cookie by name, like a browser on one host; Path is ignored on purpose so
// the tests prove isolation does not depend on the browser's path matching).
function client(base) {
  const jar = new Map();
  const f = async (method, url, body) => {
    const headers = { cookie: [...jar].map(([k, v]) => k + '=' + v).join('; ') };
    if (body) headers['content-type'] = 'application/json';
    const res = await fetch(base + url, { method, headers, body: body && JSON.stringify(body), redirect: 'manual' });
    for (const sc of res.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); jar.set(kv.slice(0, i), kv.slice(i + 1)); }
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  };
  f.jar = jar;
  return f;
}
const ownerLogin = async (c, extra = {}) => c('POST', '/api/nerdiq/login', { email: OWNER.email, password: OWNER.password, ...extra });
async function newTenant(c, name, slug) {
  const r = await c('POST', '/api/nerdiq/tenants', { name, slug, plan: 'standard', flats_estimate: 24, contact_role: 'Secretary' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

test('not configured: /nerdiq and /api/nerdiq are 404, the portal is untouched', async () => {
  const { base } = await boot({ owner: null });
  const c = client(base);
  assert.equal((await c('GET', '/nerdiq/')).status, 404);
  assert.equal((await c('GET', '/nerdiq')).status, 404);
  assert.equal((await c('POST', '/api/nerdiq/login', { email: OWNER.email, password: OWNER.password })).status, 404);
  assert.equal((await c('GET', '/api/nerdiq/tenants')).status, 404);
  assert.equal((await c('GET', '/api/settings')).status, 200);
});

test('owner sign-in: wrong password, throttling, headers, session', async () => {
  const { base } = await boot();
  const c = client(base);
  assert.equal((await c('GET', '/api/nerdiq/tenants')).status, 401);
  const page = await c('GET', '/nerdiq/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('x-robots-tag'), /noindex/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal((await c('POST', '/api/nerdiq/login', { email: OWNER.email, password: 'wrong-password-123' })).status, 401);
  assert.equal((await c('POST', '/api/nerdiq/login', { email: 'someone@else.example', password: OWNER.password })).status, 401);
  const ok = await ownerLogin(c);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.email, OWNER.email);
  assert.match(ok.headers.get('set-cookie'), /nq_owner=.*Path=\/api\/nerdiq.*HttpOnly.*SameSite=Strict/);
  const list = await c('GET', '/api/nerdiq/tenants');
  assert.equal(list.status, 200);
  assert.equal(list.headers.get('cache-control'), 'no-store');
  // Throttle: 5 failures for one email from one IP, then 429 even with the right password.
  const t = client(base);
  for (let i = 0; i < 5; i++) assert.equal((await t('POST', '/api/nerdiq/login', { email: OWNER.email, password: 'nope-nope-nope' + i })).status, 401);
  assert.equal((await ownerLogin(t)).status, 429);
  // Logout ends the session; the audit kept the failures and the sign-in.
  const audit = await c('GET', '/api/nerdiq/audit');
  assert.ok(audit.body.some(a => a.what === 'owner_login_failed'));
  assert.ok(audit.body.some(a => a.what === 'owner_login'));
  assert.equal((await c('POST', '/api/nerdiq/logout')).status, 200);
  assert.equal((await c('GET', '/api/nerdiq/tenants')).status, 401);
});

test('owner sign-in with TOTP: code required, wrong code refused, a code works once', async () => {
  const { base } = await boot({ owner: { ...OWNER, totpSecret: TOTP_SECRET } });
  const c = client(base);
  const missing = await ownerLogin(c);
  assert.equal(missing.status, 401);
  assert.equal(missing.body.needs_totp, true);
  assert.equal((await ownerLogin(c, { code: '000000' === TOTP.totp(TOTP.b32decode(TOTP_SECRET), Date.now()) ? '111111' : '000000' })).status, 401);
  const code = TOTP.totp(TOTP.b32decode(TOTP_SECRET), Date.now());
  assert.equal((await ownerLogin(c, { code })).status, 200);
  assert.equal((await c('GET', '/api/nerdiq/me')).status, 200);
  const again = client(base);
  assert.equal((await ownerLogin(again, { code })).status, 401, 'a TOTP code is accepted once');
});

test('customer #1 is Sahyadri Heights, live, and / still serves it', async () => {
  const { base } = await boot();
  const c = client(base);
  await ownerLogin(c);
  const list = (await c('GET', '/api/nerdiq/tenants')).body;
  assert.equal(list[0].slug, 'sahyadri-heights');
  assert.equal(list[0].status, 'live');
  assert.equal(list[0].progress.done, list[0].progress.total);
  const home = await c('GET', '/');
  assert.equal(home.status, 200);
  assert.match(String(home.body), /Sahyadri Heights/);
  assert.equal((await c('GET', '/api/settings')).body.society_name, 'Sahyadri Heights');
  // Same society, same session, at /s/sahyadri-heights/ too.
  const a = client(base);
  assert.equal((await a('POST', '/api/login', { email: 'admin@society.test', password: 'Admin@1234' })).status, 200);
  assert.equal((await a('GET', '/api/me')).status, 200);
  assert.equal((await a('GET', '/s/sahyadri-heights/api/me')).body.email, 'admin@society.test');
  assert.equal((await a('GET', '/s/sahyadri-heights')).status, 301);
  assert.equal((await a('GET', '/s/sahyadri-heights/')).status, 200);
  // A society admin's session never opens the platform console.
  for (const [m, u] of [['GET', '/api/nerdiq/tenants'], ['GET', '/api/nerdiq/me'], ['GET', '/api/nerdiq/audit'], ['POST', '/api/nerdiq/tenants'], ['POST', '/api/nerdiq/tenants/sahyadri-heights/suspend'], ['POST', '/api/nerdiq/tenants/sahyadri-heights/steps/pilot']]) {
    assert.equal((await a(m, u, m === 'POST' ? {} : undefined)).status, 401, `${m} ${u}`);
  }
  // Booting twice on the same files does not duplicate customer #1.
});

test('new customer: own database, temporary sysadmin, society name, pipeline steps, audit', async () => {
  const { base, dir } = await boot();
  const c = client(base);
  await ownerLogin(c);
  const r = await newTenant(c, 'Green Park Residency', 'green-park');
  assert.equal(r.tenant.status, 'onboarding');
  assert.ok(fs.existsSync(path.join(dir, 'tenants', 'green-park.db')));
  assert.deepEqual(r.tenant.steps.filter(s => s.done_at).map(s => s.step), ['created', 'committee_admin_created', 'settings_configured']);
  assert.equal(r.admin.email, 'admin@green-park.example');
  assert.ok(r.admin.temp_password.length >= 16);
  assert.equal((await c('POST', '/api/nerdiq/tenants', { name: 'Again', slug: 'green-park', plan: 'standard' })).status, 409);
  assert.equal((await c('POST', '/api/nerdiq/tenants', { name: 'Bad', slug: 'Bad Slug!', plan: 'standard' })).status, 400);
  assert.equal((await c('POST', '/api/nerdiq/tenants', { name: 'Bad', slug: 'ok-slug', plan: 'gold' })).status, 400);
  // The temporary password is never stored in the platform DB or shown again.
  const det = await c('GET', '/api/nerdiq/tenants/green-park');
  assert.equal(JSON.stringify(det.body).includes(r.admin.temp_password), false);
  assert.equal(fs.readFileSync(path.join(dir, 'platform.db')).includes(r.admin.temp_password), false);
  // The society's sysadmin signs in at /s/<slug>/api/login and sees its own society name; nothing at '/'.
  const g = client(base);
  assert.equal((await g('GET', '/s/green-park/api/settings')).body.society_name, 'Green Park Residency');
  const li = await g('POST', '/s/green-park/api/login', { email: r.admin.email, password: r.admin.temp_password });
  assert.equal(li.status, 200);
  assert.equal(li.body.role, 'admin');
  assert.equal(li.body.position, 'sysadmin');
  assert.match(li.headers.get('set-cookie'), /^nq-green-park\.sid=.*Path=\/s\/green-park/);
  assert.equal((await g('POST', '/api/login', { email: r.admin.email, password: r.admin.temp_password })).status, 401, 'not an account of Sahyadri Heights');
  assert.equal((await g('GET', '/s/green-park/api/me')).status, 200);
  assert.ok((await g('GET', '/s/green-park/api/notifications')).body.some(n => /temporary password/.test(n.message)));
  // No demo seed and no Sahyadri admin inside the new society.
  assert.equal((await g('POST', '/s/green-park/api/login', { email: 'admin@society.test', password: 'Admin@1234' })).status, 401);
  // Pipeline: tick live -> status live; untick -> onboarding; unknown step 400.
  assert.equal((await c('POST', '/api/nerdiq/tenants/green-park/steps/live', { done: true })).body.status, 'live');
  assert.equal((await c('POST', '/api/nerdiq/tenants/green-park/steps/live', { done: false })).body.status, 'onboarding');
  assert.equal((await c('POST', '/api/nerdiq/tenants/green-park/steps/nope', { done: true })).status, 400);
  const pilot = await c('POST', '/api/nerdiq/tenants/green-park/steps/pilot', { done: true, note: 'Wing A' });
  assert.equal(pilot.body.steps.find(s => s.step === 'pilot').note, 'Wing A');
  const list = (await c('GET', '/api/nerdiq/tenants')).body;
  const gp = list.find(t => t.slug === 'green-park');
  assert.equal(gp.counts.residents, 0);
  assert.equal(gp.counts.open_requests, 0);
  const audit = (await c('GET', '/api/nerdiq/audit')).body.map(a => a.what);
  for (const w of ['tenant_created', 'tenant_step']) assert.ok(audit.includes(w), w);
  // Restarting on the same files brings the society back (and does not duplicate customer #1).
  const again = await boot({ dbFile: path.join(dir, 'portal.db'), platformDb: path.join(dir, 'platform.db'), tenantsDir: path.join(dir, 'tenants'), uploadDir: path.join(dir, 'up') });
  const c2 = client(again.base);
  await ownerLogin(c2);
  const l2 = (await c2('GET', '/api/nerdiq/tenants')).body;
  assert.deepEqual(l2.map(t => t.slug), ['sahyadri-heights', 'green-park']);
  const g2 = client(again.base);
  assert.equal((await g2('POST', '/s/green-park/api/login', { email: r.admin.email, password: r.admin.temp_password })).status, 200);
});

test('isolation: sessions and data never cross societies', async () => {
  const { base } = await boot();
  const c = client(base);
  await ownerLogin(c);
  const A = await newTenant(c, 'Alpha Towers', 'alpha-towers');
  const B = await newTenant(c, 'Beta Gardens', 'beta-gardens');
  const a = client(base), b = client(base);
  assert.equal((await a('POST', '/s/alpha-towers/api/login', { email: A.admin.email, password: A.admin.temp_password })).status, 200);
  assert.equal((await b('POST', '/s/beta-gardens/api/login', { email: B.admin.email, password: B.admin.temp_password })).status, 200);
  const made = await a('POST', '/s/alpha-towers/api/requests', { category: 'plumbing', title: 'Synthetic leak in A', description: 'test' });
  assert.equal(made.status, 201);
  assert.equal((await a('GET', '/s/alpha-towers/api/requests')).body.length, 1);
  assert.equal((await b('GET', '/s/beta-gardens/api/requests')).body.length, 0, 'B never sees A\'s request');
  assert.equal((await b('GET', `/s/beta-gardens/api/requests/${made.body.id}`)).status, 404);
  // Photos (attachments): the URLs the API hands out carry the society's prefix and load there only.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
  const fd = new FormData();
  fd.append('category', 'electrical'); fd.append('title', 'Synthetic light out in A');
  fd.append('photos', new Blob([png], { type: 'image/png' }), 'light.png');
  const cookieA = [...a.jar].map(([k, v]) => k + '=' + v).join('; ');
  const withPhoto = await fetch(base + '/s/alpha-towers/api/requests', { method: 'POST', headers: { cookie: cookieA }, body: fd });
  assert.equal(withPhoto.status, 201);
  const pid = (await withPhoto.json()).id;
  const got = (await a('GET', `/s/alpha-towers/api/requests/${pid}`)).body;
  const reqObj = got.request || got;
  assert.equal(reqObj.photos.length, 1);
  assert.equal(reqObj.photos[0], `/s/alpha-towers/api/requests/${pid}/photos/0`);
  const img = await fetch(base + reqObj.photos[0], { headers: { cookie: cookieA } });
  assert.equal(img.status, 200);
  assert.match(img.headers.get('content-type'), /image\/png/);
  assert.equal((await fetch(base + `/api/requests/${pid}/photos/0`, { headers: { cookie: cookieA } })).status, 401, 'not at the root');
  // A's session cookie (even renamed to B's cookie name) is not a session in B, nor at '/'.
  const aCookie = [...a.jar].find(([k]) => k === 'nq-alpha-towers.sid')[1];
  const x = client(base);
  x.jar.set('nq-alpha-towers.sid', aCookie);
  assert.equal((await x('GET', '/s/beta-gardens/api/me')).status, 401);
  assert.equal((await x('GET', '/api/me')).status, 401);
  assert.equal((await x('GET', '/s/alpha-towers/api/me')).status, 200);
  const y = client(base);
  y.jar.set('nq-beta-gardens.sid', aCookie);
  y.jar.set('connect.sid', aCookie);
  assert.equal((await y('GET', '/s/beta-gardens/api/me')).status, 401);
  assert.equal((await y('GET', '/api/me')).status, 401);
  // A Sahyadri Heights session does not open a new society either.
  const s = client(base);
  assert.equal((await s('POST', '/api/login', { email: 'admin@society.test', password: 'Admin@1234' })).status, 200);
  assert.equal((await s('GET', '/s/alpha-towers/api/me')).status, 401);
  // The counts in the console follow each society's own DB.
  const list = (await c('GET', '/api/nerdiq/tenants')).body;
  assert.equal(list.find(t => t.slug === 'alpha-towers').counts.open_requests, 2);
  assert.equal(list.find(t => t.slug === 'beta-gardens').counts.open_requests, 0);
  // Unknown society: 404.
  assert.equal((await c('GET', '/s/no-such-place/api/settings')).status, 404);
});

test('suspend -> 503 page and API, resume restores; customer #1 can be paused too', async () => {
  const { base } = await boot();
  const c = client(base);
  await ownerLogin(c);
  const T = await newTenant(c, 'Gamma Court', 'gamma-court');
  const g = client(base);
  assert.equal((await g('POST', '/s/gamma-court/api/login', { email: T.admin.email, password: T.admin.temp_password })).status, 200);
  const s = await c('POST', '/api/nerdiq/tenants/gamma-court/suspend');
  assert.equal(s.body.status, 'suspended');
  assert.equal((await c('POST', '/api/nerdiq/tenants/gamma-court/suspend')).status, 409);
  const api = await g('GET', '/s/gamma-court/api/me');
  assert.equal(api.status, 503);
  assert.match(api.body.error, /paused\. Contact NerdiQ support/);
  const page = await g('GET', '/s/gamma-court/');
  assert.equal(page.status, 503);
  assert.match(String(page.body), /This society&#39;s portal is paused|This society's portal is paused/);
  assert.equal((await c('POST', '/api/nerdiq/tenants/gamma-court/resume')).body.status, 'onboarding');
  assert.equal((await g('GET', '/s/gamma-court/api/me')).status, 200);
  // Customer #1: its pages and API pause, the shared static files keep serving the other societies.
  await c('POST', '/api/nerdiq/tenants/sahyadri-heights/suspend');
  assert.equal((await g('GET', '/api/notices')).status, 503);
  assert.equal((await g('GET', '/')).status, 503);
  assert.equal((await g('GET', '/s/sahyadri-heights/api/me')).status, 503);
  assert.equal((await g('GET', '/css/ds.css')).status, 200);
  assert.equal((await g('GET', '/api/settings')).status, 200, 'health check stays up');
  assert.equal((await g('GET', '/s/gamma-court/api/me')).status, 200);
  assert.equal((await c('POST', '/api/nerdiq/tenants/sahyadri-heights/resume')).body.status, 'live');
  assert.equal((await g('GET', '/')).status, 200);
  const audit = (await c('GET', '/api/nerdiq/audit')).body.map(a => a.what);
  assert.ok(audit.includes('tenant_suspended') && audit.includes('tenant_resumed'));
});

test('tenant societies do not use the platform\'s WhatsApp/Telegram webhooks', async () => {
  const { base } = await boot();
  const c = client(base);
  await ownerLogin(c);
  await newTenant(c, 'Delta Heights', 'delta-heights');
  assert.equal((await c('POST', '/s/delta-heights/api/telegram/webhook', { message: {} })).status, 404);
  assert.equal((await c('POST', '/s/delta-heights/api/whatsapp/webhook', { from: '1', text: 'x' })).status, 404);
  assert.equal((await c('POST', '/api/whatsapp/webhook', { from: '1', text: 'x' })).status, 401, 'Sahyadri keeps its webhook (secret-checked)');
});

test('demo data (demo.js) is for customer #1 only: tenant societies stay empty', async () => {
  const { app, base } = await boot({ demo: true });
  const c = client(base);
  await ownerLogin(c);
  await newTenant(c, 'Epsilon Enclave', 'epsilon-enclave');
  const reg = app.locals.registry;
  assert.equal(app.locals.main.locals.demo, true, 'server.js runs demo.run for the root Sahyadri app');
  assert.equal(reg.appFor(reg.get('epsilon-enclave')).locals.demo, false);
  assert.equal(reg.appFor(reg.get('sahyadri-heights')), app.locals.main);
});
