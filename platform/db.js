// NerdiQ platform database (PLATFORM_DB, default platform.db): the customer registry, the onboarding pipeline and
// the platform audit trail. Society data never lives here: every society has its own SQLite file (docs/saas-platform.md).
const { DatabaseSync } = require('node:sqlite');

const STEPS = ['created', 'committee_admin_created', 'settings_configured', 'residents_imported', 'pilot', 'live'];
const STEP_LABELS = {
  created: 'Customer created', committee_admin_created: 'Committee admin account', settings_configured: 'Society settings',
  residents_imported: 'Residents imported', pilot: 'Pilot with a few flats', live: 'Live for the whole society',
};
const STATUSES = ['onboarding', 'live', 'suspended'];
// Basic is free (₹0 per flat) and shows sponsored cards; Standard (₹40) and Premium (₹75) are ad-free (docs/ads-api.md).
// Older rows may say 'founding' (customer #1, now premium) or 'trial' (now standard): see LEGACY_PLANS and boot().
const PLANS = ['basic', 'standard', 'premium'];
const LEGACY_PLANS = { founding: 'premium', trial: 'standard' };

function openPlatformDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS tenants(
    id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding','live','suspended')),
    plan TEXT NOT NULL DEFAULT 'basic', flats_estimate INTEGER, contact_role TEXT, db_file TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), live_at TEXT);
  CREATE TABLE IF NOT EXISTS tenant_steps(
    tenant_id INTEGER NOT NULL REFERENCES tenants(id), step TEXT NOT NULL, done_at TEXT, note TEXT,
    PRIMARY KEY(tenant_id, step));
  CREATE TABLE IF NOT EXISTS platform_audit(
    id INTEGER PRIMARY KEY, who TEXT NOT NULL, what TEXT NOT NULL, tenant_id INTEGER, detail TEXT,
    at TEXT NOT NULL DEFAULT (datetime('now')));`);
  return db;
}

module.exports = { openPlatformDb, STEPS, STEP_LABELS, STATUSES, PLANS, LEGACY_PLANS };
