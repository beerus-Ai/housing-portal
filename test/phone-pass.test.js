// Phone as a card (docs/nfc-api.md "Phone as a card"): POST /api/me/phone-pass issues a short-lived, single-use token that
// the resident's Android phone emulates as an NDEF tag; every reader route accepts {pass} and runs the plastic-card logic.
// Synthetic data only. The clock is injected so expiry can be tested without waiting.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { createApp } = require('../app');
const { DatabaseSync } = require('node:sqlite');

const ADMIN = { email: 'admin@society.test', password: 'Admin@1234' };
const PW = 'Passw0rd!';
const AGAIN = 'open the Phone card screen and tap again';

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-pass-'));
  let now = new Date('2026-12-05T05:30:00Z').getTime(); // 11:00 IST
  const dbFile = path.join(dir, 'p.db');
  const app = createApp({ dbFile, uploadDir: path.join(dir, 'up'), noTimers: true, clock: () => new Date(now) });
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const base = `http://localhost:${server.address().port}`;
  const client = () => { let cookie = ''; return async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }; };
  const admin = client(); assert.equal((await admin('POST', '/api/login', ADMIN)).status, 200);
  const login = async email => { const c = client(); assert.equal((await c('POST', '/api/login', { email, password: PW })).status, 200, email); return c; };
  const account = async (kind, email) => { const r = await admin('POST', '/api/admin/accounts', { name: kind + ' one', email, password: PW, kind }); assert.equal(r.status, 201, kind); return { c: await login(email), id: r.body.id }; };
  const resident = async (name, email, flat, type = 'owner') => {
    assert.equal((await client()('POST', '/api/register', { name, email, flat, resident_type: type, password: PW, consent: true })).status, 201);
    const p = (await admin('GET', '/api/admin/users?status=pending')).body.find(u => u.email === email);
    assert.equal((await admin('POST', `/api/admin/users/${p.id}/approve`)).status, 200);
    return { c: await login(email), id: p.id };
  };
  const db = () => new DatabaseSync(dbFile);
  const audit = (action, entity = 'phone_pass') => { const d = db(); try { return d.prepare('SELECT * FROM audit WHERE entity=? AND action=? ORDER BY id').all(entity, action); } finally { d.close(); } };
  return { admin, account, resident, login, db, audit, advance: ms => { now += ms; }, close: () => server.close() };
}

const issue = async who => { const r = await who.c('POST', '/api/me/phone-pass'); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.token; };

test('phone pass: issue rules, only a hash is stored, issuing audited once a day, rate limited', async () => {
  const t = await boot();
  try {
    const asha = await t.resident('Asha', 'a@x.test', 'A-1');
    const guard = await t.account('guard', 'g@x.test');
    let r = await asha.c('POST', '/api/me/phone-pass');
    assert.equal(r.status, 409, 'no card, no phone pass'); assert.match(r.body.error, /no active community card/);
    assert.equal((await guard.c('POST', '/api/me/phone-pass')).status, 409, 'a guard reaches the route (allow-list) but has no card');
    assert.equal((await t.admin('POST', `/api/admin/users/${asha.id}/card`, { serial: 'AA01' })).status, 201);
    r = await asha.c('POST', '/api/me/phone-pass');
    assert.equal(r.status, 201);
    assert.match(r.body.token, /^P[A-Z2-7]{32}$/);
    assert.equal(r.body.ttl_seconds, 60);
    assert.equal(r.body.expires_at, '2026-12-05T05:31:00.000Z');
    const d = t.db();
    try {
      const rows = d.prepare('SELECT * FROM phone_passes').all();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].token_hash, crypto.createHash('sha256').update(r.body.token).digest('hex'));
      assert.ok(!JSON.stringify(rows).includes(r.body.token), 'the token itself is never stored');
    } finally { d.close(); }
    // more passes the same day are not audited; the next day is
    await issue(asha);
    assert.equal(t.audit('issued').length, 1);
    // rate limit: 10 per minute
    for (let i = 0; i < 8; i++) await issue(asha);
    r = await asha.c('POST', '/api/me/phone-pass');
    assert.equal(r.status, 429); assert.equal(r.body.error, 'Too many phone passes. Wait a minute and try again.');
    t.advance(61e3);
    await issue(asha);
    t.advance(24 * 3600e3);
    await issue(asha);
    assert.equal(t.audit('issued').length, 2, 'once per person per day');
    // frozen card: refused
    assert.equal((await asha.c('POST', '/api/me/card/freeze', { frozen: true })).status, 200);
    r = await asha.c('POST', '/api/me/phone-pass');
    assert.equal(r.status, 403); assert.match(r.body.error, /frozen/);
  } finally { t.close(); }
});

test('phone pass: one tap at the gate, reuse and expiry refused, same effects as the plastic card', async () => {
  const t = await boot();
  try {
    const asha = await t.resident('Asha', 'a@x.test', 'A-1');
    const guard = await t.account('guard', 'g@x.test'), guard2 = await t.account('guard', 'g2@x.test');
    assert.equal((await t.admin('POST', `/api/admin/users/${asha.id}/card`, { serial: 'AA01' })).status, 201);
    // a resident cannot use (or burn) a pass on a reader route
    let tok = await issue(asha);
    assert.equal((await asha.c('POST', '/api/gate/tap', { pass: tok })).status, 403);
    let r = await guard.c('POST', '/api/gate/tap', { pass: tok });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.direction, 'in'); assert.equal(r.body.person.name, 'Asha');
    assert.equal(r.body.serial, undefined, 'the card number is not echoed');
    // reuse: same desk and another desk
    r = await guard.c('POST', '/api/gate/tap', { pass: tok });
    assert.equal(r.status, 409); assert.equal(r.body.error, `Phone pass already used: ${AGAIN}`);
    r = await guard2.c('POST', '/api/gate/tap', { pass: tok });
    assert.equal(r.status, 409);
    // the plastic card toggles the same presence: out
    r = await guard.c('POST', '/api/gate/tap', { serial: 'AA01' });
    assert.equal(r.body.direction, 'out');
    // expiry: 60 s
    tok = await issue(asha);
    t.advance(61e3);
    r = await guard.c('POST', '/api/gate/tap', { pass: tok });
    assert.equal(r.status, 410); assert.equal(r.body.error, `Phone pass expired: ${AGAIN}`);
    // unknown / malformed
    r = await guard.c('POST', '/api/gate/tap', { pass: 'P' + 'A'.repeat(32) });
    assert.equal(r.status, 404); assert.equal(r.body.error, `Phone pass not recognised: ${AGAIN}`);
    assert.equal((await guard.c('POST', '/api/gate/tap', { pass: 'nope' })).status, 400);
    // a token typed into `serial` (the web card boxes) works too
    tok = await issue(asha);
    r = await guard.c('POST', '/api/gate/tap', { serial: tok.toLowerCase() });
    assert.equal(r.status, 200); assert.equal(r.body.direction, 'in');
    // a phone's random NFC ID is not a card
    r = await guard.c('POST', '/api/gate/tap', { serial: '08:A1:B2:C3' });
    assert.equal(r.status, 404); assert.match(r.body.error, /looks like a phone/);
    // frozen after issue: the gate refuses it exactly as for the card, and logs it
    tok = await issue(asha);
    assert.equal((await asha.c('POST', '/api/me/card/freeze', { frozen: true })).status, 200);
    r = await guard.c('POST', '/api/gate/tap', { pass: tok });
    assert.equal(r.status, 403); assert.match(r.body.error, /frozen/); assert.equal(r.body.serial, undefined);
    assert.equal((await asha.c('POST', '/api/me/card/freeze', { frozen: false })).status, 200);
    // replaced card: an outstanding pass stops working
    tok = await issue(asha);
    assert.equal((await t.admin('POST', `/api/admin/users/${asha.id}/card`, { serial: 'AA02' })).status, 201);
    r = await guard.c('POST', '/api/gate/tap', { pass: tok });
    assert.equal(r.status, 410); assert.match(r.body.error, /no longer valid/);
    // audit: every use and every refusal
    assert.equal(t.audit('used').length, 3);
    assert.equal(t.audit('rejected').length, 5);
    assert.equal(t.audit('checked_in', 'gate_presence').length, 2);
  } finally { t.close(); }
});

test('phone pass: staff shift, counters, parcels, events and wallet routes accept a pass', async () => {
  const t = await boot();
  try {
    const asha = await t.resident('Asha', 'a@x.test', 'A-1');
    const guard = await t.account('guard', 'g@x.test'), shop = await t.account('shop', 's@x.test'), laundry = await t.account('laundry', 'l@x.test');
    const maint = await t.account('maintenance', 'm@x.test');
    assert.equal((await t.admin('POST', `/api/admin/users/${asha.id}/card`, { serial: 'AA01' })).status, 201);
    assert.equal((await t.admin('POST', `/api/admin/users/${maint.id}/card`, { serial: 'BB01' })).status, 201);
    // staff: the gate tap starts the shift
    let r = await guard.c('POST', '/api/gate/tap', { pass: await issue(maint) });
    assert.equal(r.status, 200); assert.equal(r.body.shift, 'started');
    // wallet top-up by the committee with a pass
    r = await t.admin('POST', '/api/admin/wallet/topup', { pass: await issue(asha), amount: 300, method: 'cash' });
    assert.equal(r.status, 201); assert.equal(r.body.user_id, asha.id); assert.equal(r.body.balance, 300);
    r = await t.admin('POST', '/api/wallet-desk/lookup', { pass: await issue(asha) });
    assert.equal(r.status, 200); assert.equal(r.body.wallet.balance, 300);
    // tuck shop: lookup, then the sale with the same pass (one desk, one interaction); then it is spent
    const item = (await shop.c('POST', '/api/shop/items', { name: 'Milk', category: 'dairy', price: 30, stock: 10 })).body.id;
    let tok = await issue(asha);
    r = await shop.c('POST', '/api/card/lookup', { pass: tok });
    assert.equal(r.status, 200); assert.equal(r.body.name, 'Asha'); assert.equal(r.body.wallet.balance, 300);
    assert.equal((await shop.c('POST', '/api/shop/card', { pass: tok })).status, 200);
    t.advance(90e3); // choosing items takes longer than the 60 s TTL: fine once the pass is bound to this desk
    r = await shop.c('POST', '/api/shop/counter', { pass: tok, items: [{ id: item, qty: 2 }], payment: 'wallet' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await asha.c('GET', '/api/wallet')).body.balance, 240);
    r = await shop.c('POST', '/api/shop/counter', { pass: tok, items: [{ id: item, qty: 1 }], payment: 'cash' });
    assert.equal(r.status, 409, 'spent');
    // a failed sale does not spend the pass
    tok = await issue(asha);
    r = await shop.c('POST', '/api/shop/counter', { pass: tok, items: [{ id: item, qty: 9 }], payment: 'cash' });
    assert.equal(r.status, 409); assert.match(r.body.error, /left/);
    assert.equal((await shop.c('POST', '/api/shop/counter', { pass: tok, items: [{ id: item, qty: 1 }], payment: 'cash' })).status, 201);
    // bound to the first desk: another desk cannot use it, and the hold window ends after 5 minutes
    tok = await issue(asha);
    assert.equal((await shop.c('POST', '/api/card/lookup', { pass: tok })).status, 200);
    assert.equal((await laundry.c('POST', '/api/card/lookup', { pass: tok })).status, 409);
    t.advance(5 * 60e3 + 1000);
    r = await shop.c('POST', '/api/card/lookup', { pass: tok });
    assert.equal(r.status, 410); assert.match(r.body.error, /expired/);
    // laundry counter
    const rate = (await laundry.c('POST', '/api/laundry/rates', { item: 'Shirt', price: 20 })).body.id;
    r = await laundry.c('POST', '/api/laundry/counter', { pass: await issue(asha), lines: [{ item: rate, qty: 2 }], payment: 'wallet' });
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.name, 'Asha');
    assert.equal((await asha.c('GET', '/api/wallet')).body.balance, 200);
    // parcels: list by pass (token in the path, as for a serial), then collect with the same pass
    const parcel = (await guard.c('POST', '/api/parcels', { flat: 'A-1', carrier: 'Courier' })).body.id;
    tok = await issue(asha);
    r = await guard.c('GET', `/api/parcels/card/${tok}`);
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(JSON.stringify(r.body).includes('Courier'));
    r = await guard.c('POST', `/api/parcels/${parcel}/collect`, { pass: tok });
    assert.equal(r.status, 200);
    assert.equal((await guard.c('GET', `/api/parcels/card/${tok}`)).status, 409, 'spent');
    // event check-in
    const ev = (await t.admin('POST', '/api/events', { title: 'Meet', starts_at: '2026-12-06T18:00' })).body.id;
    r = await guard.c('POST', `/api/events/${ev}/checkin`, { pass: await issue(asha) });
    assert.equal(r.status, 201); assert.equal(r.body.name, 'Asha');
    // the plastic card still works everywhere
    assert.equal((await shop.c('POST', '/api/card/lookup', { serial: 'AA01' })).status, 200);
    // every use is audited with the reader as actor; lookups and actions are told apart
    assert.ok(t.audit('used').length >= 7);
    assert.ok(t.audit('looked_up').length >= 5);
  } finally { t.close(); }
});
