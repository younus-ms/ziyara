'use strict';

const { assert, str, int, oneOf, nowIso, AppError, money } = require('../util');
const { getSetting, getNumberSetting, setSetting, allSettings, tx, DEFAULT_SETTINGS } = require('../db');
const { log, queryLogs, exportLogs } = require('../logs');
const { changeBalance, escrowPosition, platformRevenue, getWallet } = require('../wallet');
const { resolveDispute } = require('../domain');
const { sendFileDownload } = require('../http');
const { technicianView, invoiceView, notificationView } = require('../serialize');

const NUMERIC_SETTINGS = new Set([
  'commission_bronze',
  'commission_silver',
  'commission_gold',
  'commission_platinum',
  'tier_silver_min_visits',
  'tier_silver_min_rating',
  'tier_gold_min_visits',
  'tier_gold_min_rating',
  'tier_platinum_min_visits',
  'tier_platinum_min_rating',
  'auto_release_hours',
  'request_expiry_days',
  'min_topup',
  'max_topup',
  'min_withdrawal',
]);

function adminOnly() {
  return { roles: ['admin'] };
}

module.exports = function registerAdminRoutes(r) {
  r.get('/api/admin/stats', adminOnly(), (ctx) => {
    const db = ctx.db;
    const usersByRole = db.prepare("SELECT role, COUNT(*) AS n FROM users WHERE status = 'active' GROUP BY role").all();
    const visitsByStatus = db.prepare('SELECT status, COUNT(*) AS n FROM visits GROUP BY status').all();
    const gmv = db.prepare("SELECT COALESCE(SUM(price), 0) AS total FROM visits WHERE payment_status = 'released'").get().total;
    const pendingTechs = db.prepare("SELECT COUNT(*) AS n FROM technician_profiles WHERE verification = 'pending'").get().n;
    const pendingTopups = db.prepare("SELECT COUNT(*) AS n FROM topups WHERE status = 'pending'").get().n;
    const pendingWithdrawals = db.prepare("SELECT COUNT(*) AS n FROM withdrawals WHERE status = 'pending'").get().n;
    const openDisputes = db.prepare("SELECT COUNT(*) AS n FROM disputes WHERE status = 'open'").get().n;
    const openRequests = db.prepare("SELECT COUNT(*) AS n FROM visits WHERE status = 'requested'").get().n;
    const recent = db
      .prepare(
        `SELECT v.id, v.title, v.status, v.price, v.created_at, c.name AS company_name, cp.company_name AS company_org
         FROM visits v JOIN users c ON c.id = v.company_id LEFT JOIN company_profiles cp ON cp.user_id = c.id
         ORDER BY v.created_at DESC LIMIT 10`
      )
      .all();
    return {
      users_by_role: Object.fromEntries(usersByRole.map((u) => [u.role, u.n])),
      visits_by_status: Object.fromEntries(visitsByStatus.map((v) => [v.status, v.n])),
      gmv,
      revenue: platformRevenue(db),
      escrow_held: escrowPosition(db),
      pending_verifications: pendingTechs,
      pending_topups: pendingTopups,
      pending_withdrawals: pendingWithdrawals,
      open_disputes: openDisputes,
      open_requests: openRequests,
      recent_visits: recent.map((v) => ({ ...v, company_name: v.company_org || v.company_name })),
      currency: getSetting(db, 'currency', 'EGP'),
    };
  });

  r.get('/api/admin/users', adminOnly(), (ctx) => {
    const db = ctx.db;
    const params = [];
    let where = 'WHERE 1 = 1';
    if (ctx.query.role) {
      where += ' AND u.role = ?';
      params.push(oneOf(ctx.query.role, ['company', 'technician', 'admin'], 'role'));
    }
    if (ctx.query.status) {
      where += ' AND u.status = ?';
      params.push(oneOf(ctx.query.status, ['active', 'suspended'], 'status'));
    }
    if (ctx.query.q) {
      where += ' AND (u.name LIKE ? OR u.email LIKE ?)';
      params.push(`%${ctx.query.q}%`, `%${ctx.query.q}%`);
    }
    if (ctx.query.verification) {
      where += ' AND p.verification = ?';
      params.push(String(ctx.query.verification));
    }
    const limit = Math.min(Number(ctx.query.limit) || 100, 300);
    const rows = db
      .prepare(
        `SELECT u.id, u.name, u.email, u.phone, u.role, u.status, u.city, u.lang, u.created_at, u.last_login_at,
                w.balance, w.currency,
                p.specialty, p.tier, p.verification, p.rating_sum, p.rating_count, p.completed_visits, p.available,
                cp.company_name, cp.tax_id, cp.verified
         FROM users u
         LEFT JOIN wallets w ON w.user_id = u.id
         LEFT JOIN technician_profiles p ON p.user_id = u.id
         LEFT JOIN company_profiles cp ON cp.user_id = u.id
         ${where}
         ORDER BY u.created_at DESC LIMIT ?`
      )
      .all(...params, limit);
    return {
      users: rows.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone,
        role: u.role,
        status: u.status,
        city: u.city,
        lang: u.lang,
        created_at: u.created_at,
        last_login_at: u.last_login_at,
        balance: u.balance || 0,
        currency: u.currency || 'EGP',
        specialty: u.specialty || null,
        tier: u.tier || null,
        verification: u.verification || null,
        rating: u.rating_count ? Number((u.rating_sum / u.rating_count).toFixed(2)) : null,
        completed_visits: u.completed_visits || 0,
        available: u.available === null ? null : Boolean(u.available),
        company_name: u.company_name || null,
        company_verified: u.verified === null ? null : Boolean(u.verified),
      })),
    };
  });

  r.post('/api/admin/users/:id/verification', adminOnly(), (ctx) => {
    const db = ctx.db;
    const target = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'technician'").get(ctx.params.id);
    if (!target) throw new AppError(404, 'technician.not_found');
    const verification = oneOf(ctx.body.verification, ['approved', 'rejected', 'pending'], 'verification');
    db.prepare('UPDATE technician_profiles SET verification = ?, updated_at = ? WHERE user_id = ?').run(verification, nowIso(), target.id);
    db.prepare('INSERT INTO notifications(id, user_id, type, params, created_at) VALUES (?, ?, ?, ?, ?)').run(
      require('../util').newId('ntf'),
      target.id,
      verification === 'approved' ? 'technician.approved' : verification === 'rejected' ? 'technician.rejected' : 'technician.pending',
      '{}',
      nowIso()
    );
    log(db, { actorId: ctx.user.id, actorRole: 'admin', action: 'technician.verification', entity: 'technician', entityId: target.id, ip: ctx.ip, details: { verification } });
    return { ok: true, verification };
  });

  r.post('/api/admin/users/:id/status', adminOnly(), (ctx) => {
    const db = ctx.db;
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(ctx.params.id);
    if (!target) throw new AppError(404, 'user.not_found');
    assert(target.role !== 'admin' || target.id !== ctx.user.id, 400, 'admin.cannot_suspend_self');
    const status = oneOf(ctx.body.status, ['active', 'suspended'], 'status');
    db.prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), target.id);
    if (status === 'suspended') db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    log(db, { actorId: ctx.user.id, actorRole: 'admin', action: 'user.status_changed', entity: 'user', entityId: target.id, ip: ctx.ip, details: { status } });
    return { ok: true, status };
  });

  r.post('/api/admin/users/:id/wallet', adminOnly(), (ctx) => {
    const db = ctx.db;
    const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(ctx.params.id);
    if (!target) throw new AppError(404, 'user.not_found');
    const amount = Math.round(Number(ctx.body.amount) * 100);
    assert(Number.isFinite(amount) && amount !== 0, 400, 'validation.bad_amount');
    const note = str(ctx.body.note, { min: 3, max: 300, field: 'note' });
    tx(db, () => {
      changeBalance(db, target.id, amount, { type: 'admin_adjust', note: `Admin adjustment: ${note}`, ref: ctx.user.id });
      log(db, { actorId: ctx.user.id, actorRole: 'admin', action: 'wallet.admin_adjust', entity: 'user', entityId: target.id, ip: ctx.ip, details: { amount, note } });
    });
    return { wallet: getWallet(db, target.id) };
  });

  r.get('/api/admin/visits', adminOnly(), (ctx) => {
    const db = ctx.db;
    const params = [];
    let where = 'WHERE 1 = 1';
    if (ctx.query.status) {
      where += ' AND v.status = ?';
      params.push(String(ctx.query.status));
    }
    if (ctx.query.q) {
      where += ' AND (v.title LIKE ? OR c.name LIKE ? OR t.name LIKE ?)';
      params.push(`%${ctx.query.q}%`, `%${ctx.query.q}%`, `%${ctx.query.q}%`);
    }
    const rows = db
      .prepare(
        `SELECT v.*, c.name AS company_name, cp.company_name AS company_org, t.name AS technician_name, tp.tier AS technician_tier,
                (SELECT i.number FROM invoices i WHERE i.visit_id = v.id) AS invoice_number,
                (SELECT COUNT(*) FROM offers o WHERE o.visit_id = v.id) AS offers_count
         FROM visits v JOIN users c ON c.id = v.company_id
         LEFT JOIN company_profiles cp ON cp.user_id = c.id
         LEFT JOIN users t ON t.id = v.technician_id
         LEFT JOIN technician_profiles tp ON tp.user_id = v.technician_id
         ${where} ORDER BY v.created_at DESC LIMIT ?`
      )
      .all(...params, Math.min(Number(ctx.query.limit) || 100, 300));
    return {
      visits: rows.map((v) => ({
        id: v.id,
        title: v.title,
        specialty: v.specialty,
        city: v.city,
        status: v.status,
        payment_status: v.payment_status,
        price: v.price,
        commission_amount: v.commission_amount,
        created_at: v.created_at,
        scheduled_at: v.scheduled_at,
        company: v.company_org || v.company_name,
        technician: v.technician_name,
        technician_tier: v.technician_tier,
        offers_count: v.offers_count,
        invoice_number: v.invoice_number,
      })),
    };
  });

  r.get('/api/admin/disputes', adminOnly(), (ctx) => {
    const db = ctx.db;
    const status = ctx.query.status || 'open';
    const params = [];
    let where = '';
    if (status !== 'all') {
      where = 'WHERE d.status = ?';
      params.push(oneOf(status, ['open', 'resolved'], 'status'));
    }
    const rows = db
      .prepare(
        `SELECT d.*, v.title AS visit_title, v.price, v.status AS visit_status, v.payment_status,
                c.name AS company_name, cp.company_name AS company_org, t.name AS technician_name
         FROM disputes d JOIN visits v ON v.id = d.visit_id
         JOIN users c ON c.id = v.company_id LEFT JOIN company_profiles cp ON cp.user_id = c.id
         LEFT JOIN users t ON t.id = v.technician_id
         ${where} ORDER BY d.created_at DESC LIMIT 100`
      )
      .all(...params);
    return {
      disputes: rows.map((d) => ({
        id: d.id,
        visit_id: d.visit_id,
        visit_title: d.visit_title,
        visit_status: d.visit_status,
        payment_status: d.payment_status,
        price: d.price,
        company: d.company_org || d.company_name,
        technician: d.technician_name,
        reason: d.reason,
        status: d.status,
        resolution: d.resolution,
        refund_amount: d.refund_amount,
        created_at: d.created_at,
        resolved_at: d.resolved_at,
      })),
    };
  });

  r.post('/api/admin/disputes/:id/resolve', adminOnly(), (ctx) => {
    const resolution = oneOf(ctx.body.resolution, ['release', 'refund', 'split'], 'resolution');
    const refundAmount = ctx.body.refund_amount === undefined || ctx.body.refund_amount === '' ? 0 : Math.round(Number(ctx.body.refund_amount) * 100);
    const visit = resolveDispute(ctx.db, {
      adminId: ctx.user.id,
      disputeId: ctx.params.id,
      resolution,
      refundAmount,
      note: ctx.body.note ? String(ctx.body.note).slice(0, 500) : null,
      ip: ctx.ip,
    });
    return { ok: true, visit_status: visit.status, payment_status: visit.payment_status };
  });

  r.get('/api/admin/settings', adminOnly(), (ctx) => ({ settings: allSettings(ctx.db) }));

  r.patch('/api/admin/settings', adminOnly(), (ctx) => {
    const db = ctx.db;
    const incoming = ctx.body.settings || {};
    const changed = {};
    for (const [key, raw] of Object.entries(incoming)) {
      if (!(key in DEFAULT_SETTINGS)) continue;
      if (key === 'default_language') {
        changed[key] = oneOf(String(raw), ['ar', 'en'], key);
      } else if (key === 'allow_registration') {
        changed[key] = String(raw) === '1' || raw === true ? '1' : '0';
      } else if (NUMERIC_SETTINGS.has(key)) {
        const n = Number(raw);
        assert(Number.isFinite(n) && n >= 0, 400, 'validation.not_a_number', { field: key });
        changed[key] = String(n);
      } else {
        changed[key] = String(raw).slice(0, 300);
      }
    }
    assert(Object.keys(changed).length > 0, 400, 'admin.no_settings');
    tx(db, () => {
      for (const [key, value] of Object.entries(changed)) setSetting(db, key, value);
      log(db, { actorId: ctx.user.id, actorRole: 'admin', action: 'settings.updated', entity: 'settings', entityId: null, ip: ctx.ip, details: changed });
    });
    return { settings: allSettings(db) };
  });

  r.get('/api/admin/logs', adminOnly(), (ctx) => {
    const result = queryLogs(ctx.db, {
      limit: ctx.query.limit,
      offset: ctx.query.offset,
      action: ctx.query.action,
      entity: ctx.query.entity,
      actorId: ctx.query.actor_id,
      from: ctx.query.from,
      to: ctx.query.to,
    });
    return { total: result.total, logs: result.rows };
  });

  r.get('/api/admin/logs/export', adminOnly(), (ctx) => {
    const format = ctx.query.format === 'csv' ? 'csv' : 'jsonl';
    const file = exportLogs(ctx.db, { format, from: ctx.query.from, to: ctx.query.to, actorId: ctx.query.actor_id });
    log(ctx.db, { actorId: ctx.user.id, actorRole: 'admin', action: 'logs.exported', entity: 'settings', entityId: null, ip: ctx.ip, details: { format } });
    sendFileDownload(ctx.res, file.body, file.contentType, `ziyara-audit-${nowIso().slice(0, 10)}.${file.ext}`);
    return null;
  });

  r.post('/api/admin/topups/:id/settle', adminOnly(), (ctx) => {
    const db = ctx.db;
    const topup = db.prepare('SELECT * FROM topups WHERE id = ?').get(ctx.params.id);
    if (!topup) throw new AppError(404, 'topup.not_found');
    assert(topup.status === 'pending', 409, 'topup.already_settled');
    const decision = oneOf(ctx.body.status, ['completed', 'rejected'], 'status');
    tx(db, () => {
      db.prepare('UPDATE topups SET status = ?, settled_at = ?, settled_by = ? WHERE id = ?').run(decision, nowIso(), ctx.user.id, topup.id);
      if (decision === 'completed') {
        changeBalance(db, topup.user_id, topup.amount, { type: 'topup', note: `Top-up approved (${topup.method})`, ref: topup.id });
      }
      db.prepare('INSERT INTO notifications(id, user_id, type, params, created_at) VALUES (?, ?, ?, ?, ?)').run(
        require('../util').newId('ntf'),
        topup.user_id,
        decision === 'completed' ? 'topup.approved' : 'topup.rejected',
        JSON.stringify({ amount: money(topup.amount) }),
        nowIso()
      );
      log(db, { actorId: ctx.user.id, actorRole: 'admin', action: `topup.${decision}`, entity: 'topup', entityId: topup.id, ip: ctx.ip, details: { amount: topup.amount } });
    });
    return { ok: true, status: decision };
  });

  r.post('/api/admin/withdrawals/:id/settle', adminOnly(), (ctx) => {
    const db = ctx.db;
    const wd = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(ctx.params.id);
    if (!wd) throw new AppError(404, 'withdrawal.not_found');
    assert(wd.status === 'pending', 409, 'withdrawal.already_settled');
    const decision = oneOf(ctx.body.status, ['paid', 'rejected'], 'status');
    tx(db, () => {
      if (decision === 'paid') {
        changeBalance(db, wd.user_id, -wd.amount, { type: 'withdrawal', note: `Withdrawal paid (${wd.method})`, ref: wd.id });
      }
      db.prepare('UPDATE withdrawals SET status = ?, settled_at = ?, settled_by = ?, note = ? WHERE id = ?').run(
        decision,
        nowIso(),
        ctx.user.id,
        ctx.body.note ? String(ctx.body.note).slice(0, 300) : null,
        wd.id
      );
      db.prepare('INSERT INTO notifications(id, user_id, type, params, created_at) VALUES (?, ?, ?, ?, ?)').run(
        require('../util').newId('ntf'),
        wd.user_id,
        decision === 'paid' ? 'withdrawal.paid' : 'withdrawal.rejected',
        JSON.stringify({ amount: money(wd.amount) }),
        nowIso()
      );
      log(db, { actorId: ctx.user.id, actorRole: 'admin', action: `withdrawal.${decision}`, entity: 'withdrawal', entityId: wd.id, ip: ctx.ip, details: { amount: wd.amount } });
    });
    return { ok: true, status: decision };
  });

  r.get('/api/admin/ledger', adminOnly(), (ctx) => {
    const db = ctx.db;
    const params = [];
    let where = 'WHERE 1 = 1';
    if (ctx.query.type) {
      where += ' AND l.type = ?';
      params.push(String(ctx.query.type));
    }
    if (ctx.query.user_id) {
      where += ' AND l.user_id = ?';
      params.push(String(ctx.query.user_id));
    }
    const rows = db
      .prepare(
        `SELECT l.*, u.name AS user_name, u.role AS user_role, v.title AS visit_title
         FROM ledger l LEFT JOIN users u ON u.id = l.user_id LEFT JOIN visits v ON v.id = l.visit_id
         ${where} ORDER BY l.created_at DESC LIMIT ?`
      )
      .all(...params, Math.min(Number(ctx.query.limit) || 200, 500));
    return { entries: rows };
  });

  r.get('/api/admin/topups', adminOnly(), (ctx) => {
    const rows = ctx.db
      .prepare(
        `SELECT t.*, u.name AS user_name FROM topups t JOIN users u ON u.id = t.user_id
         WHERE (? = 'all' OR t.status = ?) ORDER BY t.created_at DESC LIMIT 100`
      )
      .all(ctx.query.status || 'pending', ctx.query.status || 'pending');
    return { topups: rows };
  });

  r.get('/api/admin/withdrawals', adminOnly(), (ctx) => {
    const rows = ctx.db
      .prepare(
        `SELECT w.*, u.name AS user_name FROM withdrawals w JOIN users u ON u.id = w.user_id
         WHERE (? = 'all' OR w.status = ?) ORDER BY w.created_at DESC LIMIT 100`
      )
      .all(ctx.query.status || 'pending', ctx.query.status || 'pending');
    return { withdrawals: rows };
  });
};
