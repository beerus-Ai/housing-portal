// NerdiQ tenant runtime: one portal app (createApp) per customer society, each with its own SQLite file, upload
// folder and session cookie, mounted at /s/<slug>/. Sahyadri Heights (customer #1) is the original app at '/',
// registered here as 'sahyadri-heights' and also reachable at /s/sahyadri-heights/.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../app');
const { STEPS, PLANS, LEGACY_PLANS } = require('./db');

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/; // 3..40, lowercase a-z 0-9 and '-', no leading/trailing '-'
const RESERVED = new Set(['api', 'app', 'admin', 'nerdiq', 'static', 'assets', 'www', 'new', 'test', 'demo', 'm']);
const FOUNDER = 'sahyadri-heights';
const PAUSED = "This society's portal is paused. Contact NerdiQ support.";

// Temporary password: 16 characters from an unambiguous alphabet, shown once in the console and never stored in plain.
const tempPassword = () => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.randomBytes(16), b => A[b % A.length]).join('');
};
const cookieFor = slug => `nq-${slug}.sid`;

module.exports = function tenants({ pdb, main, mainDbFile, tenantsDir, appOpts = {} }) {
  const q = (sql, ...p) => pdb.prepare(sql).all(...p);
  const one = (sql, ...p) => pdb.prepare(sql).get(...p);
  const run = (sql, ...p) => pdb.prepare(sql).run(...p);
  const audit = (who, what, tenantId, detail) => run('INSERT INTO platform_audit(who,what,tenant_id,detail) VALUES(?,?,?,?)', who, what, tenantId || null, detail || null);
  const apps = new Map(); // slug -> express app (the founder maps to `main`)

  const appFor = t => {
    if (t.slug === FOUNDER) return main;
    if (apps.has(t.slug)) return apps.get(t.slug);
    const base = '/s/' + t.slug;
    const app = createApp({
      ...appOpts, dbFile: t.db_file, uploadDir: path.join(tenantsDir, t.slug + '-uploads'),
      basePath: base, cookieName: cookieFor(t.slug), cookiePath: base, seed: false, integrations: false, demo: false,
      plan: () => planOf(t.slug), // read live from the platform DB, so a plan change in the console shows at once
    });
    apps.set(t.slug, app);
    return app;
  };
  // The society's plan as the tenant app sees it: basic | standard | premium (old 'founding'/'trial' rows mapped).
  const planOf = slug => { const r = one('SELECT plan FROM tenants WHERE slug=?', String(slug || '')); const p = r && r.plan; return PLANS.includes(p) ? p : LEGACY_PLANS[p] || 'premium'; };
  const steps = id => {
    const done = Object.fromEntries(q('SELECT step, done_at, note FROM tenant_steps WHERE tenant_id=?', id).map(r => [r.step, r]));
    return STEPS.map(s => ({ step: s, done_at: (done[s] && done[s].done_at) || null, note: (done[s] && done[s].note) || null }));
  };
  const markStep = (id, step, done, note) => run(`INSERT INTO tenant_steps(tenant_id,step,done_at,note) VALUES(?,?,${done ? "datetime('now')" : 'NULL'},?)
    ON CONFLICT(tenant_id,step) DO UPDATE SET done_at=${done ? "COALESCE(tenant_steps.done_at, datetime('now'))" : 'NULL'}, note=COALESCE(excluded.note, tenant_steps.note)`, id, step, note || null);

  // Customer #1 at boot (idempotent): Sahyadri Heights, live, every pipeline step done, pointing at the existing DB_FILE.
  const boot = () => {
    const file = path.resolve(mainDbFile);
    let t = one('SELECT * FROM tenants WHERE slug=?', FOUNDER);
    if (!t) {
      let name = 'Sahyadri Heights';
      try { const r = main.locals.db.prepare("SELECT value FROM settings WHERE key='society_name'").get(); if (r && r.value) name = r.value; } catch { /* default */ }
      const id = Number(run("INSERT INTO tenants(slug,name,status,plan,contact_role,db_file,live_at) VALUES(?,?,'live','premium','Committee',?,datetime('now'))", FOUNDER, name, file).lastInsertRowid);
      for (const s of STEPS) markStep(id, s, true, 'Existing society (customer #1)');
      audit('system', 'tenant_registered', id, 'Customer #1 registered at boot');
      t = one('SELECT * FROM tenants WHERE id=?', id);
    } else if (t.db_file !== file) run('UPDATE tenants SET db_file=? WHERE id=?', file, t.id); // DB_FILE moved: follow it
    for (const [old, now] of Object.entries(LEGACY_PLANS)) { // plans before 2026-12-05: founding -> premium, trial -> standard
      for (const x of q('SELECT id FROM tenants WHERE plan=?', old)) { run('UPDATE tenants SET plan=? WHERE id=?', now, x.id); audit('system', 'tenant_plan', x.id, `${old} -> ${now} (plan names of 2026-12-05)`); }
    }
    for (const x of q('SELECT * FROM tenants WHERE slug!=?', FOUNDER)) {
      try { appFor(x); } catch (e) { console.error(`[nerdiq] tenant ${x.slug} failed to start: ${e.message}`); }
    }
  };

  const get = slug => one('SELECT * FROM tenants WHERE slug=?', String(slug || ''));

  // Live numbers from the society's own database, opened read-only (the platform never writes society data here).
  const counts = t => {
    let db, own = false;
    try {
      try { db = new DatabaseSync(t.db_file, { readOnly: true }); own = true; } catch { db = appFor(t).locals.db; }
      const n = sql => (db.prepare(sql).get() || {}).n || 0;
      return {
        residents: n("SELECT COUNT(*) AS n FROM users WHERE role='resident' AND status='approved'"),
        flats: n("SELECT COUNT(DISTINCT flat) AS n FROM users WHERE role='resident' AND status='approved' AND flat IS NOT NULL AND flat!=''"),
        open_requests: n("SELECT COUNT(*) AS n FROM requests WHERE status!='closed'"),
        last_activity: (db.prepare('SELECT MAX(created_at) AS at FROM audit').get() || {}).at || null,
      };
    } catch { return { residents: null, flats: null, open_requests: null, last_activity: null, error: 'Database not readable' }; }
    finally { if (own && db) try { db.close(); } catch { /* closed */ } }
  };
  const shape = (t, withCounts) => {
    const st = steps(t.id);
    return { id: t.id, slug: t.slug, name: t.name, status: t.status, plan: t.plan, flats_estimate: t.flats_estimate, contact_role: t.contact_role,
      created_at: t.created_at, live_at: t.live_at, portal_path: '/s/' + t.slug + '/', founder: t.slug === FOUNDER,
      steps: st, progress: { done: st.filter(s => s.done_at).length, total: STEPS.length }, ...(withCounts ? { counts: counts(t) } : {}) };
  };
  const list = () => q('SELECT * FROM tenants ORDER BY id').map(t => shape(t, true));

  // New customer: its own DB file, the society name, and one committee sysadmin with a temporary password.
  const provision = (b, who) => {
    const name = String(b.name || '').trim().slice(0, 120), slug = String(b.slug || '').trim().toLowerCase();
    const plan = String(b.plan || 'basic'), contactRole = String(b.contact_role || '').trim().slice(0, 60) || null;
    const flats = b.flats_estimate === '' || b.flats_estimate == null ? null : Number(b.flats_estimate);
    const adminEmail = String(b.admin_email || `admin@${slug}.example`).trim().toLowerCase().slice(0, 200);
    const adminName = String(b.admin_name || 'Committee Admin').trim().slice(0, 100) || 'Committee Admin';
    if (!name) return { status: 400, error: 'Society name is required' };
    if (!SLUG_RE.test(slug) || RESERVED.has(slug)) return { status: 400, error: 'Slug: 3 to 40 characters, lowercase letters, digits and hyphens (not at the start or end)' };
    if (!PLANS.includes(plan)) return { status: 400, error: 'Plan must be one of ' + PLANS.join(', ') };
    if (flats != null && !(Number.isInteger(flats) && flats >= 1 && flats <= 100000)) return { status: 400, error: 'Flats estimate must be a whole number from 1 to 100000' };
    if (!/^\S+@\S+\.\S+$/.test(adminEmail)) return { status: 400, error: 'Committee admin email is not valid' };
    if (get(slug)) return { status: 409, error: 'That slug is already taken' };
    fs.mkdirSync(tenantsDir, { recursive: true });
    const dbFile = path.resolve(tenantsDir, slug + '.db');
    if (fs.existsSync(dbFile)) return { status: 409, error: 'A database file for this slug already exists; remove it or pick another slug' };
    const id = Number(run('INSERT INTO tenants(slug,name,status,plan,flats_estimate,contact_role,db_file) VALUES(?,?,?,?,?,?,?)', slug, name, 'onboarding', plan, flats, contactRole, dbFile).lastInsertRowid);
    markStep(id, 'created', true, null);
    audit(who, 'tenant_created', id, `${name} (${slug}), plan ${plan}`);
    let app;
    try { app = appFor(one('SELECT * FROM tenants WHERE id=?', id)); } catch (e) {
      audit(who, 'tenant_provision_failed', id, String(e.message || e).slice(0, 200));
      return { status: 500, error: 'Could not create the society database' };
    }
    const db = app.locals.db;
    db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('society_name',?)").run(name);
    markStep(id, 'settings_configured', true, 'Society name set');
    audit(who, 'tenant_step', id, 'settings_configured: done (society name)');
    const pw = tempPassword();
    const uid = Number(db.prepare("INSERT INTO users(name,email,password_hash,role,position,status,consent_at,email_verified_at) VALUES(?,?,?,'admin','sysadmin','approved',datetime('now'),datetime('now'))")
      .run(adminName, adminEmail, bcrypt.hashSync(pw, 10)).lastInsertRowid);
    db.prepare('INSERT INTO audit(actor_id,entity,entity_id,action,detail) VALUES(?,?,?,?,?)').run(null, 'user', uid, 'created', 'Committee sysadmin created by NerdiQ onboarding');
    db.prepare('INSERT INTO notifications(user_id,message) VALUES(?,?)').run(uid, 'Welcome to your society portal. You signed in with a temporary password: change it now from your profile (Change password).');
    markStep(id, 'committee_admin_created', true, adminEmail);
    audit(who, 'tenant_step', id, 'committee_admin_created: done (' + adminEmail + ')');
    return { status: 201, tenant: shape(get(slug), true), admin: { email: adminEmail, temp_password: pw } };
  };

  const setStep = (slug, step, done, note, who) => {
    const t = get(slug);
    if (!t) return { status: 404, error: 'No such customer' };
    if (!STEPS.includes(step)) return { status: 400, error: 'Unknown step' };
    if (t.slug === FOUNDER && !done && step === 'live') return { status: 409, error: 'Customer #1 is live; suspend it instead' };
    markStep(t.id, step, !!done, typeof note === 'string' ? note.trim().slice(0, 300) || null : null);
    if (step === 'live' && t.status !== 'suspended') {
      if (done && t.status !== 'live') run("UPDATE tenants SET status='live', live_at=COALESCE(live_at, datetime('now')) WHERE id=?", t.id);
      if (!done && t.status === 'live') run("UPDATE tenants SET status='onboarding' WHERE id=?", t.id);
    }
    audit(who, 'tenant_step', t.id, `${step}: ${done ? 'done' : 'not done'}`);
    return { status: 200, tenant: shape(get(slug), true) };
  };
  const setSuspended = (slug, suspend, who) => {
    const t = get(slug);
    if (!t) return { status: 404, error: 'No such customer' };
    if (suspend && t.status === 'suspended') return { status: 409, error: 'Already suspended' };
    if (!suspend && t.status !== 'suspended') return { status: 409, error: 'Not suspended' };
    const liveDone = steps(t.id).find(s => s.step === 'live').done_at;
    const next = suspend ? 'suspended' : (liveDone ? 'live' : 'onboarding');
    run(`UPDATE tenants SET status=?${next === 'live' ? ", live_at=COALESCE(live_at, datetime('now'))" : ''} WHERE id=?`, next, t.id);
    audit(who, suspend ? 'tenant_suspended' : 'tenant_resumed', t.id, `${t.status} -> ${next}`);
    return { status: 200, tenant: shape(get(slug), true) };
  };
  // Plan change by the owner. Basic shows sponsored cards to residents; Standard and Premium are ad-free.
  const setPlan = (slug, plan, who) => {
    const t = get(slug);
    if (!t) return { status: 404, error: 'No such customer' };
    plan = String(plan || '');
    if (!PLANS.includes(plan)) return { status: 400, error: 'Plan must be one of ' + PLANS.join(', ') };
    if (t.plan === plan) return { status: 409, error: 'Already on ' + plan };
    run('UPDATE tenants SET plan=? WHERE id=?', plan, t.id);
    audit(who, 'tenant_plan', t.id, `${t.plan} -> ${plan}`);
    return { status: 200, tenant: shape(get(slug), true) };
  };

  // ---- request routing
  const pausedHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Portal paused</title>
<style>body{margin:0;background:#f3f2f2;color:#201e1d;font:16px/1.5 Arial,sans-serif}main{max-width:520px;margin:12vh auto;padding:0 16px}.card{background:#fff;border:1px solid #d7d3d3;border-radius:14px;padding:24px}h1{font-size:22px;margin:0 0 8px}</style></head>
<body><main><div class="card"><h1>Portal paused</h1><p>${PAUSED}</p></div></main></body></html>`;
  const paused = (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Retry-After': '3600', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'X-Content-Type-Options': 'nosniff' });
    if (/(^|\/)api\//.test(req.path) || (req.originalUrl || '').includes('/api/')) return res.status(503).json({ error: PAUSED });
    res.status(503).type('html').send(pausedHtml);
  };
  const notFound = (req, res) => {
    if ((req.originalUrl || '').includes('/api/')) return res.status(404).json({ error: 'Not found' });
    res.status(404).set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").type('html')
      .send('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not found</title></head><body><p>There is no society portal at this address.</p></body></html>');
  };

  // Mounted at /s/:slug. Hands the request to that society's app; Express strips /s/<slug> so the app sees '/api/...'.
  const dispatch = (req, res, next) => {
    const t = get(req.params.slug);
    if (!t) return notFound(req, res);
    if (t.status === 'suspended') return paused(req, res);
    const [p, qs] = (req.originalUrl || '').split('?');
    if (req.url.split('?')[0] === '/' && !p.endsWith('/') && (req.method === 'GET' || req.method === 'HEAD')) return res.redirect(301, p + '/' + (qs ? '?' + qs : ''));
    let app;
    try { app = appFor(t); } catch { return res.status(500).json({ error: 'This society portal could not start' }); }
    const reqProto = Object.getPrototypeOf(req), resProto = Object.getPrototypeOf(res);
    app.handle(req, res, err => {
      Object.setPrototypeOf(req, reqProto); Object.setPrototypeOf(res, resProto);
      if (err) return next(err);
      notFound(req, res);
    });
  };
  // Customer #1 at '/': when suspended, its pages and API pause, but the shared static files (css, js, fonts) keep
  // serving every other society. GET /api/settings and /healthz stay up for the host's health check.
  const PAGE_RE = /^\/(index\.html)?$|^\/m(\/(index\.html)?)?$|^\/api\/|^\/desk\/|^\/verify-email\//;
  const founderGate = (req, res, next) => {
    if (!PAGE_RE.test(req.path) || (req.method === 'GET' && req.path === '/api/settings')) return next();
    const t = get(FOUNDER);
    if (t && t.status === 'suspended') return paused(req, res);
    next();
  };

  return { boot, get, list, shape, provision, setStep, setSuspended, setPlan, planOf, dispatch, founderGate, appFor, audit, q, FOUNDER, SLUG_RE, PAUSED };
};
module.exports.cookieFor = cookieFor;
module.exports.SLUG_RE = SLUG_RE;
