'use strict';

const { assert, fail, str, int, oneOf, parseDate, nowIso, newId, maskContacts, AppError } = require('../util');
const { getNumberSetting } = require('../db');
const { log } = require('../logs');
const { getWallet } = require('../wallet');
const { getVisit, assertCanSee, createOffer, acceptOffer, startVisit, submitCompletion, confirmCompletion, cancelVisit, openDispute, rateVisit, notify, technicianProfile } = require('../domain');
const { SPECIALTIES, URGENCIES, visitView, offerView, messageView, invoiceView } = require('../serialize');

const VISIT_SELECT = `
  SELECT v.*, c.name AS company_name, cp.company_name AS company_org, cp.verified AS company_verified,
         t.name AS technician_name, tp.tier AS technician_tier, tp.rating_sum AS technician_rating_sum,
         tp.rating_count AS technician_rating_count, tp.completed_visits AS technician_completed,
         (SELECT COUNT(*) FROM offers o WHERE o.visit_id = v.id AND o.status = 'pending') AS offers_count,
         (SELECT o.status FROM offers o WHERE o.visit_id = v.id AND o.technician_id = ?) AS my_offer_status,
         (SELECT o.price FROM offers o WHERE o.visit_id = v.id AND o.technician_id = ?) AS my_offer_price,
         (SELECT i.number FROM invoices i WHERE i.visit_id = v.id) AS invoice_number
  FROM visits v
  JOIN users c ON c.id = v.company_id
  LEFT JOIN company_profiles cp ON cp.user_id = c.id
  LEFT JOIN users t ON t.id = v.technician_id
  LEFT JOIN technician_profiles tp ON tp.user_id = v.technician_id`;

function decorate(row) {
  if (!row) return row;
  if (row.technician_rating_count) row.technician_rating = Number((row.technician_rating_sum / row.technician_rating_count).toFixed(2));
  else row.technician_rating = 0;
  return row;
}

function listVisits(db, viewer, { scope, status, limit = 50, offset = 0 }) {
  const techId = viewer.id;
  const whereParams = [];
  let where = '';
  if (viewer.role === 'company') {
    where = 'WHERE v.company_id = ?';
    whereParams.push(viewer.id);
  } else if (viewer.role === 'technician') {
    if (scope === 'open') {
      where = "WHERE v.status = 'requested'";
    } else {
      where = 'WHERE v.technician_id = ?';
      whereParams.push(viewer.id);
    }
  } else if (viewer.role === 'admin') {
    where = 'WHERE 1 = 1';
  }
  if (status) {
    const allowed = ['requested', 'scheduled', 'in_progress', 'awaiting_confirmation', 'completed', 'cancelled', 'disputed', 'expired'];
    assert(allowed.includes(status), 400, 'validation.not_allowed', { field: 'status' });
    where += ' AND v.status = ?';
    whereParams.push(status);
  }
  const orderParams = [];
  let order = 'ORDER BY v.created_at DESC';
  if (viewer.role === 'technician' && scope === 'open') {
    order = "ORDER BY (v.specialty = (SELECT specialty FROM technician_profiles WHERE user_id = ?)) DESC, (v.urgency = 'urgent') DESC, v.created_at DESC";
    orderParams.push(viewer.id);
  }
  const rows = db
    .prepare(`${VISIT_SELECT} ${where} ${order} LIMIT ? OFFSET ?`)
    .all(techId, techId, ...whereParams, ...orderParams, Math.min(Number(limit) || 50, 200), Number(offset) || 0);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM visits v ${where}`).get(...whereParams).n;
  return { visits: rows.map(decorate).map((row) => visitView(row, viewer)), total };
}

function offerRows(db, visitId) {
  const rows = db
    .prepare(
      `SELECT o.*, u.name AS technician_name, u.city AS technician_city,
              tp.specialty AS technician_specialty, tp.tier AS technician_tier,
              tp.rating_sum, tp.rating_count, tp.completed_visits AS technician_completed,
              tp.verification AS technician_verification
       FROM offers o
       JOIN users u ON u.id = o.technician_id
       LEFT JOIN technician_profiles tp ON tp.user_id = o.technician_id
       WHERE o.visit_id = ?
       ORDER BY (o.status = 'accepted') DESC, o.price ASC`
    )
    .all(visitId);
  return rows.map((row) => {
    row.technician_rating = row.rating_count ? Number((row.rating_sum / row.rating_count).toFixed(2)) : 0;
    row.technician_rating_count = row.rating_count;
    return row;
  });
}

function messageRows(db, visitId, limit = 200) {
  return db
    .prepare(
      `SELECT m.*, u.role AS sender_role FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE m.visit_id = ? ORDER BY m.created_at ASC, m.id ASC LIMIT ?`
    )
    .all(visitId, limit);
}

function detailPayload(db, visit, viewer) {
  const offers = offerRows(db, visit.id).filter((o) => {
    if (viewer.role === 'admin' || viewer.role === 'company') return true;
    return o.technician_id === viewer.id || o.status === 'accepted';
  });
  const invoice = db
    .prepare(
      `SELECT i.*, v.title AS visit_title, cp.company_name AS company_name, t.name AS technician_name, v.commission_rate
       FROM invoices i JOIN visits v ON v.id = i.visit_id
       LEFT JOIN company_profiles cp ON cp.user_id = i.company_id
       LEFT JOIN users t ON t.id = i.technician_id
       WHERE i.visit_id = ?`
    )
    .get(visit.id);
  const dispute = db
    .prepare("SELECT * FROM disputes WHERE visit_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(visit.id);
  const myRatings = db.prepare('SELECT * FROM ratings WHERE visit_id = ?').all(visit.id);
  const payload = {
    visit: visitView(decorate({ ...visit, technician_rating: 0 }), viewer),
    offers: offers.map((o) => offerView(o, viewer)),
    messages: messageRows(db, visit.id).map((m) => messageView(m, viewer, visit)),
    invoice: invoiceView(invoice),
    dispute: dispute
      ? {
          id: dispute.id,
          reason: dispute.reason,
          status: dispute.status,
          resolution: dispute.resolution,
          refund_amount: dispute.refund_amount,
          created_at: dispute.created_at,
          resolved_at: dispute.resolved_at,
        }
      : null,
    ratings: myRatings.map((r) => ({
      score: r.score,
      comment: r.comment,
      from_user: r.from_user,
      to_user: r.to_user,
      mine: r.from_user === viewer.id,
      created_at: r.created_at,
    })),
  };
  if (visit.technician_id) {
    const tp = db
      .prepare(
        `SELECT p.*, u.name, u.city, u.status FROM technician_profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?`
      )
      .get(visit.technician_id);
    if (tp) {
      payload.technician_profile = {
        name: tp.name,
        city: tp.city,
        specialty: tp.specialty,
        tier: tp.tier,
        rating: tp.rating_count ? Number((tp.rating_sum / tp.rating_count).toFixed(2)) : 0,
        rating_count: tp.rating_count,
        completed_visits: tp.completed_visits,
      };
    }
  }
  return payload;
}

module.exports = function registerVisitRoutes(r) {
  r.get('/api/visits', {}, (ctx) => {
    const scope = ctx.query.scope === 'open' ? 'open' : 'mine';
    if (scope === 'open') assert(ctx.user.role === 'technician', 403, 'visit.forbidden');
    return listVisits(ctx.db, ctx.user, { scope, status: ctx.query.status, limit: ctx.query.limit, offset: ctx.query.offset });
  });

  r.post('/api/visits', { roles: ['company'] }, (ctx) => {
    const db = ctx.db;
    const b = ctx.body;
    const title = str(b.title, { min: 4, max: 140, field: 'title' });
    const description = str(b.description, { min: 10, max: 4000, field: 'description' });
    const specialty = oneOf(b.specialty, SPECIALTIES, 'specialty');
    const city = str(b.city, { min: 2, max: 80, field: 'city' });
    const address = str(b.address, { min: 5, max: 300, field: 'address' });
    const urgency = oneOf(b.urgency || 'normal', URGENCIES, 'urgency');
    const budgetMax = b.budget_max === undefined || b.budget_max === null || b.budget_max === '' ? null : Math.round(Number(b.budget_max) * 100);
    if (budgetMax !== null) assert(Number.isFinite(budgetMax) && budgetMax > 0, 400, 'validation.bad_budget');
    const preferredFrom = b.preferred_from ? parseDate(b.preferred_from) : null;
    const preferredTo = b.preferred_to ? parseDate(b.preferred_to) : null;
    assert(!b.preferred_from || preferredFrom, 400, 'validation.bad_date', { field: 'preferred_from' });
    assert(!b.preferred_to || preferredTo, 400, 'validation.bad_date', { field: 'preferred_to' });
    if (preferredFrom && preferredTo) assert(new Date(preferredTo) >= new Date(preferredFrom), 400, 'validation.bad_range');

    const id = newId('vis');
    const ts = nowIso();
    db.prepare(
      `INSERT INTO visits(id, company_id, title, description, specialty, city, address, urgency, budget_max,
        preferred_from, preferred_to, status, payment_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested', 'none', ?, ?)`
    ).run(id, ctx.user.id, title, maskContacts(description), specialty, city, address, urgency, budgetMax, preferredFrom, preferredTo, ts, ts);

    // Tell verified technicians who cover this specialty and city, capped so a big
    // marketplace does not fan out one request into thousands of notifications.
    const matches = db
      .prepare(
        `SELECT p.user_id FROM technician_profiles p JOIN users u ON u.id = p.user_id
         WHERE p.verification = 'approved' AND u.status = 'active' AND p.available = 1
           AND (p.specialty = ? OR u.city = ?)
         ORDER BY p.tier DESC, p.completed_visits DESC LIMIT 50`
      )
      .all(specialty, city);
    for (const m of matches) notify(db, m.user_id, 'visit.new_match', { visitTitle: title, city, specialty }, id);

    log(db, { actorId: ctx.user.id, actorRole: 'company', action: 'visit.created', entity: 'visit', entityId: id, ip: ctx.ip, details: { specialty, city, urgency } });
    const visit = getVisit(db, id);
    return { status: 201, ...detailPayload(db, visit, ctx.user) };
  });

  r.get('/api/visits/:id', {}, (ctx) => {
    const visit = getVisit(ctx.db, ctx.params.id);
    assertCanSee(visit, ctx.user);
    return detailPayload(ctx.db, visit, ctx.user);
  });

  r.post('/api/visits/:id/offers', { roles: ['technician'] }, (ctx) => {
    const db = ctx.db;
    const b = ctx.body;
    const price = Math.round(Number(b.price) * 100);
    assert(Number.isFinite(price) && price >= 10000, 400, 'validation.bad_price');
    assert(price <= 100000000, 400, 'validation.bad_price');
    const eta = b.eta_minutes === undefined || b.eta_minutes === null || b.eta_minutes === '' ? null : int(b.eta_minutes, { min: 0, max: 10080, field: 'eta_minutes' });
    const scheduledAt = b.scheduled_at ? parseDate(b.scheduled_at) : null;
    assert(!b.scheduled_at || scheduledAt, 400, 'validation.bad_date', { field: 'scheduled_at' });
    const message = b.message ? str(b.message, { max: 1000, field: 'message' }) : null;
    const id = createOffer(db, {
      visitId: ctx.params.id,
      technicianId: ctx.user.id,
      price,
      etaMinutes: eta,
      scheduledAt,
      message: message ? maskContacts(message) : null,
      ip: ctx.ip,
    });
    return { status: 201, id };
  });

  r.post('/api/offers/:id/withdraw', { roles: ['technician'] }, (ctx) => {
    const db = ctx.db;
    const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(ctx.params.id);
    if (!offer) throw new AppError(404, 'offer.not_found');
    assert(offer.technician_id === ctx.user.id, 403, 'offer.forbidden');
    assert(offer.status === 'pending', 409, 'offer.not_pending');
    db.prepare("UPDATE offers SET status = 'withdrawn', updated_at = ? WHERE id = ?").run(nowIso(), offer.id);
    log(db, { actorId: ctx.user.id, actorRole: 'technician', action: 'offer.withdrawn', entity: 'offer', entityId: offer.id, ip: ctx.ip, details: {} });
    return { ok: true };
  });

  r.post('/api/offers/:id/accept', { roles: ['company'] }, (ctx) => {
    const visit = acceptOffer(ctx.db, { companyId: ctx.user.id, offerId: ctx.params.id, ip: ctx.ip });
    return detailPayload(ctx.db, visit, ctx.user);
  });

  r.post('/api/visits/:id/start', { roles: ['technician'] }, (ctx) => {
    const visit = startVisit(ctx.db, { technicianId: ctx.user.id, visitId: ctx.params.id, ip: ctx.ip });
    return detailPayload(ctx.db, visit, ctx.user);
  });

  r.post('/api/visits/:id/finish', { roles: ['technician'] }, (ctx) => {
    const note = ctx.body.note ? str(ctx.body.note, { max: 2000, field: 'note' }) : null;
    const visit = submitCompletion(ctx.db, { technicianId: ctx.user.id, visitId: ctx.params.id, note, ip: ctx.ip });
    return detailPayload(ctx.db, visit, ctx.user);
  });

  r.post('/api/visits/:id/confirm', { roles: ['company'] }, (ctx) => {
    const visit = confirmCompletion(ctx.db, { companyId: ctx.user.id, visitId: ctx.params.id, ip: ctx.ip });
    return detailPayload(ctx.db, visit, ctx.user);
  });

  r.post('/api/visits/:id/cancel', {}, (ctx) => {
    const reason = ctx.body.reason ? str(ctx.body.reason, { max: 1000, field: 'reason' }) : null;
    const visit = cancelVisit(ctx.db, { userId: ctx.user.id, role: ctx.user.role, visitId: ctx.params.id, reason, ip: ctx.ip });
    return detailPayload(ctx.db, visit, ctx.user);
  });

  r.post('/api/visits/:id/dispute', {}, (ctx) => {
    const reason = str(ctx.body.reason, { min: 10, max: 2000, field: 'reason' });
    openDispute(ctx.db, { userId: ctx.user.id, visitId: ctx.params.id, reason, ip: ctx.ip });
    const visit = getVisit(ctx.db, ctx.params.id);
    return detailPayload(ctx.db, visit, ctx.user);
  });

  r.post('/api/visits/:id/rate', {}, (ctx) => {
    const score = int(ctx.body.score, { min: 1, max: 5, field: 'score' });
    const comment = ctx.body.comment ? str(ctx.body.comment, { max: 1000, field: 'comment' }) : null;
    rateVisit(ctx.db, { userId: ctx.user.id, visitId: ctx.params.id, score, comment, ip: ctx.ip });
    const visit = getVisit(ctx.db, ctx.params.id);
    return detailPayload(ctx.db, visit, ctx.user);
  });

  r.get('/api/visits/:id/messages', {}, (ctx) => {
    const visit = getVisit(ctx.db, ctx.params.id);
    assertCanSee(visit, ctx.user);
    return { messages: messageRows(ctx.db, visit.id).map((m) => messageView(m, ctx.user, visit)) };
  });

  r.post('/api/visits/:id/messages', {}, (ctx) => {
    const db = ctx.db;
    const visit = getVisit(db, ctx.params.id);
    assertCanSee(visit, ctx.user);
    assert(
      ctx.user.id === visit.company_id || ctx.user.id === visit.technician_id,
      403,
      'chat.participants_only'
    );
    assert(!['completed', 'cancelled', 'expired'].includes(visit.status), 409, 'chat.closed', { status: visit.status });
    const body = str(ctx.body.body, { min: 1, max: 2000, field: 'message' });
    const masked = visit.payment_status !== 'released';
    const clean = maskContacts(body);
    const id = newId('msg');
    db.prepare('INSERT INTO messages(id, visit_id, sender_id, body, masked, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      visit.id,
      ctx.user.id,
      clean,
      masked ? 1 : 0,
      nowIso()
    );
    const other = ctx.user.id === visit.company_id ? visit.technician_id : visit.company_id;
    if (other) notify(db, other, 'chat.message', { visitTitle: visit.title }, visit.id);
    log(db, { actorId: ctx.user.id, actorRole: ctx.user.role, action: 'chat.message', entity: 'visit', entityId: visit.id, ip: ctx.ip, details: { masked } });
    return { status: 201, message: messageView({ ...db.prepare('SELECT * FROM messages WHERE id = ?').get(id), sender_role: ctx.user.role }, ctx.user, visit) };
  });

  r.get('/api/dashboard', {}, (ctx) => {
    const db = ctx.db;
    const wallet = getWallet(db, ctx.user.id);
    if (ctx.user.role === 'company') {
      const counts = db.prepare("SELECT status, COUNT(*) AS n FROM visits WHERE company_id = ? GROUP BY status").all(ctx.user.id);
      const spent = db
        .prepare("SELECT COALESCE(SUM(price), 0) AS total FROM visits WHERE company_id = ? AND status = 'completed'")
        .get(ctx.user.id).total;
      const held = db
        .prepare("SELECT COALESCE(SUM(price), 0) AS total FROM visits WHERE company_id = ? AND payment_status = 'held'")
        .get(ctx.user.id).total;
      return { role: 'company', wallet, counts: toCounts(counts), spent, held };
    }
    if (ctx.user.role === 'technician') {
      const profile = technicianProfile(db, ctx.user.id);
      const counts = db.prepare("SELECT status, COUNT(*) AS n FROM visits WHERE technician_id = ? GROUP BY status").all(ctx.user.id);
      const offers = db.prepare("SELECT status, COUNT(*) AS n FROM offers WHERE technician_id = ? GROUP BY status").all(ctx.user.id);
      const earned = db
        .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM ledger WHERE user_id = ? AND type = 'payout'")
        .get(ctx.user.id).total;
      const monthStart = new Date();
      monthStart.setUTCDate(1);
      monthStart.setUTCHours(0, 0, 0, 0);
      const monthEarned = db
        .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM ledger WHERE user_id = ? AND type = 'payout' AND created_at >= ?")
        .get(ctx.user.id, monthStart.toISOString()).total;
      return {
        role: 'technician',
        wallet,
        profile: profile
          ? {
              specialty: profile.specialty,
              tier: profile.tier,
              verification: profile.verification,
              available: Boolean(profile.available),
              rating: profile.rating_count ? Number((profile.rating_sum / profile.rating_count).toFixed(2)) : 0,
              rating_count: profile.rating_count,
              completed_visits: profile.completed_visits,
              commission: getNumberSetting(db, `commission_${profile.tier}`, 15),
            }
          : null,
        counts: toCounts(counts),
        offers: toCounts(offers),
        earned,
        month_earned: monthEarned,
        open_requests: db.prepare("SELECT COUNT(*) AS n FROM visits WHERE status = 'requested'").get().n,
      };
    }
    const counts = db.prepare('SELECT status, COUNT(*) AS n FROM visits GROUP BY status').all();
    return { role: ctx.user.role, wallet, counts: toCounts(counts) };
  });
};

function toCounts(rows) {
  const out = {};
  for (const row of rows) out[row.status] = row.n;
  return out;
}
