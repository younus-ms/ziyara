'use strict';

const { newId, nowIso, AppError } = require('./util');

function getWallet(db, userId) {
  const row = db.prepare('SELECT user_id, balance, currency, updated_at FROM wallets WHERE user_id = ?').get(userId);
  if (!row) throw new AppError(404, 'wallet.not_found');
  return row;
}

/**
 * Move money on one wallet and write the matching ledger line in the same transaction.
 * `delta` is in minor units (piasters). Negative deltas may not overdraw.
 */
function changeBalance(db, userId, delta, { type, visitId = null, note = null, ref = null } = {}) {
  const wallet = getWallet(db, userId);
  const next = wallet.balance + delta;
  if (next < 0) {
    throw new AppError(400, 'wallet.insufficient_funds', {
      balance: wallet.balance,
      required: -delta,
      currency: wallet.currency,
    });
  }
  db.prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE user_id = ?').run(next, nowIso(), userId);
  db.prepare(
    `INSERT INTO ledger(id, user_id, visit_id, type, amount, balance_after, note, ref, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(newId('led'), userId, visitId, type, delta, next, note, ref, nowIso());
  return next;
}

/**
 * Platform-side ledger line (escrow account and commission income). No balance is kept
 * for the platform: the sum of these rows is the platform's escrow position and revenue.
 */
function platformEntry(db, { type, amount, visitId = null, note = null, ref = null }) {
  db.prepare(
    `INSERT INTO ledger(id, user_id, visit_id, type, amount, balance_after, note, ref, created_at)
     VALUES (?, NULL, ?, ?, ?, NULL, ?, ?, ?)`
  ).run(newId('led'), visitId, type, amount, note, ref, nowIso());
}

function ledgerFor(db, userId, { limit = 100, offset = 0 } = {}) {
  const rows = db
    .prepare(
      `SELECT l.*, v.title AS visit_title FROM ledger l
       LEFT JOIN visits v ON v.id = l.visit_id
       WHERE l.user_id = ? ORDER BY l.created_at DESC, l.id DESC LIMIT ? OFFSET ?`
    )
    .all(userId, Math.min(Number(limit) || 100, 500), Number(offset) || 0);
  return rows;
}

/** Escrow position: what the platform currently holds on behalf of companies. */
function escrowPosition(db) {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN type = 'escrow_in' THEN amount
                                WHEN type = 'escrow_out' THEN amount ELSE 0 END), 0) AS held
       FROM ledger WHERE user_id IS NULL`
    )
    .get();
  return row.held;
}

function platformRevenue(db) {
  const row = db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM ledger WHERE user_id IS NULL AND type = 'platform_commission'")
    .get();
  return row.total;
}

module.exports = { getWallet, changeBalance, platformEntry, ledgerFor, escrowPosition, platformRevenue };
