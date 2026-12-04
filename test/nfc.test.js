// NFC gate cards (docs/nfc-api.md): register, tap in/out with timestamps, staff shifts, strict access.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { createApp } = require('../app');

const ADMIN = { email: 'admin@society.test', password: 'Admin@1234' };
const PW = 'Passw0rd!';

test('gate cards: guard registers a card, taps toggle in and out, staff shifts follow, residents are refused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-nfc-'));
  const app = createApp({ dbFile: path.join(dir, 'n.db'), uploadDir: path.join(dir, 'up'), noTimers: true });
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const base = `http://localhost:${server.address().port}`;
  const client = () => { let cookie = ''; return async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }; };
  try {
    const admin = client();
    assert.equal((await admin('POST', '/api/login', ADMIN)).status, 200);
    const mk = async (kind, email) => { assert.equal((await admin('POST', '/api/admin/accounts', { name: kind + ' one', email, password: PW, kind })).status, 201); const c = client(); assert.equal((await c('POST', '/api/login', { email, password: PW })).status, 200); return c; };
    const guard = await mk('guard', 'g@x.test'), cleaner = await mk('cleaner', 'c@x.test');
    const res = client();
    assert.equal((await client()('POST', '/api/register', { name: 'Asha', email: 'a@x.test', flat: 'A-1', resident_type: 'owner', password: PW, consent: true })).status, 201);
    const pend = (await admin('GET', '/api/admin/users?status=pending')).body.find(u => u.email === 'a@x.test');
    await admin('POST', `/api/admin/users/${pend.id}/approve`);
    await res('POST', '/api/login', { email: 'a@x.test', password: PW });

    // residents cannot use the card desk
    assert.equal((await res('POST', '/api/gate/tap', { serial: '04:A1' })).status, 403);
    // find people, register cards
    const people = (await guard('GET', '/api/gate/people?q=one')).body;
    const cl = people.find(p => p.role === 'staff');
    // no q: everyone who can carry a card (the dropdown), residents included, guards and the committee left out
    const all = (await guard('GET', '/api/gate/people')).body;
    assert.ok(all.some(p => p.name === 'Asha' && p.flat === 'A-1') && all.some(p => p.id === cl.id));
    assert.ok(all.every(p => ['resident', 'staff', 'shop', 'laundry'].includes(p.role)));
    assert.ok(cl && cl.department === 'cleaning');
    assert.equal((await guard('POST', '/api/gate/cards', { serial: 'zz', user_id: cl.id })).status, 400, 'too short');
    assert.equal((await guard('POST', '/api/gate/cards', { serial: '04:a1:b2:c3', user_id: cl.id })).status, 201);
    assert.equal((await guard('POST', '/api/gate/cards', { serial: '04A1B2C3', user_id: pend.id })).status, 409, 'same card, other separators');
    assert.equal((await guard('POST', '/api/gate/cards', { serial: '04-11-22-33', user_id: pend.id })).status, 201);
    // taps toggle in, out, in
    const t1 = (await guard('POST', '/api/gate/tap', { serial: '04 a1 b2 c3' })).body;
    assert.equal(t1.direction, 'in'); assert.equal(t1.shift, 'started'); assert.ok(t1.at);
    assert.equal((await cleaner('GET', '/api/staff/shift')).body.current != null, true, 'tap started the shift');
    assert.equal((await guard('POST', '/api/gate/tap', { serial: '04112233' })).body.direction, 'in');
    let pr = (await guard('GET', '/api/gate/presence')).body;
    assert.equal(pr.inside.length, 2); assert.equal(pr.cards, 2);
    const t2 = (await guard('POST', '/api/gate/tap', { serial: '04A1B2C3' })).body;
    assert.equal(t2.direction, 'out'); assert.equal(t2.shift, 'ended');
    assert.equal((await cleaner('GET', '/api/staff/shift')).body.current, null);
    pr = (await guard('GET', '/api/gate/presence')).body;
    assert.equal(pr.inside.length, 1); assert.equal(pr.recent.length, 3);
    // unknown card is refused and logged; a deactivated card stops working
    assert.equal((await guard('POST', '/api/gate/tap', { serial: 'DEADBEEF' })).status, 404);
    assert.ok((await guard('GET', '/api/gate/log')).body.some(l => l.kind === 'card' && l.result === 'denied'));
    const card = (await guard('GET', '/api/gate/cards')).body.find(c => c.serial === '04112233');
    const del = await guard('DELETE', `/api/gate/cards/${card.id}`); assert.equal(del.status, 200, JSON.stringify(del.body) + ' ' + JSON.stringify(card));
    assert.equal((await guard('POST', '/api/gate/tap', { serial: '04112233' })).status, 404);
    assert.ok((await admin('GET', '/api/admin/audit')).body.some(a => a.action === 'checked_out'));
  } finally { server.close(); }
});

test('community card: issued at onboarding, tied to money and activity, used at the tuck shop counter', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-card-'));
  const app = createApp({ dbFile: path.join(dir, 'c.db'), uploadDir: path.join(dir, 'up'), noTimers: true });
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const base = `http://localhost:${server.address().port}`;
  const client = () => { let cookie = ''; return async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }; };
  try {
    const admin = client(); await admin('POST', '/api/login', ADMIN);
    const mk = async (kind, email) => { await admin('POST', '/api/admin/accounts', { name: kind, email, password: PW, kind }); const c = client(); await c('POST', '/api/login', { email, password: PW }); return c; };
    const shop = await mk('shop', 's@x.test'), cleaner = await mk('cleaner', 'cl@x.test');
    // onboarding: approve the resident and issue a card in the same step
    assert.equal((await client()('POST', '/api/register', { name: 'Asha', email: 'a@x.test', flat: 'A-1', resident_type: 'owner', password: PW, consent: true })).status, 201);
    const asha = (await admin('GET', '/api/admin/users?status=pending')).body.find(u => u.email === 'a@x.test');
    await admin('POST', `/api/admin/users/${asha.id}/approve`);
    assert.equal((await admin('POST', `/api/admin/users/${asha.id}/card`, { serial: 'AA:BB:CC:01' })).status, 201);
    assert.equal((await shop('POST', `/api/admin/users/${asha.id}/card`, { serial: 'AA:BB:CC:02' })).status, 403, 'only the committee issues cards');
    const res = client(); await res('POST', '/api/login', { email: 'a@x.test', password: PW });
    let me = (await res('GET', '/api/me/card')).body;
    assert.equal(me.cards[0].serial, 'AABBCC01');
    assert.ok((await res('GET', '/api/notifications')).body.some(n => /community card is ready/.test(n.message)));
    // a new card replaces the old one
    assert.equal((await admin('POST', `/api/admin/users/${asha.id}/card`, { serial: 'AABBCC03' })).status, 201);
    assert.equal((await res('GET', '/api/me/card')).body.cards.length, 1);
    // staff card: issued to the cleaner, and the cleaner sees their own card
    const cl = (await admin('GET', '/api/admin/accounts')).body.find(a => a.email === 'cl@x.test');
    assert.equal((await admin('POST', `/api/admin/users/${cl.id}/card`, { serial: 'CC01' })).status, 201);
    assert.equal((await cleaner('GET', '/api/me/card')).body.cards[0].serial, 'CC01');
    // tuck shop counter: tap the resident card, see who it is; the maintenance account is no longer a choice, the wallet pays
    const rice = (await shop('POST', '/api/shop/items', { name: 'Rice', category: 'groceries', price: 350, stock: 5 })).body.id;
    assert.equal((await shop('POST', '/api/shop/card', { serial: 'AABBCC01' })).status, 404, 'the replaced card no longer works');
    const who = (await shop('POST', '/api/shop/card', { serial: 'aa bb cc 03' })).body;
    assert.equal(who.flat, 'A-1'); assert.equal(who.credit_used, 0);
    const onAcc = await shop('POST', '/api/shop/counter', { serial: 'AABBCC03', items: [{ id: rice, qty: 2 }], payment: 'account' });
    assert.equal(onAcc.status, 400); assert.equal(onAcc.body.error, 'Choose cash, UPI or wallet');
    assert.equal((await admin('POST', '/api/admin/wallet/topup', { user_id: asha.id, amount: 700, method: 'upi' })).status, 201);
    const sale = await shop('POST', '/api/shop/counter', { serial: 'AABBCC03', items: [{ id: rice, qty: 2 }], payment: 'wallet' });
    assert.equal(sale.status, 201); assert.equal(sale.body.total, 700);
    assert.equal((await res('GET', '/api/dues')).body.dues.length, 0, 'no bill on the flat');
    me = (await res('GET', '/api/me/card')).body;
    assert.equal(me.money.credit_used, 0); assert.deepEqual(me.wallet, { balance: 0 });
    assert.ok(me.activity.some(e => e.kind === 'shop' && /at the counter/.test(e.text)));
    // the committee sees the same card timeline
    const seen = (await admin('GET', `/api/admin/users/${asha.id}/card`)).body;
    assert.equal(seen.money.credit_used, 0); assert.ok(seen.activity.some(e => e.kind === 'shop' && /at the counter/.test(e.text)));
  } finally { server.close(); }
});

// docs/card-wallet-api.md: frozen cards and the one card lookup for every counter.
const bootCards = async name => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-' + name + '-'));
  const app = createApp({ dbFile: path.join(dir, 'f.db'), uploadDir: path.join(dir, 'up'), noTimers: true });
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const base = `http://localhost:${server.address().port}`;
  const client = () => { let cookie = ''; return async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }; };
  const admin = client(); await admin('POST', '/api/login', ADMIN);
  const mk = async (kind, email) => { const r = await admin('POST', '/api/admin/accounts', { name: kind, email, password: PW, kind }); const c = client(); await c('POST', '/api/login', { email, password: PW }); c.id = r.body.id; return c; };
  return { server, client, admin, mk };
};

test('frozen card: the holder freezes it, every card place refuses it, gate taps are logged as denied; unfreeze restores it', async () => {
  const FROZEN = 'This card is frozen. Its owner can unfreeze it under Profile > My community card.';
  const { server, client, admin, mk } = await bootCards('frozen');
  try {
    const guard = await mk('guard', 'g@x.test'), shop = await mk('shop', 's@x.test'), laundry = await mk('laundry', 'l@x.test'), it = await mk('it', 'i@x.test');
    await client()('POST', '/api/register', { name: 'Asha', email: 'a@x.test', flat: 'A-1', resident_type: 'owner', password: PW, consent: true });
    const asha = (await admin('GET', '/api/admin/users?status=pending')).body.find(u => u.email === 'a@x.test');
    await admin('POST', `/api/admin/users/${asha.id}/approve`);
    const res = client(); await res('POST', '/api/login', { email: 'a@x.test', password: PW });
    // no card yet: nothing to freeze
    assert.equal((await res('POST', '/api/me/card/freeze', { frozen: true })).status, 404);
    assert.equal((await admin('POST', `/api/admin/users/${asha.id}/card`, { serial: 'AB:CD:01' })).status, 201);
    const item = (await shop('POST', '/api/shop/items', { name: 'Tea', category: 'groceries', price: 10, stock: 9 })).body.id;
    const rate = (await laundry('POST', '/api/laundry/rates', { item: 'Shirt', price: 20 })).body.id;
    const parcel = (await guard('POST', '/api/parcels', { flat: 'A-1', carrier: 'Amazon' })).body.id;
    const ev = (await admin('POST', '/api/events', { title: 'Yoga', starts_at: '2099-01-01T07:00' })).body.id;
    assert.equal((await guard('POST', '/api/card/lookup', { serial: 'ABCD01' })).body.frozen, false);

    assert.equal((await res('POST', '/api/me/card/freeze', { frozen: 'yes' })).status, 400);
    const fr = await res('POST', '/api/me/card/freeze', { frozen: true });
    assert.equal(fr.status, 200); assert.deepEqual(fr.body, { frozen: true });
    const me = (await res('GET', '/api/me/card')).body;
    assert.equal(me.frozen, true); assert.equal(me.cards[0].frozen, true);
    assert.ok((await guard('GET', '/api/gate/cards')).body.find(c => c.serial === 'ABCD01').frozen);
    // refused everywhere a card is accepted
    const checks = [
      await guard('POST', '/api/gate/tap', { serial: 'ABCD01' }),
      await guard('POST', '/api/card/lookup', { serial: 'ABCD01' }),
      await shop('POST', '/api/card/lookup', { serial: 'ABCD01' }),
      await shop('POST', '/api/shop/card', { serial: 'ABCD01' }),
      await shop('POST', '/api/shop/counter', { serial: 'ABCD01', items: [{ id: item, qty: 1 }], payment: 'cash' }),
      await laundry('POST', '/api/laundry/counter', { serial: 'ABCD01', lines: [{ item: rate, qty: 1 }], payment: 'cash' }),
      await guard('POST', `/api/parcels/${parcel}/collect`, { serial: 'ABCD01' }),
      await guard('GET', '/api/parcels/card/ABCD01'),
      await guard('POST', `/api/events/${ev}/checkin`, { serial: 'ABCD01' }),
    ];
    for (const r of checks) { assert.equal(r.status, 403, JSON.stringify(r.body)); assert.equal(r.body.error, FROZEN); }
    const log = (await guard('GET', '/api/gate/log')).body;
    assert.ok(log.some(l => l.kind === 'card' && l.result === 'denied' && l.reason === 'Card frozen'));
    assert.equal((await guard('GET', '/api/gate/presence')).body.inside.length, 0, 'a frozen tap does not check anyone in');
    // unfreeze: works again; both changes audited
    assert.deepEqual((await res('POST', '/api/me/card/freeze', { frozen: false })).body, { frozen: false });
    assert.equal((await guard('POST', '/api/gate/tap', { serial: 'ABCD01' })).body.direction, 'in');
    assert.equal((await guard('POST', '/api/card/lookup', { serial: 'ABCD01' })).status, 200);
    const audit = (await admin('GET', '/api/admin/audit')).body;
    assert.ok(audit.some(a => a.action === 'card_frozen') && audit.some(a => a.action === 'card_unfrozen'));
    // any signed-in account may call it (IT has no card here)
    assert.equal((await it('POST', '/api/me/card/freeze', { frozen: true })).status, 404);
  } finally { server.close(); }
});

test('card lookup: unknown 404, holder not approved 403, staff card has no wallet or credit', async () => {
  const { server, client, admin, mk } = await bootCards('lookup');
  try {
    const guard = await mk('guard', 'g@x.test'), mo = await mk('maintenance', 'mo@x.test');
    await client()('POST', '/api/register', { name: 'Pia', email: 'p@x.test', flat: 'C-3', resident_type: 'owner', password: PW, consent: true });
    const pia = (await admin('GET', '/api/admin/users?status=pending')).body.find(u => u.email === 'p@x.test');
    // a card issued while onboarding, before approval
    assert.equal((await admin('POST', `/api/admin/users/${pia.id}/card`, { serial: 'F1A1' })).status, 201);
    assert.equal((await guard('POST', '/api/card/lookup', { serial: 'B1A1' })).status, 404);
    assert.equal((await guard('POST', '/api/card/lookup', { serial: 'F1A1' })).status, 403, 'holder not approved yet');
    await admin('POST', `/api/admin/users/${pia.id}/approve`);
    assert.equal((await guard('POST', '/api/card/lookup', { serial: 'f1-a1' })).body.wallet.balance, 0);
    assert.equal((await admin('POST', `/api/admin/users/${mo.id}/card`, { serial: 'A0A0' })).status, 201);
    const m = (await guard('POST', '/api/card/lookup', { serial: 'A0A0' })).body;
    assert.deepEqual([m.role, m.department, m.wallet, m.credit, m.parcels_waiting], ['staff', 'maintenance', null, null, 0]);
  } finally { server.close(); }
});
