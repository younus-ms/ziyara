'use strict';

const crypto = require('node:crypto');

/** Application error carrying a stable message key for the client. */
class AppError extends Error {
  constructor(status, code, params) {
    super(code);
    this.status = status;
    this.code = code;
    this.params = params || {};
  }
}

function fail(status, code, params) {
  throw new AppError(status, code, params);
}

function assert(cond, status, code, params) {
  if (!cond) fail(status, code, params);
}

const ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function newId(prefix) {
  // Time-ordered, collision-safe enough for a single-node app: 10 time chars + 10 random chars.
  let t = Date.now();
  let time = '';
  for (let i = 0; i < 10; i++) {
    time = ID_ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes = crypto.randomBytes(10);
  let rand = '';
  for (const b of bytes) rand += ID_ALPHABET[b % 32];
  return `${prefix}_${time}${rand}`;
}

function nowIso() {
  return new Date().toISOString();
}

function isoPlus(ms) {
  return new Date(Date.now() + ms).toISOString();
}

/** Parse an ISO date string; returns null when invalid. */
function parseDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function isEmail(value) {
  return typeof value === 'string' && value.length <= 190 && /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(value);
}

function str(value, { min = 0, max = 5000, field = 'field' } = {}) {
  const s = typeof value === 'string' ? value.trim() : '';
  assert(s.length >= min, 400, 'validation.too_short', { field, min });
  assert(s.length <= max, 400, 'validation.too_long', { field, max });
  return s;
}

function int(value, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER, field = 'field' } = {}) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  assert(Number.isFinite(n), 400, 'validation.not_a_number', { field });
  const i = Math.round(n);
  assert(i >= min && i <= max, 400, 'validation.out_of_range', { field, min, max });
  return i;
}

function oneOf(value, allowed, field) {
  assert(allowed.includes(value), 400, 'validation.not_allowed', { field, allowed: allowed.join(', ') });
  return value;
}

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return value === true || value === 1 || value === '1' || value === 'true';
}

/**
 * Mask contact details and links so both sides cannot move the deal off-platform
 * before the visit is paid out. Deliberately conservative: prices and dates survive.
 */
const CONTACT_PATTERNS = [
  { re: /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi, tag: '[link]' },
  { re: /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi, tag: '[email]' },
  { re: /(?:^|[^\d])(\+?\d[\d\s().-]{7,}\d)/g, tag: null, phone: true },
  { re: /(?:whats\s?app|whatsapp|telegram|واتس\s?اب|واتساب|تليجرام|تلجرام|تيليجرام)/gi, tag: '[app]' },
  { re: /(?:^|[\s(])@[a-z0-9_.]{3,}/gi, tag: ' [handle]' },
];

function maskContacts(text) {
  if (typeof text !== 'string' || !text) return text;
  let out = text;
  for (const p of CONTACT_PATTERNS) {
    if (p.phone) {
      out = out.replace(p.re, (match, digits) => {
        const count = (digits.match(/\d/g) || []).length;
        if (count < 8) return match;
        return match.replace(digits, '[phone]');
      });
    } else {
      out = out.replace(p.re, p.tag);
    }
  }
  return out;
}

function money(amountMinor, currency = 'EGP') {
  const n = (Number(amountMinor) || 0) / 100;
  return `${n.toFixed(2)} ${currency}`;
}

function percent(rate) {
  return `${(Number(rate) || 0).toFixed(2)}%`;
}

/** Simple in-memory sliding window rate limiter. */
class RateLimiter {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.hits = new Map();
    this.lastSweep = Date.now();
  }

  check(key) {
    const now = Date.now();
    if (now - this.lastSweep > this.windowMs) {
      for (const [k, v] of this.hits) {
        if (now - v.start > this.windowMs) this.hits.delete(k);
      }
      this.lastSweep = now;
    }
    let entry = this.hits.get(key);
    if (!entry || now - entry.start > this.windowMs) {
      entry = { start: now, count: 0 };
      this.hits.set(key, entry);
    }
    entry.count += 1;
    return entry.count <= this.limit;
  }
}

module.exports = {
  AppError,
  fail,
  assert,
  newId,
  nowIso,
  isoPlus,
  parseDate,
  isEmail,
  str,
  int,
  oneOf,
  bool,
  maskContacts,
  money,
  percent,
  RateLimiter,
};
