// Sponsored cards on the free Basic plan (docs/ads-api.md): plans per society, owner-only ad management in the NerdiQ
// console, committee hide, resident-only serving on Basic, validation, aggregate counting. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { createPlatform } = require('../platform');
const { createApp } = require('../app');

const OWNER = { email: 'owner@nerdiq.example', password: 'correct-horse-battery-9' };
const PW = 'Passw0rd!';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);

const servers = [];
test.after(() => servers.forEach(s => s.close()));
async function listen(app) {
  const BAD = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
  let server;
  for (;;) {
    server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
    if (!BAD.has(server.address().port)) break;
    server.close();
  }
  servers.push(server);
  return `http://localhost:${server.address().port}`;
}
async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerdiq-ads-'));
  const app = createPlatform({
    dbFile: path.join(dir, 'portal.db'), uploadDir: path.join(dir, 'up'), platformDb: path.join(dir, 'platform.db'),
    tenantsDir: path.join(dir, 'tenants'), owner: OWNER, noTimers: true, mailer: async () => true,
  });
  return { app, dir, base: await listen(app) };
}
function client(base) {
  const jar = new Map();
  const f = async (method, url, body, raw) => {
    const headers = { cookie: [...jar].map(([k, v]) => k + '=' + v).join('; ') };
    if (body && !raw) headers['content-type'] = 'application/json';
    const res = await fetch(base + url, { method, headers, body: raw ? body : body && JSON.stringify(body), redirect: 'manual' });
    for (const sc of res.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); jar.set(kv.slice(0, i), kv.slice(i + 1)); }
    const buf = Buffer.from(await res.arrayBuffer());
    let json; try { json = JSON.parse(buf.toString()); } catch { json = buf; }
    return { status: res.status, body: json, headers: res.headers };
  };
  return f;
}
const upload = (c, url, buf, name = 'ad.png', type = 'image/png') => {
  const fd = new FormData(); fd.append('image', new Blob([buf], { type }), name);
  return c('POST', url, fd, true);
};
const AD = { sponsor: 'Lotus Tailors', headline: 'Blouse stitching in two days', body: 'Alterations and stitching near Gate 2. Synthetic test sponsor.', placement: 'home', image: '/img/shop/soap.jpg' };

// A Basic society with a signed-in owner, the society sysadmin, a member, a guard and two residents.
async function society() {
  const { app, base, dir } = await boot();
  const owner = client(base);
  assert.equal((await owner('POST', '/api/nerdiq/login', OWNER)).status, 200);
  const made = await owner('POST', '/api/nerdiq/tenants', { name: 'Maple Court', slug: 'maple-court' }); // no plan: Basic
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const S = '/s/maple-court';
  const sys = client(base);
  assert.equal((await sys('POST', S + '/api/login', { email: made.body.admin.email, password: made.body.admin.temp_password })).status, 200);
  const login = async email => { const c = client(base); const r = await c('POST', S + '/api/login', { email, password: PW }); assert.equal(r.status, 200, email + ' ' + JSON.stringify(r.body)); return c; };
  const resident = async (email, flat, type) => {
    assert.equal((await sys('POST', S + '/api/admin/residents', { name: email.split('@')[0], email, flat, resident_type: type, password: PW })).status, 201);
    return login(email);
  };
  const account = async (kind, email) => { assert.equal((await sys('POST', S + '/api/admin/accounts', { name: kind + ' one', email, password: PW, kind })).status, 201, kind); return login(email); };
  const tenantApp = app.locals.registry.appFor(app.locals.registry.get('maple-court'));
  return {
    app, base, dir, owner, sys, S, tenantApp, db: tenantApp.locals.db,
    res1: await resident('r1@maple.test', 'A-1', 'owner'), res2: await resident('r2@maple.test', 'A-1', 'family'),
    member: await account('member', 'member@maple.test'), head: await account('head', 'head@maple.test'), guard: await account('guard', 'guard@maple.test'),
    shop: await account('shop', 'shop@maple.test'),
  };
}

test('plan defaults: customer #1 premium, a new society basic, a plain createApp premium', async () => {
  const { base } = await boot();
  const o = client(base);
  assert.equal((await o('POST', '/api/nerdiq/login', OWNER)).status, 200);
  const list = (await o('GET', '/api/nerdiq/tenants')).body;
  assert.equal(list[0].slug, 'sahyadri-heights');
  assert.equal(list[0].plan, 'premium');
  assert.deepEqual((await o('GET', '/api/nerdiq/meta')).body.plans, ['basic', 'standard', 'premium']);
  const root = (await o('GET', '/api/settings')).body;
  assert.equal(root.plan, 'premium'); assert.equal(root.ads, false);
  const made = await o('POST', '/api/nerdiq/tenants', { name: 'Birch Towers', slug: 'birch-towers' });
  assert.equal(made.body.tenant.plan, 'basic');
  const t = (await o('GET', '/s/birch-towers/api/settings')).body;
  assert.equal(t.plan, 'basic'); assert.equal(t.ads, true);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-plan-'));
  const plain = await listen(createApp({ dbFile: path.join(dir, 'p.db'), uploadDir: path.join(dir, 'up'), noTimers: true }));
  const p = (await client(plain)('GET', '/api/settings')).body;
  assert.equal(p.plan, 'premium'); assert.equal(p.ads, false);
  const a = client(plain);
  assert.equal((await a('POST', '/api/login', { email: 'admin@society.test', password: 'Admin@1234' })).status, 200);
  const me = (await a('GET', '/api/me')).body;
  assert.equal(me.plan, 'premium'); assert.equal(me.ads, false);
});

test('the owner sets the plan and the society sees the ads flag change at once; audited', async () => {
  const t = await society();
  assert.equal((await t.res1('GET', t.S + '/api/me')).body.ads, true);
  assert.equal((await t.owner('POST', '/api/nerdiq/tenants/maple-court/plan', { plan: 'gold' })).status, 400);
  assert.equal((await t.owner('POST', '/api/nerdiq/tenants/maple-court/plan', { plan: 'basic' })).status, 409);
  const up = await t.owner('POST', '/api/nerdiq/tenants/maple-court/plan', { plan: 'standard' });
  assert.equal(up.status, 200); assert.equal(up.body.plan, 'standard');
  const me = (await t.res1('GET', t.S + '/api/me')).body;
  assert.equal(me.plan, 'standard'); assert.equal(me.ads, false);
  assert.equal((await t.owner('POST', '/api/nerdiq/tenants/maple-court/plan', { plan: 'basic' })).status, 200);
  assert.equal((await t.res1('GET', t.S + '/api/settings')).body.ads, true);
  const audit = (await t.owner('GET', '/api/nerdiq/audit')).body;
  assert.ok(audit.some(a => a.what === 'tenant_plan' && a.detail === 'basic -> standard'));
  // A society session never changes a plan.
  assert.equal((await t.sys('POST', '/api/nerdiq/tenants/maple-court/plan', { plan: 'premium' })).status, 401);
});

test('ad create, edit, pause and samples: the NerdiQ owner only; audited in both places', async () => {
  const t = await society();
  // Customer #1 is premium: no ads can be sold there.
  assert.equal((await t.owner('POST', '/api/nerdiq/tenants/sahyadri-heights/ads', AD)).status, 409);
  const made = await t.owner('POST', '/api/nerdiq/tenants/maple-court/ads', AD);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.state, 'running');
  const id = made.body.id;
  const ed = await t.owner('PUT', `/api/nerdiq/tenants/maple-court/ads/${id}`, { ...AD, headline: 'Stitching in one day', placement: 'notices' });
  assert.equal(ed.status, 200); assert.equal(ed.body.headline, 'Stitching in one day'); assert.equal(ed.body.image_url, '/img/shop/soap.jpg');
  assert.equal((await t.owner('POST', `/api/nerdiq/tenants/maple-court/ads/${id}/active`, { active: false })).body.state, 'paused');
  assert.equal((await t.owner('POST', `/api/nerdiq/tenants/maple-court/ads/${id}/active`, { active: false })).status, 409);
  assert.equal((await t.res1('GET', t.S + '/api/ads?placement=notices')).body.ad, null, 'a paused ad is not served');
  assert.equal((await t.owner('POST', `/api/nerdiq/tenants/maple-court/ads/${id}/active`, { active: true })).body.state, 'running');
  assert.equal((await t.owner('PUT', '/api/nerdiq/tenants/maple-court/ads/999', AD)).status, 404);
  // Samples: three fictional sponsors with library images, once.
  const s = await t.owner('POST', '/api/nerdiq/tenants/maple-court/ads/samples');
  assert.equal(s.status, 201); assert.equal(s.body.length, 3);
  for (const a of s.body) { assert.ok(a.sample); assert.match(a.image_url, /^\/img\/shop\//); assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', a.image_url))); }
  assert.equal((await t.owner('POST', '/api/nerdiq/tenants/maple-court/ads/samples')).status, 409);
  const list = (await t.owner('GET', '/api/nerdiq/tenants/maple-court/ads')).body;
  assert.equal(list.plan, 'basic'); assert.equal(list.list.length, 4);
  // Nobody in the society can create or edit: there are no such society routes, and the console refuses their cookie.
  for (const c of [t.sys, t.head, t.res1]) {
    assert.equal((await c('POST', t.S + '/api/admin/ads', AD)).status, 404);
    assert.equal((await c('PUT', `${t.S}/api/admin/ads/${id}`, AD)).status, 404);
    assert.equal((await c('POST', '/api/nerdiq/tenants/maple-court/ads', AD)).status, 401);
  }
  const pa = (await t.owner('GET', '/api/nerdiq/audit')).body.map(a => a.what);
  for (const w of ['ad_created', 'ad_edited', 'ad_paused', 'ad_resumed', 'ad_samples']) assert.ok(pa.includes(w), w);
  const ta = t.db.prepare("SELECT action, actor_id, detail FROM audit WHERE entity='ad' AND entity_id=? ORDER BY id").all(id);
  assert.deepEqual(ta.map(a => a.action), ['created', 'edited', 'paused', 'resumed']);
  assert.ok(ta.every(a => a.actor_id === null && a.detail.startsWith('NerdiQ owner')));
});

test('the committee head or sysadmin hides an ad (with a reason); a member, a resident and a guard cannot', async () => {
  const t = await society();
  const id = (await t.owner('POST', '/api/nerdiq/tenants/maple-court/ads', AD)).body.id;
  assert.equal((await t.head('GET', t.S + '/api/admin/ads')).body.list.length, 1);
  for (const c of [t.member, t.res1, t.guard, t.shop]) {
    assert.equal((await c('GET', t.S + '/api/admin/ads')).status, 403);
    assert.equal((await c('POST', `${t.S}/api/admin/ads/${id}/hide`, { reason: 'no' })).status, 403);
  }
  assert.equal((await t.head('POST', `${t.S}/api/admin/ads/${id}/hide`, {})).status, 400);
  assert.equal((await t.head('POST', `${t.S}/api/admin/ads/${id}/hide`, { reason: 'Committee prefers no tailoring ads' })).status, 200);
  assert.equal((await t.sys('POST', `${t.S}/api/admin/ads/${id}/hide`, { reason: 'again' })).status, 409);
  assert.equal((await t.res1('GET', t.S + '/api/ads?placement=home')).body.ad, null, 'a hidden ad is not served');
  const row = (await t.sys('GET', t.S + '/api/admin/ads')).body.list[0];
  assert.equal(row.state, 'hidden'); assert.equal(row.hidden_reason, 'Committee prefers no tailoring ads');
  // The owner sees the hide in the console and cannot undo it by editing.
  await t.owner('PUT', `/api/nerdiq/tenants/maple-court/ads/${id}`, AD);
  assert.equal((await t.owner('GET', '/api/nerdiq/tenants/maple-court/ads')).body.list[0].state, 'hidden');
  assert.equal((await t.sys('POST', `${t.S}/api/admin/ads/${id}/unhide`)).status, 200);
  assert.equal((await t.res1('GET', t.S + '/api/ads?placement=home')).body.ad.id, id);
  const acts = t.db.prepare("SELECT action FROM audit WHERE entity='ad' AND entity_id=? AND actor_id IS NOT NULL ORDER BY id").all(id).map(a => a.action);
  assert.deepEqual(acts, ['hidden', 'unhidden']);
});

test('ads go only to residents of a Basic society, round-robin; never on Standard or Premium', async () => {
  const t = await society();
  const a = (await t.owner('POST', '/api/nerdiq/tenants/maple-court/ads', AD)).body.id;
  const b = (await t.owner('POST', '/api/nerdiq/tenants/maple-court/ads', { ...AD, sponsor: 'Neem Pharmacy', image: '' })).body.id;
  await t.owner('POST', '/api/nerdiq/tenants/maple-court/ads', { ...AD, sponsor: 'Future Gym', starts_on: '2099-01-01' });
  await t.owner('POST', '/api/nerdiq/tenants/maple-court/ads', { ...AD, sponsor: 'Old Fair', ends_on: '2020-01-01' });
  const seen = [];
  for (let i = 0; i < 4; i++) { const r = await t.res1('GET', t.S + '/api/ads?placement=home'); assert.equal(r.status, 200); seen.push(r.body.ad.id); }
  assert.deepEqual(seen, [a, b, a, b], 'round-robin over running ads; scheduled and ended ones are skipped');
  const one = (await t.res2('GET', t.S + '/api/ads?placement=home')).body.ad;
  assert.deepEqual(Object.keys(one).sort(), ['body', 'headline', 'id', 'image_url', 'link', 'placement', 'sponsor']);
  assert.equal((await t.res1('GET', t.S + '/api/ads?placement=shop')).body.ad, null);
  assert.equal((await t.res1('GET', t.S + '/api/ads?placement=gate')).status, 400);
  for (const c of [t.sys, t.head, t.member, t.guard, t.shop]) assert.equal((await c('GET', t.S + '/api/ads?placement=home')).status, 403);
  for (const plan of ['standard', 'premium']) {
    assert.equal((await t.owner('POST', '/api/nerdiq/tenants/maple-court/plan', { plan })).status, 200);
    const r = (await t.res1('GET', t.S + '/api/ads?placement=home')).body;
    assert.equal(r.ads, false); assert.equal(r.ad, null);
    assert.equal((await t.res1('POST', `${t.S}/api/ads/${a}/click`)).status, 404);
    assert.equal((await t.owner('POST', '/api/nerdiq/tenants/maple-court/ads', AD)).status, 409, 'no new ads off Basic');
  }
  // Customer #1 (premium) never serves an ad.
  const root = client(t.base);
  assert.equal((await root('POST', '/api/login', { email: 'admin@society.test', password: 'Admin@1234' })).status, 200);
  assert.equal((await root('GET', '/api/me')).body.ads, false);
});

test('validation: lengths, placement, dates, links, library paths; uploads checked by magic bytes and size', async () => {
  const t = await society();
  const post = b => t.owner('POST', '/api/nerdiq/tenants/maple-court/ads', { ...AD, ...b });
  for (const [b, msg] of [
    [{ sponsor: '' }, /Sponsor/], [{ headline: 'x'.repeat(61) }, /Headline/], [{ body: 'x'.repeat(141) }, /Text/], [{ body: '' }, /Text/],
    [{ placement: 'gate' }, /Placement/], [{ placement: 'emergency' }, /Placement/], [{ starts_on: '2026-02-30' }, /Dates/],
    [{ starts_on: '2026-12-10', ends_on: '2026-12-01' }, /end date/], [{ link: 'javascript:alert(1)' }, /Link/], [{ link: 'http://example.com' }, /Link/],
    [{ link: 'https://user:pw@example.com' }, /Link/], [{ link: 'business:999' }, /not live/], [{ image: '/img/../app.js' }, /Image/],
    [{ image: '/img/shop/missing.jpg' }, /Image/], [{ image: 'https://cdn.example.com/a.jpg' }, /Image/],
  ]) {
    const r = await post(b);
    assert.equal(r.status, 400, JSON.stringify(b)); assert.match(r.body.error, msg);
  }
  assert.equal((await post({ headline: 'x'.repeat(60), body: 'y'.repeat(140) })).status, 201);
  const ext = await post({ link: 'https://maple-tailors.example.in/offer?a=1' });
  assert.deepEqual(ext.body.link, { kind: 'url', url: 'https://maple-tailors.example.in/offer?a=1', host: 'maple-tailors.example.in' });
  // A link to a live business listing in this society.
  const biz = (await t.res1('POST', t.S + '/api/business', { name: 'Maple Tiffins', category: 'food', description: 'Lunch boxes', phone: '9800000000', hours: 'Noon' })).body.id;
  assert.equal((await post({ link: 'business:' + biz })).status, 400, 'pending listing');
  assert.equal((await t.sys('POST', `${t.S}/api/business/${biz}/decide`, { decision: 'approve' })).status, 200);
  const bl = await post({ link: 'business:' + biz, placement: 'shop' });
  assert.deepEqual(bl.body.link, { kind: 'business', id: biz, label: 'Maple Tiffins' });

  const id = ext.body.id, url = `/api/nerdiq/tenants/maple-court/ads/${id}/image`;
  assert.equal((await upload(t.owner, url, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'.padEnd(64)), 'x.png')).status, 400);
  assert.equal((await upload(t.owner, url, Buffer.from('GIF89a' + 'x'.repeat(40)), 'x.gif', 'image/gif')).status, 400);
  const big = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]);
  const tooBig = await upload(t.owner, url, big);
  assert.equal(tooBig.status, 400); assert.match(tooBig.body.error, /2 MB/);
  const ok = await upload(t.owner, url, PNG);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.image_url, `/s/maple-court/api/ads/${id}/image`);
  assert.ok(ok.body.uploaded_image);
  // Residents fetch it from the society (same origin, signed in); the console can preview it.
  const img = await t.res1('GET', ok.body.image_url);
  assert.equal(img.status, 200); assert.ok(Buffer.compare(img.body, PNG) === 0);
  assert.equal((await t.owner('GET', url)).status, 200);
  assert.equal((await t.guard('GET', ok.body.image_url)).status, 403);
  assert.equal((await client(t.base)('GET', ok.body.image_url)).status, 401);
  // Replacing the image with a library one removes the uploaded file.
  const files = () => fs.readdirSync(path.join(t.dir, 'tenants', 'maple-court-uploads')).filter(f => f.startsWith('ad-'));
  assert.equal(files().length, 1);
  await t.owner('PUT', `/api/nerdiq/tenants/maple-court/ads/${id}`, { ...AD, image: '/img/shop/tea.jpg' });
  assert.equal(files().length, 0);
});

test('counting is aggregate per ad per day: no user id, no audit row per view', async () => {
  const t = await society();
  const id = (await t.owner('POST', '/api/nerdiq/tenants/maple-court/ads', AD)).body.id;
  const cols = t.db.prepare('PRAGMA table_info(ad_stats)').all().map(c => c.name);
  assert.deepEqual(cols, ['ad_id', 'day', 'impressions', 'clicks']);
  const auditBefore = t.db.prepare('SELECT COUNT(*) AS n FROM audit').get().n;
  await t.res1('GET', t.S + '/api/ads?placement=home');
  await t.res2('GET', t.S + '/api/ads?placement=home');
  assert.equal((await t.res2('POST', `${t.S}/api/ads/${id}/click`)).status, 200);
  assert.equal((await t.guard('POST', `${t.S}/api/ads/${id}/click`)).status, 403);
  const rows = t.db.prepare('SELECT * FROM ad_stats').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].impressions, 2); assert.equal(rows[0].clicks, 1);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM audit').get().n, auditBefore, 'views and clicks are not written per person');
  const rep = (await t.owner('GET', '/api/nerdiq/tenants/maple-court/ads')).body;
  assert.deepEqual(Object.keys(rep.report[0]).sort(), ['ad_id', 'clicks', 'day', 'headline', 'impressions', 'sponsor']);
  assert.deepEqual(rep.list[0].totals, { impressions: 2, clicks: 1 });
  assert.equal((await t.sys('GET', t.S + '/api/admin/ads')).body.list[0].totals.clicks, 1);
});
