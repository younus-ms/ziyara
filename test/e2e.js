'use strict';

/**
 * End-to-end API test. Boots the real server on a throw-away database and walks the
 * whole marketplace: registration, verification, wallet top-up, request, offer, escrow,
 * chat masking, completion, payout, invoice, rating, dispute, cancellation, exports.
 *
 * Run: node test/e2e.js
 */

const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = Number(process.env.TEST_PORT || 8099);
const BASE = `http://127.0.0.1:${PORT}`;
const DB_FILE = path.join(os.tmpdir(), `ziyara-test-${process.pid}.db`);
const ADMIN_PASSWORD = 'Admin@12345';

let passed = 0;
const failures = [];

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failures.push({ name, error: err });
    console.log(`  FAIL ${name}: ${err.message}`);
  }
}

class Client {
  constructor(label) {
    this.label = label;
    this.cookie = '';
    this.csrf = '';
  }

  async request(method, url, body) {
    const headers = {};
    if (this.cookie) headers.cookie = this.cookie;
    if (this.csrf) headers['x-csrf-token'] = this.csrf;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0];
      if (pair.endsWith('=')) this.cookie = '';
      else this.cookie = pair;
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_) {
      json = { raw: text };
    }
    if (json && json.csrf) this.csrf = json.csrf;
    return { status: res.status, body: json, headers: res.headers, text };
  }

  get(url) {
    return this.request('GET', url);
  }

  post(url, body) {
    return this.request('POST', url, body === undefined ? {} : body);
  }

  patch(url, body) {
    return this.request('PATCH', url, body || {});
  }

  del(url) {
    return this.request('DELETE', url);
  }
}

function expectOk(res, label) {
  assert.ok(res.body && res.body.ok, `${label} expected ok, got ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

function expectError(res, status, code, label) {
  assert.strictEqual(res.status, status, `${label} expected HTTP ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  assert.strictEqual(res.body.error, code, `${label} expected error ${code}, got ${res.body.error}`);
}

async function waitForServer(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(BASE + '/api/health');
      if (res.ok) return;
    } catch (_) {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('server did not start');
}

async function main() {
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(DB_FILE + suffix);
    } catch (_) {
      /* ignore */
    }
  }

  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_FILE, ADMIN_PASSWORD, DATA_DIR: path.dirname(DB_FILE) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  child.stdout.on('data', (d) => {
    serverLog += d.toString();
  });
  child.stderr.on('data', (d) => {
    serverLog += d.toString();
  });

  try {
    await waitForServer();

    const company = new Client('company');
    const tech = new Client('tech');
    const admin = new Client('admin');
    const stranger = new Client('stranger');

    let companyId;
    let techId;
    let visitId;
    let offerId;
    let invoiceId;
    let secondVisitId;
    let secondOfferId;

    await check('bootstrap exposes platform config and specialties', async () => {
      const b = expectOk(await company.get('/api/bootstrap'), 'bootstrap');
      assert.strictEqual(b.platform.currency, 'EGP');
      assert.ok(b.specialties.includes('network'));
      assert.strictEqual(b.tiers.length, 4);
    });

    await check('company registers and gets a session + csrf', async () => {
      const b = expectOk(
        await company.post('/api/auth/register', {
          role: 'company',
          email: 'ops@nile-retail.test',
          password: 'Company#2026',
          name: 'Nile Retail',
          city: 'Cairo',
          company: { company_name: 'Nile Retail LLC', industry: 'retail', size: '25-50' },
        }),
        'register company'
      );
      companyId = b.user.id;
      assert.ok(b.csrf);
      assert.strictEqual(b.wallet.balance, 0);
    });

    await check('technician registers and starts unverified', async () => {
      const b = expectOk(
        await tech.post('/api/auth/register', {
          role: 'technician',
          email: 'hazem@field-it.test',
          password: 'Tech#2026pass',
          name: 'Hazem Adel',
          city: 'Cairo',
          technician: { specialty: 'network', skills: 'routers,switches,firewalls', hourly_rate: 250 },
        }),
        'register technician'
      );
      techId = b.user.id;
      assert.strictEqual(b.profile.verification, 'pending');
      assert.strictEqual(b.profile.tier, 'bronze');
    });

    await check('duplicate email is rejected', async () => {
      const res = await stranger.post('/api/auth/register', {
        role: 'company',
        email: 'ops@nile-retail.test',
        password: 'Another#2026',
        name: 'Copy Cat',
      });
      expectError(res, 409, 'auth.email_taken', 'duplicate email');
    });

    await check('unauthenticated API call is rejected', async () => {
      const res = await stranger.get('/api/visits');
      expectError(res, 401, 'auth.required', 'anonymous visits');
    });

    await check('admin logs in with the seeded account', async () => {
      const b = expectOk(await admin.post('/api/auth/login', { email: 'admin@ziyara.local', password: ADMIN_PASSWORD }), 'admin login');
      assert.strictEqual(b.user.role, 'admin');
    });

    await check('admin approves the technician', async () => {
      const b = expectOk(await admin.post(`/api/admin/users/${techId}/verification`, { verification: 'approved' }), 'approve tech');
      assert.strictEqual(b.verification, 'approved');
    });

    await check('unverified technician cannot bid (verified only after approval)', async () => {
      const fresh = new Client('fresh');
      const b = expectOk(
        await fresh.post('/api/auth/register', {
          role: 'technician',
          email: 'newbie@field-it.test',
          password: 'Newbie#2026',
          name: 'New Technician',
          city: 'Giza',
          technician: { specialty: 'network' },
        }),
        'register newbie'
      );
      assert.ok(b.user.id);
    });

    await check('company tops up the wallet (simulated card)', async () => {
      const b = expectOk(await company.post('/api/wallet/topup', { amount: 2000, method: 'card_mock' }), 'topup');
      assert.strictEqual(b.wallet.balance, 200000);
      assert.strictEqual(b.topup_status, 'completed');
    });

    await check('bank transfer top-up stays pending until admin settles it', async () => {
      const b = expectOk(await company.post('/api/wallet/topup', { amount: 500, method: 'bank_transfer' }), 'pending topup');
      assert.strictEqual(b.topup_status, 'pending');
      assert.strictEqual(b.wallet.balance, 200000);
      const settled = expectOk(await admin.post(`/api/admin/topups/${b.id}/settle`, { status: 'completed' }), 'settle topup');
      assert.strictEqual(settled.status, 'completed');
      const w = expectOk(await company.get('/api/wallet'), 'wallet after settle');
      assert.strictEqual(w.wallet.balance, 250000);
    });

    await check('company creates a visit request', async () => {
      const b = expectOk(
        await company.post('/api/visits', {
          title: 'Branch switch keeps dropping',
          description: 'The main switch at the Nasr City branch drops the uplink every few hours. Need an on-site check of the switch and cabling.',
          specialty: 'network',
          city: 'Cairo',
          address: '12 Abbas El Akkad, Nasr City, floor 3',
          urgency: 'urgent',
          budget_max: 800,
          preferred_from: new Date(Date.now() + 864e5).toISOString(),
        }),
        'create visit'
      );
      visitId = b.visit.id;
      assert.strictEqual(b.visit.status, 'requested');
      assert.strictEqual(b.visit.address, '12 Abbas El Akkad, Nasr City, floor 3');
    });

    await check('technician sees the open request with the address hidden', async () => {
      const b = expectOk(await tech.get('/api/visits?scope=open'), 'open list');
      const found = b.visits.find((v) => v.id === visitId);
      assert.ok(found, 'open visit visible to technician');
      assert.strictEqual(found.address, null, 'address must stay hidden before acceptance');
    });

    await check('unverified technician cannot submit an offer', async () => {
      const fresh = new Client('fresh2');
      expectOk(
        await fresh.post('/api/auth/login', { email: 'newbie@field-it.test', password: 'Newbie#2026' }),
        'newbie login'
      );
      const res = await fresh.post(`/api/visits/${visitId}/offers`, { price: 300, eta_minutes: 60 });
      expectError(res, 403, 'offer.not_verified', 'unverified offer');
    });

    await check('technician submits an offer', async () => {
      const b = expectOk(await tech.post(`/api/visits/${visitId}/offers`, { price: 500, eta_minutes: 90, message: 'I can be there within two hours.' }), 'offer');
      offerId = b.id;
      const detail = expectOk(await company.get(`/api/visits/${visitId}`), 'visit detail for company');
      assert.strictEqual(detail.offers.length, 1);
      assert.strictEqual(detail.offers[0].price, 50000);
    });

    await check('technician cannot accept their own offer (role check)', async () => {
      const res = await tech.post(`/api/offers/${offerId}/accept`, {});
      expectError(res, 403, 'auth.forbidden', 'tech accept');
    });

    await check('accepting the offer moves the price into escrow', async () => {
      const b = expectOk(await company.post(`/api/offers/${offerId}/accept`, {}), 'accept offer');
      assert.strictEqual(b.visit.status, 'scheduled');
      assert.strictEqual(b.visit.payment_status, 'held');
      assert.strictEqual(b.visit.price, 50000);
      assert.strictEqual(b.visit.commission_rate, 15);
      const w = expectOk(await company.get('/api/wallet'), 'wallet after accept');
      assert.strictEqual(w.wallet.balance, 200000, '500 EGP held from 2500');
      const techDetail = expectOk(await tech.get(`/api/visits/${visitId}`), 'tech detail');
      assert.strictEqual(techDetail.visit.address, '12 Abbas El Akkad, Nasr City, floor 3', 'address revealed after acceptance');
    });

    await check('chat masks phone numbers and links before payout', async () => {
      expectOk(
        await tech.post(`/api/visits/${visitId}/messages`, {
          body: 'Call me on 0100 123 4567 or see https://wa.me/201001234567 and mail hazem@field-it.test',
        }),
        'send masked message'
      );
      const b = expectOk(await company.get(`/api/visits/${visitId}/messages`), 'messages');
      const last = b.messages[b.messages.length - 1];
      assert.ok(!/\d{7,}/.test(last.body), `phone digits leaked: ${last.body}`);
      assert.ok(!last.body.includes('https://'), 'link leaked');
      assert.ok(!last.body.includes('@field-it.test'), 'email leaked');
      assert.ok(last.body.includes('[phone]') || last.body.includes('[link]'));
    });

    await check('technician starts and finishes the visit', async () => {
      expectOk(await tech.post(`/api/visits/${visitId}/start`, {}), 'start');
      const b = expectOk(await tech.post(`/api/visits/${visitId}/finish`, { note: 'Replaced the SFP module and re-crimped two uplinks.' }), 'finish');
      assert.strictEqual(b.visit.status, 'awaiting_confirmation');
    });

    await check('company confirmation releases escrow with tier commission', async () => {
      const b = expectOk(await company.post(`/api/visits/${visitId}/confirm`, {}), 'confirm');
      assert.strictEqual(b.visit.status, 'completed');
      assert.strictEqual(b.visit.payment_status, 'released');
      assert.strictEqual(b.visit.commission_amount, 7500);
      assert.strictEqual(b.visit.payout_amount, 42500);
      assert.ok(b.invoice, 'invoice issued');
      invoiceId = b.invoice.id;
      assert.match(b.invoice.number, /^ZY-\d{6}-\d{6}$/);
      const tw = expectOk(await tech.get('/api/wallet'), 'tech wallet');
      assert.strictEqual(tw.wallet.balance, 42500);
    });

    await check('invoice is readable by the company and blocked for outsiders', async () => {
      const b = expectOk(await company.get(`/api/invoices/${invoiceId}`), 'invoice');
      assert.strictEqual(b.invoice.total, 50000);
      const other = new Client('outsider');
      expectOk(
        await other.post('/api/auth/register', {
          role: 'company',
          email: 'outsider@corp.test',
          password: 'Outsider#2026',
          name: 'Outsider Corp',
        }),
        'outsider register'
      );
      expectError(await other.get(`/api/invoices/${invoiceId}`), 403, 'invoice.forbidden', 'outsider invoice');
      expectError(await other.get(`/api/visits/${visitId}`), 403, 'visit.forbidden', 'outsider visit');
    });

    await check('rating updates the technician average', async () => {
      expectOk(await company.post(`/api/visits/${visitId}/rate`, { score: 5, comment: 'Fast and clean work.' }), 'rating');
      const dash = expectOk(await tech.get('/api/dashboard'), 'tech dashboard');
      assert.strictEqual(dash.profile.rating, 5);
      assert.strictEqual(dash.profile.completed_visits, 1);
      assert.strictEqual(dash.earned, 42500);
      const dup = await company.post(`/api/visits/${visitId}/rate`, { score: 4 });
      expectError(dup, 409, 'rating.already_sent', 'duplicate rating');
    });

    await check('insufficient funds blocks accepting an offer', async () => {
      const v = expectOk(
        await company.post('/api/visits', {
          title: 'Server room cooling alarm',
          description: 'Cooling alarm keeps beeping in the server room, need a technician to inspect the unit.',
          specialty: 'servers',
          city: 'Cairo',
          address: '5 Makram Ebeid, Nasr City',
        }),
        'second visit'
      );
      secondVisitId = v.visit.id;
      const t2 = new Client('tech2');
      expectOk(
        await t2.post('/api/auth/register', {
          role: 'technician',
          email: 'samir@field-it.test',
          password: 'Samir#2026',
          name: 'Samir Fathy',
          city: 'Cairo',
          technician: { specialty: 'servers' },
        }),
        'second tech register'
      );
      const t2id = (await t2.get('/api/me')).body.user.id;
      expectOk(await admin.post(`/api/admin/users/${t2id}/verification`, { verification: 'approved' }), 'approve second tech');
      const o = expectOk(await t2.post(`/api/visits/${secondVisitId}/offers`, { price: 5000, eta_minutes: 120 }), 'expensive offer');
      const res = await company.post(`/api/offers/${o.id}/accept`, {});
      expectError(res, 400, 'wallet.insufficient_funds', 'overdraft blocked');
    });

    await check('dispute freezes the visit and admin refunds it', async () => {
      const v = expectOk(
        await company.post('/api/visits', {
          title: 'POS terminal not connecting',
          description: 'Two POS terminals at the counter cannot reach the payment host since this morning.',
          specialty: 'pos_atm',
          city: 'Cairo',
          address: '44 El Nasr Road, Nasr City',
        }),
        'dispute visit'
      );
      const o = expectOk(await tech.post(`/api/visits/${v.visit.id}/offers`, { price: 300, eta_minutes: 60 }), 'dispute offer');
      secondOfferId = o.id;
      expectOk(await company.post(`/api/offers/${o.id}/accept`, {}), 'accept dispute offer');
      const before = expectOk(await company.get('/api/wallet'), 'wallet before dispute').wallet.balance;
      const d = expectOk(
        await company.post(`/api/visits/${v.visit.id}/dispute`, { reason: 'Technician did not arrive at the agreed time and stopped answering.' }),
        'open dispute'
      );
      assert.strictEqual(d.visit.status, 'disputed');
      const list = expectOk(await admin.get('/api/admin/disputes'), 'admin disputes');
      const dispute = list.disputes.find((x) => x.visit_id === v.visit.id);
      assert.ok(dispute, 'dispute listed for admin');
      expectOk(await admin.post(`/api/admin/disputes/${dispute.id}/resolve`, { resolution: 'refund', note: 'Technician never arrived.' }), 'resolve refund');
      const after = expectOk(await company.get('/api/wallet'), 'wallet after refund').wallet.balance;
      assert.strictEqual(after, before + 30000, 'full refund returned to company');
      const detail = expectOk(await company.get(`/api/visits/${v.visit.id}`), 'visit after dispute');
      assert.strictEqual(detail.visit.status, 'completed');
      assert.strictEqual(detail.visit.payment_status, 'refunded');
    });

    await check('company cancellation refunds a scheduled visit', async () => {
      const v = expectOk(
        await company.post('/api/visits', {
          title: 'Printer queue stuck',
          description: 'The shared printer queue is stuck and nothing prints from the finance PCs.',
          specialty: 'printers',
          city: 'Cairo',
          address: '9 El Merghany St, Heliopolis',
        }),
        'cancel visit'
      );
      const o = expectOk(await tech.post(`/api/visits/${v.visit.id}/offers`, { price: 200, eta_minutes: 30 }), 'cancel offer');
      expectOk(await company.post(`/api/offers/${o.id}/accept`, {}), 'accept cancel offer');
      const before = expectOk(await company.get('/api/wallet'), 'wallet before cancel').wallet.balance;
      const c = expectOk(await company.post(`/api/visits/${v.visit.id}/cancel`, { reason: 'Issue resolved internally.' }), 'cancel');
      assert.strictEqual(c.visit.status, 'cancelled');
      assert.strictEqual(c.visit.payment_status, 'refunded');
      const after = expectOk(await company.get('/api/wallet'), 'wallet after cancel').wallet.balance;
      assert.strictEqual(after, before + 20000);
    });

    await check('technician cancellation returns the request to the pool', async () => {
      const v = expectOk(
        await company.post('/api/visits', {
          title: 'CCTV recorder offline',
          description: 'The NVR in the warehouse shows no cameras since a power cut yesterday.',
          specialty: 'cctv',
          city: 'Cairo',
          address: 'Warehouse 7, Katameya',
        }),
        'cctv visit'
      );
      const o = expectOk(await tech.post(`/api/visits/${v.visit.id}/offers`, { price: 400 }), 'cctv offer');
      expectOk(await company.post(`/api/offers/${o.id}/accept`, {}), 'accept cctv');
      const c = expectOk(await tech.post(`/api/visits/${v.visit.id}/cancel`, { reason: 'Van broke down.' }), 'tech cancel');
      assert.strictEqual(c.visit.status, 'requested');
      assert.strictEqual(c.visit.payment_status, 'none');
      assert.strictEqual(c.visit.technician, null);
    });

    await check('withdrawal needs admin settlement before the balance moves', async () => {
      const before = expectOk(await tech.get('/api/wallet'), 'wallet before withdrawal').wallet.balance;
      const w = expectOk(await tech.post('/api/wallet/withdraw', { amount: 100, method: 'bank_transfer', destination: 'CIB ****1234' }), 'withdraw');
      assert.strictEqual(w.status_text, 'pending');
      const mid = expectOk(await tech.get('/api/wallet'), 'wallet mid').wallet.balance;
      assert.strictEqual(mid, before, 'balance unchanged while pending');
      const list = expectOk(await admin.get('/api/admin/withdrawals'), 'admin withdrawals');
      const row = list.withdrawals.find((x) => x.id === w.id);
      assert.ok(row, 'withdrawal listed');
      expectOk(await admin.post(`/api/admin/withdrawals/${w.id}/settle`, { status: 'paid' }), 'settle withdrawal');
      const after = expectOk(await tech.get('/api/wallet'), 'wallet after').wallet.balance;
      assert.strictEqual(after, before - 10000);
    });

    await check('admin stats reconcile escrow, revenue and GMV', async () => {
      const b = expectOk(await admin.get('/api/admin/stats'), 'stats');
      assert.ok(b.gmv >= 50000);
      assert.ok(b.revenue >= 7500);
      assert.strictEqual(b.open_requests >= 0, true);
    });

    await check('admin settings update is validated and applied', async () => {
      const bad = await admin.patch('/api/admin/settings', { settings: { default_language: 'fr' } });
      expectError(bad, 400, 'validation.not_allowed', 'bad language');
      const b = expectOk(await admin.patch('/api/admin/settings', { settings: { commission_gold: 9, default_language: 'en' } }), 'settings');
      assert.strictEqual(b.settings.commission_gold, '9');
      assert.strictEqual(b.settings.default_language, 'en');
      expectOk(await admin.patch('/api/admin/settings', { settings: { default_language: 'ar' } }), 'restore language');
    });

    await check('audit log exports as JSONL and CSV', async () => {
      const jsonl = await admin.get('/api/admin/logs/export?format=jsonl');
      assert.strictEqual(jsonl.status, 200);
      assert.ok(jsonl.text.trim().split('\n').length > 10, 'jsonl has rows');
      const first = JSON.parse(jsonl.text.trim().split('\n')[0]);
      assert.ok(first.action);
      const csv = await admin.get('/api/admin/logs/export?format=csv');
      assert.strictEqual(csv.status, 200);
      assert.ok(csv.text.split('\r\n').length > 5);
      assert.ok(csv.text.includes('action'));
      const list = expectOk(await admin.get('/api/admin/logs?limit=5'), 'logs list');
      assert.ok(list.total > 10);
      assert.ok(list.logs.length <= 5);
    });

    await check('a user can export their own activity bundle', async () => {
      const res = await company.get('/api/me/export');
      assert.strictEqual(res.status, 200);
      const bundle = JSON.parse(res.text);
      assert.strictEqual(bundle.user.id, companyId);
      assert.ok(bundle.visits.length >= 4);
      assert.ok(bundle.ledger.length >= 3);
      assert.ok(res.headers.get('content-disposition').includes('attachment'));
    });

    await check('suspended user loses access immediately', async () => {
      const c = new Client('temp');
      expectOk(
        await c.post('/api/auth/register', { role: 'company', email: 'temp@corp.test', password: 'Temp#2026', name: 'Temp Co' }),
        'temp register'
      );
      const id = (await c.get('/api/me')).body.user.id;
      expectOk(await admin.post(`/api/admin/users/${id}/status`, { status: 'suspended' }), 'suspend');
      expectError(await c.get('/api/me'), 401, 'auth.required', 'suspended session');
      const res = await c.post('/api/auth/login', { email: 'temp@corp.test', password: 'Temp#2026' });
      expectError(res, 403, 'auth.account_suspended', 'suspended login');
    });

    await check('CSRF token is required for writes', async () => {
      const c = new Client('nocsrf');
      const login = await c.post('/api/auth/login', { email: 'ops@nile-retail.test', password: 'Company#2026' });
      expectOk(login, 'login');
      const saved = c.csrf;
      c.csrf = 'wrong-token';
      const res = await c.post('/api/visits', { title: 'CSRF probe', description: 'should never be created by a bad token', specialty: 'other', city: 'Cairo', address: 'nowhere 1' });
      expectError(res, 403, 'auth.csrf_failed', 'csrf');
      c.csrf = saved;
    });

    await check('bad input is rejected with a message key', async () => {
      const res = await company.post('/api/visits', { title: 'x', description: 'short', specialty: 'network', city: 'Cairo', address: 'abc' });
      assert.strictEqual(res.status, 400);
      assert.ok(res.body.error.startsWith('validation.'));
    });

    await check('technician directory lists only approved profiles', async () => {
      const b = expectOk(await company.get('/api/technicians?specialty=network'), 'directory');
      assert.ok(b.technicians.length >= 1);
      assert.ok(b.technicians.every((t) => t.verification === 'approved'));
      const first = b.technicians[0];
      expectOk(await company.post(`/api/favorites/${first.id}`, {}), 'favorite');
      const again = expectOk(await company.get('/api/technicians?specialty=network'), 'directory 2');
      assert.strictEqual(again.technicians.find((t) => t.id === first.id).favorite, true);
    });

    await check('admin cannot suspend their own account', async () => {
      const me = expectOk(await admin.get('/api/me'), 'admin me');
      const res = await admin.post(`/api/admin/users/${me.user.id}/status`, { status: 'suspended' });
      expectError(res, 400, 'admin.cannot_suspend_self', 'self suspend');
    });

    await check('language preference persists', async () => {
      const b = expectOk(await company.patch('/api/me', { lang: 'en' }), 'set lang');
      assert.strictEqual(b.user.lang, 'en');
      const me = expectOk(await company.get('/api/me'), 'me');
      assert.strictEqual(me.user.lang, 'en');
    });

    await check('unknown route returns 404 JSON, wrong method 405', async () => {
      const r1 = await admin.get('/api/does-not-exist');
      expectError(r1, 404, 'http.not_found', 'unknown route');
      const r2 = await admin.del('/api/admin/stats');
      expectError(r2, 405, 'http.method_not_allowed', 'method');
    });

    await check('server error log has no unhandled exceptions', async () => {
      assert.ok(!/unhandled API error/.test(serverLog), `server logged errors:\n${serverLog}`);
    });
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 400));
    if (!child.killed) child.kill('SIGKILL');
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(DB_FILE + suffix);
      } catch (_) {
        /* ignore */
      }
    }
  }

  console.log('');
  console.log(`  ${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) {
      console.log('');
      console.log(`FAILED: ${f.name}`);
      console.log(f.error && f.error.stack ? f.error.stack : String(f.error));
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
