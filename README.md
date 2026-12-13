<div dir="rtl">

# زيارة

</div>

# Ziyara

> **منصة وسيطة بين الشركات والفنيين لزيارات ميدانية بدفع داخل المنصة.**
>
> A marketplace connecting companies with field technicians, with in-platform payment.

<div dir="rtl">

## عن المشروع

منصة وسيطة لتنفيذ زيارات فنية على الموقع: الشركة تنشر طلب زيارة، الفنيون المعتمدون يقدمون عروضهم، والشركة تقبل عرضًا فيُحجز المبلغ من محفظتها كضمان، وبعد إغلاق الزيارة يُصرف للفني بعد خصم العمولة. كل التعامل المالي جوه المنصة، والمحادثة بتحجب أرقام الهواتف والروابط والبريد لحد إتمام الدفع. موجّهة لشركات الصيانة والتجزئة اللي بتدير زيارات متكررة عبر مدن مختلفة.

</div>

## About

A marketplace for on-site technical visits: a company posts a visit request, approved technicians submit offers, the company accepts one and the amount is held from its wallet as escrow, then released to the technician after the visit closes, minus commission. All money moves inside the platform, and chat masks phone numbers, links and email until payment is done. Made for maintenance and retail companies running repeat visits across cities.

<div dir="rtl">

## لقطات من التطبيق

</div>

<table>
<tr><td align="center"><img src="docs/screenshots/01-login.png" width="440" alt="Sign-in"><br><sub>تسجيل الدخول · Sign-in</sub></td><td align="center"><img src="docs/screenshots/02-dashboard.png" width="440" alt="Company dashboard"><br><sub>لوحة الشركة · Company dashboard</sub></td></tr>
<tr><td align="center"><img src="docs/screenshots/03-requests.png" width="440" alt="Visit requests"><br><sub>طلبات الزيارات · Visit requests</sub></td><td align="center"><img src="docs/screenshots/04-technicians.png" width="440" alt="Technicians"><br><sub>الفنيون · Technicians</sub></td></tr>
<tr><td align="center"><img src="docs/screenshots/05-wallet.png" width="440" alt="Wallet"><br><sub>المحفظة · Wallet</sub></td><td align="center"><img src="docs/screenshots/06-mobile.png" width="440" alt="Mobile view"><br><sub>على الموبايل · Mobile view</sub></td></tr>
</table>

<div dir="rtl">

## المزايا

- دورات كاملة: شركة، فني، إدارة
- عروض أسعار ومحفظة بحجز المبلغ (ضمان)
- محادثة بتحجب أرقام الهواتف والروابط والبريد
- تقييمات وإغلاق زيارة بخطوات واضحة
- لوحة إدارة بمتابعة الطلبات والمحافظ
- بيانات تجريبية جاهزة للتجربة

</div>

## Features

- Full roles: company, technician, admin
- Offers and an escrow wallet
- Chat that masks phone numbers, links and email
- Ratings and a clear visit closing flow
- Admin console for requests and wallets
- Ready-made demo data

<div dir="rtl">

## التشغيل

</div>

```bash
npm install
npm start              # http://localhost:8080
npm run seed:demo      # demo company, technicians and requests
```

<div dir="rtl">

حسابات التجربة بتتطبع بعد seed: الشركة `demo@company.test` وكلمة المرور `Demo#2026`.

</div>

The seed prints demo accounts: company `demo@company.test` with password `Demo#2026`.

## Tech stack

Node.js, SQLite, HTML/CSS/JavaScript front-end

---

<div dir="rtl">

التوثيق التفصيلي السابق (واجهات API، الأمان، تفاصيل البناء) محفوظ كما هو في [`docs/README-full.md`](docs/README-full.md).

</div>

**Full previous documentation** (API, security notes, build details) is preserved in [`docs/README-full.md`](docs/README-full.md).

---

<div dir="rtl">

الملفات التنفيذية الجاهزة (APK / HTML مبني / ZIP) تُطلب من صاحب المشروع.

</div>
