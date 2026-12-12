'use strict';

const crypto = require('node:crypto');
const { newId, nowIso, isoPlus, assert } = require('./util');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const SESSION_DAYS = 14;

function hashPassword(password) {
  assert(typeof password === 'string' && password.length >= 8, 400, 'validation.password_too_short');
  assert(password.length <= 200, 400, 'validation.password_too_long');
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  try {
    const [scheme, nRaw, saltHex, hashHex] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(String(password), salt, expected.length, {
      N: Number(nRaw),
      r: SCRYPT.r,
      p: SCRYPT.p,
    });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch (_) {
    return false;
  }
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSession(db, userId, { ip, userAgent }) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(24).toString('base64url');
  const ts = nowIso();
  db.prepare(
    `INSERT INTO sessions(token_hash, user_id, csrf, ip, user_agent, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(sha256(token), userId, csrf, ip || null, (userAgent || '').slice(0, 300), ts, isoPlus(SESSION_DAYS * 864e5));
  return { token, csrf };
}

function sessionFromToken(db, token) {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT s.token_hash, s.csrf, s.expires_at, u.id, u.email, u.name, u.role, u.lang, u.status, u.city, u.phone
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(sha256(token));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(row.token_hash);
    return null;
  }
  if (row.status !== 'active') return null;
  return {
    csrf: row.csrf,
    user: {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      lang: row.lang,
      city: row.city,
      phone: row.phone,
    },
  };
}

function destroySession(db, token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

function purgeExpiredSessions(db) {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso());
}

function createUser(db, { email, password, name, role, phone, city, lang, company, technician }) {
  const id = newId('usr');
  const ts = nowIso();
  const passwordHash = hashPassword(password);
  db.prepare(
    `INSERT INTO users(id, email, phone, password_hash, role, name, lang, status, city, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
  ).run(id, email.toLowerCase(), phone || null, passwordHash, role, name, lang || 'ar', city || null, ts, ts);
  db.prepare('INSERT INTO wallets(user_id, balance, currency, updated_at) VALUES (?, 0, ?, ?)').run(
    id,
    'EGP',
    ts
  );
  if (role === 'company') {
    db.prepare(
      `INSERT INTO company_profiles(user_id, company_name, tax_id, industry, website, size)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      (company && company.company_name) || name,
      (company && company.tax_id) || null,
      (company && company.industry) || null,
      (company && company.website) || null,
      (company && company.size) || null
    );
  } else if (role === 'technician') {
    db.prepare(
      `INSERT INTO technician_profiles(user_id, specialty, skills, bio, hourly_rate, city, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      (technician && technician.specialty) || 'other',
      JSON.stringify((technician && technician.skills) || []),
      (technician && technician.bio) || null,
      (technician && technician.hourly_rate) || null,
      city || null,
      ts,
      ts
    );
  }
  return id;
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSession,
  sessionFromToken,
  destroySession,
  purgeExpiredSessions,
  createUser,
  sha256,
  SESSION_DAYS,
};
