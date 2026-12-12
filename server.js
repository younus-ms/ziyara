'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const { openDatabase, getSetting } = require('./src/db');
const { createAdminIfMissing } = require('./src/db');
const { sessionFromToken, purgeExpiredSessions } = require('./src/auth');
const { Router, parseCookies, readJson, sendJson, sendText } = require('./src/http');
const { AppError, RateLimiter } = require('./src/util');
const { autoRelease, expireRequests } = require('./src/domain');
const { log } = require('./src/logs');
const llm = require('./src/llm');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'ziyara.db');
const PUBLIC_DIR = path.join(__dirname, 'public');
const COOKIE_NAME = 'zy_sid';
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';
const SESSION_COOKIE_MAX_AGE = 14 * 24 * 3600;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const db = openDatabase(DB_FILE);

const adminEmail = process.env.ADMIN_EMAIL || 'admin@ziyara.local';
const adminPassword = process.env.ADMIN_PASSWORD || 'Admin@12345';
const createdAdmin = createAdminIfMissing(db, { email: adminEmail, password: adminPassword, name: 'Platform Admin' });
if (createdAdmin) {
  console.log(`[Ziyara] Created the first admin account: ${adminEmail}`);
  if (!process.env.ADMIN_PASSWORD) {
    console.log('[Ziyara] Default admin password is Admin@12345 - change it from the admin panel or set ADMIN_PASSWORD.');
  }
}

const router = new Router();
require('./src/routes/auth')(router);
require('./src/routes/visits')(router);
require('./src/routes/money')(router);
require('./src/routes/admin')(router);

const limiters = {
  global: new RateLimiter(600, 60_000),
  auth: new RateLimiter(20, 10 * 60_000),
  money: new RateLimiter(30, 10 * 60_000),
  ai: new RateLimiter(20, 10 * 60_000),
};

function clientIp(req) {
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function securityHeaders(res) {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('permissions-policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('cross-origin-opener-policy', 'same-origin');
  res.setHeader(
    'content-security-policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
  );
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  if (rel.endsWith('/')) rel += 'index.html';
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendText(res, 403, 'Forbidden');
    return true;
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    if (!path.extname(rel)) {
      // Single page app: unknown client route falls back to the shell.
      const shell = path.join(PUBLIC_DIR, 'index.html');
      const body = fs.readFileSync(shell);
      res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-cache' });
      res.end(body);
      return true;
    }
    return false;
  }
  const ext = path.extname(filePath).toLowerCase();
  const body = fs.readFileSync(filePath);
  const cache = ext === '.html' ? 'no-cache' : 'public, max-age=300';
  res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'content-length': body.length, 'cache-control': cache });
  res.end(body);
  return true;
}

async function handleApi(req, res, url) {
  const ip = clientIp(req);
  const matched = router.match(req.method, url.pathname);
  if (!matched) throw new AppError(404, 'http.not_found');

  const { route, params } = matched;
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[COOKIE_NAME] || '';
  const session = sessionFromToken(db, token);
  const roles = route.options.roles;
  const isPublic = route.options.public === true;

  if (!isPublic && !session) throw new AppError(401, 'auth.required');
  if (roles && (!session || !roles.includes(session.user.role))) throw new AppError(403, 'auth.forbidden');

  const method = req.method;
  const mutating = method !== 'GET' && method !== 'HEAD';
  if (mutating && session && !isPublic) {
    const header = String(req.headers['x-csrf-token'] || '');
    if (!header || header !== session.csrf) throw new AppError(403, 'auth.csrf_failed');
  }

  const limiterKey = `${ip}:${route.segments.join('/')}`;
  if (!limiters.global.check(ip)) throw new AppError(429, 'http.rate_limited');
  const bucket = route.options.rate && limiters[route.options.rate];
  if (bucket && !bucket.check(limiterKey)) throw new AppError(429, 'http.rate_limited');

  let body = {};
  if (mutating) {
    const type = String(req.headers['content-type'] || '');
    if (!type.includes('application/json') && Number(req.headers['content-length'] || 0) > 0) {
      throw new AppError(415, 'http.unsupported_media_type');
    }
    body = await readJson(req);
  }

  const query = Object.fromEntries(url.searchParams.entries());
  const ctx = {
    db,
    req,
    res,
    params,
    query,
    body,
    user: session ? session.user : null,
    csrf: session ? session.csrf : null,
    token,
    ip,
    ua: String(req.headers['user-agent'] || ''),
    setSession({ token: newToken, csrf }) {
      void csrf;
      const parts = [
        `${COOKIE_NAME}=${encodeURIComponent(newToken)}`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${SESSION_COOKIE_MAX_AGE}`,
      ];
      if (COOKIE_SECURE) parts.push('Secure');
      res.setHeader('set-cookie', parts.join('; '));
    },
    clearSession() {
      res.setHeader('set-cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    },
  };

  const result = await route.handler(ctx);
  if (result === null || result === undefined) return; // handler wrote the response itself
  const payload = { ok: true, ...result };
  const status = typeof payload.status === 'number' ? payload.status : 200;
  if (typeof payload.status === 'number') delete payload.status;
  sendJson(res, status, payload);
}

const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch (_) {
    sendText(res, 400, 'Bad request');
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    try {
      await handleApi(req, res, url);
    } catch (err) {
      if (err instanceof AppError) {
        sendJson(res, err.status, { ok: false, error: err.code, params: err.params });
        return;
      }
      console.error('[Ziyara] unhandled API error:', err);
      try {
        log(db, { actorId: null, actorRole: 'system', action: 'system.error', entity: 'api', entityId: url.pathname, details: { message: err.message } });
      } catch (_) {
        /* ignore */
      }
      sendJson(res, 500, { ok: false, error: 'http.internal_error' });
    }
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method not allowed');
    return;
  }
  try {
    const served = serveStatic(req, res, url.pathname);
    if (!served) sendText(res, 404, 'Not found');
  } catch (err) {
    console.error('[Ziyara] static error:', err);
    sendText(res, 500, 'Internal error');
  }
});

// Background sweeps: release escrow the company never confirmed, expire stale requests.
setInterval(() => {
  try {
    const released = autoRelease(db);
    const expired = expireRequests(db);
    if (released || expired) console.log(`[Ziyara] sweep: released ${released}, expired ${expired}`);
  } catch (err) {
    console.error('[Ziyara] sweep failed:', err.message);
  }
}, 60_000).unref();

setInterval(() => {
  try {
    purgeExpiredSessions(db);
  } catch (err) {
    console.error('[Ziyara] session purge failed:', err.message);
  }
}, 3600_000).unref();

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  Ziyara - in-app technical visit marketplace');
  console.log(`  Listening on http://localhost:${PORT}  (bind ${HOST})`);
  console.log(`  Database: ${DB_FILE}`);
  console.log(`  Currency: ${getSetting(db, 'currency', 'EGP')} | default language: ${getSetting(db, 'default_language', 'ar')}`);
  console.log(`  AI assist: ${llm.isEnabled() ? 'enabled (' + llm.config().model + ')' : 'disabled (set LLM_BASE_URL and LLM_MODEL to turn it on)'}`);
  console.log('');
});

function shutdown() {
  console.log('\n[Ziyara] shutting down...');
  server.close(() => {
    try {
      db.close();
    } catch (_) {
      /* ignore */
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = { server, db };
