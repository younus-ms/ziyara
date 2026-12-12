'use strict';

const { newId, nowIso } = require('./util');

/**
 * Append an audit record. Every state change in the platform goes through here so the
 * admin can export a complete, ordered trail of who did what.
 */
function log(db, { actorId, actorRole, action, entity, entityId, ip, details }) {
  db.prepare(
    `INSERT INTO audit_logs(id, ts, actor_id, actor_role, action, entity, entity_id, ip, details)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    newId('log'),
    nowIso(),
    actorId || null,
    actorRole || null,
    action,
    entity || null,
    entityId || null,
    ip || null,
    details === undefined ? null : JSON.stringify(details)
  );
}

function queryLogs(db, { limit = 200, offset = 0, actorId, action, entity, from, to } = {}) {
  const where = [];
  const params = [];
  if (actorId) {
    where.push('actor_id = ?');
    params.push(actorId);
  }
  if (action) {
    where.push('action LIKE ?');
    params.push(`${action}%`);
  }
  if (entity) {
    where.push('entity = ?');
    params.push(entity);
  }
  if (from) {
    where.push('ts >= ?');
    params.push(from);
  }
  if (to) {
    where.push('ts <= ?');
    params.push(to);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM audit_logs ${clause}`).get(...params).n;
  const rows = db
    .prepare(`SELECT * FROM audit_logs ${clause} ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...params, Math.min(Number(limit) || 200, 1000), Number(offset) || 0);
  return { total, rows: rows.map(decodeRow) };
}

function decodeRow(row) {
  let details = null;
  if (row.details) {
    try {
      details = JSON.parse(row.details);
    } catch (_) {
      details = row.details;
    }
  }
  return { ...row, details };
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const s = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportLogs(db, { format = 'jsonl', from, to, actorId } = {}) {
  const where = [];
  const params = [];
  if (from) {
    where.push('ts >= ?');
    params.push(from);
  }
  if (to) {
    where.push('ts <= ?');
    params.push(to);
  }
  if (actorId) {
    where.push('actor_id = ?');
    params.push(actorId);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM audit_logs ${clause} ORDER BY ts ASC`).all(...params);
  if (format === 'csv') {
    const header = ['id', 'ts', 'actor_id', 'actor_role', 'action', 'entity', 'entity_id', 'ip', 'details'];
    const lines = [header.join(',')];
    for (const r of rows) lines.push(header.map((h) => csvCell(h === 'details' ? decodeRow(r).details : r[h])).join(','));
    return { body: '\uFEFF' + lines.join('\r\n') + '\r\n', contentType: 'text/csv; charset=utf-8', ext: 'csv' };
  }
  const body = rows.map((r) => JSON.stringify(decodeRow(r))).join('\n') + (rows.length ? '\n' : '');
  return { body, contentType: 'application/x-ndjson; charset=utf-8', ext: 'jsonl' };
}

module.exports = { log, queryLogs, exportLogs, csvCell };
