'use strict';

const { assert, str, oneOf, nowIso, newId, AppError, money } = require('../util');
const { getNumberSetting, getSetting, tx } = require('../db');
const { log } = require('../logs');
const { getWallet, ledgerFor } = require('../wallet');
const { invoiceView, technicianView } = require('../serialize');
const { getVisit, assertCanSee } = require('../domain');
const llm = require('../llm');

const TOPUP_METHODS = ['card_mock', 'wallet_mock', 'bank_transfer'];
const WITHDRAW_METHODS = ['bank_transfer', 'mobile_wallet'];

module.exports = function registerMoneyRoutes(r) {
  r.get('/api/wallet', {}, (ctx) => {
    const db = ctx.db;
    const wallet = getWallet(db, ctx.user.id);
    const withdrawals = db
      .prepare('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 20')
      .all(ctx.user.id);
    const topups = db.prepare('SELECT * FROM topups WHERE user_id = ? ORDER BY created_at DESC LIMIT 20').all(ctx.user.id);
    return { wallet, ledger: ledgerFor(db, ctx.user.id, { limit: 50 }), withdrawals, topups };
  });

  r.get('/api/wallet/ledger', {}, (ctx) => ({
    entries: ledgerFor(ctx.db, ctx.user.id, { limit: ctx.query.limit, offset: ctx.query.offset }),
  }));

  r.post('/api/wallet/topup', { rate: 'money' }, (ctx) => {
    const db = ctx.db;
    const amount = Math.round(Number(ctx.body.amount) * 100);
    const min = getNumberSetting(db, 'min_topup', 10000);
    const max = getNumberSetting(db, 'max_topup', 5000000);
    assert(Number.isFinite(amount) && amount >= min, 400, 'wallet.amount_too_low', { min: money(min) });
    assert(amount <= max, 400, 'wallet.amount_too_high', { max: money(max) });
    const method = oneOf(ctx.body.method || 'card_mock', TOPUP_METHODS, 'method');
    const currency = getSetting(db, 'currency', 'EGP');
    const instant = method !== 'bank_transfer';

    const result = tx(db, () => {
      const id = newId('top');
      db.prepare(
        `INSERT INTO topups(id, user_id, amount, method, reference, status, created_at, settled_at, settled_by)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, NULL)`
      ).run(id, ctx.user.id, amount, method, instant ? 'completed' : 'pending', nowIso(), instant ? nowIso() : null);
      let balance = null;
      if (instant) {
        const { changeBalance } = require('../wallet');
        balance = changeBalance(db, ctx.user.id, amount, {
          type: 'topup',
          note: `Top-up (${method})`,
          ref: id,
        });
      }
      log(db, {
        actorId: ctx.user.id,
        actorRole: ctx.user.role,
        action: 'wallet.topup',
        entity: 'topup',
        entityId: id,
        ip: ctx.ip,
        details: { amount, method, instant, currency },
      });
      return { id, topup_status: instant ? 'completed' : 'pending', balance };
    });
    return { status: 201, ...result, wallet: getWallet(db, ctx.user.id) };
  });

  r.post('/api/wallet/withdraw', { rate: 'money' }, (ctx) => {
    const db = ctx.db;
    const amount = Math.round(Number(ctx.body.amount) * 100);
    const min = getNumberSetting(db, 'min_withdrawal', 10000);
    assert(Number.isFinite(amount) && amount >= min, 400, 'wallet.amount_too_low', { min: money(min) });
    const wallet = getWallet(db, ctx.user.id);
    assert(amount <= wallet.balance, 400, 'wallet.insufficient_funds', { balance: wallet.balance, required: amount, currency: wallet.currency });
    const method = oneOf(ctx.body.method || 'bank_transfer', WITHDRAW_METHODS, 'method');
    const destination = str(ctx.body.destination, { min: 3, max: 120, field: 'destination' });
    const id = newId('wdr');
    tx(db, () => {
      db.prepare(
        `INSERT INTO withdrawals(id, user_id, amount, method, destination, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)`
      ).run(id, ctx.user.id, amount, method, destination, nowIso());
      log(db, {
        actorId: ctx.user.id,
        actorRole: ctx.user.role,
        action: 'wallet.withdrawal_requested',
        entity: 'withdrawal',
        entityId: id,
        ip: ctx.ip,
        details: { amount, method },
      });
      const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
      for (const a of admins) {
        db.prepare('INSERT INTO notifications(id, user_id, type, params, visit_id, created_at) VALUES (?, ?, ?, ?, NULL, ?)').run(
          newId('ntf'),
          a.id,
          'withdrawal.requested',
          JSON.stringify({ amount: money(amount, wallet.currency) }),
          nowIso()
        );
      }
    });
    return { status: 201, id, status_text: 'pending', wallet };
  });

  r.get('/api/invoices/:id', {}, (ctx) => {
    const db = ctx.db;
    const row = db
      .prepare(
        `SELECT i.*, v.title AS visit_title, v.specialty, v.scheduled_at, v.completed_at,
                cp.company_name AS company_name, cp.tax_id, c.name AS company_contact, c.city AS company_city,
                t.name AS technician_name, tp.tier AS technician_tier, v.commission_rate
         FROM invoices i
         JOIN visits v ON v.id = i.visit_id
         JOIN users c ON c.id = i.company_id
         LEFT JOIN company_profiles cp ON cp.user_id = i.company_id
         LEFT JOIN users t ON t.id = i.technician_id
         LEFT JOIN technician_profiles tp ON tp.user_id = i.technician_id
         WHERE i.id = ?`
      )
      .get(ctx.params.id);
    if (!row) throw new AppError(404, 'invoice.not_found');
    if (ctx.user.role !== 'admin' && row.company_id !== ctx.user.id && row.technician_id !== ctx.user.id) {
      throw new AppError(403, 'invoice.forbidden');
    }
    return {
      invoice: {
        ...invoiceView(row),
        specialty: row.specialty,
        scheduled_at: row.scheduled_at,
        completed_at: row.completed_at,
        company_contact: row.company_contact,
        company_city: row.company_city,
        tax_id: row.tax_id,
        technician_tier: row.technician_tier,
        platform: getSetting(db, 'platform_name_en', 'Ziyara'),
      },
    };
  });

  r.get('/api/technicians', { roles: ['company', 'admin'] }, (ctx) => {
    const db = ctx.db;
    const params = [];
    let where = "WHERE p.verification = 'approved' AND u.status = 'active'";
    if (ctx.query.specialty) {
      where += ' AND p.specialty = ?';
      params.push(String(ctx.query.specialty));
    }
    if (ctx.query.city) {
      where += ' AND u.city = ?';
      params.push(String(ctx.query.city));
    }
    if (ctx.query.q) {
      where += ' AND (u.name LIKE ? OR p.bio LIKE ?)';
      params.push(`%${ctx.query.q}%`, `%${ctx.query.q}%`);
    }
    const rows = db
      .prepare(
        `SELECT p.*, u.name, u.city, u.status,
                (SELECT COUNT(*) FROM favorites f WHERE f.company_id = ? AND f.technician_id = p.user_id) AS favorite
         FROM technician_profiles p JOIN users u ON u.id = p.user_id
         ${where}
         ORDER BY p.rating_count DESC, p.completed_visits DESC LIMIT 100`
      )
      .all(ctx.user.id, ...params);
    return { technicians: rows.map(technicianView) };
  });

  r.post('/api/favorites/:id', { roles: ['company'] }, (ctx) => {
    const target = ctx.db.prepare("SELECT id FROM users WHERE id = ? AND role = 'technician'").get(ctx.params.id);
    if (!target) throw new AppError(404, 'technician.not_found');
    ctx.db
      .prepare('INSERT OR IGNORE INTO favorites(company_id, technician_id, created_at) VALUES (?, ?, ?)')
      .run(ctx.user.id, target.id, nowIso());
    log(ctx.db, { actorId: ctx.user.id, actorRole: 'company', action: 'favorite.added', entity: 'technician', entityId: target.id, ip: ctx.ip, details: {} });
    return { ok: true };
  });

  r.del('/api/favorites/:id', { roles: ['company'] }, (ctx) => {
    ctx.db.prepare('DELETE FROM favorites WHERE company_id = ? AND technician_id = ?').run(ctx.user.id, ctx.params.id);
    log(ctx.db, { actorId: ctx.user.id, actorRole: 'company', action: 'favorite.removed', entity: 'technician', entityId: ctx.params.id, ip: ctx.ip, details: {} });
    return { ok: true };
  });

  r.get('/api/ai/status', {}, () => ({ enabled: llm.isEnabled(), model: llm.config().model || null }));

  r.post('/api/ai/draft', { rate: 'ai' }, async (ctx) => {
    if (!llm.isEnabled()) throw new AppError(503, 'ai.disabled');
    const text = str(ctx.body.text, { min: 5, max: 2000, field: 'text' });
    const specialty = ctx.body.specialty ? String(ctx.body.specialty) : 'other';
    const draft = await llm.draftRequest({ text, specialty, city: ctx.body.city || null, lang: ctx.user.lang });
    log(ctx.db, { actorId: ctx.user.id, actorRole: ctx.user.role, action: 'ai.draft', entity: 'user', entityId: ctx.user.id, ip: ctx.ip, details: { specialty } });
    return { draft };
  });

  r.post('/api/ai/match/:visitId', { roles: ['company'] }, async (ctx) => {
    if (!llm.isEnabled()) throw new AppError(503, 'ai.disabled');
    const db = ctx.db;
    const visit = getVisit(db, ctx.params.visitId);
    assertCanSee(visit, ctx.user);
    const technicianId = String(ctx.body.technician_id || '');
    const tech = db
      .prepare(
        `SELECT p.*, u.name FROM technician_profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?`
      )
      .get(technicianId);
    if (!tech) throw new AppError(404, 'technician.not_found');
    const text = await llm.explainMatch({
      visit,
      technician: {
        name: tech.name,
        specialty: tech.specialty,
        tier: tech.tier,
        rating: tech.rating_count ? (tech.rating_sum / tech.rating_count).toFixed(2) : '0',
        completed_visits: tech.completed_visits,
      },
      lang: ctx.user.lang,
    });
    return { explanation: text };
  });
};
