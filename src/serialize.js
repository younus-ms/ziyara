'use strict';

const { maskContacts, money } = require('./util');

const SPECIALTIES = ['network', 'servers', 'pos_atm', 'security', 'hardware', 'software', 'cctv', 'printers', 'database', 'other'];

const URGENCIES = ['normal', 'urgent'];

/** Public shape of a user row. Never includes password_hash, phone or email of the other side. */
function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    city: row.city || null,
    lang: row.lang,
    status: row.status,
  };
}

function companyBrief(row) {
  if (!row) return null;
  return {
    id: row.company_id || row.id,
    name: row.company_org || row.company_name || row.name,
    city: row.city || null,
    verified: Boolean(row.company_verified),
  };
}

function technicianBrief(row) {
  if (!row) return null;
  return {
    id: row.technician_id || row.id,
    name: row.technician_name || row.name,
    specialty: row.technician_specialty || row.specialty || null,
    tier: row.technician_tier || row.tier || null,
    rating: Number(row.technician_rating || row.rating || 0),
    completed_visits: Number(row.technician_completed || row.completed_visits || 0),
  };
}

/**
 * Visit for the client. Contact details are never included: both sides talk through the
 * in-app thread only. The exact address is hidden from technicians until the offer is accepted.
 */
function visitView(row, viewer) {
  const isCompanySide = viewer && row.company_id === viewer.id;
  const isTechnicianSide = viewer && row.technician_id === viewer.id;
  const isAdmin = viewer && viewer.role === 'admin';
  const addressVisible = isCompanySide || isAdmin || (isTechnicianSide && row.status !== 'requested');
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    specialty: row.specialty,
    city: row.city,
    address: addressVisible ? row.address : null,
    urgency: row.urgency,
    budget_max: row.budget_max,
    preferred_from: row.preferred_from,
    preferred_to: row.preferred_to,
    scheduled_at: row.scheduled_at,
    status: row.status,
    payment_status: row.payment_status,
    price: row.price,
    commission_rate: row.commission_rate,
    commission_amount: row.commission_amount,
    payout_amount: row.payout_amount,
    started_at: row.started_at,
    finished_at: row.finished_at,
    completed_at: row.completed_at,
    cancelled_at: row.cancelled_at,
    cancel_reason: row.cancel_reason,
    cancelled_by: row.cancelled_by || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    company: {
      id: row.company_id,
      name: row.company_org || row.company_name || '—',
      verified: Boolean(row.company_verified),
    },
    technician: row.technician_id
      ? {
          id: row.technician_id,
          name: row.technician_name || '—',
          tier: row.technician_tier || null,
          rating: row.technician_rating || 0,
          completed_visits: row.technician_completed || 0,
        }
      : null,
    offers_count: row.offers_count == null ? undefined : Number(row.offers_count),
    my_offer: row.my_offer_status
      ? { status: row.my_offer_status, price: row.my_offer_price == null ? null : Number(row.my_offer_price) }
      : null,
    invoice_number: row.invoice_number || null,
    unread_messages: row.unread_messages == null ? undefined : Number(row.unread_messages),
  };
}

function offerView(row, viewer) {
  const showTech = !viewer || viewer.role !== 'technician' || viewer.id === row.technician_id;
  return {
    id: row.id,
    visit_id: row.visit_id,
    price: row.price,
    eta_minutes: row.eta_minutes,
    scheduled_at: row.scheduled_at,
    message: row.message,
    status: row.status,
    created_at: row.created_at,
    technician: showTech
      ? {
          id: row.technician_id,
          name: row.technician_name || '—',
          specialty: row.technician_specialty || null,
          tier: row.technician_tier || null,
          rating: row.technician_rating || 0,
          rating_count: row.technician_rating_count || 0,
          completed_visits: row.technician_completed || 0,
          city: row.technician_city || null,
          verification: row.technician_verification || null,
        }
      : null,
  };
}

function technicianView(row) {
  return {
    id: row.user_id,
    name: row.name,
    city: row.city,
    specialty: row.specialty,
    skills: safeJson(row.skills, []),
    bio: row.bio,
    hourly_rate: row.hourly_rate,
    tier: row.tier,
    verification: row.verification,
    available: Boolean(row.available),
    rating: row.rating_count ? Number((row.rating_sum / row.rating_count).toFixed(2)) : 0,
    rating_count: row.rating_count,
    completed_visits: row.completed_visits,
    cancelled_visits: row.cancelled_visits,
    favorite: Boolean(row.favorite),
    status: row.status,
    created_at: row.created_at,
  };
}

function messageView(row, viewer, visit) {
  const isAdmin = viewer && viewer.role === 'admin';
  const hideSender = !isAdmin && row.sender_id !== (viewer && viewer.id);
  return {
    id: row.id,
    body: row.masked ? row.body : maskContacts(row.body),
    masked: Boolean(row.masked),
    mine: Boolean(viewer && row.sender_id === viewer.id),
    sender: hideSender ? null : { id: row.sender_id, role: row.sender_role || null },
    created_at: row.created_at,
  };
}

function invoiceView(row) {
  if (!row) return null;
  return {
    id: row.id,
    number: row.number,
    visit_id: row.visit_id,
    subtotal: row.subtotal,
    commission: row.commission,
    total: row.total,
    currency: row.currency,
    issued_at: row.issued_at,
    visit_title: row.visit_title || null,
    company_name: row.company_name || null,
    technician_name: row.technician_name || null,
    commission_rate: row.commission_rate || null,
    formatted_total: money(row.total, row.currency),
  };
}

function notificationView(row) {
  return {
    id: row.id,
    type: row.type,
    params: safeJson(row.params, {}),
    visit_id: row.visit_id,
    read_at: row.read_at,
    created_at: row.created_at,
  };
}

function safeJson(value, fallback) {
  if (value == null) return fallback;
  try {
    return JSON.parse(value);
  } catch (_) {
    return fallback;
  }
}

module.exports = {
  SPECIALTIES,
  URGENCIES,
  publicUser,
  companyBrief,
  technicianBrief,
  visitView,
  offerView,
  technicianView,
  messageView,
  invoiceView,
  notificationView,
  safeJson,
};
