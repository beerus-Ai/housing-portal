// Demo data (demo.js, docs/demo-data.md): every module gets synthetic data through the normal routes, a second run
// adds nothing, and no outbound channel (committee email, Telegram, WhatsApp, verification email) is called.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-demo-'));
const PW = 'Demo-Test-2026';
// Every outbound channel is configured, so a call that is not silenced would reach the stubbed fetch below.
Object.assign(process.env, {
  SEED_PASSWORD: PW, SEED_TELEGRAM_PHONE: '+91 90000 00009', SEED_TELEGRAM_ID: '7654321',
  ADMIN_EMAIL_WEBHOOK_URL: 'https://n8n.example.test/webhook/admin', VERIFY_EMAIL_WEBHOOK_URL: 'https://n8n.example.test/webhook/verify',
  TELEGRAM_BOT_TOKEN: '123:demo-token', WHATSAPP_TOKEN: 'demo-wa-token', WHATSAPP_PHONE_ID: '1000000001',
});
const outbound = [];
const realFetch = global.fetch;
global.fetch = (url, o) => {
  const u = String(url);
  if (/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(u)) return realFetch(url, o);
  outbound.push(u);
  return Promise.resolve(new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }));
};

const { createApp } = require('../app');
const demo = require('../demo');
let app, server, base;
const opened = [];

test.before(async () => {
  app = createApp({ dbFile: path.join(dir, 'd.db'), uploadDir: path.join(dir, 'up'), noTimers: true, demo: true });
  opened.push(app);
  await new Promise(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
  server.close(); global.fetch = realFetch;
  for (const a of opened) a.locals.db.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold the file */ }
});

const as = async email => {
  let cookie = '';
  const call = async (method, url, body) => {
    const r = await realFetch(base + url, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const login = await call('POST', '/api/login', { email, password: PW });
  assert.equal(login.status, 200, `${email} signs in with SEED_PASSWORD`);
  return async url => { const r = await call('GET', url); assert.equal(r.status, 200, `${email} GET ${url}`); return r.body; };
};
const TABLES = ['users', 'notices', 'requests', 'comments', 'job_updates', 'emergencies', 'shop_orders', 'laundry_orders', 'wallet_tx', 'parcels', 'events', 'event_rsvps',
  'amenities', 'amenity_bookings', 'dues', 'due_payments', 'inventory_items', 'inventory_moves', 'waste_schedule', 'waste_logs', 'vehicles', 'parking_slots', 'workers',
  'gate_passes', 'gate_cards', 'gate_presence', 'business_listings', 'business_reviews', 'daycare_providers', 'daycare_enrolments', 'carpool_rides', 'carpool_requests',
  'chat_messages', 'contacts', 'leases', 'staff_shifts', 'rent_payees', 'rent_bills'];
const counts = () => Object.fromEntries(TABLES.map(t => [t, app.locals.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]));

test('demo data is off by default and on with SEED_PASSWORD or DEMO_DATA', () => {
  assert.equal(demo.enabled({}), false);
  assert.equal(demo.enabled({ SEED_PASSWORD: 'test123' }), true);
  assert.equal(demo.enabled({ SEED_PASSWORD: 'test123', DEMO_DATA: '0' }), false);
  assert.equal(demo.enabled({ DEMO_DATA: '1' }), true);
  const off = createApp({ dbFile: path.join(dir, 'off.db'), uploadDir: path.join(dir, 'up'), noTimers: true });
  opened.push(off);
  assert.equal(off.locals.demo, false, 'tests opt in with opts.demo');
});

test('seeds every module through the routes, silently, and only once', { timeout: 600e3 }, async () => {
  const first = await demo.run(app, server.address().port, { log: () => {} });
  assert.equal(first.failed, 0, 'every demo item was created');
  assert.ok(first.created > 150);
  assert.deepEqual(outbound, [], 'no email, Telegram or WhatsApp call went out');

  // Committee view
  const head = await as('head1@sahyadri.test');
  const reqs = await head('/api/requests');
  for (const s of ['open', 'assigned', 'in_progress', 'closed']) assert.ok(reqs.some(r => r.status === s), `a request is ${s}`);
  assert.ok(reqs.some(r => r.status === 'closed' && r.rating), 'a closed request is rated');
  assert.ok(reqs.some(r => r.has_photo), 'requests carry the drawn photos');
  assert.ok(reqs.some(r => r.assignee_name) && reqs.some(r => r.vendor_name), 'assigned to staff and to vendors');
  assert.ok((await head('/api/emergencies')).some(e => e.status === 'resolved'));
  assert.equal((await head('/api/notices')).length, 5);
  assert.ok((await head('/api/admin/users?status=pending')).length >= 1, 'a registration waits for approval');
  const dues = await head('/api/dues');
  assert.ok(dues.dues.some(d => d.status === 'paid') && dues.dues.some(d => d.status !== 'paid'));
  assert.ok((await head('/api/inventory')).some(i => i.low), 'one item is below its reorder level');
  assert.ok((await head('/api/waste/schedule')).length >= 7);
  assert.ok((await head('/api/waste/logs')).logs.length > 0);
  assert.equal((await head('/api/amenities')).length, 5);
  assert.ok((await head('/api/bookings')).length >= 3);
  assert.ok((await head('/api/vehicles')).length > 0 && (await head('/api/parking')).slots.some(s => s.flat));
  assert.ok((await head('/api/admin/workers')).length > 0);
  assert.ok((await head('/api/gate/passes')).length > 0);
  assert.ok((await head('/api/business')).filter(b => b.status === 'approved').length >= 4);
  assert.ok((await head('/api/daycare/enrolments')).length >= 2);
  assert.ok((await head('/api/carpool')).length >= 2);
  assert.ok((await head('/api/chat')).conversations.length >= 2);
  assert.ok((await head('/api/admin/leases')).some(l => l.end_date));
  assert.ok((await head('/api/admin/wallets')).some(w => w.balance > 0));
  const events = await head('/api/events?past=1');
  assert.ok(events.some(e => e.starts_at < new Date().toISOString().slice(0, 10)) && events.some(e => e.going > 0));
  assert.ok((await head('/api/shop/orders')).length >= 6 && (await head('/api/laundry/orders')).length >= 6);

  // Residents, service providers and staff see their side
  const owner = await as('owner1@sahyadri.test');
  assert.ok((await owner('/api/parcels')).length > 0);
  assert.ok((await owner('/api/contacts')).length > 0);
  assert.ok((await owner('/api/wallet')).balance > 0 || (await owner('/api/wallet')).tx.length > 0);
  // rent over UPI (rent.js): a payee with a fake UPI ID, last month paid and confirmed with a receipt, this month due
  const rent = await (await as('rahul.rentkar@example.test'))('/api/rent');
  assert.match(rent.payee.vpa, /@demoupi$/);
  const thisMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).slice(0, 7);
  assert.ok(rent.bills.some(b => b.status === 'paid' && b.utr && b.receipt_url && b.period < thisMonth), 'last month paid and confirmed');
  assert.ok(rent.bills.some(b => b.status === 'due' && b.period === thisMonth), 'this month due');
  assert.ok((await (await as('siddharth.fictional@example.test'))('/api/rent')).tenants.length === 1);
  const ananya = await as('ananya.sample@example.test'); // a demo household signs in with SEED_PASSWORD too
  assert.ok((await ananya('/api/business')).some(b => b.mine));
  const shop = await as('shop1@sahyadri.test');
  assert.deepEqual([...new Set((await shop('/api/shop/orders')).map(o => o.status))].sort(), ['cancelled', 'collected', 'delivered', 'placed', 'ready']);
  assert.ok((await shop('/api/shop/orders')).some(o => o.payment === 'wallet') && (await shop('/api/shop/orders')).some(o => o.payment === 'upi'));
  const laundry = await as('laundry1@sahyadri.test');
  assert.deepEqual([...new Set((await laundry('/api/laundry/orders')).map(o => o.status))].sort(), ['cancelled', 'delivered', 'picked_up', 'ready', 'requested', 'washing']);
  const guard = await as('guard1@sahyadri.test');
  assert.ok((await guard('/api/gate/log')).length > 0 && (await guard('/api/gate/cards')).length > 0);
  const parcels = await guard('/api/parcels');
  assert.ok(parcels.some(p => p.status === 'waiting') && parcels.some(p => p.status === 'collected'));
  const staff = await as('staff1@sahyadri.test');
  assert.ok((await staff('/api/staff/jobs')).open.length > 0, 'the maintenance staff has a job');
  assert.ok((await staff('/api/staff/shift')).recent.length > 0);

  // Again: nothing is duplicated, even when the finished-run marker is gone (natural keys), and still nothing goes out.
  const before = counts();
  app.locals.db.prepare('DELETE FROM settings WHERE key=?').run(demo.MARKER);
  const again = await demo.run(app, server.address().port, { log: () => {} });
  assert.equal(again.failed, 0);
  assert.deepEqual(counts(), before, 'a second full run adds nothing');
  const third = await demo.run(app, server.address().port, { log: () => {} });
  assert.equal(third.refresh_only, true);
  assert.deepEqual(counts(), before, 'the marked run only tops up time-relative items, and none are stale');
  assert.deepEqual(outbound, []);
  // The audit trail records the demo's work like anyone else's.
  assert.ok(app.locals.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action='demo_seeded'").get().n >= 1);
});
