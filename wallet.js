// Community card wallet (2026-11-28, contract docs/card-wallet-api.md): a prepaid ledger per PERSON (since 2026-12-05; it was
// per flat before). Each resident has their own wallet on their own card. Money in is cash or UPI handed over in person to
// the committee or the wallet desk and recorded (no online gateway); money out is tuck shop and laundry. The balance is
// SUM(amount) WHERE user_id and never goes below 0: every debit checks it inside the same transaction. Every change is audited.

const money = v => Math.round(Number(v) * 100) / 100;
const KINDS = ['topup', 'shop', 'laundry', 'refund', 'adjust'];
const METHODS = ['cash', 'upi'];
const shortMsg = b => `Wallet balance is ₹${b}. Top up at the wallet desk or pay another way.`;

// Ledger helpers shared with services.js (wallet payments) and nfc.js (card views). Every helper takes the wallet owner's
// user id; the flat column is kept for reports and is filled from the owner's flat.
const ledger = ({ q, one, run }) => {
  const balance = userId => money(one('SELECT COALESCE(SUM(amount),0) AS b FROM wallet_tx WHERE user_id=?', Number(userId) || 0).b);
  const write = (userId, amount, kind, o = {}) => {
    const flat = o.flat ?? ((one('SELECT flat FROM users WHERE id=?', userId) || {}).flat || '');
    return Number(run('INSERT INTO wallet_tx(user_id,flat,amount,kind,method,ref_type,ref_id,note,by_user) VALUES(?,?,?,?,?,?,?,?,?)',
      userId, flat, money(amount), kind, o.method || null, o.ref_type || null, o.ref_id ?? null, o.note || null, o.by_user ?? null).lastInsertRowid);
  };
  // Call inside atomic(): throws { status: 409, message } when the person cannot pay, so the whole order rolls back.
  const debit = (userId, amount, kind, o = {}) => {
    const b = balance(userId);
    if (b - money(amount) < -1e-9) { const e = new Error(shortMsg(b)); e.status = 409; e.wallet = true; throw e; }
    return write(userId, -Math.abs(amount), kind, o);
  };
  const history = (userId, n = 50) => q('SELECT id, amount, kind, method, note, created_at FROM wallet_tx WHERE user_id=? ORDER BY id DESC LIMIT ?', Number(userId) || 0, n);
  // Who paid for an order (the owner of its debit row), so a refund goes back to the same person.
  const payer = (refType, refId) => { const r = one('SELECT user_id FROM wallet_tx WHERE ref_type=? AND ref_id=? AND amount<0 AND user_id IS NOT NULL ORDER BY id LIMIT 1', refType, refId); return r ? r.user_id : null; };
  return { balance, write, debit, history, payer };
};

module.exports = function mountWallet(app, c) {
  const { q, one, run, log, notify, auth, admin, governance, str } = c;
  const W = ledger(c);
  const bad = (res, msg) => res.status(400).json({ error: msg });
  const atomic = fn => { run('BEGIN'); try { const v = fn(); run('COMMIT'); return v; } catch (e) { run('ROLLBACK'); throw e; } };
  // Only approved residents with a flat have a wallet.
  const person = id => (Number.isInteger(Number(id)) && Number(id) > 0
    ? one("SELECT id, name, flat, resident_type FROM users WHERE id=? AND role='resident' AND status='approved' AND flat IS NOT NULL AND flat!=''", Number(id)) : undefined);
  const view = u => ({ user_id: u.id, name: u.name, flat: u.flat, resident_type: u.resident_type || null, balance: W.balance(u.id), tx: W.history(u.id) });

  // Whose wallet: {user_id} or {serial} (a tapped card resolves to its holder). A flat alone is not enough any more.
  // Returns { u } or { code, error }.
  const target = (b, verb) => {
    const choose = `Choose the person whose wallet to ${verb}`;
    if (b.user_id != null && b.user_id !== '') {
      const u = person(b.user_id);
      return u ? { u } : { code: 400, error: 'Only approved residents have a wallet' };
    }
    if (b.serial != null && b.serial !== '') {
      const got = app.locals.resolveCard(b.serial);
      if (got.error) return { code: got.code, error: got.error };
      const u = got.h.role === 'resident' ? person(got.h.id) : undefined;
      return u ? { u } : { code: 400, error: 'This card is not a resident card' };
    }
    return { code: 400, error: choose };
  };

  // The resident's own wallet. The flat owner also sees each household member's balance.
  app.get('/api/wallet', auth, (req, res) => {
    const u = req.user.role === 'resident' && req.user.flat ? person(req.user.id) : undefined;
    if (!u) return res.status(403).json({ error: 'Residents with a flat only' });
    const out = view(u);
    delete out.resident_type;
    if (u.resident_type === 'owner') {
      out.household = q("SELECT id, name, resident_type FROM users WHERE role='resident' AND status='approved' AND flat=? ORDER BY (id=?) DESC, name", u.flat, u.id)
        .map(m => ({ user_id: m.id, name: m.name, resident_type: m.resident_type || null, balance: W.balance(m.id) }));
    }
    res.json(out);
  });

  // Wallet desk: the committee, or a non-resident account the head or sysadmin assigned (users.wallet_desk = 1).
  // Assigned people may record top-ups and see balances; adjustments stay with governance.
  const walletDesk = (req, res, next) => (req.user.role === 'admin' || (req.user.role !== 'resident' && req.user.wallet_desk) ? next() : res.status(403).json({ error: 'Only the committee or the wallet desk can do this' }));
  // One row per approved resident, sorted by flat then name; balance 0 when nothing was recorded.
  const balances = () => {
    const cards = {};
    for (const g of q("SELECT g.user_id, g.serial FROM gate_cards g JOIN users u ON u.id=g.user_id WHERE g.active=1 AND u.role='resident' ORDER BY g.id")) (cards[g.user_id] = cards[g.user_id] || []).push(g.serial);
    return q(`SELECT u.id, u.name, u.flat, u.resident_type, COALESCE(SUM(w.amount),0) AS balance, MAX(w.created_at) AS last_at
        FROM users u LEFT JOIN wallet_tx w ON w.user_id=u.id
        WHERE u.role='resident' AND u.status='approved' AND u.flat IS NOT NULL AND u.flat!=''
        GROUP BY u.id ORDER BY u.flat, u.name, u.id`)
      .map(r => ({ user_id: r.id, name: r.name, flat: r.flat, resident_type: r.resident_type || null, cards: cards[r.id] || [], balance: money(r.balance), last_at: r.last_at || null }));
  };
  const oneWallet = (req, res) => {
    const u = person(req.params.id);
    if (!u) return res.status(404).json({ error: 'No wallet for that person' });
    res.json(view(u));
  };
  const perFlatGone = (req, res) => res.status(410).json({ error: 'Wallets are per person now. Use /wallets/user/:id.' });

  // Record money handed over in person (cash or UPI) for one person: give user_id, or tap their card.
  const topup = (req, res) => {
    const b = req.body || {}, amount = Number(b.amount), method = b.method;
    if (!Number.isFinite(amount) || amount < 1 || amount > 50000) return bad(res, 'Top up from ₹1 to ₹50000');
    if (!METHODS.includes(method)) return bad(res, 'Choose cash or UPI');
    const t = target(b, 'top up');
    if (t.error) return res.status(t.code).json({ error: t.error });
    const u = t.u, amt = money(amount), label = method === 'upi' ? 'UPI' : 'cash', desk = req.user.role !== 'admin', ref = str(b.reference, 120);
    const txId = W.write(u.id, amt, 'topup', { method, note: ref || null, by_user: req.user.id, flat: u.flat });
    log(req.user.id, 'wallet', txId, 'topup', `${u.name} (flat ${u.flat}): +${amt} ${method}${ref ? ' ref ' + ref : ''}${desk ? ` (wallet desk: ${req.user.name})` : ''}`);
    notify(u.id, `₹${amt} added to your wallet (${label})`);
    res.status(201).json({ user_id: u.id, name: u.name, flat: u.flat, balance: W.balance(u.id), tx_id: txId });
  };

  // Committee: every resident's wallet, one person's history, top-up.
  app.get('/api/admin/wallets', auth, admin, (req, res) => res.json(balances()));
  app.get('/api/admin/wallets/user/:id', auth, admin, oneWallet);
  app.get('/api/admin/wallets/:flat', auth, admin, perFlatGone);
  app.post('/api/admin/wallet/topup', auth, admin, topup);

  // The same for the people on wallet desk duty (non-residents; the auth allow-list lets flagged users reach these).
  app.get('/api/wallet-desk/wallets', auth, walletDesk, (req, res) => res.json(balances()));
  app.get('/api/wallet-desk/wallets/user/:id', auth, walletDesk, oneWallet);
  app.get('/api/wallet-desk/wallets/:flat', auth, walletDesk, perFlatGone);
  app.post('/api/wallet-desk/topup', auth, walletDesk, topup);
  // A tapped card at the wallet desk: whose it is and their own balance (nothing else about the holder).
  app.post('/api/wallet-desk/lookup', auth, walletDesk, (req, res) => {
    const got = app.locals.resolveCard((req.body || {}).serial);
    if (got.error) return res.status(got.code).json({ error: got.error });
    const u = got.h.role === 'resident' ? person(got.h.id) : undefined;
    if (!u) return bad(res, 'This card is not a resident card');
    res.json({ user_id: u.id, name: u.name, flat: u.flat, wallet: { balance: W.balance(u.id) } });
  });

  // Who is on wallet desk duty (committee can see; head or sysadmin assigns). Candidates: approved non-resident accounts.
  const deskRow = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, position: u.role === 'admin' ? (u.position || 'sysadmin') : null, department: u.role === 'staff' ? (u.department || 'maintenance') : null, wallet_desk: !!u.wallet_desk });
  app.get('/api/admin/wallet-desk', auth, admin, (req, res) => res.json(q("SELECT id, name, email, role, position, department, wallet_desk FROM users WHERE role!='resident' AND status='approved' ORDER BY wallet_desk DESC, role, name").map(deskRow)));
  app.put('/api/admin/users/:id/wallet-desk', auth, admin, governance, (req, res) => {
    const b = req.body || {};
    if (typeof b.on !== 'boolean') return bad(res, 'Say on: true or on: false');
    const u = one('SELECT * FROM users WHERE id=?', Number(req.params.id));
    if (!u) return res.status(404).json({ error: 'Account not found' });
    if (u.role === 'resident') return bad(res, 'Residents cannot be on the wallet desk. Choose a staff, guard, shop, laundry or committee account.');
    if (b.on && u.status !== 'approved') return bad(res, 'That account is not active');
    if (!!u.wallet_desk === b.on) return res.json(deskRow(u));
    run('UPDATE users SET wallet_desk=? WHERE id=?', b.on ? 1 : 0, u.id);
    log(req.user.id, 'user', u.id, b.on ? 'wallet_desk_assigned' : 'wallet_desk_removed', `${u.name} (${u.role})`);
    notify(u.id, b.on ? 'You can now record wallet top-ups at the wallet desk' : 'You are no longer on the wallet desk');
    res.json(deskRow({ ...u, wallet_desk: b.on ? 1 : 0 }));
  });

  // Corrections (head of committee or sysadmin): one person's wallet, signed amount with a reason; never below 0.
  app.post('/api/admin/wallet/adjust', auth, admin, governance, (req, res) => {
    const b = req.body || {}, amount = money(b.amount), note = str(b.note, 200);
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 50000) return bad(res, 'Give an amount other than 0 (up to ₹50000 either way)');
    if (!note) return bad(res, 'Say why the wallet is adjusted');
    const t = target({ user_id: b.user_id }, 'adjust');
    if (t.error) return res.status(t.code).json({ error: t.error });
    const u = t.u;
    let txId;
    try {
      txId = atomic(() => {
        const bal = W.balance(u.id);
        if (bal + amount < -1e-9) { const e = new Error(`Wallet balance is ₹${bal}; this adjustment would take it below ₹0`); e.status = 409; e.wallet = true; throw e; }
        return W.write(u.id, amount, 'adjust', { note, by_user: req.user.id, flat: u.flat });
      });
    } catch (e) { if (e.wallet) return res.status(409).json({ error: e.message }); throw e; }
    log(req.user.id, 'wallet', txId, 'adjust', `${u.name} (flat ${u.flat}): ${amount > 0 ? '+' : ''}${amount} (${note})`);
    notify(u.id, `Your wallet was adjusted by ₹${amount} by the committee: ${note}`);
    res.status(201).json({ user_id: u.id, name: u.name, flat: u.flat, balance: W.balance(u.id) });
  });

  // One lookup for every counter: who carries this card, and what the counter needs to know.
  app.post('/api/card/lookup', auth, (req, res) => {
    const r = req.user.role;
    if (!['guard', 'admin', 'shop', 'laundry'].includes(r)) return res.status(403).json({ error: 'Not allowed for this account' });
    const got = app.locals.resolveCard((req.body || {}).serial);
    if (got.error) return res.status(got.code).json({ error: got.error });
    const h = got.h, isRes = h.role === 'resident' && !!h.flat;
    const used = isRes && app.locals.creditUsed ? app.locals.creditUsed(h.flat) : 0;
    res.json({ id: h.id, name: h.name, role: h.role, flat: h.flat || null, department: h.role === 'staff' ? (h.department || 'maintenance') : null, frozen: !!h.frozen,
      wallet: isRes ? { balance: W.balance(h.id) } : null,
      credit: isRes ? { used, limit: c.creditLimit ? c.creditLimit() : null } : null,
      parcels_waiting: ['guard', 'admin'].includes(r) ? (h.flat ? one("SELECT COUNT(*) AS n FROM parcels WHERE flat=? AND status='waiting'", h.flat).n : 0) : null });
  });
  return W;
};
module.exports.ledger = ledger;
module.exports.KINDS = KINDS;
module.exports.shortMsg = shortMsg;
