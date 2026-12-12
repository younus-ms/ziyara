# زيارة (Ziyara) / Ziyara Platform

![screenshot](docs/screenshot.png)

---

## العربية

### ما هو المشروع

منصة وسيطة بين الشركات والفنيين لتنفيذ زيارات فنية على الموقع: الشركة تنشر طلب زيارة، الفنيون المعتمدون يقدمون عروضهم، الشركة تقبل عرضًا فيُحجز المبلغ من محفظتها داخل المنصة (ضمان)، وبعد تنفيذ الزيارة وإغلاق الطلب يُصرف المبلغ للفني بعد خصم العمولة.

القاعدة الأساسية في البناء: كل التعامل المالي داخل التطبيق. لا روابط دفع خارجية ولا تحويلات بين الطرفين خارج المنصة، والمحادثة تحجب أرقام الهواتف والروابط والبريد حتى إتمام الدفع.

الصورة اللي فوق من التشغيل الفعلي: شاشة الدخول.

### اللي بيعمل

- حسابات شركات وفنيين وإدارة، ومحفظة داخلية بحجز وصرف.
- نشر طلب زيارة، عروض من الفنيين، قبول عرض، فاتورة، وإغلاق الطلب.
- محادثة داخل الطلب بتحجب أرقام الموبايل والروابط والبريد قبل الدفع.
- لوحة إدارة، وتصنيف فنيين، وتقارير.
- بيانات تجريبية: `node scripts/seed-demo.js` بتعمل شركة وفنيين وإدارة، وبتطبع بيانات الدخول.
- اختبارات: `node test/e2e.js`. صفر حزم خارجية، قاعدة SQLite مدمجة (`node:sqlite`).

### التشغيل

المتطلب: Node.js 22.13 أو أحدث.

```bash
node server.js                 # ثم افتح http://localhost:8080
node scripts/seed-demo.js      # بيانات تجريبية بعد تشغيل السيرفر
node test/e2e.js               # اختبارات
```

بيانات الدخول التجريبية اللي طبعها الـ seed: شركة `demo@company.test` وكلمة السر `Demo#2026`، وفنيين `hazem@demo.test` و`samir@demo.test` و`mona@demo.test` بنفس كلمة السر، وإدارة `admin@ziyara.local`.

### اللي اتجرّب واللي ما اتجرّبش

اتجرّب هنا في 12 ديسمبر 2026 على Node 22.24 لينكس:

- تشغيل `scripts/seed-demo.js` (اتعملت البيانات التجريبية والمحفظة 4100 جنيه للشركة)، وتشغيل السيرفر وفتح شاشة الدخول. الصورة فوق من الجلسة دي.
- الدخول البرمجي من السكربت اشتغل، لكن تسجيل الدخول من الصفحة في وضع التصوير ما كملش، فالصورة هي شاشة الدخول.

ما اتجرّبش:

- `node test/e2e.js` ما اتشغّلش في الجلسة دي.
- ما اتعملش طلب زيارة كامل من الواجهة ولا قبول عرض ولا صرف للفني.
- مافيش بوابة دفع حقيقية، المحفظة داخلية فقط.
- مافيش تجربة على موبايل ولا على شبكة حقيقية.

### الملفات الجاهزة على Drive

https://drive.google.com/drive/folders/1jdQT1P63RVUiSi2IPBE0c-pncfF-4mcU

- `ziyara-platform-3.0.0.zip` نسخة كاملة

---

## English

### What this is

A marketplace between companies and technicians for on-site technical visits: the company posts a visit request, approved technicians submit offers, the company accepts one and the amount is held from its in-platform wallet as escrow, then released to the technician after the visit is completed and the request closed, minus the platform commission.

The rule this build follows: all money moves inside the app. No external payment links and no transfers between the two sides outside the platform, and the chat masks phone numbers, links and email until payment is complete.

The image above is a real run: the sign-in screen.

### What works

- Company, technician and admin accounts, and an internal wallet with hold and release.
- Posting a visit request, technician offers, accepting an offer, an invoice, and closing the request.
- In-request chat that masks phone numbers, links and email before payment.
- An admin panel, technician tiers, and reports.
- Demo data: `node scripts/seed-demo.js` creates a company, technicians and an admin, and prints the credentials.
- Tests: `node test/e2e.js`. Zero external packages, with the built-in SQLite module (`node:sqlite`).

### How to run

Requirement: Node.js 22.13 or newer.

```bash
node server.js                 # then open http://localhost:8080
node scripts/seed-demo.js      # demo data, with the server running
node test/e2e.js               # tests
```

Demo credentials printed by the seed: company `demo@company.test` with password `Demo#2026`, technicians `hazem@demo.test`, `samir@demo.test` and `mona@demo.test` with the same password, and admin `admin@ziyara.local`.

### What was tested and what was not

Tested here on December 12, 2026, on Node 22.24 on Linux:

- Ran `scripts/seed-demo.js` (demo data created, company wallet 4100 EGP), started the server and opened the sign-in screen. The image above is that session.
- The script's own API sign-in worked, but signing in through the page did not complete under the capture setup, so the image is the sign-in screen.

Not tested:

- `node test/e2e.js` was not run in this session.
- No full visit request from the interface, no offer acceptance and no payout to a technician.
- No real payment gateway. The wallet is internal only.
- Not tested on a phone or on a real network.

### Files on Drive

https://drive.google.com/drive/folders/1jdQT1P63RVUiSi2IPBE0c-pncfF-4mcU

- `ziyara-platform-3.0.0.zip`: the full build
