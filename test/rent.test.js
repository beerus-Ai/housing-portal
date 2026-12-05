// Rent over UPI (docs/rent-api.md): owner payee, lazy monthly bills (IST), tenant submits UTR + receipt, owner confirms.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { createApp } = require('../app');
const U = require('../lib/upi-qr');

const ADMIN = { email: 'admin@society.test', password: 'Admin@1234' };
const PW = 'Passw0rd!';
const PNG = U.greyPng(40, 40, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? 0 : 255); // a small picture, no QR in it

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-rent-'));
  const clock = { now: new Date('2026-11-25T06:30:00Z') }; // 12:00 IST, Wednesday 25 Nov 2026
  const app = createApp({ dbFile: path.join(dir, 'r.db'), uploadDir: path.join(dir, 'up'), noTimers: true, clock: () => clock.now });
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const base = `http://localhost:${server.address().port}`;
  const client = () => {
    let cookie = '';
    const call = async (method, url, body) => {
      const headers = { cookie };
      const form = body instanceof FormData;
      if (body && !form) headers['content-type'] = 'application/json';
      const res = await fetch(base + url, { method, headers, body: body ? (form ? body : JSON.stringify(body)) : undefined });
      const sc = res.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      const buf = Buffer.from(await res.arrayBuffer());
      let json = null; try { json = JSON.parse(buf.toString()); } catch { /* image */ }
      return { status: res.status, body: json, type: res.headers.get('content-type') || '', bytes: buf.length };
    };
    return call;
  };
  const admin = client();
  assert.equal((await admin('POST', '/api/login', ADMIN)).status, 200);
  const ids = {};
  const resident = async (email, flat, type) => {
    const c = client();
    assert.equal((await client()('POST', '/api/register', { name: email.split('@')[0], email, flat, resident_type: type, password: PW, consent: true })).status, 201);
    const p = (await admin('GET', '/api/admin/users?status=pending')).body.find(u => u.email === email);
    assert.equal((await admin('POST', `/api/admin/users/${p.id}/approve`)).status, 200);
    assert.equal((await c('POST', '/api/login', { email, password: PW })).status, 200);
    ids[email] = p.id;
    return c;
  };
  const account = async (kind, email) => {
    const r = await admin('POST', '/api/admin/accounts', { name: kind + ' one', email, password: PW, kind });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const c = client(); assert.equal((await c('POST', '/api/login', { email, password: PW })).status, 200); return c;
  };
  const c = {
    admin,
    owner: await resident('owner@x.test', 'A-101', 'owner'),
    family: await resident('family@x.test', 'A-101', 'family'),
    tenant: await resident('tenant@x.test', 'A-101', 'tenant'),
    owner2: await resident('owner2@x.test', 'B-202', 'owner'),
    tenant2: await resident('tenant2@x.test', 'B-202', 'tenant'),
    member: await account('member', 'member@x.test'),
    head: await account('head', 'head@x.test'),
    guard: await account('guard', 'guard@x.test'),
  };
  const db = app.locals.db;
  const audit = (entity, action) => db.prepare('SELECT * FROM audit WHERE entity=? AND action=? ORDER BY id').all(entity, action);
  const notes = email => db.prepare('SELECT message FROM notifications WHERE user_id=? ORDER BY id').all(ids[email]).map(n => n.message);
  const close = () => { server.close(); try { db.close(); } catch { /* closed */ } fs.rmSync(dir, { recursive: true, force: true }); };
  return { c, ids, clock, audit, notes, db, close };
}
const form = (fields, files = []) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  for (const [k, buf, name, type] of files) fd.append(k, new Blob([buf], { type: type || 'image/png' }), name || 'x.png');
  return fd;
};
// lease by the committee, rent by the owner
const setUp = async (t, terms = { rent_amount: 20000, rent_due_day: 5, rent_start: '2026-10' }) => {
  const tid = t.ids['tenant@x.test'];
  assert.equal((await t.c.admin('PUT', `/api/admin/users/${tid}/lease`, { start_date: '2026-09-01', end_date: '2027-08-31', owner_name: 'Owner' })).status, 200);
  const r = await t.c.owner('PUT', `/api/rent/terms/${tid}`, terms);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return tid;
};

test('lib: UPI ID rules, link builder, QR decode of a generated PNG', () => {
  assert.equal(U.vpaProblem('owner.demo@okaxis'), null);
  assert.equal(U.vpaProblem('9876543210@ybl'), null, 'mobile-number UPI IDs are fine');
  for (const bad of ['', 'nodomain', 'a@b', '@okaxis', 'x y@okaxis', 'a'.repeat(46) + '@okaxis', 'name@1bank'])
    assert.ok(U.vpaProblem(bad), bad);
  assert.match(U.vpaProblem('123456789012@hdfc'), /bank account/);
  assert.match(U.vpaProblem('1234567890@HDFC0000001.ifsc.npci'), /bank account/);
  assert.equal(U.maskVpa('owner.demo@okaxis'), 'ow********@okaxis');
  const link = U.upiLink({ vpa: 'Owner.Demo@okaxis', name: 'A & B', amount: 18500, note: 'Rent A-101 Nov 2026' });
  assert.equal(link, 'upi://pay?pa=owner.demo@okaxis&pn=A%20%26%20B&am=18500.00&cu=INR&tn=Rent%20A-101%20Nov%202026');
  assert.deepEqual(U.parseUpi(link), { pa: 'owner.demo@okaxis', pn: 'A & B', am: '18500.00', cu: 'INR', tn: 'Rent A-101 Nov 2026' });
  assert.equal(U.parseUpi('https://example.test/pay?pa=x@y'), null);
  assert.equal(U.readQr(U.qrPng(link)), link);
  assert.equal(U.readQr(PNG), null);
  assert.equal(U.readQr(Buffer.from('not an image at all')), null);
});

test('payee: only the flat owner sets it; UPI ID checked; QR image read; committee sees it masked; audited', async () => {
  const t = await boot();
  try {
    const { c } = t;
    for (const who of ['tenant', 'family', 'admin', 'member', 'head', 'guard'])
      assert.equal((await c[who]('PUT', '/api/rent/payee', { vpa: 'x.y@okaxis', payee_name: 'X Y' })).status, 403, who);
    assert.equal((await c.owner('PUT', '/api/rent/payee', { vpa: 'not-a-upi-id', payee_name: 'Owner' })).status, 400);
    assert.equal((await c.owner('PUT', '/api/rent/payee', { vpa: '123456789012@sbin.ifsc.npci', payee_name: 'Owner' })).status, 400);
    assert.equal((await c.owner('PUT', '/api/rent/payee', { payee_name: 'Owner' })).status, 400, 'a UPI ID is required');
    // QR image only: the UPI ID and the name come from the QR
    const qr = U.qrPng('upi://pay?pa=owner.sample@okicici&pn=Owner%20Sample&cu=INR');
    let r = await c.owner('PUT', '/api/rent/payee', form({}, [['qr', qr, 'qr.png']]));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.qr_read, true); assert.equal(r.body.from_qr, true);
    assert.equal(r.body.payee.vpa, 'owner.sample@okicici'); assert.equal(r.body.payee.payee_name, 'Owner Sample'); assert.equal(r.body.payee.has_qr, true);
    // typed UPI ID that disagrees with the QR: refused
    r = await c.owner('PUT', '/api/rent/payee', form({ vpa: 'someone.else@okaxis' }, [['qr', qr, 'qr.png']]));
    assert.equal(r.status, 400); assert.match(r.body.error, /QR code pays owner\.sample@okicici/);
    // a picture without a QR: kept, but the UPI ID must be typed
    r = await c.owner('PUT', '/api/rent/payee', form({}, [['qr', PNG, 'qr.png']]));
    assert.equal(r.status, 400); assert.match(r.body.error, /could not read/);
    r = await c.owner('PUT', '/api/rent/payee', form({ vpa: 'Owner.Sample@okicici', payee_name: 'Owner Sample' }, [['qr', PNG, 'qr.png']]));
    assert.equal(r.status, 200); assert.equal(r.body.qr_read, false); assert.equal(r.body.payee.vpa, 'owner.sample@okicici');
    // not an image (declared PNG, wrong bytes), too large
    assert.equal((await c.owner('PUT', '/api/rent/payee', form({ vpa: 'a.b@okaxis' }, [['qr', Buffer.from('<svg></svg>'), 'qr.png']]))).status, 400);
    assert.equal((await c.owner('PUT', '/api/rent/payee', form({ vpa: 'a.b@okaxis' }, [['qr', Buffer.concat([PNG, Buffer.alloc(2.1 * 1048576)]), 'qr.png']]))).status, 400);
    // the QR image: owner and tenant of the flat; nobody else
    assert.equal((await c.owner('GET', '/api/rent/payee/qr')).status, 200);
    assert.equal((await c.tenant('GET', '/api/rent/payee/qr')).status, 200);
    for (const who of ['family', 'owner2', 'tenant2', 'admin']) assert.notEqual((await c[who]('GET', '/api/rent/payee/qr')).status, 200, who);
    // committee overview: masked, read-only
    await setUp(t);
    const ov = await c.member('GET', '/api/admin/rent');
    assert.equal(ov.status, 200);
    const row = ov.body.rows.find(x => x.flat === 'A-101');
    assert.equal(row.payee.vpa, 'ow**********@okicici'); assert.equal(row.payee.qr_url, null);
    assert.ok(t.audit('rent_payee', 'payee_set').length === 1 && t.audit('rent_payee', 'payee_updated').length >= 1);
    assert.match(t.audit('rent_payee', 'payee_set')[0].detail, /owner\.sample@okicici/, 'the audit keeps the UPI ID');
    assert.ok(t.notes('tenant@x.test').every(m => !/okicici/.test(m)), 'notifications never carry the UPI ID');
  } finally { t.close(); }
});

test('bills: created lazily per tenant and IST month, idempotent; month boundary; terms by owner or committee only', async () => {
  const t = await boot();
  try {
    const { c, ids } = t;
    const tid = ids['tenant@x.test'];
    assert.equal((await c.owner('PUT', `/api/rent/terms/${tid}`, { rent_amount: 20000, rent_due_day: 5 })).status, 409, 'no lease yet');
    assert.equal((await c.owner2('PUT', `/api/rent/terms/${tid}`, { rent_amount: 20000, rent_due_day: 5 })).status, 403, 'another flat');
    assert.equal((await c.tenant('PUT', `/api/rent/terms/${tid}`, { rent_amount: 1, rent_due_day: 5 })).status, 403, 'the tenant cannot set rent');
    assert.equal((await c.family('PUT', `/api/rent/terms/${tid}`, { rent_amount: 1, rent_due_day: 5 })).status, 403);
    await c.admin('PUT', `/api/admin/users/${tid}/lease`, { start_date: '2026-09-01', end_date: '2027-08-31' });
    assert.equal((await c.owner('PUT', `/api/rent/terms/${tid}`, { rent_amount: 0, rent_due_day: 5 })).status, 400);
    assert.equal((await c.owner('PUT', `/api/rent/terms/${tid}`, { rent_amount: 100, rent_due_day: 31 })).status, 400);
    assert.equal((await c.owner('PUT', `/api/rent/terms/${tid}`, { rent_amount: 100, rent_due_day: 5, rent_start: '2026-06' })).status, 400, 'before the lease');
    assert.equal((await c.member('PUT', `/api/rent/terms/${tid}`, { rent_amount: 19000, rent_due_day: 5, rent_start: '2026-10' })).status, 200, 'the committee may set it');
    assert.equal((await c.owner('PUT', `/api/rent/terms/${tid}`, { rent_amount: 20000, rent_due_day: 5, rent_start: '2026-10' })).status, 200);
    assert.equal(t.audit('lease', 'rent_terms_set').length, 2);

    let r = await c.tenant('GET', '/api/rent');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.bills.map(b => b.period), ['2026-11', '2026-10']);
    assert.equal(r.body.current.period, '2026-10', 'the oldest unpaid month comes first');
    assert.equal(r.body.current.overdue, true);
    assert.equal(r.body.current.due_date, '2026-10-05');
    assert.equal(r.body.current.upi_link, null, 'no payee yet: nothing to pay to');
    await c.owner('GET', '/api/rent'); await c.tenant('GET', '/api/rent'); await c.member('GET', '/api/admin/rent');
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM rent_bills').get().n, 2, 'idempotent');
    assert.equal(t.audit('rent_bill', 'created').length, 2);
    // 30 Nov 23:30 IST is still November; 1 Dec 00:30 IST is December (both 30 Nov in UTC)
    t.clock.now = new Date('2026-11-30T18:00:00Z');
    assert.equal((await c.tenant('GET', '/api/rent')).body.bills.length, 2);
    t.clock.now = new Date('2026-11-30T19:00:00Z');
    r = await c.tenant('GET', '/api/rent');
    assert.deepEqual(r.body.bills.map(b => b.period), ['2026-12', '2026-11', '2026-10']);
    assert.equal(r.body.bills[0].overdue, false); assert.equal(r.body.bills[0].month, 'Dec 2026');
    // new terms move the bills that are still due from this month on, not older ones
    await c.owner('PUT', `/api/rent/terms/${tid}`, { rent_amount: 21000, rent_due_day: 10 });
    r = await c.tenant('GET', '/api/rent');
    assert.deepEqual(r.body.bills.map(b => [b.period, b.amount, b.due_date]), [['2026-12', 21000, '2026-12-10'], ['2026-11', 20000, '2026-11-05'], ['2026-10', 20000, '2026-10-05']]);
    // family, other roles: no rent page
    assert.equal((await c.family('GET', '/api/rent')).status, 403);
    for (const who of ['admin', 'guard']) assert.equal((await c[who]('GET', '/api/rent')).status, 403, who);
    // another flat's tenant sees only their own (none)
    assert.deepEqual((await c.tenant2('GET', '/api/rent')).body.bills, []);
  } finally { t.close(); }
});

test('pay: tenant submits UTR + receipt; duplicate UTR refused; owner rejects then confirms; who can see and act', async () => {
  const t = await boot();
  try {
    const { c, ids } = t;
    await setUp(t);
    assert.equal((await c.owner('PUT', '/api/rent/payee', { vpa: 'owner.sample@okicici', payee_name: 'Owner Sample' })).status, 200);
    let page = (await c.tenant('GET', '/api/rent')).body;
    const oct = page.bills.find(b => b.period === '2026-10'), nov = page.bills.find(b => b.period === '2026-11');
    assert.equal(page.current.upi_link, 'upi://pay?pa=owner.sample@okicici&pn=Owner%20Sample&am=20000.00&cu=INR&tn=Rent%20A-101%20Oct%202026');
    assert.equal(page.payee.vpa, 'owner.sample@okicici', 'the tenant needs the full UPI ID to pay');
    const sub = (who, id, fields, files = [['receipt', PNG, 'r.png']]) => c[who]('POST', `/api/rent/bills/${id}/submit`, form(fields, files));
    const ok = { utr: '6123 4567 8901', paid_on: '2026-11-25' };
    // validation
    assert.equal((await sub('tenant', oct.id, ok, [])).status, 400, 'receipt required');
    assert.equal((await sub('tenant', oct.id, { ...ok, utr: '12-3' })).status, 400);
    assert.equal((await sub('tenant', oct.id, { ...ok, utr: 'X'.repeat(36) })).status, 400);
    assert.equal((await sub('tenant', oct.id, { ...ok, paid_on: '2026-11-26' })).status, 400, 'future date');
    assert.equal((await sub('tenant', oct.id, ok, [['receipt', Buffer.from('GIF89a........'), 'r.png']])).status, 400, 'not an image');
    // others cannot submit
    assert.equal((await sub('family', oct.id, ok)).status, 403);
    assert.equal((await sub('owner', oct.id, ok)).status, 403);
    assert.equal((await sub('tenant2', oct.id, ok)).status, 404);
    assert.equal((await sub('member', oct.id, ok)).status, 403);
    // submit
    let r = await sub('tenant', oct.id, { ...ok, app_status: 'SUCCESS' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.status, 'submitted'); assert.equal(r.body.utr, '612345678901'); assert.equal(r.body.app_status, 'success'); assert.equal(r.body.app_status_verified, false);
    assert.ok(t.notes('owner@x.test').some(m => /says rent for Oct 2026/.test(m)), 'owner told');
    assert.equal((await sub('tenant', oct.id, { ...ok, utr: '612345678902' })).status, 409, 'already sent');
    assert.equal((await sub('tenant', nov.id, ok)).status, 409, 'same UTR on another bill');
    // receipt image: tenant, owner, head/sysadmin; not family, not member, not another flat
    const url = `/api/rent/bills/${oct.id}/receipt`;
    for (const who of ['tenant', 'owner', 'head', 'admin']) { const x = await c[who]('GET', url); assert.equal(x.status, 200, who); assert.match(x.type, /image\/png/); }
    for (const who of ['family', 'member', 'owner2', 'tenant2']) assert.equal((await c[who]('GET', url)).status, 404, who);
    // owner side
    const own = (await c.owner('GET', '/api/rent')).body;
    assert.equal(own.to_confirm.length, 1); assert.ok(own.to_confirm[0].receipt_url.endsWith(url));
    assert.equal(own.tenants[0].name, 'tenant');
    for (const who of ['family', 'tenant', 'member', 'head', 'admin']) assert.equal((await c[who]('POST', `/api/rent/bills/${oct.id}/confirm`)).status, 403, who);
    assert.equal((await c.owner2('POST', `/api/rent/bills/${oct.id}/confirm`)).status, 404, 'owner of another flat');
    assert.equal((await c.owner('POST', `/api/rent/bills/${oct.id}/reject`, { reason: 'x' })).status, 400, 'reason needed');
    r = await c.owner('POST', `/api/rent/bills/${oct.id}/reject`, { reason: 'No credit with this UTR in my bank' });
    assert.equal(r.status, 200); assert.equal(r.body.status, 'due'); assert.equal(r.body.utr, null); assert.equal(r.body.reject_reason, 'No credit with this UTR in my bank');
    assert.ok(t.notes('tenant@x.test').some(m => /could not confirm rent for Oct 2026/.test(m)));
    assert.equal((await c.tenant('GET', url)).status, 404, 'the rejected receipt is gone');
    assert.equal((await c.owner('POST', `/api/rent/bills/${oct.id}/confirm`)).status, 409, 'nothing to confirm');
    // send again (the UTR is free again) and confirm
    assert.equal((await sub('tenant', oct.id, { utr: '612345678901', paid_on: '2026-11-24' })).status, 200);
    r = await c.owner('POST', `/api/rent/bills/${oct.id}/confirm`);
    assert.equal(r.status, 200); assert.equal(r.body.status, 'paid'); assert.equal(r.body.confirmed_by_name, 'owner'); assert.ok(r.body.confirmed_at);
    assert.equal((await c.owner('POST', `/api/rent/bills/${oct.id}/confirm`)).status, 409);
    assert.equal((await sub('tenant', oct.id, { utr: '712345678901', paid_on: '2026-11-24' })).status, 409, 'already paid');
    page = (await c.tenant('GET', '/api/rent')).body;
    const paid = page.bills.find(b => b.id === oct.id);
    assert.deepEqual([paid.status, paid.utr, paid.paid_on, paid.confirmed_by_name, paid.upi_link], ['paid', '612345678901', '2026-11-24', 'owner', null]);
    assert.equal(page.current.period, '2026-11', 'next month to pay');
    // committee: read-only, receipts for the head and sysadmin only
    const m = (await c.member('GET', '/api/admin/rent')).body.rows.find(x => x.tenant_id === ids['tenant@x.test']);
    assert.equal(m.receipts, undefined); assert.equal(m.last_paid, '2026-10'); assert.equal(m.unpaid, 1);
    const h = (await c.head('GET', '/api/admin/rent')).body.rows.find(x => x.tenant_id === ids['tenant@x.test']);
    assert.equal(h.receipts.length, 1);
    for (const who of ['owner', 'tenant', 'family', 'guard']) assert.equal((await c[who]('GET', '/api/admin/rent')).status, 403, who);
    // audit trail
    for (const a of ['submitted', 'rejected', 'confirmed']) assert.ok(t.audit('rent_bill', a).length >= 1, a);
    assert.match(t.audit('rent_bill', 'submitted')[0].detail, /UTR 612345678901 .*unverified/);
  } finally { t.close(); }
});

test('no owner on the flat: the committee is told when a tenant sends rent', async () => {
  const t = await boot();
  try {
    const { c, ids, db } = t;
    await setUp(t);
    db.prepare("UPDATE users SET status='removed' WHERE id=?").run(ids['owner@x.test']);
    const page = (await c.tenant('GET', '/api/rent')).body;
    const r = await c.tenant('POST', `/api/rent/bills/${page.current.id}/submit`, form({ utr: '512345678901', paid_on: '2026-11-20' }, [['receipt', PNG, 'r.png']]));
    assert.equal(r.status, 200);
    const admins = db.prepare("SELECT id FROM users WHERE role='admin'").all().map(x => x.id);
    const told = db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE message LIKE '%says rent for%' AND user_id IN (${admins.join(',')})`).get().n;
    assert.equal(told, admins.length);
  } finally { t.close(); }
});
