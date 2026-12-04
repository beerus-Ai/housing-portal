// Community card wallet (docs/card-wallet-api.md): prepaid ledger per person (since 2026-12-05; per flat before), wallet payments with refunds, the laundry counter,
// one card lookup for every counter, parcels and event check-in by card, the wallet desk duty. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { createApp } = require('../app');
const { DatabaseSync } = require('node:sqlite');

const ADMIN = { email: 'admin@society.test', password: 'Admin@1234' };
const PW = 'Passw0rd!';
const NOW = new Date('2026-11-28T05:30:00Z'); // 11:00 IST
const SHORT = b => `Wallet balance is ₹${b}. Top up at the wallet desk or pay another way.`;

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-wallet-'));
  const app = createApp({ dbFile: path.join(dir, 'w.db'), uploadDir: path.join(dir, 'up'), noTimers: true, clock: () => NOW });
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
  return { app, admin, client, account, resident, login, dir, close: () => server.close() };
}

test('wallet: committee tops up one person, each resident sees their own ledger, governance adjusts, never below 0', async () => {
  const t = await boot();
  try {
    const { admin } = t;
    const asha = await t.resident('Asha', 'a@x.test', 'A-1');
    const ravi = await t.resident('Ravi', 'r@x.test', 'A-1', 'family');
    const bina = await t.resident('Bina', 'b@x.test', 'B-2');
    const member = await t.account('member', 'm@x.test'), head = await t.account('head', 'h@x.test'), guard = await t.account('guard', 'g@x.test');
    assert.equal((await admin('POST', `/api/admin/users/${asha.id}/card`, { serial: 'AA:01' })).status, 201);

    let w = (await asha.c('GET', '/api/wallet')).body;
    assert.deepEqual(w, { user_id: asha.id, name: 'Asha', flat: 'A-1', balance: 0, tx: [], household: [
      { user_id: asha.id, name: 'Asha', resident_type: 'owner', balance: 0 }, { user_id: ravi.id, name: 'Ravi', resident_type: 'family', balance: 0 }] });
    assert.equal((await guard.c('GET', '/api/wallet')).status, 403);
    // validation
    const to = { user_id: asha.id, method: 'cash' };
    assert.equal((await admin('POST', '/api/admin/wallet/topup', { ...to, amount: 0 })).status, 400);
    assert.equal((await admin('POST', '/api/admin/wallet/topup', { ...to, amount: 50001 })).status, 400);
    assert.equal((await admin('POST', '/api/admin/wallet/topup', { ...to, amount: 10, method: 'card' })).status, 400);
    assert.equal((await admin('POST', '/api/admin/wallet/topup', { user_id: 99999, amount: 10, method: 'cash' })).status, 400, 'not a resident');
    assert.equal((await admin('POST', '/api/admin/wallet/topup', { user_id: guard.id, amount: 10, method: 'cash' })).status, 400, 'a guard has no wallet');
    assert.equal((await admin('POST', '/api/admin/wallet/topup', { serial: 'FFFF', amount: 10, method: 'cash' })).status, 404);
    assert.equal((await asha.c('POST', '/api/admin/wallet/topup', { ...to, amount: 10 })).status, 403);
    // a flat alone is refused: money is per person now
    const flatOnly = await admin('POST', '/api/admin/wallet/topup', { flat: 'A-1', amount: 10, method: 'cash' });
    assert.equal(flatOnly.status, 400); assert.equal(flatOnly.body.error, 'Choose the person whose wallet to top up');
    // top up by user_id and by tapped card
    const t1 = await member.c('POST', '/api/admin/wallet/topup', { user_id: ravi.id, amount: 500, method: 'cash' });
    assert.equal(t1.status, 201); assert.equal(t1.body.user_id, ravi.id); assert.equal(t1.body.name, 'Ravi'); assert.equal(t1.body.flat, 'A-1'); assert.equal(t1.body.balance, 500); assert.ok(t1.body.tx_id);
    const t2 = await admin('POST', '/api/admin/wallet/topup', { serial: 'aa 01', amount: 250.555, method: 'upi', reference: 'UPI-123' });
    assert.equal(t2.status, 201); assert.equal(t2.body.user_id, asha.id); assert.equal(t2.body.balance, 250.56);
    // only the person is notified
    assert.ok((await ravi.c('GET', '/api/notifications')).body.some(n => n.message === '₹500 added to your wallet (cash)'));
    assert.ok(!(await asha.c('GET', '/api/notifications')).body.some(n => n.message === '₹500 added to your wallet (cash)'), 'the flatmate is not told about Ravi\'s money');
    // per-person balances within one flat
    w = (await ravi.c('GET', '/api/wallet')).body;
    assert.equal(w.balance, 500); assert.equal(w.tx.length, 1); assert.equal(w.household, undefined, 'family members see only their own wallet');
    assert.deepEqual(Object.keys(w.tx[0]).sort(), ['amount', 'created_at', 'id', 'kind', 'method', 'note'].sort());
    w = (await asha.c('GET', '/api/wallet')).body;
    assert.equal(w.balance, 250.56); assert.equal(w.tx.length, 1); assert.equal(w.tx[0].method, 'upi'); assert.equal(w.tx[0].kind, 'topup');
    assert.deepEqual(w.household.map(m => [m.name, m.balance]), [['Asha', 250.56], ['Ravi', 500]], 'the owner sees the household');
    assert.equal((await bina.c('GET', '/api/wallet')).body.balance, 0);
    // committee list: one row per approved resident, by flat then name, with cards
    const all = (await member.c('GET', '/api/admin/wallets')).body;
    assert.deepEqual(all.map(x => x.name), ['Asha', 'Ravi', 'Bina']);
    assert.deepEqual(all[0], { user_id: asha.id, name: 'Asha', flat: 'A-1', resident_type: 'owner', cards: ['AA01'], balance: 250.56, last_at: all[0].last_at });
    assert.ok(all[0].last_at); assert.equal(all[1].balance, 500); assert.deepEqual(all[1].cards, []);
    assert.equal(all[2].balance, 0); assert.equal(all[2].last_at, null);
    const one = (await member.c('GET', `/api/admin/wallets/user/${ravi.id}`)).body;
    assert.equal(one.user_id, ravi.id); assert.equal(one.balance, 500); assert.equal(one.tx.length, 1);
    assert.equal((await member.c('GET', `/api/admin/wallets/user/${guard.id}`)).status, 404);
    assert.equal((await member.c('GET', '/api/admin/wallets/A-1')).status, 410, 'per-flat route is gone');
    assert.equal((await asha.c('GET', '/api/admin/wallets')).status, 403);
    assert.equal((await asha.c('GET', `/api/admin/wallets/user/${asha.id}`)).status, 403);
    // adjust: governance only, a person, note required, not 0, never below 0
    assert.equal((await member.c('POST', '/api/admin/wallet/adjust', { user_id: asha.id, amount: -50, note: 'typo' })).status, 403);
    assert.equal((await head.c('POST', '/api/admin/wallet/adjust', { user_id: asha.id, amount: -50 })).status, 400);
    assert.equal((await head.c('POST', '/api/admin/wallet/adjust', { user_id: asha.id, amount: 0, note: 'x' })).status, 400);
    assert.equal((await head.c('POST', '/api/admin/wallet/adjust', { flat: 'A-1', amount: 5, note: 'x' })).status, 400, 'a flat alone is refused');
    assert.equal((await head.c('POST', '/api/admin/wallet/adjust', { user_id: asha.id, amount: -300, note: 'too much' })).status, 409, 'Ravi\'s money does not count');
    const adj = await head.c('POST', '/api/admin/wallet/adjust', { user_id: asha.id, amount: -0.56, note: 'rounding' });
    assert.equal(adj.status, 201); assert.deepEqual(adj.body, { user_id: asha.id, name: 'Asha', flat: 'A-1', balance: 250 });
    assert.equal((await ravi.c('GET', '/api/wallet')).body.balance, 500, 'the flatmate is untouched');
    const audit = (await admin('GET', '/api/admin/audit')).body;
    assert.ok(audit.some(a => a.entity === 'wallet' && a.action === 'topup' && /^Ravi \(flat A-1\): \+500 cash/.test(a.detail)));
    assert.ok(audit.some(a => a.entity === 'wallet' && a.action === 'adjust'));
    // the card view carries the holder's own wallet
    const me = (await asha.c('GET', '/api/me/card')).body;
    assert.deepEqual(me.wallet, { balance: 250 }); assert.equal(me.frozen, false);
    assert.ok(me.activity.some(e => e.kind === 'wallet' && e.icon === 'wallet' && e.text === 'Top-up (UPI)' && e.amount === 250.56));
    assert.ok(!me.activity.some(e => e.kind === 'wallet' && e.amount === 500), 'not the flatmate\'s top-up');
    assert.equal((await guard.c('GET', '/api/me/card')).body.wallet, null);
  } finally { t.close(); }
});

test('wallet payments: shop orders, shop counter and laundry debit in the same transaction, refund on cancel', async () => {
  const t = await boot();
  try {
    const { admin } = t;
    const asha = await t.resident('Asha', 'a@x.test', 'A-1');
    const shop = await t.account('shop', 's@x.test'), laundry = await t.account('laundry', 'l@x.test');
    assert.equal((await admin('POST', `/api/admin/users/${asha.id}/card`, { serial: 'AA01' })).status, 201);
    const tea = (await shop.c('POST', '/api/shop/items', { name: 'Tea', category: 'groceries', price: 40, stock: 20 })).body.id;
    const shirt = (await laundry.c('POST', '/api/laundry/rates', { item: 'Shirt', price: 25 })).body.id;
    // wrong payment: the new message
    const badPay = await asha.c('POST', '/api/shop/orders', { items: [{ id: tea, qty: 1 }], payment: 'gold' });
    assert.equal(badPay.status, 400); assert.equal(badPay.body.error, 'Choose cash, UPI or wallet');
    // credit (the maintenance account) is no longer a payment, online or at the counters
    for (const r of [await asha.c('POST', '/api/shop/orders', { items: [{ id: tea, qty: 1 }], payment: 'account' }),
      await shop.c('POST', '/api/shop/counter', { serial: 'AA01', items: [{ id: tea, qty: 1 }], payment: 'account' }),
      await asha.c('POST', '/api/laundry/orders', { pickup_date: '2026-11-29', pickup_slot: 'morning', items: [{ id: shirt, qty: 1 }], payment: 'account' }),
      await laundry.c('POST', '/api/laundry/counter', { serial: 'AA01', lines: [{ item: shirt, qty: 1 }], payment: 'account' })]) {
      assert.equal(r.status, 400); assert.equal(r.body.error, 'Choose cash, UPI or wallet');
    }
    assert.equal((await asha.c('GET', '/api/dues')).body.dues.length, 0, 'nothing went on the flat account');
    // empty wallet: refused, nothing written (stock untouched, no order)
    const short = await asha.c('POST', '/api/shop/orders', { items: [{ id: tea, qty: 1 }], payment: 'wallet' });
    assert.equal(short.status, 409); assert.equal(short.body.error, SHORT(0));
    assert.equal((await asha.c('GET', '/api/shop/orders')).body.length, 0);
    assert.equal((await shop.c('GET', '/api/shop/items')).body.find(i => i.id === tea).stock, 20);
    await admin('POST', '/api/admin/wallet/topup', { user_id: asha.id, amount: 200, method: 'cash' });
    // shop order paid by wallet: paid right away
    const o = await asha.c('POST', '/api/shop/orders', { items: [{ id: tea, qty: 2 }], payment: 'wallet' });
    assert.equal(o.status, 201); assert.equal(o.body.payment, 'wallet');
    let order = (await asha.c('GET', '/api/shop/orders')).body.find(x => x.id === o.body.id);
    assert.ok(order.paid_at); assert.equal(order.payment_status, 'paid');
    let w = (await asha.c('GET', '/api/wallet')).body;
    assert.equal(w.balance, 120); assert.equal(w.tx[0].kind, 'shop'); assert.equal(w.tx[0].amount, -80);
    // cancel -> refund of the same amount
    assert.equal((await asha.c('POST', `/api/shop/orders/${o.body.id}/status`, { status: 'cancelled' })).status, 200);
    w = (await asha.c('GET', '/api/wallet')).body;
    assert.equal(w.balance, 200); assert.equal(w.tx[0].kind, 'refund'); assert.equal(w.tx[0].amount, 80);
    // shop counter by card, wallet; the shop card lookup shows the balance
    assert.equal((await shop.c('POST', '/api/shop/card', { serial: 'AA01' })).body.wallet_balance, 200);
    const sale = await shop.c('POST', '/api/shop/counter', { serial: 'AA01', items: [{ id: tea, qty: 3 }], payment: 'wallet' });
    assert.equal(sale.status, 201); assert.equal(sale.body.total, 120);
    const tooMuch = await shop.c('POST', '/api/shop/counter', { serial: 'AA01', items: [{ id: tea, qty: 3 }], payment: 'wallet' });
    assert.equal(tooMuch.status, 409); assert.equal(tooMuch.body.error, SHORT(80));
    // laundry order paid by wallet, then cancelled -> refund
    const lo = await asha.c('POST', '/api/laundry/orders', { pickup_date: '2026-11-29', pickup_slot: 'morning', items: [{ id: shirt, qty: 2 }], payment: 'wallet' });
    assert.equal(lo.status, 201); assert.equal(lo.body.total, 50);
    assert.equal((await asha.c('GET', '/api/wallet')).body.balance, 30);
    assert.equal((await asha.c('POST', `/api/laundry/orders/${lo.body.id}/status`, { status: 'cancelled' })).status, 200);
    assert.equal((await asha.c('GET', '/api/wallet')).body.balance, 80);
    // laundry counter: lines [{item, qty}], status picked_up today, audited counter_order
    assert.equal((await laundry.c('POST', '/api/laundry/counter', { serial: 'FFFF', lines: [{ item: shirt, qty: 1 }], payment: 'cash' })).status, 404);
    assert.equal((await laundry.c('POST', '/api/laundry/counter', { serial: 'AA01', lines: [{ item: shirt, qty: 1 }], payment: 'nope' })).status, 400);
    assert.equal((await shop.c('POST', '/api/laundry/counter', { serial: 'AA01', lines: [{ item: shirt, qty: 1 }], payment: 'cash' })).status, 403);
    const lc = await laundry.c('POST', '/api/laundry/counter', { serial: 'AA01', lines: [{ item: shirt, qty: 2 }], payment: 'wallet' });
    assert.equal(lc.status, 201);
    assert.deepEqual(lc.body, { id: lc.body.id, total: 50, payment: 'wallet', name: 'Asha', flat: 'A-1' });
    const lrow = (await asha.c('GET', '/api/laundry/orders')).body.find(x => x.id === lc.body.id);
    assert.equal(lrow.status, 'picked_up'); assert.equal(lrow.pickup_date, '2026-11-28'); assert.equal(lrow.payment_status, 'paid');
    assert.equal((await asha.c('GET', '/api/wallet')).body.balance, 30);
    const short2 = await laundry.c('POST', '/api/laundry/counter', { serial: 'AA01', lines: [{ item: 'shirt', qty: 2 }], payment: 'wallet' });
    assert.equal(short2.status, 409); assert.equal(short2.body.error, SHORT(30));
    assert.equal((await laundry.c('POST', '/api/laundry/counter', { serial: 'AA01', lines: [{ item: 'Shirt', qty: 1 }], payment: 'cash' })).status, 201, 'rate by name, cash');
    assert.ok((await admin('GET', '/api/admin/audit')).body.some(a => a.entity === 'laundry_order' && a.action === 'counter_order'));
    assert.ok((await asha.c('GET', '/api/notifications')).body.some(n => /handed over with Asha's card/.test(n.message)));
    // the ledger never went below 0
    const sum = (await asha.c('GET', '/api/wallet')).body.tx.reduce((s, x) => s + x.amount, 0);
    assert.equal(Math.round(sum * 100) / 100, 30);
  } finally { t.close(); }
});

test('one card lookup for every counter; parcels and event check-in by card', async () => {
  const t = await boot();
  try {
    const { admin } = t;
    const asha = await t.resident('Asha', 'a@x.test', 'A-1');
    const bina = await t.resident('Bina', 'b@x.test', 'B-2');
    const guard = await t.account('guard', 'g@x.test'), shop = await t.account('shop', 's@x.test'), laundry = await t.account('laundry', 'l@x.test');
    const cleaner = await t.account('cleaner', 'c@x.test');
    await admin('POST', `/api/admin/users/${asha.id}/card`, { serial: 'AA01' });
    await admin('POST', `/api/admin/users/${bina.id}/card`, { serial: 'BB02' });
    await admin('POST', `/api/admin/users/${cleaner.id}/card`, { serial: 'CC03' });
    await admin('POST', '/api/admin/wallet/topup', { user_id: asha.id, amount: 300, method: 'upi' });
    const parcel = (await guard.c('POST', '/api/parcels', { flat: 'A-1', carrier: 'Amazon' })).body.id;
    // lookup: who may, and what each sees
    const g = (await guard.c('POST', '/api/card/lookup', { serial: 'aa:01' })).body;
    assert.deepEqual(g, { id: asha.id, name: 'Asha', role: 'resident', flat: 'A-1', department: null, frozen: false, wallet: { balance: 300 }, credit: { used: 0, limit: 3000 }, parcels_waiting: 1 });
    const s = (await shop.c('POST', '/api/card/lookup', { serial: 'AA01' })).body;
    assert.equal(s.parcels_waiting, null); assert.equal(s.wallet.balance, 300);
    assert.equal((await laundry.c('POST', '/api/card/lookup', { serial: 'AA01' })).status, 200);
    assert.equal((await admin('POST', '/api/card/lookup', { serial: 'AA01' })).body.parcels_waiting, 1);
    const st = (await guard.c('POST', '/api/card/lookup', { serial: 'CC03' })).body;
    assert.equal(st.role, 'staff'); assert.equal(st.department, 'cleaning'); assert.equal(st.wallet, null); assert.equal(st.credit, null);
    assert.equal((await asha.c('POST', '/api/card/lookup', { serial: 'AA01' })).status, 403);
    assert.equal((await cleaner.c('POST', '/api/card/lookup', { serial: 'AA01' })).status, 403);
    const unk = await guard.c('POST', '/api/card/lookup', { serial: 'DEAD' });
    assert.equal(unk.status, 404); assert.equal(unk.body.error, 'Unknown card. Register it at the gate desk.');
    // parcels by card
    const list = await guard.c('GET', '/api/parcels/card/AA01');
    assert.equal(list.status, 200); assert.deepEqual(list.body.map(p => p.id), [parcel]);
    assert.equal((await cleaner.c('GET', '/api/parcels/card/AA01')).status, 200, 'staff may look up parcels by card');
    assert.equal((await asha.c('GET', '/api/parcels/card/AA01')).status, 403);
    const wrong = await guard.c('POST', `/api/parcels/${parcel}/collect`, { serial: 'BB02' });
    assert.equal(wrong.status, 409); assert.equal(wrong.body.error, 'This card is not from flat A-1');
    assert.equal((await guard.c('POST', `/api/parcels/${parcel}/collect`, { serial: 'AA01' })).status, 200);
    assert.equal((await asha.c('GET', '/api/parcels')).body.find(p => p.id === parcel).collected_by, 'Asha');
    assert.equal((await guard.c('GET', '/api/parcels/card/AA01')).body.length, 0);
    // event check-in by card
    const ev = (await admin('POST', '/api/events', { title: 'Diwali meet', starts_at: '2026-12-01T18:00' })).body.id;
    await asha.c('POST', `/api/events/${ev}/rsvp`, { going: true });
    const c1 = await guard.c('POST', `/api/events/${ev}/checkin`, { serial: 'AA01' });
    assert.equal(c1.status, 201); assert.deepEqual(c1.body, { name: 'Asha', flat: 'A-1', rsvp: true, already: false });
    const c2 = await admin('POST', `/api/events/${ev}/checkin`, { serial: 'AA01' });
    assert.equal(c2.status, 200); assert.equal(c2.body.already, true);
    const c3 = await guard.c('POST', `/api/events/${ev}/checkin`, { serial: 'BB02' });
    assert.equal(c3.status, 201); assert.equal(c3.body.rsvp, false);
    assert.equal((await shop.c('POST', `/api/events/${ev}/checkin`, { serial: 'AA01' })).status, 403);
    assert.equal((await guard.c('POST', '/api/events/999/checkin', { serial: 'AA01' })).status, 404);
    const came = (await guard.c('GET', `/api/events/${ev}/checkins`)).body;
    assert.equal(came.length, 2); assert.ok(came.some(x => x.name === 'Asha' && x.rsvp === true));
    assert.equal((await asha.c('GET', `/api/events/${ev}/checkins`)).status, 403);
    assert.ok((await admin('GET', '/api/admin/audit')).body.some(a => a.entity === 'event' && a.action === 'checked_in'));
  } finally { t.close(); }
});

test('wallet desk: governance assigns the duty; a flagged guard or staff records top-ups; unflagged accounts and members are refused', async () => {
  const t = await boot();
  try {
    const { admin } = t;
    const asha = await t.resident('Asha', 'a@x.test', 'A-1');
    assert.equal((await admin('POST', `/api/admin/users/${asha.id}/card`, { serial: 'AA01' })).status, 201);
    const member = await t.account('member', 'm@x.test'), head = await t.account('head', 'h@x.test');
    const guard = await t.account('guard', 'g@x.test'), cleaner = await t.account('cleaner', 'c@x.test'), shop = await t.account('shop', 's@x.test');
    const body = { user_id: asha.id, amount: 500, method: 'cash' };
    // nobody is on duty yet: guard, staff, shop owner and residents are refused
    for (const c of [guard.c, cleaner.c, shop.c, asha.c]) {
      assert.equal((await c('POST', '/api/wallet-desk/topup', body)).status, 403);
      assert.equal((await c('GET', '/api/wallet-desk/wallets')).status, 403);
      assert.equal((await c('POST', '/api/admin/wallet/topup', body)).status, 403);
    }
    assert.equal((await guard.c('GET', '/api/me')).body.wallet_desk, false);
    // assigning is for the head of committee or the sysadmin only
    assert.equal((await member.c('PUT', `/api/admin/users/${guard.id}/wallet-desk`, { on: true })).status, 403, 'a plain member cannot assign');
    assert.equal((await guard.c('PUT', `/api/admin/users/${guard.id}/wallet-desk`, { on: true })).status, 403, 'nobody assigns themselves');
    assert.equal((await head.c('PUT', `/api/admin/users/${asha.id}/wallet-desk`, { on: true })).status, 400, 'residents cannot be on the desk');
    assert.equal((await head.c('PUT', `/api/admin/users/${guard.id}/wallet-desk`, { on: 'yes' })).status, 400);
    assert.equal((await head.c('PUT', '/api/admin/users/99999/wallet-desk', { on: true })).status, 404);
    const on = await head.c('PUT', `/api/admin/users/${guard.id}/wallet-desk`, { on: true });
    assert.equal(on.status, 200); assert.equal(on.body.wallet_desk, true); assert.equal(on.body.role, 'guard');
    assert.equal((await admin('PUT', `/api/admin/users/${cleaner.id}/wallet-desk`, { on: true })).status, 200, 'the sysadmin can assign too');
    // the committee sees who is on duty; candidates are non-resident accounts only
    const list = (await member.c('GET', '/api/admin/wallet-desk')).body;
    assert.deepEqual(list.filter(u => u.wallet_desk).map(u => u.id).sort(), [guard.id, cleaner.id].sort());
    assert.ok(list.some(u => u.id === shop.id && !u.wallet_desk)); assert.ok(!list.some(u => u.role === 'resident'));
    assert.equal((await guard.c('GET', '/api/admin/wallet-desk')).status, 403);
    assert.equal((await guard.c('GET', '/api/me')).body.wallet_desk, true);
    assert.equal((await asha.c('GET', '/api/me')).body.wallet_desk, false);
    assert.ok((await guard.c('GET', '/api/notifications')).body.some(n => /wallet desk/.test(n.message)));
    // the flagged guard records cash by flat; the flagged cleaner taps the card
    assert.equal((await guard.c('GET', '/api/wallet-desk/wallets')).body.find(w => w.user_id === asha.id).balance, 0);
    const g1 = await guard.c('POST', '/api/wallet-desk/topup', body);
    assert.equal(g1.status, 201); assert.equal(g1.body.balance, 500); assert.ok(g1.body.tx_id);
    // same rules as the committee top-up
    assert.equal((await guard.c('POST', '/api/wallet-desk/topup', { ...body, amount: 0 })).status, 400);
    assert.equal((await guard.c('POST', '/api/wallet-desk/topup', { ...body, amount: 50001 })).status, 400);
    assert.equal((await guard.c('POST', '/api/wallet-desk/topup', { ...body, method: 'card' })).status, 400);
    assert.equal((await guard.c('POST', '/api/wallet-desk/topup', { ...body, user_id: guard.id })).status, 400, 'not a resident');
    assert.equal((await guard.c('POST', '/api/wallet-desk/topup', { flat: 'A-1', amount: 5, method: 'cash' })).status, 400, 'a flat alone is refused');
    assert.equal((await cleaner.c('POST', '/api/wallet-desk/topup', { serial: 'FFFF', amount: 5, method: 'cash' })).status, 404);
    const who = await cleaner.c('POST', '/api/wallet-desk/lookup', { serial: 'aa:01' });
    assert.equal(who.status, 200); assert.deepEqual(who.body, { user_id: asha.id, name: 'Asha', flat: 'A-1', wallet: { balance: 500 } });
    assert.equal((await cleaner.c('POST', '/api/wallet-desk/lookup', { serial: 'DEAD' })).status, 404);
    const c1 = await cleaner.c('POST', '/api/wallet-desk/topup', { serial: 'AA01', amount: 250, method: 'upi', reference: 'UPI-9' });
    assert.equal(c1.status, 201); assert.equal(c1.body.user_id, asha.id); assert.equal(c1.body.balance, 750);
    assert.equal((await cleaner.c('GET', `/api/wallet-desk/wallets/user/${asha.id}`)).body.tx.length, 2);
    assert.equal((await cleaner.c('GET', '/api/wallet-desk/wallets/A-1')).status, 410);
    // no adjustments, no committee routes, and the rest of their allow-list is unchanged
    assert.equal((await guard.c('POST', '/api/admin/wallet/adjust', { user_id: asha.id, amount: -10, note: 'x' })).status, 403);
    assert.equal((await guard.c('POST', '/api/admin/wallet/topup', body)).status, 403);
    assert.equal((await guard.c('GET', '/api/admin/wallets')).status, 403);
    assert.equal((await cleaner.c('GET', '/api/shop/items')).status, 403);
    assert.equal((await shop.c('POST', '/api/wallet-desk/topup', body)).status, 403, 'the unflagged shop owner is still refused');
    // the person sees both top-ups and is told
    const w = (await asha.c('GET', '/api/wallet')).body;
    assert.equal(w.balance, 750); assert.deepEqual(w.tx.map(x => x.method), ['upi', 'cash']);
    assert.ok((await asha.c('GET', '/api/notifications')).body.some(n => n.message === '₹250 added to your wallet (UPI)'));
    // audit: who assigned the duty and who recorded the money
    let audit = (await admin('GET', '/api/admin/audit')).body;
    assert.ok(audit.some(a => a.entity === 'user' && a.entity_id === guard.id && a.action === 'wallet_desk_assigned' && a.actor === 'head one'));
    assert.ok(audit.some(a => a.entity === 'wallet' && a.action === 'topup' && a.actor === 'guard one' && /wallet desk/.test(a.detail)));
    assert.ok(audit.some(a => a.entity === 'wallet' && a.action === 'topup' && a.actor === 'cleaner one' && /\+250 upi ref UPI-9/.test(a.detail)));
    // unassign: the guard is back to the gate allow-list
    assert.equal((await member.c('PUT', `/api/admin/users/${guard.id}/wallet-desk`, { on: false })).status, 403);
    const off = await head.c('PUT', `/api/admin/users/${guard.id}/wallet-desk`, { on: false });
    assert.equal(off.status, 200); assert.equal(off.body.wallet_desk, false);
    assert.equal((await guard.c('POST', '/api/wallet-desk/topup', body)).status, 403);
    assert.equal((await guard.c('GET', '/api/wallet-desk/wallets')).status, 403);
    assert.equal((await guard.c('GET', '/api/me')).body.wallet_desk, false);
    audit = (await admin('GET', '/api/admin/audit')).body;
    assert.ok(audit.some(a => a.entity === 'user' && a.entity_id === guard.id && a.action === 'wallet_desk_removed'));
    assert.equal((await asha.c('GET', '/api/wallet')).body.balance, 750, 'unassigning changes no money');
  } finally { t.close(); }
});

test('per-person wallets: the buyer pays, not the flatmate; a counter sale debits the card holder; refunds go to the payer', async () => {
  const t = await boot();
  try {
    const { admin } = t;
    const asha = await t.resident('Asha', 'a@x.test', 'A-1');
    const ravi = await t.resident('Ravi', 'r@x.test', 'A-1', 'tenant');
    const shop = await t.account('shop', 's@x.test'), laundry = await t.account('laundry', 'l@x.test');
    assert.equal((await admin('POST', `/api/admin/users/${ravi.id}/card`, { serial: 'BB02' })).status, 201);
    const tea = (await shop.c('POST', '/api/shop/items', { name: 'Tea', category: 'groceries', price: 40, stock: 20 })).body.id;
    const shirt = (await laundry.c('POST', '/api/laundry/rates', { item: 'Shirt', price: 25 })).body.id;
    await admin('POST', '/api/admin/wallet/topup', { user_id: asha.id, amount: 100, method: 'cash' });
    await admin('POST', '/api/admin/wallet/topup', { user_id: ravi.id, amount: 60, method: 'upi' });
    // Ravi buys online: his wallet pays, Asha's stays
    const o = await ravi.c('POST', '/api/shop/orders', { items: [{ id: tea, qty: 1 }], payment: 'wallet' });
    assert.equal(o.status, 201);
    assert.equal((await ravi.c('GET', '/api/wallet')).body.balance, 20);
    assert.equal((await asha.c('GET', '/api/wallet')).body.balance, 100, 'the flatmate is not debited');
    // Ravi cannot spend Asha's money
    const short = await ravi.c('POST', '/api/shop/orders', { items: [{ id: tea, qty: 1 }], payment: 'wallet' });
    assert.equal(short.status, 409); assert.equal(short.body.error, SHORT(20));
    // Asha (same flat) cancels Ravi's order: the refund goes to Ravi, who paid
    assert.equal((await asha.c('POST', `/api/shop/orders/${o.body.id}/status`, { status: 'cancelled' })).status, 200);
    assert.equal((await ravi.c('GET', '/api/wallet')).body.balance, 60);
    assert.equal((await asha.c('GET', '/api/wallet')).body.balance, 100);
    assert.equal((await ravi.c('GET', '/api/wallet')).body.tx[0].kind, 'refund');
    // a counter sale on Ravi's card debits Ravi
    const sale = await shop.c('POST', '/api/shop/counter', { serial: 'BB02', items: [{ id: tea, qty: 1 }], payment: 'wallet' });
    assert.equal(sale.status, 201);
    assert.equal((await ravi.c('GET', '/api/wallet')).body.balance, 20);
    assert.equal((await asha.c('GET', '/api/wallet')).body.balance, 100);
    assert.ok((await asha.c('GET', '/api/notifications')).body.some(n => /paid from Ravi's wallet/.test(n.message)), 'the flat is told whose wallet paid');
    // every counter lookup shows the holder's own balance
    assert.equal((await shop.c('POST', '/api/card/lookup', { serial: 'BB02' })).body.wallet.balance, 20);
    assert.equal((await shop.c('POST', '/api/shop/card', { serial: 'BB02' })).body.wallet_balance, 20);
    // laundry at the counter on Ravi's card, refused when his own wallet is short even though Asha has money
    const lc = await laundry.c('POST', '/api/laundry/counter', { serial: 'BB02', lines: [{ item: shirt, qty: 1 }], payment: 'wallet' });
    assert.equal(lc.status, 409); assert.equal(lc.body.error, SHORT(20));
    // a laundry order paid by Asha and cancelled by Ravi is refunded to Asha
    const lo = await asha.c('POST', '/api/laundry/orders', { pickup_date: '2026-11-29', pickup_slot: 'morning', items: [{ id: shirt, qty: 2 }], payment: 'wallet' });
    assert.equal(lo.status, 201);
    assert.equal((await asha.c('GET', '/api/wallet')).body.balance, 50);
    assert.equal((await ravi.c('POST', `/api/laundry/orders/${lo.body.id}/status`, { status: 'cancelled' })).status, 200);
    assert.equal((await asha.c('GET', '/api/wallet')).body.balance, 100);
    assert.equal((await ravi.c('GET', '/api/wallet')).body.balance, 20);
    // the tenant sees only their own wallet; the owner sees both
    assert.equal((await ravi.c('GET', '/api/wallet')).body.household, undefined);
    assert.deepEqual((await asha.c('GET', '/api/wallet')).body.household.map(m => [m.user_id, m.resident_type, m.balance]), [[asha.id, 'owner', 100], [ravi.id, 'tenant', 20]]);
  } finally { t.close(); }
});

test('migration: rows of the old per-flat ledger go to the flat\'s earliest approved owner, once, and are audited', async () => {
  let t = await boot();
  const dir = t.dir, file = path.join(dir, 'w.db');
  let ids;
  try {
    const fam = await t.resident('Fam', 'f@x.test', 'A-1', 'family');
    const own = await t.resident('Owner', 'o@x.test', 'A-1');
    const ten = await t.resident('Tenant', 't@x.test', 'B-2', 'tenant');
    ids = { fam: fam.id, own: own.id, ten: ten.id };
  } finally { t.close(); }
  // Rebuild the old schema (no user_id) with per-flat rows, as a database from before 2026-12-05 would have.
  const db = new DatabaseSync(file);
  db.exec('DROP INDEX IF EXISTS wallet_tx_user; ALTER TABLE wallet_tx DROP COLUMN user_id');
  const ins = db.prepare("INSERT INTO wallet_tx(flat,amount,kind,method) VALUES(?,?,?,?)");
  ins.run('A-1', 400, 'topup', 'cash'); ins.run('A-1', -150, 'shop', null); ins.run('B-2', 90, 'topup', 'upi'); ins.run('Z-9', 10, 'topup', 'cash');
  db.close();
  // Re-open: the migration adds user_id and attributes the rows.
  const app = createApp({ dbFile: file, uploadDir: path.join(dir, 'up'), noTimers: true, clock: () => NOW });
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  try {
    const base = `http://localhost:${server.address().port}`;
    const login = async (email, password) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }); assert.equal(r.status, 200, email); const cookie = r.headers.get('set-cookie').split(';')[0]; return async url => (await fetch(base + url, { headers: { cookie } })).json(); };
    const own = await login('o@x.test', PW), fam = await login('f@x.test', PW), ten = await login('t@x.test', PW), adm = await login(ADMIN.email, ADMIN.password);
    assert.equal((await own('/api/wallet')).balance, 250, 'the owner gets the flat money even though the family member registered first');
    assert.equal((await own('/api/wallet')).tx.length, 2);
    assert.equal((await fam('/api/wallet')).balance, 0);
    assert.equal((await ten('/api/wallet')).balance, 90, 'no owner: the earliest approved resident');
    const audit = (await adm('/api/admin/audit')).filter(a => a.entity === 'wallet' && a.action === 'migrated_per_person');
    assert.equal(audit.length, 1); assert.match(audit[0].detail, /A-1 -> Owner/); assert.match(audit[0].detail, /B-2 -> Tenant/);
    const rows = new DatabaseSync(file);
    assert.deepEqual(rows.prepare('SELECT flat, user_id FROM wallet_tx ORDER BY id').all().map(r => [r.flat, r.user_id]), [['A-1', ids.own], ['A-1', ids.own], ['B-2', ids.ten], ['Z-9', null]]);
    rows.close();
  } finally { server.close(); }
  // A third start changes nothing and does not audit again.
  const again = createApp({ dbFile: file, uploadDir: path.join(dir, 'up'), noTimers: true, clock: () => NOW });
  const s2 = await new Promise(r => { const s = again.listen(0, () => r(s)); });
  s2.close();
  const chk = new DatabaseSync(file);
  assert.equal(chk.prepare("SELECT COUNT(*) AS n FROM audit WHERE action='migrated_per_person'").get().n, 1);
  chk.close();
});
