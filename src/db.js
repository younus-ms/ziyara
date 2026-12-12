'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { newId, nowIso } = require('./util');

let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (err) {
  console.error(
    '\n[Ziyara] This build needs the built-in SQLite module (node:sqlite), available in Node.js 22.13 or newer.\n' +
      'Current Node.js: ' + process.version + '\n' +
      'Install Node.js 22 LTS from https://nodejs.org and run "npm start" again.\n'
  );
  process.exit(1);
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('company','technician','admin')),
  name TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'ar',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  city TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS company_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  company_name TEXT,
  tax_id TEXT,
  industry TEXT,
  website TEXT,
  size TEXT,
  verified INTEGER NOT NULL DEFAULT 0,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS technician_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  specialty TEXT NOT NULL,
  skills TEXT NOT NULL DEFAULT '[]',
  bio TEXT,
  hourly_rate INTEGER,
  city TEXT,
  verification TEXT NOT NULL DEFAULT 'pending' CHECK (verification IN ('pending','approved','rejected')),
  tier TEXT NOT NULL DEFAULT 'bronze' CHECK (tier IN ('bronze','silver','gold','platinum')),
  rating_sum INTEGER NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  completed_visits INTEGER NOT NULL DEFAULT 0,
  cancelled_visits INTEGER NOT NULL DEFAULT 0,
  available INTEGER NOT NULL DEFAULT 1,
  id_document TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS visits (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES users(id),
  technician_id TEXT REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  specialty TEXT NOT NULL,
  city TEXT NOT NULL,
  address TEXT NOT NULL,
  urgency TEXT NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal','urgent')),
  budget_max INTEGER,
  preferred_from TEXT,
  preferred_to TEXT,
  scheduled_at TEXT,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','scheduled','in_progress','awaiting_confirmation','completed','cancelled','disputed','expired')),
  payment_status TEXT NOT NULL DEFAULT 'none'
    CHECK (payment_status IN ('none','held','released','refunded')),
  price INTEGER,
  commission_rate REAL,
  commission_amount INTEGER,
  payout_amount INTEGER,
  offer_id TEXT,
  started_at TEXT,
  finished_at TEXT,
  completed_at TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  cancelled_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  technician_id TEXT NOT NULL REFERENCES users(id),
  price INTEGER NOT NULL,
  eta_minutes INTEGER,
  scheduled_at TEXT,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','withdrawn')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (visit_id, technician_id)
);

CREATE TABLE IF NOT EXISTS wallets (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  currency TEXT NOT NULL DEFAULT 'EGP',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  visit_id TEXT,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  balance_after INTEGER,
  note TEXT,
  ref TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topups (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  method TEXT NOT NULL,
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','rejected')),
  created_at TEXT NOT NULL,
  settled_at TEXT,
  settled_by TEXT
);

CREATE TABLE IF NOT EXISTS withdrawals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  method TEXT NOT NULL,
  destination TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','rejected')),
  created_at TEXT NOT NULL,
  settled_at TEXT,
  settled_by TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  masked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ratings (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  from_user TEXT NOT NULL,
  to_user TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  comment TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (visit_id, from_user)
);

CREATE TABLE IF NOT EXISTS disputes (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  opened_by TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  resolution TEXT,
  refund_amount INTEGER,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT
);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL UNIQUE REFERENCES visits(id) ON DELETE CASCADE,
  number TEXT NOT NULL UNIQUE,
  company_id TEXT NOT NULL,
  technician_id TEXT NOT NULL,
  subtotal INTEGER NOT NULL,
  commission INTEGER NOT NULL,
  total INTEGER NOT NULL,
  currency TEXT NOT NULL,
  issued_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  visit_id TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  actor_id TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  ip TEXT,
  details TEXT
);

CREATE TABLE IF NOT EXISTS favorites (
  company_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  technician_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, technician_id)
);

CREATE INDEX IF NOT EXISTS idx_visits_company ON visits(company_id, created_at);
CREATE INDEX IF NOT EXISTS idx_visits_technician ON visits(technician_id, created_at);
CREATE INDEX IF NOT EXISTS idx_visits_status ON visits(status, created_at);
CREATE INDEX IF NOT EXISTS idx_offers_visit ON offers(visit_id);
CREATE INDEX IF NOT EXISTS idx_offers_tech ON offers(technician_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_visit ON messages(visit_id, created_at);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(ts);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`;

const DEFAULT_SETTINGS = {
  currency: 'EGP',
  default_language: 'ar',
  platform_name_ar: 'زيارة',
  platform_name_en: 'Ziyara',
  commission_bronze: '15',
  commission_silver: '12',
  commission_gold: '10',
  commission_platinum: '8',
  tier_silver_min_visits: '10',
  tier_silver_min_rating: '4.3',
  tier_gold_min_visits: '30',
  tier_gold_min_rating: '4.6',
  tier_platinum_min_visits: '60',
  tier_platinum_min_rating: '4.8',
  auto_release_hours: '48',
  request_expiry_days: '7',
  min_topup: '10000',
  max_topup: '5000000',
  min_withdrawal: '10000',
  allow_registration: '1',
  maintenance_message: '',
};

function openDatabase(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  seedSettings(db);
  db.exec("INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', '3')");
  return db;
}

function seedSettings(db) {
  // created here as well as in SCHEMA so older databases upgrade in place
  db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const insert = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) insert.run(key, value);
}

function getSetting(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function getNumberSetting(db, key, fallback = 0) {
  const raw = getSetting(db, key, null);
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function setSetting(db, key, value) {
  db.prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

function allSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings ORDER BY key').all();
  const out = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

/** Run fn inside a write transaction; rolls back on any throw. */
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (_) {
      /* ignore rollback failure */
    }
    throw err;
  }
}

function createAdminIfMissing(db, { email, password, name }) {
  const existing = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
  if (existing) return null;
  const { hashPassword } = require('./auth');
  const id = newId('usr');
  const ts = nowIso();
  db.prepare(
    `INSERT INTO users(id, email, phone, password_hash, role, name, lang, status, created_at, updated_at)
     VALUES (?, ?, NULL, ?, 'admin', ?, 'ar', 'active', ?, ?)`
  ).run(id, email.toLowerCase(), hashPassword(password), name, ts, ts);
  db.prepare('INSERT INTO wallets(user_id, balance, currency, updated_at) VALUES (?, 0, ?, ?)').run(
    id,
    getSetting(db, 'currency', 'EGP'),
    ts
  );
  return id;
}

module.exports = {
  openDatabase,
  getSetting,
  getNumberSetting,
  setSetting,
  allSettings,
  tx,
  createAdminIfMissing,
  DEFAULT_SETTINGS,
};
