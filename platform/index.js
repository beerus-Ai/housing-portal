// NerdiQ: one Node process serves every customer society (docs/saas-platform.md).
//   /nerdiq, /api/nerdiq   platform owner console (platform/console.js)
//   /s/<slug>/...          one society's portal, own SQLite file, own cookie (platform/tenants.js)
//   everything else        Sahyadri Heights (customer #1), exactly as before, from DB_FILE
const express = require('express');
const path = require('path');
const { createApp } = require('../app');
const { openPlatformDb } = require('./db');
const tenants = require('./tenants');
const nerdiqConsole = require('./console');

// opts: dbFile, uploadDir (customer #1), platformDb, tenantsDir, owner ({ email, password, totpSecret } | null; default env),
//       noTimers, clock, mailer (passed to every society app), demo (customer #1 only: server.js runs demo.js for it).
function createPlatform(opts = {}) {
  const mainDbFile = opts.dbFile || process.env.DB_FILE || 'portal.db';
  const appOpts = { noTimers: opts.noTimers, clock: opts.clock, mailer: opts.mailer, googleVerify: opts.googleVerify, webauthn: opts.webauthn };
  const main = createApp({ ...appOpts, dbFile: mainDbFile, uploadDir: opts.uploadDir, demo: !!opts.demo }); // demo: server.js seeds customer #1 only
  const pdb = openPlatformDb(opts.platformDb || process.env.PLATFORM_DB || 'platform.db');
  const tenantsDir = path.resolve(opts.tenantsDir || process.env.TENANTS_DIR || path.join(path.dirname(path.resolve(mainDbFile)), 'tenants'));
  const registry = tenants({ pdb, main, mainDbFile, tenantsDir, appOpts });
  registry.boot();
  main.locals.setPlan(() => registry.planOf(registry.FOUNDER)); // customer #1 is premium (no ads) unless the owner changes it

  const root = express();
  root.disable('x-powered-by');
  if (process.env.NODE_ENV === 'production') root.set('trust proxy', 1);
  root.use(nerdiqConsole({ registry, owner: nerdiqConsole.resolveOwner(opts), clock: opts.clock }));
  root.use('/s/:slug', registry.dispatch);
  root.use(registry.founderGate);
  root.use(main);
  root.locals.registry = registry;
  root.locals.main = main;
  root.locals.platformDb = pdb;
  return root;
}
module.exports = { createPlatform };
