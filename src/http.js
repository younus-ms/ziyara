'use strict';

const { AppError } = require('./util');

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (!name) continue;
    out[name] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function readJson(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new AppError(413, 'http.body_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new AppError(400, 'http.invalid_json'));
        }
        resolve(parsed);
      } catch (_) {
        reject(new AppError(400, 'http.invalid_json'));
      }
    });
    req.on('error', () => reject(new AppError(400, 'http.request_error')));
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, body, contentType, extraHeaders = {}) {
  res.writeHead(status, {
    'content-type': contentType || 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendFileDownload(res, body, contentType, filename) {
  res.writeHead(200, {
    'content-type': contentType,
    'content-length': Buffer.byteLength(body),
    'content-disposition': `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
    'cache-control': 'no-store',
  });
  res.end(body);
}

/** Minimal path router with `:param` segments. */
class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, options, handler) {
    const segments = pattern.split('/').filter(Boolean);
    this.routes.push({ method, segments, options: options || {}, handler });
    return this;
  }

  get(pattern, options, handler) {
    return this.add('GET', pattern, options, handler);
  }

  post(pattern, options, handler) {
    return this.add('POST', pattern, options, handler);
  }

  patch(pattern, options, handler) {
    return this.add('PATCH', pattern, options, handler);
  }

  del(pattern, options, handler) {
    return this.add('DELETE', pattern, options, handler);
  }

  match(method, pathname) {
    const parts = pathname.split('/').filter(Boolean);
    let pathMatched = false;
    for (const r of this.routes) {
      if (r.segments.length !== parts.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < r.segments.length; i++) {
        const seg = r.segments[i];
        if (seg.startsWith(':')) params[seg.slice(1)] = decodeURIComponent(parts[i]);
        else if (seg !== parts[i]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      pathMatched = true;
      if (r.method === method) return { route: r, params };
    }
    if (pathMatched) throw new AppError(405, 'http.method_not_allowed');
    return null;
  }
}

module.exports = { parseCookies, readJson, sendJson, sendText, sendFileDownload, Router };
