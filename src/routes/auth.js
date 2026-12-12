'use strict';

const { assert, fail, isEmail, str, oneOf, bool, nowIso, newId } = require('../util');
const { hashPassword, verifyPassword, createSession, destroySession, createUser } = require('../auth');
const { getNumberSetting, getSetting, tx } = require('../db');
const { log } = require('../logs');
const { getWallet } = require('../wallet');
const { SPECIALTIES, technicianView, notificationView } = require('../serialize');
const { sendFileDownload } = require('../http');

function normalisePhone(value) {
  if (value === undefined || value === null || value === '') return null;
  const raw = String(value).replace(/[\s()-]/g, '');
  assert(/^\+?\d{8,15}$/.test(raw), 400, 'validation.bad_phone');
  return raw;
}

function profileOf(db, user) {
  if (user.role === 'company') {
    const row = db.prepare('SELECT * FROM company_profiles WHERE user_id = ?').get(user.id);
    return row
      ? {
          company_name: row.company_name,
          tax_id: row.tax_id,
          industry: row.industry,
          website: row.website,
          size: row.size,
          verified: Boolean(row.verified),
        }
      : null;
  }
  if (user.role === 'technician') {
    const row = db
      .prepare(
        `SELECT p.*, u.name, u.city, u.status FROM technician_profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?`
      )
      .get(user.id);
    return row ? technicianView(row) : null;
  }
  return null;
}

function mePayload(db, user, csrf) {
  const wallet = getWallet(db, user.id);
  const unread = db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(user.id).n;
  return {
    user: { ...user, phone: user.phone || null },
    profile: profileOf(db, user),
    wallet,
    unread_notifications: unread,
    csrf,
    ai_enabled: require('../llm').isEnabled(),
  };
}

module.exports = function registerAuthRoutes(r) {
  r.get('/api/health', { public: true }, () => ({ status: 'ok', time: nowIso() }));

  r.get('/api/bootstrap', { public: true }, (ctx) => {
    const db = ctx.db;
    const tiers = ['bronze', 'silver', 'gold', 'platinum'].map((tier) => ({
      tier,
      commission: getNumberSetting(db, `commission_${tier}`, 15),
    }));
    return {
      platform: {
        name_ar: getSetting(db, 'platform_name_ar', 'زيارة'),
        name_en: getSetting(db, 'platform_name_en', 'Ziyara'),
        currency: getSetting(db, 'currency', 'EGP'),
        default_language: getSetting(db, 'default_language', 'ar'),
        allow_registration: getSetting(db, 'allow_registration', '1') === '1',
        maintenance_message: getSetting(db, 'maintenance_message', ''),
      },
      specialties: SPECIALTIES,
      tiers,
      limits: {
        min_topup: getNumberSetting(db, 'min_topup', 10000),
        max_topup: getNumberSetting(db, 'max_topup', 5000000),
        min_withdrawal: getNumberSetting(db, 'min_withdrawal', 10000),
        auto_release_hours: getNumberSetting(db, 'auto_release_hours', 48),
        request_expiry_days: getNumberSetting(db, 'request_expiry_days', 7),
      },
      ai_enabled: require('../llm').isEnabled(),
    };
  });

  r.post('/api/auth/register', { public: true, rate: 'auth' }, (ctx) => {
    const db = ctx.db;
    assert(getSetting(db, 'allow_registration', '1') === '1', 403, 'auth.registration_closed');
    const body = ctx.body;
    const role = oneOf(body.role, ['company', 'technician'], 'role');
    const email = String(body.email || '').trim().toLowerCase();
    assert(isEmail(email), 400, 'validation.bad_email');
    const password = String(body.password || '');
    const name = str(body.name, { min: 2, max: 120, field: 'name' });
    const lang = body.lang === 'en' ? 'en' : 'ar';
    const phone = normalisePhone(body.phone);
    const city = body.city ? str(body.city, { max: 80, field: 'city' }) : null;

    let company = null;
    let technician = null;
    if (role === 'company') {
      const c = body.company || {};
      company = {
        company_name: c.company_name ? str(c.company_name, { max: 160, field: 'company_name' }) : name,
        tax_id: c.tax_id ? str(c.tax_id, { max: 60, field: 'tax_id' }) : null,
        industry: c.industry ? str(c.industry, { max: 80, field: 'industry' }) : null,
        website: c.website ? str(c.website, { max: 160, field: 'website' }) : null,
        size: c.size ? str(c.size, { max: 40, field: 'size' }) : null,
      };
    } else {
      const t = body.technician || {};
      const specialty = oneOf(t.specialty || 'other', SPECIALTIES, 'specialty');
      const skills = Array.isArray(t.skills)
        ? t.skills.slice(0, 20).map((s) => String(s).slice(0, 40))
        : String(t.skills || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 20);
      technician = {
        specialty,
        skills,
        bio: t.bio ? str(t.bio, { max: 1000, field: 'bio' }) : null,
        hourly_rate: t.hourly_rate ? Math.round(Number(t.hourly_rate) * 100) : null,
      };
    }

    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    assert(!exists, 409, 'auth.email_taken');

    const userId = tx(db, () => {
      const id = createUser(db, { email, password, name, role, phone, city, lang, company, technician });
      db.prepare('UPDATE wallets SET currency = ? WHERE user_id = ?').run(getSetting(db, 'currency', 'EGP'), id);
      log(db, {
        actorId: id,
        actorRole: role,
        action: 'auth.registered',
        entity: 'user',
        entityId: id,
        ip: ctx.ip,
        details: { role, email },
      });
      return id;
    });

    const session = createSession(db, userId, { ip: ctx.ip, userAgent: ctx.ua });
    ctx.setSession(session);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return { ...mePayload(db, user, session.csrf), created: true };
  });

  r.post('/api/auth/login', { public: true, rate: 'auth' }, (ctx) => {
    const db = ctx.db;
    const email = String(ctx.body.email || '').trim().toLowerCase();
    const password = String(ctx.body.password || '');
    assert(email && password, 400, 'auth.missing_credentials');
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const ok = row && verifyPassword(password, row.password_hash);
    if (!ok) {
      log(db, { actorId: row ? row.id : null, actorRole: row ? row.role : null, action: 'auth.login_failed', entity: 'user', entityId: row ? row.id : null, ip: ctx.ip, details: { email } });
      fail(401, 'auth.invalid_credentials');
    }
    assert(row.status === 'active', 403, 'auth.account_suspended');
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), row.id);
    const session = createSession(db, row.id, { ip: ctx.ip, userAgent: ctx.ua });
    ctx.setSession(session);
    log(db, { actorId: row.id, actorRole: row.role, action: 'auth.login', entity: 'user', entityId: row.id, ip: ctx.ip, details: {} });
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.id);
    return mePayload(db, user, session.csrf);
  });

  r.post('/api/auth/logout', {}, (ctx) => {
    destroySession(ctx.db, ctx.token);
    ctx.clearSession();
    log(ctx.db, { actorId: ctx.user.id, actorRole: ctx.user.role, action: 'auth.logout', entity: 'user', entityId: ctx.user.id, ip: ctx.ip, details: {} });
    return { ok: true };
  });

  r.get('/api/me', {}, (ctx) => mePayload(ctx.db, ctx.user, ctx.csrf));

  r.patch('/api/me', {}, (ctx) => {
    const db = ctx.db;
    const user = ctx.user;
    const body = ctx.body;
    const ts = nowIso();
    tx(db, () => {
      const sets = [];
      const params = [];
      if (body.name !== undefined) {
        sets.push('name = ?');
        params.push(str(body.name, { min: 2, max: 120, field: 'name' }));
      }
      if (body.lang !== undefined) {
        sets.push('lang = ?');
        params.push(oneOf(body.lang, ['ar', 'en'], 'lang'));
      }
      if (body.phone !== undefined) {
        sets.push('phone = ?');
        params.push(normalisePhone(body.phone));
      }
      if (body.city !== undefined) {
        sets.push('city = ?');
        params.push(body.city ? str(body.city, { max: 80, field: 'city' }) : null);
      }
      if (sets.length) {
        sets.push('updated_at = ?');
        params.push(ts, user.id);
        db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...params);
      }

      if (user.role === 'company' && body.company) {
        const c = body.company;
        db.prepare(
          `UPDATE company_profiles SET company_name = COALESCE(?, company_name), tax_id = COALESCE(?, tax_id),
             industry = COALESCE(?, industry), website = COALESCE(?, website), size = COALESCE(?, size)
           WHERE user_id = ?`
        ).run(
          c.company_name ? str(c.company_name, { max: 160, field: 'company_name' }) : null,
          c.tax_id ? str(c.tax_id, { max: 60, field: 'tax_id' }) : null,
          c.industry ? str(c.industry, { max: 80, field: 'industry' }) : null,
          c.website ? str(c.website, { max: 160, field: 'website' }) : null,
          c.size ? str(c.size, { max: 40, field: 'size' }) : null,
          user.id
        );
      }

      if (user.role === 'technician' && body.technician) {
        const t = body.technician;
        const skills = Array.isArray(t.skills)
          ? JSON.stringify(t.skills.slice(0, 20).map((s) => String(s).slice(0, 40)))
          : t.skills !== undefined
            ? JSON.stringify(
                String(t.skills)
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean)
                  .slice(0, 20)
              )
            : null;
        db.prepare(
          `UPDATE technician_profiles SET
             specialty = COALESCE(?, specialty),
             skills = COALESCE(?, skills),
             bio = COALESCE(?, bio),
             hourly_rate = COALESCE(?, hourly_rate),
             available = COALESCE(?, available),
             updated_at = ?
           WHERE user_id = ?`
        ).run(
          t.specialty ? oneOf(t.specialty, SPECIALTIES, 'specialty') : null,
          skills,
          t.bio !== undefined ? String(t.bio).slice(0, 1000) : null,
          t.hourly_rate !== undefined && t.hourly_rate !== '' ? Math.round(Number(t.hourly_rate) * 100) : null,
          t.available !== undefined ? (bool(t.available) ? 1 : 0) : null,
          ts,
          user.id
        );
      }

      if (body.password) {
        const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
        assert(verifyPassword(String(body.current_password || ''), row.password_hash), 400, 'auth.wrong_current_password');
        db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hashPassword(String(body.password)), ts, user.id);
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(user.id, require('../auth').sha256(ctx.token || ''));
        log(db, { actorId: user.id, actorRole: user.role, action: 'auth.password_changed', entity: 'user', entityId: user.id, ip: ctx.ip, details: {} });
      }
    });
    const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    return mePayload(db, fresh, ctx.csrf);
  });

  r.get('/api/notifications', {}, (ctx) => {
    const limit = Math.min(Number(ctx.query.limit) || 50, 200);
    const unreadOnly = ctx.query.unread === '1';
    const rows = ctx.db
      .prepare(
        `SELECT * FROM notifications WHERE user_id = ? ${unreadOnly ? 'AND read_at IS NULL' : ''}
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(ctx.user.id, limit);
    return { notifications: rows.map(notificationView) };
  });

  r.post('/api/notifications/read', {}, (ctx) => {
    const ts = nowIso();
    if (ctx.body.all) {
      ctx.db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(ts, ctx.user.id);
    } else {
      const ids = Array.isArray(ctx.body.ids) ? ctx.body.ids.slice(0, 200) : [];
      const stmt = ctx.db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ?');
      for (const id of ids) stmt.run(ts, String(id), ctx.user.id);
    }
    return { ok: true };
  });

  r.get('/api/me/export', {}, (ctx) => {
    const db = ctx.db;
    const visits = db.prepare('SELECT * FROM visits WHERE company_id = ? OR technician_id = ? ORDER BY created_at').all(ctx.user.id, ctx.user.id);
    const bundle = {
      exported_at: nowIso(),
      platform: 'Ziyara',
      user: {
        id: ctx.user.id,
        name: ctx.user.name,
        email: ctx.user.email,
        role: ctx.user.role,
        lang: ctx.user.lang,
        created_at: db.prepare('SELECT created_at FROM users WHERE id = ?').get(ctx.user.id).created_at,
      },
      wallet: getWallet(db, ctx.user.id),
      visits,
      offers: db.prepare('SELECT * FROM offers WHERE technician_id = ? ORDER BY created_at').all(ctx.user.id),
      ledger: db.prepare('SELECT * FROM ledger WHERE user_id = ? ORDER BY created_at').all(ctx.user.id),
      messages: db
        .prepare(
          `SELECT m.* FROM messages m JOIN visits v ON v.id = m.visit_id
           WHERE v.company_id = ? OR v.technician_id = ? ORDER BY m.created_at`
        )
        .all(ctx.user.id, ctx.user.id),
      ratings: db.prepare('SELECT * FROM ratings WHERE from_user = ? OR to_user = ? ORDER BY created_at').all(ctx.user.id, ctx.user.id),
      audit: db.prepare('SELECT * FROM audit_logs WHERE actor_id = ? ORDER BY ts').all(ctx.user.id),
    };
    log(db, { actorId: ctx.user.id, actorRole: ctx.user.role, action: 'user.export', entity: 'user', entityId: ctx.user.id, ip: ctx.ip, details: {} });
    const filename = `ziyara-export-${ctx.user.id}-${nowIso().slice(0, 10)}.json`;
    sendFileDownload(ctx.res, JSON.stringify(bundle, null, 2), 'application/json; charset=utf-8', filename);
    return null;
  });
};

module.exports.profileOf = profileOf;
