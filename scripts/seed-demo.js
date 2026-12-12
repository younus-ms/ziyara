'use strict';

/**
 * Fills the database with a small, realistic demo so the platform can be explored
 * without registering by hand. Safe to run once on a fresh database.
 *
 *   npm run seed:demo
 *
 * All demo accounts use the password: Demo#2026
 */

const path = require('node:path');
const { openDatabase, tx } = require('../src/db');
const { createUser } = require('../src/auth');
const { changeBalance, getWallet } = require('../src/wallet');
const domain = require('../src/domain');
const { nowIso, newId } = require('../src/util');
const { log } = require('../src/logs');

const DB_FILE = process.env.DB_FILE || path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'ziyara.db');
const PASSWORD = 'Demo#2026';

function main() {
  const db = openDatabase(DB_FILE);
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get('demo@company.test');
  if (existing) {
    console.log('[seed] demo data already present, nothing to do.');
    return;
  }

  const ids = {};

  tx(db, () => {
    ids.company = createUser(db, {
      email: 'demo@company.test',
      password: PASSWORD,
      name: 'Nile Retail',
      role: 'company',
      city: 'Cairo',
      phone: '+201000000001',
      lang: 'ar',
      company: { company_name: 'شركة النيل للتجزئة', industry: 'retail', size: '25-50', tax_id: '512-345-678' },
    });

    ids.tech1 = createUser(db, {
      email: 'hazem@demo.test',
      password: PASSWORD,
      name: 'Hazem Adel',
      role: 'technician',
      city: 'Cairo',
      phone: '+201000000002',
      lang: 'ar',
      technician: { specialty: 'network', skills: ['MikroTik', 'VLAN', 'Firewalls'], hourly_rate: 250, bio: 'شبكات وبنية تحتية، 9 سنوات خبرة في سلاسل التجزئة.' },
    });
    ids.tech2 = createUser(db, {
      email: 'samir@demo.test',
      password: PASSWORD,
      name: 'Samir Fathy',
      role: 'technician',
      city: 'Cairo',
      phone: '+201000000003',
      lang: 'ar',
      technician: { specialty: 'servers', skills: ['Windows Server', 'VMware'], hourly_rate: 300, bio: 'سيرفرات وأنظمة افتراضية.' },
    });
    ids.tech3 = createUser(db, {
      email: 'mona@demo.test',
      password: PASSWORD,
      name: 'Mona Sherif',
      role: 'technician',
      city: 'Giza',
      phone: '+201000000004',
      lang: 'ar',
      technician: { specialty: 'pos_atm', skills: ['POS', 'Payment hosts'], hourly_rate: 220, bio: 'ماكينات الدفع ونقاط البيع.' },
    });

    const approve = db.prepare("UPDATE technician_profiles SET verification = 'approved', updated_at = ? WHERE user_id = ?");
    for (const id of [ids.tech1, ids.tech2, ids.tech3]) approve.run(nowIso(), id);

    // Give the senior technician a track record so tiers and ratings are visible.
    db.prepare(
      'UPDATE technician_profiles SET completed_visits = 34, rating_sum = 162, rating_count = 34 WHERE user_id = ?'
    ).run(ids.tech1);
    domain.refreshTier(db, ids.tech1);
    db.prepare(
      'UPDATE technician_profiles SET completed_visits = 12, rating_sum = 54, rating_count = 12 WHERE user_id = ?'
    ).run(ids.tech2);
    domain.refreshTier(db, ids.tech2);

    changeBalance(db, ids.company, 600000, { type: 'topup', note: 'Demo opening balance' });
    changeBalance(db, ids.tech1, 125000, { type: 'topup', note: 'Demo opening balance' });
    changeBalance(db, ids.tech2, 80000, { type: 'topup', note: 'Demo opening balance' });
  });

  const makeVisit = (fields) => {
    const id = newId('vis');
    const ts = nowIso();
    db.prepare(
      `INSERT INTO visits(id, company_id, title, description, specialty, city, address, urgency, budget_max,
        preferred_from, preferred_to, status, payment_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested', 'none', ?, ?)`
    ).run(
      id,
      ids.company,
      fields.title,
      fields.description,
      fields.specialty,
      fields.city,
      fields.address,
      fields.urgency || 'normal',
      fields.budget || null,
      fields.from || null,
      fields.to || null,
      ts,
      ts
    );
    return id;
  };

  // 1) Open request with two offers waiting for the company.
  const v1 = makeVisit({
    title: 'انقطاع الشبكة في فرع مدينة نصر',
    description: 'السويتش الرئيسي في فرع مدينة نصر يفصل الاتصال كل عدة ساعات، ومعاه بيفصل الكاشير. محتاج فحص للسويتش والكابلات.',
    specialty: 'network',
    city: 'Cairo',
    address: '١٢ عباس العقاد، مدينة نصر، الدور الثالث',
    urgency: 'urgent',
    budget: 90000,
    from: new Date(Date.now() + 864e5).toISOString(),
  });
  domain.createOffer(db, {
    visitId: v1,
    technicianId: ids.tech1,
    price: 65000,
    etaMinutes: 90,
    scheduledAt: new Date(Date.now() + 864e5).toISOString(),
    message: 'أقدر أوصل خلال ساعتين وأجيب سويتش بديل معايا.',
    ip: '127.0.0.1',
  });
  domain.createOffer(db, {
    visitId: v1,
    technicianId: ids.tech3,
    price: 70000,
    etaMinutes: 120,
    message: 'متاح بكرة الصبح.',
    ip: '127.0.0.1',
  });

  // 2) Scheduled visit with chat in progress.
  const v2 = makeVisit({
    title: 'صيانة سيرفر الفرع الرئيسي',
    description: 'السيرفر بيعيد التشغيل لوحده مرة كل يوم، محتاج مراجعة اللوجز والذاكرة.',
    specialty: 'servers',
    city: 'Cairo',
    address: '٥ شارع مكرم عبيد، مدينة نصر',
    budget: 150000,
    from: new Date(Date.now() + 3600e3).toISOString(),
  });
  const o2 = domain.createOffer(db, {
    visitId: v2,
    technicianId: ids.tech2,
    price: 120000,
    etaMinutes: 60,
    scheduledAt: new Date(Date.now() + 3600e3).toISOString(),
    message: 'هجيب معايا أدوات فحص الذاكرة.',
    ip: '127.0.0.1',
  });
  domain.acceptOffer(db, { companyId: ids.company, offerId: o2, ip: '127.0.0.1' });
  db.prepare('INSERT INTO messages(id, visit_id, sender_id, body, masked, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
    newId('msg'),
    v2,
    ids.company,
    'الفرع مفتوح من ٩ لـ ٦، الأمن هيستقبلك عند البوابة.',
    nowIso()
  );
  db.prepare('INSERT INTO messages(id, visit_id, sender_id, body, masked, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
    newId('msg'),
    v2,
    ids.tech2,
    'تمام، هكون هناك ١٠ الصبح.',
    nowIso()
  );

  // 3) Completed visit with invoice, payout and a rating.
  const v3 = makeVisit({
    title: 'ضبط طابعة الكاشير',
    description: 'طابعة الفواتير في الكاشير بتطبع نص الفاتورة بس.',
    specialty: 'printers',
    city: 'Cairo',
    address: '٩ شارع المرغني، مصر الجديدة',
    budget: 40000,
    from: new Date(Date.now() - 5 * 864e5).toISOString(),
  });
  const o3 = domain.createOffer(db, { visitId: v3, technicianId: ids.tech1, price: 25000, etaMinutes: 45, ip: '127.0.0.1' });
  domain.acceptOffer(db, { companyId: ids.company, offerId: o3, ip: '127.0.0.1' });
  domain.startVisit(db, { technicianId: ids.tech1, visitId: v3, ip: '127.0.0.1' });
  domain.submitCompletion(db, { technicianId: ids.tech1, visitId: v3, note: 'تم تغيير رول الورق وضبط الإعدادات.', ip: '127.0.0.1' });
  domain.confirmCompletion(db, { companyId: ids.company, visitId: v3, ip: '127.0.0.1' });
  domain.rateVisit(db, { userId: ids.company, visitId: v3, score: 5, comment: 'سريع ومحترم.', ip: '127.0.0.1' });

  // 4) Disputed visit waiting for the admin.
  const v4 = makeVisit({
    title: 'تركيب كاميرا في المخزن',
    description: 'عايزين تركيب كاميرا جديدة على مدخل المخزن وتوصيلها بالـ NVR.',
    specialty: 'cctv',
    city: 'Cairo',
    address: 'مخزن ٧، القطامية',
    budget: 60000,
    from: new Date(Date.now() + 2 * 864e5).toISOString(),
  });
  const o4 = domain.createOffer(db, { visitId: v4, technicianId: ids.tech3, price: 45000, etaMinutes: 180, ip: '127.0.0.1' });
  domain.acceptOffer(db, { companyId: ids.company, offerId: o4, ip: '127.0.0.1' });
  domain.openDispute(db, {
    userId: ids.company,
    visitId: v4,
    reason: 'الفني قال إنه جاي النهاردة ومجاش، ومش بيرد على الرسائل.',
    ip: '127.0.0.1',
  });

  log(db, { actorId: null, actorRole: 'system', action: 'demo.seeded', entity: 'database', entityId: null, details: {} });

  const wallet = getWallet(db, ids.company);
  console.log('');
  console.log('  Demo data created.');
  console.log('  Company : demo@company.test / ' + PASSWORD + '  (wallet ' + (wallet.balance / 100).toFixed(2) + ' EGP)');
  console.log('  Tech    : hazem@demo.test  / ' + PASSWORD + '  (gold tier, 34 visits)');
  console.log('  Tech    : samir@demo.test  / ' + PASSWORD);
  console.log('  Tech    : mona@demo.test   / ' + PASSWORD);
  console.log('  Admin   : admin@ziyara.local (password set on first run, default Admin@12345)');
  console.log('  Visits  : 1 open with offers, 1 scheduled, 1 completed + invoice, 1 disputed');
  console.log('');
  db.close();
}

main();
