'use strict';

/**
 * Domain rules for visits, offers, escrow and technician tiers.
 * Every function that moves money runs inside a single transaction.
 */

const { newId, nowIso, assert, AppError, money, maskContacts } = require('./util');
const { changeBalance, platformEntry } = require('./wallet');
const { log } = require('./logs');
const { getNumberSetting, getSetting, tx } = require('./db');

const OPEN_STATUSES = ['requested'];
const ACTIVE_STATUSES = ['scheduled', 'in_progress', 'awaiting_confirmation'];

function getVisit(db, visitId) {
  const visit = db
    .prepare(
      `SELECT v.*, c.name AS company_name, c.email AS company_email, c.phone AS company_phone,
              cp.company_name AS company_org, cp.verified AS company_verified,
              t.name AS technician_name, t.email AS technician_email, t.phone AS technician_phone,
              tp.tier AS technician_tier, tp.rating_sum AS technician_rating_sum,
              tp.rating_count AS technician_rating_count, tp.completed_visits AS technician_completed
       FROM visits v
       JOIN users c ON c.id = v.company_id
       LEFT JOIN company_profiles cp ON cp.user_id = c.id
       LEFT JOIN users t ON t.id = v.technician_id
       LEFT JOIN technician_profiles tp ON tp.user_id = v.technician_id
       WHERE v.id = ?`
    )
    .get(visitId);
  if (!visit) throw new AppError(404, 'visit.not_found');
  if (visit.technician_rating_count) {
    visit.technician_rating = Number((visit.technician_rating_sum / visit.technician_rating_count).toFixed(2));
  } else {
    visit.technician_rating = 0;
  }
  return visit;
}

/** A user may see a visit when they own it on either side, or they are an admin. */
function assertCanSee(visit, user) {
  if (user.role === 'admin') return;
  if (visit.company_id === user.id) return;
  if (visit.technician_id === user.id) return;
  // technicians may inspect an open request they are allowed to bid on
  if (user.role === 'technician' && visit.status === 'requested') return;
  throw new AppError(403, 'visit.forbidden');
}

function notify(db, userId, type, params, visitId = null) {
  db.prepare(
    'INSERT INTO notifications(id, user_id, type, params, visit_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(newId('ntf'), userId, type, JSON.stringify(params || {}), visitId, nowIso());
}

function technicianProfile(db, userId) {
  return db.prepare('SELECT * FROM technician_profiles WHERE user_id = ?').get(userId);
}

function ratingAverage(profile) {
  if (!profile || !profile.rating_count) return 0;
  return profile.rating_sum / profile.rating_count;
}

function tierFor(profile, settings) {
  const avg = ratingAverage(profile);
  const visits = profile.completed_visits || 0;
  if (visits >= settings.tier_platinum_min_visits && avg >= settings.tier_platinum_min_rating) return 'platinum';
  if (visits >= settings.tier_gold_min_visits && avg >= settings.tier_gold_min_rating) return 'gold';
  if (visits >= settings.tier_silver_min_visits && avg >= settings.tier_silver_min_rating) return 'silver';
  return 'bronze';
}

function tierSettings(db) {
  return {
    tier_silver_min_visits: getNumberSetting(db, 'tier_silver_min_visits', 10),
    tier_silver_min_rating: getNumberSetting(db, 'tier_silver_min_rating', 4.3),
    tier_gold_min_visits: getNumberSetting(db, 'tier_gold_min_visits', 30),
    tier_gold_min_rating: getNumberSetting(db, 'tier_gold_min_rating', 4.6),
    tier_platinum_min_visits: getNumberSetting(db, 'tier_platinum_min_visits', 60),
    tier_platinum_min_rating: getNumberSetting(db, 'tier_platinum_min_rating', 4.8),
  };
}

function commissionRate(db, tier) {
  return getNumberSetting(db, `commission_${tier}`, 15);
}

/** Recompute a technician's tier from completed visits and rating; returns the new tier. */
function refreshTier(db, userId) {
  const profile = technicianProfile(db, userId);
  if (!profile) return null;
  const next = tierFor(profile, tierSettings(db));
  if (next !== profile.tier) {
    db.prepare('UPDATE technician_profiles SET tier = ?, updated_at = ? WHERE user_id = ?').run(next, nowIso(), userId);
    log(db, {
      actorId: null,
      actorRole: 'system',
      action: 'technician.tier_changed',
      entity: 'technician',
      entityId: userId,
      details: { from: profile.tier, to: next },
    });
  }
  return next;
}

function createOffer(db, { visitId, technicianId, price, etaMinutes = null, scheduledAt = null, message = null, ip }) {
  etaMinutes = etaMinutes === undefined ? null : etaMinutes;
  scheduledAt = scheduledAt === undefined ? null : scheduledAt;
  message = message === undefined ? null : message;
  const visit = getVisit(db, visitId);
  assert(visit.status === 'requested', 409, 'visit.not_open_for_offers', { status: visit.status });
  assert(visit.company_id !== technicianId, 400, 'offer.own_visit');
  const profile = technicianProfile(db, technicianId);
  assert(profile, 403, 'offer.technician_only');
  assert(profile.verification === 'approved', 403, 'offer.not_verified');
  assert(profile.available === 1, 409, 'offer.not_available');

  const existing = db
    .prepare('SELECT * FROM offers WHERE visit_id = ? AND technician_id = ?')
    .get(visitId, technicianId);
  if (existing) {
    assert(existing.status !== 'pending', 409, 'offer.already_sent');
    assert(['rejected', 'withdrawn'].includes(existing.status), 409, 'offer.already_sent');
    db.prepare(
      `UPDATE offers SET price = ?, eta_minutes = ?, scheduled_at = ?, message = ?, status = 'pending', updated_at = ?
       WHERE id = ?`
    ).run(price, etaMinutes, scheduledAt, message, nowIso(), existing.id);
    log(db, { actorId: technicianId, actorRole: 'technician', action: 'offer.resubmitted', entity: 'offer', entityId: existing.id, ip, details: { visitId, price } });
    notify(db, visit.company_id, 'offer.received', { visitTitle: visit.title, price: money(price) }, visitId);
    return existing.id;
  }

  const id = newId('off');
  db.prepare(
    `INSERT INTO offers(id, visit_id, technician_id, price, eta_minutes, scheduled_at, message, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  ).run(id, visitId, technicianId, price, etaMinutes, scheduledAt, message, nowIso(), nowIso());
  log(db, { actorId: technicianId, actorRole: 'technician', action: 'offer.created', entity: 'offer', entityId: id, ip, details: { visitId, price } });
  notify(db, visit.company_id, 'offer.received', { visitTitle: visit.title, price: money(price) }, visitId);
  return id;
}

function acceptOffer(db, { companyId, offerId, ip }) {
  return tx(db, () => {
    const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(offerId);
    if (!offer) throw new AppError(404, 'offer.not_found');
    const visit = getVisit(db, offer.visit_id);
    assert(visit.company_id === companyId, 403, 'visit.forbidden');
    assert(visit.status === 'requested', 409, 'visit.not_open_for_offers', { status: visit.status });
    assert(offer.status === 'pending', 409, 'offer.not_pending');

    const profile = technicianProfile(db, offer.technician_id);
    assert(profile && profile.verification === 'approved', 409, 'offer.technician_unavailable');
    const rate = commissionRate(db, profile.tier);
    const scheduledAt = offer.scheduled_at || visit.preferred_from || null;

    // Money enters escrow here. The company's balance must cover the full price.
    changeBalance(db, companyId, -offer.price, {
      type: 'escrow_hold',
      visitId: visit.id,
      note: `Escrow hold for visit ${visit.title}`,
      ref: offerId,
    });
    platformEntry(db, {
      type: 'escrow_in',
      amount: offer.price,
      visitId: visit.id,
      note: 'Escrow received from company',
      ref: offerId,
    });

    db.prepare(
      `UPDATE visits SET technician_id = ?, status = 'scheduled', payment_status = 'held', price = ?,
        commission_rate = ?, offer_id = ?, scheduled_at = ?, updated_at = ? WHERE id = ?`
    ).run(offer.technician_id, offer.price, rate, offerId, scheduledAt, nowIso(), visit.id);
    db.prepare("UPDATE offers SET status = 'accepted', updated_at = ? WHERE id = ?").run(nowIso(), offerId);
    db.prepare("UPDATE offers SET status = 'rejected', updated_at = ? WHERE visit_id = ? AND id <> ? AND status = 'pending'").run(
      nowIso(),
      visit.id,
      offerId
    );
    notify(db, offer.technician_id, 'offer.accepted', { visitTitle: visit.title, price: money(offer.price) }, visit.id);
    log(db, {
      actorId: companyId,
      actorRole: 'company',
      action: 'offer.accepted',
      entity: 'visit',
      entityId: visit.id,
      ip,
      details: { offerId, price: offer.price, commissionRate: rate, technicianId: offer.technician_id },
    });
    return getVisit(db, visit.id);
  });
}

function startVisit(db, { technicianId, visitId, ip }) {
  return tx(db, () => {
    const visit = getVisit(db, visitId);
    assert(visit.technician_id === technicianId, 403, 'visit.forbidden');
    assert(visit.status === 'scheduled', 409, 'visit.bad_status', { status: visit.status });
    db.prepare("UPDATE visits SET status = 'in_progress', started_at = ?, updated_at = ? WHERE id = ?").run(
      nowIso(),
      nowIso(),
      visitId
    );
    notify(db, visit.company_id, 'visit.started', { visitTitle: visit.title }, visitId);
    log(db, { actorId: technicianId, actorRole: 'technician', action: 'visit.started', entity: 'visit', entityId: visitId, ip, details: {} });
    return getVisit(db, visitId);
  });
}

/** Shared by technician completion and auto-release. Must run inside a transaction. */
function releaseFunds(db, visit, { confirmedBy, ip, reason }) {
  const price = visit.price || 0;
  const rate = visit.commission_rate == null ? commissionRate(db, 'bronze') : visit.commission_rate;
  const commission = Math.round((price * rate) / 100);
  const payout = price - commission;

  changeBalance(db, visit.technician_id, payout, {
    type: 'payout',
    visitId: visit.id,
    note: `Payout for visit ${visit.title}`,
    ref: visit.offer_id,
  });
  platformEntry(db, {
    type: 'escrow_out',
    amount: -price,
    visitId: visit.id,
    note: 'Escrow released to technician',
    ref: visit.id,
  });
  platformEntry(db, {
    type: 'platform_commission',
    amount: commission,
    visitId: visit.id,
    note: `Commission ${rate}% (${visit.technician_name || visit.technician_id})`,
    ref: visit.id,
  });

  const ts = nowIso();
  db.prepare(
    `UPDATE visits SET status = 'completed', payment_status = 'released', commission_amount = ?,
      payout_amount = ?, completed_at = ?, updated_at = ? WHERE id = ?`
  ).run(commission, payout, ts, ts, visit.id);
  db.prepare('UPDATE technician_profiles SET completed_visits = completed_visits + 1, updated_at = ? WHERE user_id = ?').run(
    ts,
    visit.technician_id
  );
  refreshTier(db, visit.technician_id);
  issueInvoice(db, visit, { price, commission, rate });

  notify(db, visit.company_id, 'visit.completed', { visitTitle: visit.title, payout: money(payout) }, visit.id);
  notify(db, visit.technician_id, 'visit.paid', { visitTitle: visit.title, payout: money(payout), commission: money(commission) }, visit.id);
  log(db, {
    actorId: confirmedBy || null,
    actorRole: confirmedBy ? 'company' : 'system',
    action: 'visit.completed',
    entity: 'visit',
    entityId: visit.id,
    ip,
    details: { price, commission, payout, rate, reason: reason || 'company_confirmed' },
  });
}

function issueInvoice(db, visit, { price, commission, rate }) {
  const exists = db.prepare('SELECT id FROM invoices WHERE visit_id = ?').get(visit.id);
  if (exists) return exists.id;
  const count = db.prepare('SELECT COUNT(*) AS n FROM invoices').get().n + 1;
  const d = new Date();
  const period = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const number = `ZY-${period}-${String(count).padStart(6, '0')}`;
  const id = newId('inv');
  db.prepare(
    `INSERT INTO invoices(id, visit_id, number, company_id, technician_id, subtotal, commission, total, currency, issued_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, visit.id, number, visit.company_id, visit.technician_id, price, commission, price, getSetting(db, 'currency', 'EGP'), nowIso());
  log(db, { actorId: null, actorRole: 'system', action: 'invoice.issued', entity: 'invoice', entityId: id, details: { number, visitId: visit.id, rate } });
  return id;
}

function submitCompletion(db, { technicianId, visitId, note = null, ip }) {
  return tx(db, () => {
    const visit = getVisit(db, visitId);
    assert(visit.technician_id === technicianId, 403, 'visit.forbidden');
    assert(visit.status === 'in_progress', 409, 'visit.bad_status', { status: visit.status });
    db.prepare("UPDATE visits SET status = 'awaiting_confirmation', finished_at = ?, updated_at = ? WHERE id = ?").run(
      nowIso(),
      nowIso(),
      visitId
    );
    if (note) {
      db.prepare('INSERT INTO messages(id, visit_id, sender_id, body, masked, created_at) VALUES (?, ?, ?, ?, 0, ?)').run(
        newId('msg'),
        visitId,
        technicianId,
        maskContacts(String(note).slice(0, 2000)),
        nowIso()
      );
    }
    const hours = getNumberSetting(db, 'auto_release_hours', 48);
    notify(db, visit.company_id, 'visit.awaiting_confirmation', { visitTitle: visit.title, hours }, visitId);
    log(db, { actorId: technicianId, actorRole: 'technician', action: 'visit.finished', entity: 'visit', entityId: visitId, ip, details: {} });
    return getVisit(db, visitId);
  });
}

function confirmCompletion(db, { companyId, visitId, ip }) {
  return tx(db, () => {
    const visit = getVisit(db, visitId);
    assert(visit.company_id === companyId, 403, 'visit.forbidden');
    assert(visit.status === 'awaiting_confirmation', 409, 'visit.bad_status', { status: visit.status });
    releaseFunds(db, visit, { confirmedBy: companyId, ip, reason: 'company_confirmed' });
    return getVisit(db, visitId);
  });
}

/** Release visits the company never confirmed, once the auto-release window passes. */
function autoRelease(db) {
  const hours = getNumberSetting(db, 'auto_release_hours', 48);
  const cutoff = new Date(Date.now() - hours * 3600e3).toISOString();
  const due = db
    .prepare("SELECT id FROM visits WHERE status = 'awaiting_confirmation' AND finished_at <= ?")
    .all(cutoff);
  let released = 0;
  for (const row of due) {
    try {
      tx(db, () => {
        const visit = getVisit(db, row.id);
        if (visit.status !== 'awaiting_confirmation') return;
        releaseFunds(db, visit, { confirmedBy: null, ip: null, reason: 'auto_release' });
      });
      released += 1;
    } catch (err) {
      log(db, { actorId: null, actorRole: 'system', action: 'visit.auto_release_failed', entity: 'visit', entityId: row.id, details: { error: err.message } });
    }
  }
  return released;
}

function expireRequests(db) {
  const days = getNumberSetting(db, 'request_expiry_days', 7);
  const cutoff = new Date(Date.now() - days * 864e5).toISOString();
  const rows = db.prepare("SELECT id FROM visits WHERE status = 'requested' AND created_at <= ?").all(cutoff);
  for (const row of rows) {
    db.prepare("UPDATE visits SET status = 'expired', updated_at = ? WHERE id = ?").run(nowIso(), row.id);
    log(db, { actorId: null, actorRole: 'system', action: 'visit.expired', entity: 'visit', entityId: row.id, details: {} });
  }
  return rows.length;
}

function cancelVisit(db, { userId, role, visitId, reason = null, ip }) {
  return tx(db, () => {
    const visit = getVisit(db, visitId);
    const isCompany = visit.company_id === userId;
    const isTechnician = visit.technician_id === userId;
    assert(role === 'admin' || isCompany || isTechnician, 403, 'visit.forbidden');
    assert(['requested', 'scheduled'].includes(visit.status), 409, 'visit.cannot_cancel', { status: visit.status });

    const by = role === 'admin' ? 'admin' : isCompany ? 'company' : 'technician';
    const ts = nowIso();

    if (visit.status === 'scheduled' && visit.payment_status === 'held') {
      changeBalance(db, visit.company_id, visit.price, {
        type: 'escrow_refund',
        visitId: visit.id,
        note: `Refund for cancelled visit ${visit.title}`,
        ref: visit.id,
      });
      platformEntry(db, {
        type: 'escrow_out',
        amount: -visit.price,
        visitId: visit.id,
        note: `Escrow refunded (${by} cancelled)`,
        ref: visit.id,
      });
    }

    if (by === 'technician') {
      // The request goes back to the pool so another technician can take it.
      db.prepare('UPDATE technician_profiles SET cancelled_visits = cancelled_visits + 1, updated_at = ? WHERE user_id = ?').run(ts, userId);
      db.prepare("UPDATE offers SET status = 'withdrawn', updated_at = ? WHERE id = ?").run(ts, visit.offer_id);
      db.prepare(
        `UPDATE visits SET status = 'requested', technician_id = NULL, offer_id = NULL, price = NULL,
          commission_rate = NULL, payment_status = 'none', scheduled_at = NULL, updated_at = ? WHERE id = ?`
      ).run(ts, visit.id);
      notify(db, visit.company_id, 'visit.technician_cancelled', { visitTitle: visit.title, reason: reason || '' }, visit.id);
    } else {
      db.prepare(
        `UPDATE visits SET status = 'cancelled', payment_status = CASE WHEN payment_status = 'held' THEN 'refunded' ELSE payment_status END,
          cancelled_at = ?, cancel_reason = ?, cancelled_by = ?, updated_at = ? WHERE id = ?`
      ).run(ts, reason || null, by, ts, visit.id);
      if (visit.technician_id) {
        notify(db, visit.technician_id, 'visit.cancelled', { visitTitle: visit.title, reason: reason || '' }, visit.id);
      }
      notify(db, visit.company_id, 'visit.cancelled', { visitTitle: visit.title, reason: reason || '' }, visit.id);
    }

    log(db, {
      actorId: userId,
      actorRole: by,
      action: 'visit.cancelled',
      entity: 'visit',
      entityId: visit.id,
      ip,
      details: { by, reason: reason || '', previousStatus: visit.status },
    });
    return getVisit(db, visit.id);
  });
}

function openDispute(db, { userId, visitId, reason, ip }) {
  return tx(db, () => {
    const visit = getVisit(db, visitId);
    assert(visit.company_id === userId || visit.technician_id === userId, 403, 'visit.forbidden');
    assert(['scheduled', 'in_progress', 'awaiting_confirmation'].includes(visit.status), 409, 'visit.cannot_dispute', { status: visit.status });
    const open = db.prepare("SELECT id FROM disputes WHERE visit_id = ? AND status = 'open'").get(visitId);
    assert(!open, 409, 'dispute.already_open');
    const id = newId('dsp');
    db.prepare(
      `INSERT INTO disputes(id, visit_id, opened_by, reason, status, created_at) VALUES (?, ?, ?, ?, 'open', ?)`
    ).run(id, visitId, userId, reason, nowIso());
    db.prepare("UPDATE visits SET status = 'disputed', updated_at = ? WHERE id = ?").run(nowIso(), visitId);
    const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all();
    for (const a of admins) notify(db, a.id, 'dispute.opened', { visitTitle: visit.title }, visitId);
    const other = visit.company_id === userId ? visit.technician_id : visit.company_id;
    if (other) notify(db, other, 'dispute.opened', { visitTitle: visit.title }, visitId);
    log(db, { actorId: userId, actorRole: visit.company_id === userId ? 'company' : 'technician', action: 'dispute.opened', entity: 'dispute', entityId: id, ip, details: { visitId, reason } });
    return id;
  });
}

function resolveDispute(db, { adminId, disputeId, resolution, refundAmount, note, ip }) {
  return tx(db, () => {
    const dispute = db.prepare('SELECT * FROM disputes WHERE id = ?').get(disputeId);
    if (!dispute) throw new AppError(404, 'dispute.not_found');
    assert(dispute.status === 'open', 409, 'dispute.already_resolved');
    const visit = getVisit(db, dispute.visit_id);
    assert(['disputed', 'scheduled', 'in_progress', 'awaiting_confirmation'].includes(visit.status), 409, 'visit.bad_status', { status: visit.status });
    const price = visit.price || 0;
    const ts = nowIso();
    let refund = 0;

    if (resolution === 'release') {
      if (visit.payment_status === 'held') {
        releaseFunds(db, visit, { confirmedBy: adminId, ip, reason: 'dispute_release' });
      }
    } else if (resolution === 'refund') {
      refund = price;
    } else if (resolution === 'split') {
      refund = Math.max(0, Math.min(price, Number(refundAmount) || 0));
    } else {
      throw new AppError(400, 'dispute.bad_resolution');
    }

    if (resolution !== 'release') {
      const payout = price - refund;
      const commission = 0;
      if (visit.payment_status === 'held') {
        if (refund > 0) {
          changeBalance(db, visit.company_id, refund, {
            type: 'dispute_refund',
            visitId: visit.id,
            note: `Dispute refund for ${visit.title}`,
            ref: disputeId,
          });
        }
        if (payout > 0 && visit.technician_id) {
          changeBalance(db, visit.technician_id, payout, {
            type: 'payout',
            visitId: visit.id,
            note: `Dispute payout for ${visit.title}`,
            ref: disputeId,
          });
          db.prepare('UPDATE technician_profiles SET completed_visits = completed_visits + 1, updated_at = ? WHERE user_id = ?').run(
            ts,
            visit.technician_id
          );
          refreshTier(db, visit.technician_id);
        }
        platformEntry(db, {
          type: 'escrow_out',
          amount: -price,
          visitId: visit.id,
          note: `Dispute resolved: refund ${refund}, payout ${payout}`,
          ref: disputeId,
        });
        const status = resolution === 'refund' ? 'refunded' : 'released';
        db.prepare(
          `UPDATE visits SET status = 'completed', payment_status = ?, commission_amount = ?, payout_amount = ?,
            completed_at = ?, updated_at = ? WHERE id = ?`
        ).run(status, commission, payout, ts, ts, visit.id);
      } else {
        db.prepare("UPDATE visits SET status = 'completed', updated_at = ? WHERE id = ?").run(ts, visit.id);
      }
    }

    db.prepare(
      `UPDATE disputes SET status = 'resolved', resolution = ?, refund_amount = ?, resolved_at = ?, resolved_by = ? WHERE id = ?`
    ).run(resolution, refund, ts, adminId, disputeId);
    notify(db, visit.company_id, 'dispute.resolved', { visitTitle: visit.title, resolution, refund: money(refund) }, visit.id);
    if (visit.technician_id) notify(db, visit.technician_id, 'dispute.resolved', { visitTitle: visit.title, resolution }, visit.id);
    log(db, {
      actorId: adminId,
      actorRole: 'admin',
      action: 'dispute.resolved',
      entity: 'dispute',
      entityId: disputeId,
      ip,
      details: { resolution, refund, note: note || '', visitId: visit.id },
    });
    return getVisit(db, visit.id);
  });
}

function rateVisit(db, { userId, visitId, score, comment, ip }) {
  return tx(db, () => {
    const visit = getVisit(db, visitId);
    assert(visit.status === 'completed', 409, 'visit.not_completed');
    const isCompany = visit.company_id === userId;
    const isTechnician = visit.technician_id === userId;
    assert(isCompany || isTechnician, 403, 'visit.forbidden');
    const toUser = isCompany ? visit.technician_id : visit.company_id;
    const existing = db.prepare('SELECT id FROM ratings WHERE visit_id = ? AND from_user = ?').get(visitId, userId);
    assert(!existing, 409, 'rating.already_sent');

    db.prepare(
      'INSERT INTO ratings(id, visit_id, from_user, to_user, score, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(newId('rat'), visitId, userId, toUser, score, comment || null, nowIso());

    if (isCompany) {
      db.prepare('UPDATE technician_profiles SET rating_sum = rating_sum + ?, rating_count = rating_count + 1, updated_at = ? WHERE user_id = ?').run(
        score,
        nowIso(),
        toUser
      );
      refreshTier(db, toUser);
    }
    notify(db, toUser, 'rating.received', { visitTitle: visit.title, score }, visitId);
    log(db, {
      actorId: userId,
      actorRole: isCompany ? 'company' : 'technician',
      action: 'rating.created',
      entity: 'visit',
      entityId: visitId,
      ip,
      details: { score, toUser },
    });
    return { ok: true };
  });
}

module.exports = {
  OPEN_STATUSES,
  ACTIVE_STATUSES,
  getVisit,
  assertCanSee,
  notify,
  technicianProfile,
  ratingAverage,
  tierFor,
  tierSettings,
  commissionRate,
  refreshTier,
  createOffer,
  acceptOffer,
  startVisit,
  submitCompletion,
  confirmCompletion,
  autoRelease,
  expireRequests,
  cancelVisit,
  openDispute,
  resolveDispute,
  rateVisit,
  issueInvoice,
};
