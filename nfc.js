// NFC gate cards (2026-11-25, contract docs/nfc-api.md). The guard registers a card to a person; tapping it at the
// gate checks them in, the next tap checks them out, with timestamps. For staff, the tap also starts or ends the shift.
// Cards are read by Web NFC (Chrome on Android) or a USB reader that types the card number. Every change is audited.

// Separators (space : - .) are dropped; anything else that is not hex makes the number invalid (no silent collisions).
const normSerial = s => { const v = String(s || '').toUpperCase().replace(/[\s:.\-]/g, ''); return /^[0-9A-F]*$/.test(v) ? v : ''; };

// A frozen card (its owner froze it, e.g. when lost) is refused everywhere a card is accepted (docs/card-wallet-api.md).
const FROZEN = 'This card is frozen. Its owner can unfreeze it under Profile > My community card.';
const { ledger } = require('./wallet');
const crypto = require('crypto');

// ---------- phone pass (2026-12-05, docs/nfc-api.md "Phone as a card"). A resident's Android phone running the Flutter app
// emulates an NFC Forum Type 4 tag whose NDEF message carries `sahyadri:pass/<token>`. The token is opaque, random,
// short-lived and single use; the server resolves it to the holder's active card serial, so every reader route runs
// exactly the plastic-card logic. Tokens start with P and are not hex, so a token can never be mistaken for a card number.
const PASS_RE = /^P[A-Z2-7]{32}$/;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const base32 = buf => { let bits = 0, v = 0, out = ''; for (const b of buf) { v = ((v << 8) | b) & 0xffff; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits) out += B32[(v << (5 - bits)) & 31]; return out; };
const asPass = v => { const t = typeof v === 'string' ? v.trim().toUpperCase() : ''; return PASS_RE.test(t) ? t : ''; };
const hashPass = t => crypto.createHash('sha256').update(t).digest('hex');
const PASS_TTL_MS = 60e3; // the phone must be tapped within 60 s of issue
const PASS_HOLD_MS = 5 * 60e3; // after the first tap, the same reader may finish (lookup, then the sale) within 5 minutes
const PASS_RATE = 10; // issues per person per minute (the phone refreshes every ~45 s)
const PASS_AGAIN = 'open the Phone card screen and tap again';
// A phone emulating a card shows a random NFC ID (ISO 14443-3 random UID: 4 bytes starting 08) that changes on every tap.
const looksLikePhone = s => /^08[0-9A-F]{6}$/.test(s);
const UNKNOWN_PHONE = ' This looks like a phone (its NFC ID is random): open the Phone card screen in the Sahyadri app, or use the plastic card.';
const WALLET_TEXT = w => ({ topup: `Top-up (${w.method === 'upi' ? 'UPI' : 'cash'})`, shop: 'Paid at the tuck shop', laundry: 'Paid for laundry', refund: 'Refund to the wallet', adjust: 'Wallet adjusted by the committee' }[w.kind] || 'Wallet');

module.exports = function mountNfc(app, c) {
  const { q, one, run, log, notify, auth, str } = c;
  const W = ledger(c);
  const desk = (req, res, next) => (['guard', 'admin'].includes(req.user.role) ? next() : res.status(403).json({ error: 'Guards and the committee only' }));
  const PERSON = "u.id, u.name, u.role, u.flat, u.department, u.resident_type";
  const WORKERS = ['staff', 'shop', 'laundry'];
  const clock = c.clock || (() => new Date());
  const now = () => clock().getTime();

  // ---------- phone pass. Tokens are ephemeral, so the table lives here and is pruned; only SHA-256 hashes are stored.
  run(`CREATE TABLE IF NOT EXISTS phone_passes(
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), card_id INTEGER NOT NULL REFERENCES gate_cards(id),
    token_hash TEXT NOT NULL UNIQUE, created_ms INTEGER NOT NULL, expires_ms INTEGER NOT NULL,
    reader_id INTEGER, bound_ms INTEGER, used_ms INTEGER)`);
  run('CREATE INDEX IF NOT EXISTS phone_passes_user ON phone_passes(user_id, created_ms)');

  // Any approved person with an active, unfrozen community card. A card is required (the safer choice): freezing,
  // replacing or retiring the card also stops the phone. The token is returned once.
  app.post('/api/me/phone-pass', auth, (req, res) => {
    const u = req.user, t = now();
    if (one('SELECT COUNT(*) AS n FROM phone_passes WHERE user_id=? AND created_ms>?', u.id, t - 60e3).n >= PASS_RATE) return res.status(429).json({ error: 'Too many phone passes. Wait a minute and try again.' });
    const card = one('SELECT id, frozen FROM gate_cards WHERE user_id=? AND active=1 ORDER BY id DESC LIMIT 1', u.id);
    if (!card) return res.status(409).json({ error: 'You have no active community card. Ask the committee or the gate desk to issue one first.' });
    if (card.frozen) return res.status(403).json({ error: FROZEN });
    run('DELETE FROM phone_passes WHERE created_ms<?', t - 2 * 86400e3);
    const dayStart = Math.floor(t / 86400e3) * 86400e3; // UTC day
    const firstToday = !one('SELECT 1 AS x FROM phone_passes WHERE user_id=? AND created_ms>=? LIMIT 1', u.id, dayStart);
    const token = 'P' + base32(crypto.randomBytes(20)), exp = t + PASS_TTL_MS;
    const r = run('INSERT INTO phone_passes(user_id,card_id,token_hash,created_ms,expires_ms) VALUES(?,?,?,?,?)', u.id, card.id, hashPass(token), t, exp);
    // Issuing is audited once per person per day (the phone refreshes every ~45 s); every use is audited in redeem().
    if (firstToday) log(u.id, 'phone_pass', r.lastInsertRowid, 'issued', 'first phone pass today (later ones today are not audited)');
    res.status(201).json({ token, expires_at: new Date(exp).toISOString(), ttl_seconds: PASS_TTL_MS / 1000 });
  });

  // Every route that accepts a card serial also accepts a phone pass: `{pass}` in the body (or the token in `serial`, as the
  // web card boxes send it), or the token in place of :serial in GET /api/parcels/card/:serial.
  // act: a state change; it consumes the pass, once, and only when it succeeds. Lookups bind the pass to the reader.
  // who: mirrors the route's own role check (the route checks again); anyone else falls through to the route's 403.
  const onWalletDesk = u => u.role === 'admin' || (u.role !== 'resident' && !!u.wallet_desk);
  const roles = (...r) => u => r.includes(u.role);
  const PASS_ROUTES = [
    { m: 'POST', re: /^\/api\/gate\/tap$/, act: true, who: roles('guard', 'admin'), what: 'gate tap' },
    { m: 'POST', re: /^\/api\/card\/lookup$/, who: roles('guard', 'admin', 'shop', 'laundry'), what: 'card lookup' },
    { m: 'POST', re: /^\/api\/shop\/card$/, who: roles('shop'), what: 'tuck shop lookup' },
    { m: 'POST', re: /^\/api\/shop\/counter$/, act: true, who: roles('shop'), what: 'tuck shop counter sale' },
    { m: 'POST', re: /^\/api\/laundry\/counter$/, act: true, who: roles('laundry'), what: 'laundry counter' },
    { m: 'POST', re: /^\/api\/parcels\/\d+\/collect$/, act: true, who: roles('guard', 'admin'), what: 'parcel collection' },
    { m: 'GET', re: /^\/api\/parcels\/card\/([^/]+)$/, param: true, who: roles('guard', 'admin', 'staff'), what: 'parcels lookup' },
    { m: 'POST', re: /^\/api\/events\/\d+\/checkin$/, act: true, who: roles('guard', 'admin'), what: 'event check-in' },
    { m: 'POST', re: /^\/api\/admin\/wallet\/topup$/, act: true, who: roles('admin'), what: 'wallet top-up' },
    { m: 'POST', re: /^\/api\/wallet-desk\/topup$/, act: true, who: onWalletDesk, what: 'wallet top-up (wallet desk)' },
    { m: 'POST', re: /^\/api\/wallet-desk\/lookup$/, who: onWalletDesk, what: 'wallet desk lookup' },
  ];
  // { id, serial } or { code, error }. First presentation: within the 60 s TTL; it binds the pass to that reader account.
  // Later presentations: the same reader, within 5 minutes of the first, not yet consumed. Every outcome is audited.
  const redeem = (token, reader, spec) => {
    const p = one('SELECT p.*, u.name FROM phone_passes p JOIN users u ON u.id=p.user_id WHERE p.token_hash=?', hashPass(token));
    const t = now();
    const no = (code, error, why) => { log(reader.id, 'phone_pass', p ? p.id : null, 'rejected', `${spec.what}: ${why}${p ? ' (' + p.name + ')' : ''}`); return { code, error }; };
    if (!p) return no(404, `Phone pass not recognised: ${PASS_AGAIN}`, 'unknown token');
    if (p.used_ms) return no(409, `Phone pass already used: ${PASS_AGAIN}`, 'already used');
    if (p.reader_id == null) {
      if (t > p.expires_ms) return no(410, `Phone pass expired: ${PASS_AGAIN}`, 'expired');
      run('UPDATE phone_passes SET reader_id=?, bound_ms=? WHERE id=? AND reader_id IS NULL', reader.id, t, p.id);
    } else if (p.reader_id !== reader.id) return no(409, `Phone pass already used: ${PASS_AGAIN}`, 'used at another desk');
    else if (t > p.bound_ms + PASS_HOLD_MS) return no(410, `Phone pass expired: ${PASS_AGAIN}`, 'expired after the first tap');
    const g = one('SELECT serial FROM gate_cards WHERE id=? AND user_id=? AND active=1', p.card_id, p.user_id);
    if (!g) return no(410, `Phone pass no longer valid (the card was replaced or retired): ${PASS_AGAIN}`, 'card no longer active');
    log(reader.id, 'phone_pass', p.id, spec.act ? 'used' : 'looked_up', `${spec.what}: ${p.name}`);
    return { id: p.id, serial: g.serial };
  };
  app.use((req, res, next) => {
    const spec = PASS_ROUTES.find(r => r.m === req.method && r.re.test(req.path));
    if (!spec) return next();
    const b = req.body || {};
    let raw;
    if (spec.param) { try { raw = decodeURIComponent(req.path.match(spec.re)[1]); } catch { return next(); } if (!asPass(raw)) return next(); }
    else if (b.pass != null && b.pass !== '') raw = b.pass;
    else if (asPass(b.serial)) raw = b.serial;
    else return next(); // a plastic card: unchanged
    const token = asPass(raw);
    auth(req, res, () => {
      if (!spec.who(req.user)) return next(); // the route answers with its own 403
      if (!token) return res.status(400).json({ error: `That is not a phone pass: ${PASS_AGAIN}` });
      const got = redeem(token, req.user, spec);
      if (got.error) return res.status(got.code).json({ error: got.error });
      if (spec.param) req.url = req.url.replace(req.path.match(spec.re)[1], got.serial);
      else { b.serial = got.serial; delete b.pass; }
      // The card number is never echoed back for a phone pass. An action consumes the pass when it succeeds.
      const json = res.json.bind(res);
      res.json = o => {
        if (spec.act && res.statusCode < 400) run('UPDATE phone_passes SET used_ms=? WHERE id=? AND used_ms IS NULL', now(), got.id);
        if (o && typeof o === 'object' && o.serial === got.serial) o = { ...o, serial: undefined, phone_pass: true };
        return json(o);
      };
      next();
    });
  });

  // People the guard can give a card to: approved residents and staff (minimum fields only).
  // With q: the 20 best matches (search). Without q: everyone, up to 500, for the "Who carries this card?" dropdown.
  app.get('/api/gate/people', auth, desk, (req, res) => {
    const s = str(req.query.q, 60).toLowerCase(), term = `%${s}%`;
    res.json(q(`SELECT ${PERSON} FROM users u WHERE u.status='approved' AND u.role IN ('resident','staff','shop','laundry')
      AND (lower(u.name) LIKE ? OR lower(COALESCE(u.flat,'')) LIKE ?) ORDER BY u.name LIMIT ${s ? 20 : 500}`, term, term));
  });
  app.get('/api/gate/cards', auth, desk, (req, res) => {
    res.json(q(`SELECT u.id AS user_id, u.name, u.role, u.flat, u.department, u.resident_type, g.id, g.serial, g.label, g.active, g.frozen, g.created_at FROM gate_cards g JOIN users u ON u.id=g.user_id ORDER BY g.active DESC, u.name`)
      .map(x => ({ ...x, active: !!x.active, frozen: !!x.frozen })));
  });
  app.post('/api/gate/cards', auth, desk, (req, res) => {
    const b = req.body || {}, serial = normSerial(b.serial);
    if (serial.length < 4 || serial.length > 40) return res.status(400).json({ error: 'Tap the card, or type its number (4 to 40 hex characters)' });
    const u = one("SELECT id, name FROM users WHERE id=? AND status='approved' AND role IN ('resident','staff','shop','laundry')", Number(b.user_id));
    if (!u) return res.status(400).json({ error: 'Choose the person who will carry this card' });
    const taken = one('SELECT g.id, u.name FROM gate_cards g JOIN users u ON u.id=g.user_id WHERE g.serial=? AND g.active=1', serial);
    if (taken) return res.status(409).json({ error: `This card already belongs to ${taken.name}` });
    run('UPDATE gate_cards SET active=0 WHERE user_id=? AND active=1', u.id); // one active card per person
    run('DELETE FROM gate_cards WHERE serial=? AND active=0', serial);
    const r = run('INSERT INTO gate_cards(serial,user_id,label,created_by) VALUES(?,?,?,?)', serial, u.id, str(b.label, 60) || null, req.user.id);
    log(req.user.id, 'gate_card', r.lastInsertRowid, 'registered', `${serial} for ${u.name}`);
    notify(u.id, 'A gate card has been registered for you. Tap it at the gate when you come in and when you leave.');
    res.status(201).json({ id: Number(r.lastInsertRowid), serial });
  });
  app.delete('/api/gate/cards/:id', auth, desk, (req, res) => {
    const g = one('SELECT * FROM gate_cards WHERE id=? AND active=1', req.params.id);
    if (!g) return res.status(404).json({ error: 'Card not found' });
    run('UPDATE gate_cards SET active=0 WHERE id=?', g.id);
    log(req.user.id, 'gate_card', g.id, 'deactivated', g.serial);
    res.json({ ok: true });
  });

  // A tap toggles in/out for the card holder.
  app.post('/api/gate/tap', auth, desk, (req, res) => {
    const serial = normSerial((req.body || {}).serial);
    const g = serial && one(`SELECT g.id AS card_id, g.frozen, u.status, ${PERSON} FROM gate_cards g JOIN users u ON u.id=g.user_id WHERE g.serial=? AND g.active=1`, serial);
    if (g && g.frozen) {
      run("INSERT INTO gate_log(kind,subject,flat,result,reason,guard_id) VALUES('card',?,?,'denied','Card frozen',?)", g.name, g.flat || null, req.user.id);
      return res.status(403).json({ error: FROZEN, serial });
    }
    // Only approved people get in: a suspended, removed or not-yet-approved holder is refused and logged.
    if (g && g.status !== 'approved') {
      run("INSERT INTO gate_log(kind,subject,flat,result,reason,guard_id) VALUES('card',?,?,'denied',?,?)", g.name, g.flat || null, g.status === 'pending' ? 'Not yet approved' : 'Account ' + g.status, req.user.id);
      return res.status(403).json({ error: `${g.name}'s account is ${g.status === 'pending' ? 'not approved yet' : g.status}. Do not let them in on this card.`, serial });
    }
    if (!g) {
      run("INSERT INTO gate_log(kind,subject,result,reason,guard_id) VALUES('card',?,'denied','Unknown card',?)", serial || '-', req.user.id);
      return res.status(404).json({ error: 'Unknown card. Register it first.' + (looksLikePhone(serial) ? UNKNOWN_PHONE : ''), serial });
    }
    const last = one('SELECT direction FROM gate_presence WHERE user_id=? ORDER BY id DESC LIMIT 1', g.id);
    const direction = last && last.direction === 'in' ? 'out' : 'in';
    const r = run('INSERT INTO gate_presence(user_id,card_id,direction,guard_id) VALUES(?,?,?,?)', g.id, g.card_id, direction, req.user.id);
    run("INSERT INTO gate_log(kind,subject,flat,result,guard_id) VALUES('card',?,?,?,?)", g.name, g.flat || null, direction === 'in' ? 'allowed' : 'exit', req.user.id);
    // Staff: the card is also their attendance.
    let shift = null;
    if (WORKERS.includes(g.role)) {
      const open = one('SELECT id FROM staff_shifts WHERE user_id=? AND punch_out IS NULL', g.id);
      if (direction === 'in' && !open) { run('INSERT INTO staff_shifts(user_id) VALUES(?)', g.id); shift = 'started'; }
      if (direction === 'out' && open) { run("UPDATE staff_shifts SET punch_out=datetime('now') WHERE id=?", open.id); shift = 'ended'; }
      if (shift) log(g.id, 'shift', null, shift === 'started' ? 'punch_in' : 'punch_out', 'gate card');
    }
    log(req.user.id, 'gate_presence', r.lastInsertRowid, direction === 'in' ? 'checked_in' : 'checked_out', g.name);
    const at = one('SELECT at FROM gate_presence WHERE id=?', r.lastInsertRowid).at;
    res.json({ direction, at, shift, person: { id: g.id, name: g.name, role: g.role, flat: g.flat, department: g.department } });
  });

  // ---------- the card is each person's community ID: issued at onboarding, tied to money and activity
  const ISSUE_ROLES = "('resident','staff','shop','laundry','guard','it','admin')";
  const issue = (serial, userId, byId) => {
    serial = normSerial(serial);
    if (serial.length < 4 || serial.length > 40) return [400, 'Tap the card, or type its number (4 to 40 hex characters)'];
    const u = one(`SELECT id, name FROM users WHERE id=? AND role IN ${ISSUE_ROLES} AND status IN ('approved','pending')`, userId);
    if (!u) return [404, 'Person not found'];
    const taken = one('SELECT u.name, g.user_id FROM gate_cards g JOIN users u ON u.id=g.user_id WHERE g.serial=? AND g.active=1', serial);
    if (taken) return taken.user_id === u.id ? [200, serial] : [409, `This card already belongs to ${taken.name}`];
    run('UPDATE gate_cards SET active=0 WHERE user_id=? AND active=1', u.id); // one card per person: a new card replaces the old one
    run('DELETE FROM gate_cards WHERE serial=? AND active=0', serial);
    const r = run('INSERT INTO gate_cards(serial,user_id,created_by) VALUES(?,?,?)', serial, u.id, byId);
    log(byId, 'gate_card', r.lastInsertRowid, 'issued', `${serial} to ${u.name}`);
    notify(u.id, 'Your community card is ready. Tap it at the gate, at the tuck shop and for your shifts.');
    return [201, serial];
  };
  // The committee issues a card while onboarding someone (verification or a new account).
  app.post('/api/admin/users/:id/card', auth, (req, res, next) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Committee only' })), (req, res) => {
    const [code, v] = issue((req.body || {}).serial, Number(req.params.id), req.user.id);
    return code >= 400 ? res.status(code).json({ error: v }) : res.status(code).json({ serial: v });
  });
  // One timeline per person: gate, purchases, laundry, payments, bookings and shifts. Orders and dues are per flat; the wallet is the person's own.
  const activity = u => {
    const ev = [];
    for (const p of q('SELECT direction, at FROM gate_presence WHERE user_id=? ORDER BY id DESC LIMIT 15', u.id)) ev.push({ at: p.at, kind: 'gate', icon: p.direction === 'in' ? 'sign-in' : 'sign-out', text: p.direction === 'in' ? 'Checked in at the gate' : 'Checked out at the gate' });
    for (const s of q('SELECT punch_in, punch_out FROM staff_shifts WHERE user_id=? ORDER BY id DESC LIMIT 10', u.id)) { ev.push({ at: s.punch_in, kind: 'shift', icon: 'clock-user', text: 'Shift started' }); if (s.punch_out) ev.push({ at: s.punch_out, kind: 'shift', icon: 'clock-user', text: 'Shift ended' }); }
    if (u.flat) {
      for (const o of q('SELECT id, total, payment, fulfilment, status, created_at FROM shop_orders WHERE flat=? ORDER BY id DESC LIMIT 10', u.flat)) ev.push({ at: o.created_at, kind: 'shop', icon: 'shopping-bag', text: `Tuck shop #${o.id} (${o.fulfilment === 'counter' ? 'at the counter' : o.status})`, amount: o.total, payment: o.payment });
      for (const o of q('SELECT id, total, payment, status, created_at FROM laundry_orders WHERE flat=? ORDER BY id DESC LIMIT 10', u.flat)) ev.push({ at: o.created_at, kind: 'laundry', icon: 't-shirt', text: `Laundry #${o.id} (${o.status.replace('_', ' ')})`, amount: o.total, payment: o.payment });
      for (const p of q('SELECT p.amount, p.method, p.created_at, d.title FROM due_payments p JOIN dues d ON d.id=p.due_id WHERE d.flat=? ORDER BY p.id DESC LIMIT 10', u.flat)) ev.push({ at: p.created_at, kind: 'payment', icon: 'receipt', text: `Paid: ${p.title}`, amount: p.amount, payment: p.method });
      for (const w of q('SELECT amount, kind, method, created_at FROM wallet_tx WHERE user_id=? ORDER BY id DESC LIMIT 10', u.id)) ev.push({ at: w.created_at, kind: 'wallet', icon: 'wallet', text: WALLET_TEXT(w), amount: w.amount });
      for (const b of q("SELECT b.date, b.start, a.name, b.created_at FROM amenity_bookings b JOIN amenities a ON a.id=b.amenity_id WHERE b.flat=? AND b.status='booked' ORDER BY b.id DESC LIMIT 5", u.flat)) ev.push({ at: b.created_at, kind: 'booking', icon: 'calendar-check', text: `Booked ${b.name} for ${b.date} ${b.start}` });
    }
    ev.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const money = u.flat ? (() => {
      const dues = q('SELECT d.amount, (SELECT COALESCE(SUM(amount),0) FROM due_payments WHERE due_id=d.id) AS paid, d.title FROM dues d WHERE d.flat=?', u.flat);
      const bal = dues.reduce((t, d) => t + Math.max(0, d.amount - d.paid), 0);
      const credit = dues.filter(d => /^(Tuck shop order|Laundry) #/.test(d.title)).reduce((t, d) => t + Math.max(0, d.amount - d.paid), 0);
      return { balance: Math.round(bal * 100) / 100, credit_used: Math.round(credit * 100) / 100, credit_limit: c.creditLimit ? c.creditLimit() : null };
    })() : null;
    const cards = q('SELECT id, serial, frozen, created_at FROM gate_cards WHERE user_id=? AND active=1', u.id).map(x => ({ ...x, frozen: !!x.frozen }));
    return { cards, frozen: cards.some(x => x.frozen), wallet: u.role === 'resident' && u.flat ? { balance: W.balance(u.id) } : null, money, activity: ev.slice(0, 30) };
  };
  app.get('/api/me/card', auth, (req, res) => res.json(activity(req.user)));
  // The holder freezes (lost card) or unfreezes their own active card.
  app.post('/api/me/card/freeze', auth, (req, res) => {
    const f = (req.body || {}).frozen;
    if (typeof f !== 'boolean') return res.status(400).json({ error: 'Say frozen: true or false' });
    const cards = q('SELECT id, serial FROM gate_cards WHERE user_id=? AND active=1', req.user.id);
    if (!cards.length) return res.status(404).json({ error: 'You have no active community card' });
    run('UPDATE gate_cards SET frozen=? WHERE user_id=? AND active=1', f ? 1 : 0, req.user.id);
    for (const x of cards) log(req.user.id, 'gate_card', x.id, f ? 'card_frozen' : 'card_unfrozen', x.serial);
    res.json({ frozen: f });
  });
  app.get('/api/admin/users/:id/card', auth, (req, res, next) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Committee only' })), (req, res) => {
    const u = one(`SELECT id, name, role, flat FROM users WHERE id=? AND role IN ${ISSUE_ROLES}`, req.params.id);
    if (!u) return res.status(404).json({ error: 'Person not found' });
    res.json({ name: u.name, ...activity(u) });
  });
  // Card lookup for the shop counter: who is this, and how much credit is left for the flat.
  // Approved holder of an active card; `frozen` is included so every caller that accepts cards can refuse it with FROZEN.
  const holder = serial => { const s = normSerial(serial); return s ? one(`SELECT u.id, u.name, u.role, u.flat, u.department, g.frozen FROM gate_cards g JOIN users u ON u.id=g.user_id WHERE g.serial=? AND g.active=1 AND u.status='approved'`, s) : undefined; };
  // Strict resolver for the counters: { h } or { code, error } (unknown 404, frozen 403, holder not approved 403).
  const resolveCard = serial => {
    const s = normSerial(serial);
    const g = s && one('SELECT u.id, u.name, u.role, u.flat, u.department, u.status, g.frozen FROM gate_cards g JOIN users u ON u.id=g.user_id WHERE g.serial=? AND g.active=1', s);
    if (!g) return { code: 404, error: 'Unknown card. Register it at the gate desk.' + (looksLikePhone(s) ? UNKNOWN_PHONE : '') };
    if (g.frozen) return { code: 403, error: FROZEN };
    if (g.status !== 'approved') return { code: 403, error: `${g.name}'s account is ${g.status === 'pending' ? 'not approved yet' : g.status}. This card cannot be used.` };
    return { h: g };
  };
  app.post('/api/shop/card', auth, (req, res) => {
    if (req.user.role !== 'shop') return res.status(403).json({ error: 'Tuck shop only' });
    const h = holder((req.body || {}).serial);
    if (!h || h.role !== 'resident' || !h.flat) return res.status(404).json({ error: 'No resident card with that number' });
    if (h.frozen) return res.status(403).json({ error: FROZEN });
    const m = activity(h).money;
    res.json({ name: h.name, flat: h.flat, credit_used: m.credit_used, credit_limit: m.credit_limit, wallet_balance: W.balance(h.id) });
  });
  app.locals.cardHolder = holder;
  app.locals.resolveCard = resolveCard;
  // Called when someone is removed: their cards stop working and they are no longer counted inside.
  app.locals.retireCards = (userId, byId) => {
    const n = run('UPDATE gate_cards SET active=0 WHERE user_id=? AND active=1', userId).changes;
    const last = one('SELECT direction FROM gate_presence WHERE user_id=? ORDER BY id DESC LIMIT 1', userId);
    if (last && last.direction === 'in') run("INSERT INTO gate_presence(user_id,direction,guard_id) VALUES(?,'out',?)", userId, byId);
    if (n) log(byId, 'gate_card', null, 'deactivated', `cards of removed user ${userId}`);
  };

  // Who is inside now, and the latest taps.
  app.get('/api/gate/presence', auth, desk, (req, res) => {
    const inside = q(`SELECT ${PERSON}, p.at FROM gate_presence p JOIN users u ON u.id=p.user_id
      WHERE p.id IN (SELECT MAX(id) FROM gate_presence GROUP BY user_id) AND p.direction='in' ORDER BY p.at DESC`);
    const recent = q(`SELECT p.id, p.direction, p.at, ${PERSON} FROM gate_presence p JOIN users u ON u.id=p.user_id ORDER BY p.id DESC LIMIT 30`);
    res.json({ inside, recent, cards: one('SELECT COUNT(*) AS n FROM gate_cards WHERE active=1').n });
  });
};
module.exports.normSerial = normSerial;
module.exports.FROZEN = FROZEN;
module.exports.asPass = asPass;
