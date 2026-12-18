# FRICAA — Gaming Rewards Platform

**Earn. Level Up. Redeem.**

**নতুন Admin direct URL ও A-to-Z deploy guide:** [`DEPLOY_A_TO_Z_BN.md`](DEPLOY_A_TO_Z_BN.md)। Design concept reference (প্রকৃত live screenshot নয়): [`docs/FRICAA_UI_CONCEPT.png`](docs/FRICAA_UI_CONCEPT.png)।

Fricaa একটি Cloudflare-first rewards platform starter। Frontend, user dashboard, admin dashboard, D1 schema, wallet ledger, mission callback flow, product/event catalogue, manual/automatic top-up workflow, referral system, support ticket chat এবং live-update worker এই repository-তে আছে।

> **Production চালুর আগে অবশ্যই পড়ুন:** এই ZIP-এ কোনো Ad Network account, publisher approval, Free Fire wholesale supplier, supplier API key, Google OAuth client, Turnstile key বা email provider account অন্তর্ভুক্ত নেই। এগুলো আপনার নিজের account থেকে সংগ্রহ ও configure করতে হবে। Provider-specific API contract আলাদা হলে adapter লিখতে হবে। তাই ZIP deploy করলেই বিজ্ঞাপন থেকে আয় বা Free Fire top-up delivery শুরু হবে না। প্রথমে test environment-এ পরীক্ষা করুন।

## 1. Stack এবং Free-tier plan

| Layer | Service | ব্যবহার |
|---|---|---|
| Frontend | Cloudflare Pages | Static website, SSL, CDN |
| API | Cloudflare Pages Functions / Workers | Auth, missions, orders, admin API |
| Database | Cloudflare D1 | Users, points, ledger, products, orders, logs |
| Media | Cloudflare R2 | Avatars ও product images |
| Live updates | Durable Objects WebSocket | Support messages, announcements, status events |
| Bot protection | Turnstile | Signup/login challenge |
| Source code | GitHub | Version control |

Free quota-র মধ্যে থাকলে hosting cost শূন্যের কাছাকাছি রাখা সম্ভব। কিন্তু free tier unlimited নয়: Cloudflare plan, CPU/request/storage quota পরিবর্তিত হতে পারে; traffic বাড়লে paid usage প্রয়োজন হতে পারে। নিজস্ব `.com`/`.xyz` domain, email sender domain, supplier balance, API charges, payout fees এবং third-party provider costs আলাদা।

Free project URL হবে `https://fricaa.pages.dev`-এর মতো। নিজের custom domain আলাদাভাবে কিনতে হবে।

## 2. Repository structure

```text
fricaa-project/
├── public/
│   ├── index.html
│   ├── app.js
│   ├── styles.css
│   ├── _headers
│   ├── manifest.webmanifest
│   ├── sw.js
│   ├── terms.html
│   ├── privacy.html
│   └── assets/                  # 12 default avatar images
├── functions/
│   ├── _lib.js
│   └── api/
│       └── [[path]].js          # Pages Functions API
├── migrations/
│   └── 0001_init.sql
├── live-worker/
│   ├── wrangler.jsonc
│   └── src/index.js             # Durable Object WebSocket hub
├── wrangler.jsonc
└── package.json
```

## 3. Cloudflare setup — ধাপে ধাপে

প্রয়োজন: Node.js LTS, npm এবং Cloudflare account। Android/Termux-এও Node/npm দিয়ে কাজ করা যায়, তবে বড় project manage করতে PC সহজ।

### Step 1 — GitHub-এ project রাখুন

1. ZIP extract করুন।
2. সম্পূর্ণ `fricaa-project` folder GitHub repository-তে upload করুন।
3. Cloudflare dashboard থেকে Workers & Pages → Create → Pages → Connect to Git বেছে নিতে পারেন। অথবা নিচের Wrangler CLI deployment ব্যবহার করুন।

CLI পদ্ধতিতে project folder থেকে:

```bash
npm install
npx wrangler login
```

### Step 2 — D1 database তৈরি

```bash
npx wrangler d1 create fricaa
```

Command output থেকে `database_id` কপি করে root `wrangler.jsonc`-এর এই জায়গায় বসান:

```jsonc
"database_id": "REPLACE_WITH_D1_DATABASE_ID"
```

তারপর migration apply:

```bash
npx wrangler d1 migrations apply fricaa --remote
```

Migration সফল হলে `users`, `wallet_ledger`, `missions`, `products`, `orders`, `providers`, `revenue_records`, `support_tickets` এবং প্রয়োজনীয় tables তৈরি হবে। Seed হিসেবে একটি Daily Check-in mission থাকবে।

### Step 3 — R2 media bucket তৈরি

```bash
npx wrangler r2 bucket create fricaa-media
```

Root `wrangler.jsonc`-এ bucket name `fricaa-media` আগেই দেওয়া আছে। Admin product image upload এবং user custom avatar এই bucket-এ যাবে।

### Step 4 — Live WebSocket Worker deploy

Pages Functions থেকে real-time events পাঠানোর জন্য Durable Object Worker আগে deploy করতে হবে:

```bash
cd live-worker
npx wrangler secret put LIVE_INTERNAL_SECRET
```

একটি দীর্ঘ random secret (কমপক্ষে 32 bytes) দিন। উদাহরণ তৈরি:

```bash
openssl rand -hex 32
```

এই একই secret পরে Pages project-এও বসাতে হবে। এবার Worker deploy করুন:

```bash
npx wrangler deploy
```

Deploy সফল হলে `fricaa-live` Worker এবং `LiveHub` Durable Object তৈরি হবে। Root `wrangler.jsonc`-এ `script_name: "fricaa-live"` binding আছে।

### Step 5 — Pages project তৈরি এবং secrets বসান

Root project folder-এ ফিরে যান:

```bash
cd ..
npx wrangler pages project create fricaa --production-branch main
```

তারপর Pages secrets configure করুন। `LIVE_INTERNAL_SECRET`-এ Step 4-এ দেওয়া একই value দিন:

```bash
npx wrangler pages secret put LIVE_INTERNAL_SECRET --project-name fricaa
npx wrangler pages secret put APP_ENCRYPTION_KEY --project-name fricaa
npx wrangler pages secret put ADMIN_BOOTSTRAP_SECRET --project-name fricaa
npx wrangler pages secret put ADMIN_EMAIL --project-name fricaa
```

`APP_ENCRYPTION_KEY` এবং `ADMIN_BOOTSTRAP_SECRET` আলাদা random secret হবে। উদাহরণ তৈরি:

```bash
openssl rand -hex 32
```

ঐ key/secret GitHub source code-এ, frontend JavaScript-এ বা screenshot-এ রাখবেন না। হারালে encrypted provider/supplier token decrypt করা যাবে না।

প্রয়োজনে Turnstile ও email verification secrets:

```bash
npx wrangler pages secret put TURNSTILE_SECRET_KEY --project-name fricaa
npx wrangler pages secret put RESEND_API_KEY --project-name fricaa
```

`RESEND_API_KEY` এবং Turnstile secret না থাকলেও basic demo দেখা যাবে; তবে production signup verification এবং bot protection পূর্ণভাবে কাজ করবে না।

### Step 6 — Root config-এর public variables ঠিক করুন

`wrangler.jsonc`-এর `vars` section-এ এগুলো update করুন:

- `GOOGLE_CLIENT_ID`: Google Cloud Console থেকে Web OAuth Client ID।
- `APP_ORIGIN`: deploy হওয়ার পর Fricaa Pages URL, যেমন `https://fricaa.pages.dev`।
- `TURNSTILE_SITE_KEY`: Cloudflare Turnstile-এর public site key।
- `EMAIL_FROM`: Resend-এ verify করা sender, যেমন `Fricaa <noreply@yourdomain.com>`।

`ADMIN_EMAIL` secret হবে এবং প্রথম admin account-এর email-এর সঙ্গে মিলতে হবে।

### Step 7 — Pages deploy

```bash
npx wrangler pages deploy ./public --project-name fricaa
```

Deploy শেষে Cloudflare dashboard থেকে Pages deployment URL খুলুন। `/api/health` endpoint-এ `{"ok":true,...}` এলে API route সচল।

### Step 8 — প্রথম Admin account তৈরি

1. Website-এ `ADMIN_EMAIL` value দিয়ে user account register করুন।
2. Email verification configure করা থাকলে verify করুন। Google OAuth configured থাকলে ওই email-এর Google account দিয়ে sign in করাও সম্ভব।
3. নিচের request পাঠান। Header-এ `ADMIN_BOOTSTRAP_SECRET` secret value দিন:

```bash
curl -X POST "https://fricaa.pages.dev/api/admin/bootstrap" \
  -H "content-type: application/json" \
  -H "x-fricaa-bootstrap: YOUR_ADMIN_BOOTSTRAP_SECRET" \
  -d '{"email":"admin@example.com"}'
```

4. `Admin role enabled` message এলে logout করে আবার login করুন।
5. `/api/admin/bootstrap` কেবল প্রথম admin তৈরি হওয়ার আগে কাজ করে; পরে endpoint বন্ধ হয়ে যায়। Secret গোপন রাখুন।

## 4. Google Login, Turnstile এবং Email verification

### Google OAuth

1. Google Cloud Console → APIs & Services → Credentials → Create Credentials → OAuth Client ID → Web application।
2. Authorized JavaScript origins-এ আপনার Pages URL যোগ করুন, যেমন `https://fricaa.pages.dev`।
3. Client ID `wrangler.jsonc`-এ `GOOGLE_CLIENT_ID` হিসেবে বসান।
4. নতুন deployment করুন।

Google credential backend-এ Google JWKS public key দিয়ে verify করা হয়; শুধু browser-provided name/email বিশ্বাস করা হয় না।

### Turnstile

Cloudflare dashboard থেকে Turnstile widget বানিয়ে Pages hostname allow করুন। Public `TURNSTILE_SITE_KEY` config-এ এবং secret `TURNSTILE_SECRET_KEY` Pages secret হিসেবে রাখুন। Secret key কখনো browser-এ দেবেন না।

### Email verification

Email/password signup account তৈরি করে, কিন্তু missions শুরু ও rewards redeem করার আগে email verification প্রয়োজন। Verification email পাঠাতে Resend account, verified sender domain, `RESEND_API_KEY` এবং `EMAIL_FROM` configure করুন। Custom sender domain না থাকলে Google sign-in ব্যবহার করা যেতে পারে, কারণ Google verified email claim যাচাই করা হয়।

## 5. Ads, Offerwall, Shortlink, Video, Survey ও Sponsored Missions

Fricaa-এর mission engine category support করে:

- Offerwall
- Shortlink
- Video
- Survey
- Sponsored task
- Referral
- Daily check-in

**এখানে provider approval সবচেয়ে গুরুত্বপূর্ণ।** যে ad/offerwall network incentivized traffic, rewarded actions এবং game top-up reward স্পষ্টভাবে অনুমোদন করে কেবল সেটি ব্যবহার করুন। Ordinary display ad বা Google AdSense impression/click-এর জন্য reward দেওয়া যাবে না। কোনো shortener যদি paid/forced click বা click-এর বিনিময়ে reward নিষিদ্ধ করে, সেটি ব্যবহার করবেন না। Provider Terms, payout country eligibility এবং publisher approval লিখিতভাবে যাচাই করুন।

### Provider add করা

Admin → Providers → Add provider:

- Name: Provider-এর নাম
- Slug: ছোট unique নাম, যেমন `offerwall-one`
- Type: offerwall / shortlink / video / survey / sponsored
- Webhook secret: provider adapter-এর সঙ্গে share করা random secret
- Enabled: provider approved এবং test করা থাকলেই On

### Mission তৈরি

Admin → Missions → Create mission:

- Title, category, reward points
- Provider
- Destination URL — provider tracking link-এ `{subid}` placeholder দিন
- Expected verified revenue (BDT)
- Global daily cap এবং per-user limit
- Active / Featured

User mission start করলে API একটি unique `attempt_id` তৈরি করে। Destination URL-এ `{subid}` সেই attempt ID দিয়ে replace হয়। Provider callback-এ একই value `attempt_id` হিসেবে ফেরত দিতে হবে।

### Generic Fricaa callback contract

কোনো provider custom callback support করলে এই endpoint ব্যবহার করা যায়:

```text
POST https://YOUR_FRICAA_HOST/api/postbacks/{provider-slug}
Content-Type: application/json
X-Fricaa-Signature: <hex HMAC-SHA256>
```

JSON body:

```json
{
  "attempt_id": "<the-subid-from-the-click>",
  "conversion_id": "unique-provider-conversion-id",
  "status": "approved",
  "revenue_bdt": 12
}
```

`status` হবে `approved`, `pending` অথবা `rejected`। Signature গণনা হবে **raw JSON request body**-এর HMAC-SHA256 দিয়ে, Provider settings-এ রাখা webhook secret ব্যবহার করে। একই conversion ID একাধিকবার এলে unique constraint duplicate reward ঠেকায়।

**গুরুত্বপূর্ণ সীমাবদ্ধতা:** সব Offerwall/Shortlink provider এই exact signature/header/body format ব্যবহার করে না। Provider-specific postback parameter, signature algorithm, iframe/API এবং payout report আলাদা হলে `functions/api/[[path]].js`-এ provider adapter লিখতে হবে। শুধু provider name/secret যোগ করলেই সব third-party network auto-connect হয়ে যায় না।

### সম্ভাব্য provider research

Publisher approval, traffic source, Bangladesh availability, offer types এবং reward policy যাচাইয়ের জন্য provider-দের সঙ্গে সরাসরি যোগাযোগ করুন। আগের research-এ দেখা সম্ভাব্য candidate:

- Adscend Media — <https://adscendmedia.com/>
- Offerwall.me — <https://offerwall.me/>

এগুলো Fricaa-এর সঙ্গে ইতোমধ্যে integrated বা approved নয়। Contract/Terms যাচাই ছাড়া traffic পাঠাবেন না। ShrinkMe-এর মতো কিছু shortener paid/forced clicks এবং click reward নিষিদ্ধ করে; এ ধরনের service এড়িয়ে চলুন। Google AdSense সাধারণ বিজ্ঞাপনকে ad view/click-এর বিনিময়ে reward দেওয়ার জন্য ব্যবহার করবেন না।

## 6. Free Fire Top-up Supplier এবং Manual / Automatic mode

এই project-এর generic supplier adapter নিচের request format আশা করে:

```http
POST https://SUPPLIER_HOST/api/topup
Authorization: Bearer SUPPLIER_API_TOKEN
Content-Type: application/json
X-Idempotency-Key: FRICAA_ORDER_ID
```

```json
{
  "order_id": "Fricaa order ID",
  "uid": "123456789",
  "server": "BD",
  "product_sku": "supplier-package-code",
  "product_title": "50 Diamonds"
}
```

Expected JSON response:

```json
{"status":"success","transaction_id":"SUPPLIER-123"}
```

অথবা `status` হবে `pending`, `processing` বা `failed`। Supplier-এর API যদি আলাদা field/auth/response ব্যবহার করে, `sendTopup()` function-এ adapter লিখতে হবে। Supplier API docs এবং test credentials ছাড়া real auto-topup চালু করবেন না।

### Admin setup

1. Admin → Settings → Supplier API configuration খুলুন।
2. HTTPS endpoint ও API token দিন।
3. Save করুন। API token `APP_ENCRYPTION_KEY` দিয়ে AES-GCM encryption-এ D1-এ রাখা হয়; frontend-এ token ফেরত পাঠানো হয় না।
4. আগে **Manual approval** mode রাখুন।
5. test supplier account-এ test order success/fail/pending যাচাই করুন।
6. তারপর Automatic mode enable করুন।

### Manual mode

User order → points reserve → `Pending approval` → Admin Approve → বাস্তবে top-up করুন → supplier reference লিখে Complete করুন। Reject/Refund করলে points ফেরত যায়।

### Automatic mode

User order → points reserve → Supplier API call। Success হলে Completed, Pending হলে Processing। Supplier confirmation না এলে order Admin review-এর জন্য Approved state-এ ফেরে; points তখনও reserved থাকে। Admin প্রয়োজন হলে Manual delivery, API retry বা Refund করতে পারে।

## 7. Product pricing এবং loss protection

Admin → Top-up products-এ যেকোনো custom product/event যোগ করা যায়:

- 50 Diamonds, 100 Diamonds, etc.
- Weekly / Weekly Lite / Monthly Membership
- Level Up Pack
- Less is More বা অন্য event package
- Custom title, category, description, SKU
- Product card image upload/edit
- Points price, supplier cost, visibility, sort order
- Start/end date দিয়ে limited-time event

Admin Settings-এ:

- `points_per_bdt`: ৳1 redemption cost-এর বিপরীতে কত points
- `fulfillment_fee_bdt`: API/processing fee
- `minimum_profit_bdt`: প্রতি redemption-এর target minimum profit

Backend minimum points price validate করে:

```text
Minimum Points = (Supplier Cost + Fulfilment Fee + Minimum Profit) × Points per BDT
```

এর কম points price save করা যাবে না। Settings-এর conversion/margin পরিবর্তন করলে active package-গুলো নতুন minimum-এর নিচে পড়ে কি না সেটিও check করা হয়। Supplier price পরিবর্তিত হলে Admin-কে product cost আপডেট করতে হবে।

## 8. Admin dashboard-এ কী আছে

- Overview: users, active users, orders, completed sales, verified revenue, provider payout marked received, supplier/fulfilment cost, outstanding points liability এবং estimated profit
- Top-up products: add/edit/hide, image, custom event এবং schedule
- Missions: offerwall/shortlink/video/survey/referral/sponsored/daily task management
- Providers: add, enable/disable, callback secret
- Orders: approve, complete, supplier API send, refund
- Revenue ledger: verified conversion mark paid বা reversed
- Users: search, account details, ban/unban, point adjustment, level set
- Support tickets: message reply/status update
- Analytics: revenue by provider, mission conversion, top products
- Settings: announcement, maintenance mode, manual/automatic mode, supplier API, points conversion, fulfilment fee, target profit
- Audit logs: administrator actions

Revenue এবং profit numbers accounting system নয়; provider callback-এ সঠিক revenue পাঠানো এবং refunds/reversals update করা জরুরি। Estimated profit-এর formula: verified/paid provider revenue − completed supplier/fulfilment costs − outstanding points liability (points ÷ points_per_bdt)। External taxes, payout fees, chargebacks বা অন্য খরচ record না করলে dashboard-এ সেগুলো ধরা পড়বে না।

## 9. Security controls

- D1 query prepared statements দিয়ে করা হয়; user input সরাসরি SQL-এ concatenate করা হয় না।
- Password PBKDF2-HMAC-SHA256 salted hash হিসেবে রাখা হয়; plaintext password database-এ রাখা হয় না।
- Session token hash করে D1-এ রাখা হয়; cookie HttpOnly, SameSite=Lax, HTTPS-এ Secure।
- Signup/login attempt rate-limit করা হয় এবং Turnstile optional integration আছে।
- Admin role server-side check করা হয়; browser-এর button hide করাই access control নয়।
- Provider callbacks raw-body HMAC signature verify করে; conversion ID unique।
- Wallet credit/debit ledger entries ও order points reservation D1 batch transaction ব্যবহার করে।
- Supplier/provider secrets AES-GCM encrypted; `APP_ENCRYPTION_KEY` ছাড়া configure করা যাবে না।
- Uploaded avatar/product image MIME ও file signature check করা হয়; SVG upload করা যায় না।
- CSP, HSTS, frame protection, nosniff এবং referrer policy `_headers`-এ আছে।
- Live WebSocket clients নিজেরা arbitrary broadcast করতে পারে না; messages আগে authenticated API দিয়ে D1-এ লেখা হয়।

**আরও শক্ত production security-এর জন্য সুপারিশ:** Admin 2FA/TOTP, Cloudflare Access দিয়ে admin route restriction, scheduled D1 backup/export, provider-specific signature adapters, e-mail password reset, suspicious-device review এবং independent security test যোগ করুন। এই starter-এ dedicated TOTP flow, password reset, automated database backup এবং external supplier reconciliation এখনো নেই।

## 10. Local development / smoke test

```bash
npm run check
npx wrangler pages dev ./public
```

Useful endpoints:

```text
GET  /api/health
GET  /api/public/bootstrap
POST /api/auth/register
POST /api/auth/login
POST /api/auth/google
POST /api/auth/verify
GET  /api/me
GET  /api/missions
GET  /api/products
POST /api/orders
GET  /api/admin/overview
GET  /api/admin/analytics
```

Local run-এ D1/R2/DO bindings configure করতে হবে। Cloudflare production secrets local environment-এ নিজে থেকে আসবে না। `APP_ENCRYPTION_KEY`, Turnstile এবং provider secrets local `.dev.vars` ব্যবহার করলে file কখনো GitHub-এ commit করবেন না।

## 11. Business/payout cautions

- কোনো ad/offerwall payout rate নিশ্চিত নয়। Bangladesh traffic, campaign quality, device type, invalid traffic এবং provider review অনুযায়ী payout বদলায়।
- Rewarded video/offerwall/shortlink ব্যবহার করার আগে provider-এর written approval নিন।
- সাধারণ AdSense click/impression reward model ব্যবহার করবেন না।
- Free hosting মানে free supplier top-up নয়। Supplier balance বা wholesale payment লাগবে।
- Provider income received না হওয়া পর্যন্ত pending conversion-কে spendable cash ধরে points issue করবেন না। Reversal reserve রাখুন।
- বাংলাদেশে crypto/USDT/Binance withdrawal/payment ব্যবহারের আগে Bangladesh Bank ও প্রযোজ্য আইন/অনুমোদিত financial institution থেকে বর্তমান compliance advice নিন। এই project-এ Binance withdrawal feature নেই।

## 12. Pre-launch checklist

- [ ] D1 migration applied
- [ ] R2 bucket created
- [ ] Live Worker deployed and same internal secret configured on Pages
- [ ] Admin bootstrap completed
- [ ] APP_ENCRYPTION_KEY and ADMIN_BOOTSTRAP_SECRET stored as Pages secrets
- [ ] Google OAuth origin configured (or Google login disabled)
- [ ] Turnstile keys configured
- [ ] Email sender verified and verification email tested
- [ ] Ad/offerwall provider written approval obtained
- [ ] Provider-specific callback adapter tested with valid/invalid signatures
- [ ] Supplier API test order completed
- [ ] Manual refund flow tested
- [ ] Auto mode tested with success, pending and failed responses
- [ ] Product point prices pass minimum margin checks
- [ ] D1 backup/recovery plan prepared
- [ ] Terms, Privacy and support contact reviewed
- [ ] Bangladesh legal and payout compliance checked

---

**Fricaa starter version:** `1.0.0`  
**Default delivery mode:** Manual  
**Default points conversion:** 10 points = ৳1  
**Default fee assumption:** ৳2/order  
**Default target profit:** ৳5/order

---

# 13. আলাদা Admin Login URL — `/admin-panel`

Fricaa-এর public website এবং administrator portal আলাদা URL path ব্যবহার করে:

- **User website:** `https://YOUR-PAGES-DOMAIN/`
- **Admin login:** `https://YOUR-PAGES-DOMAIN/admin-panel`
- **Admin portal (login-এর পরে):** একই `/admin-panel` URL-তেই dashboard খুলবে।

`/admin-panel` কোনো password shortcut বা hidden admin password নয়। এই URL শুধু আলাদা login screen দেখায়। Backend-এর `POST /api/auth/admin-login` email/password, Turnstile (configured থাকলে), rate limit, account status এবং database-এর `role='admin'` যাচাই না করে session দেয় না। Regular user account দিয়ে Admin Panel খোলা যাবে না। Admin API-গুলিও আলাদাভাবে server-side admin role যাচাই করে।

### Admin URL deploy হওয়ার পর কীভাবে কাজ করবে

1. User স্বাভাবিক domain খুললে public Fricaa homepage পাবে।
2. Admin `https://YOUR-DOMAIN/admin-panel` লিখলে dedicated Control Room login page পাবে।
3. সঠিক administrator email/password দিলে একই URL-এ Overview dashboard খুলবে।
4. ভুল credentials বা regular user account দিলে dashboard খুলবে না।
5. Admin Log out করলে আবার `/admin-panel` login page দেখাবে।
6. `/admin-panel` robots meta ও HTTP header দিয়ে search engine indexing থেকে বাদ রাখা হয়েছে। এটি security control-এর বিকল্প নয়; আসল সুরক্ষা হলো server-side authentication/authorization।

### Admin login enable করার সঠিক ধাপ

1. Cloudflare Pages project-এর production URL খুলে public user website-এ যান।
2. `ADMIN_EMAIL` secret হিসেবে যে email রেখেছেন, সেই email দিয়ে public website-এ account তৈরি করুন।
3. Email verification configure করে থাকলে email verify করুন। Google account-এ verified email claim থাকলেও Google OAuth account ব্যবহার করা যায়; Admin role bootstrap করার আগে account email-টি `ADMIN_EMAIL`-এর সঙ্গে মিলতে হবে।
4. Project root terminal-এ `ADMIN_BOOTSTRAP_SECRET` একই secret value দিয়ে নিচের command চালান (নিজের URL এবং email বসান):

```bash
curl -X POST "https://YOUR-PAGES-DOMAIN/api/admin/bootstrap" \
  -H "content-type: application/json" \
  -H "x-fricaa-bootstrap: YOUR_ADMIN_BOOTSTRAP_SECRET" \
  -d '{"email":"YOUR_ADMIN_EMAIL"}'
```

5. `Admin role enabled` response এলে user website থেকে logout করুন।
6. Browser address bar-এ `https://YOUR-PAGES-DOMAIN/admin-panel` লিখুন।
7. `ADMIN_EMAIL` এবং সেই account-এর password দিয়ে login করুন। এই dedicated login route শুধু database-এ `role='admin'` থাকা user-এর জন্য session তৈরি করে।
8. `/api/admin/overview` সরাসরি browser-এ খুললে authenticated admin না হলে 401/403 পাওয়া স্বাভাবিক।

**Bootstrap security:** প্রথম Admin তৈরি হওয়ার পর `/api/admin/bootstrap` endpoint নিজেই জানায় যে administrator ইতোমধ্যে আছে এবং নতুন bootstrap প্রত্যাখ্যান করে। `ADMIN_BOOTSTRAP_SECRET` কাউকে পাঠাবেন না, GitHub-এ রাখবেন না, chat/screenshot-এ প্রকাশ করবেন না। Secret leak হলে Cloudflare Dashboard থেকে secret rotate করুন এবং প্রকৃত admin activity logs পরীক্ষা করুন।

### GitHub + Cloudflare Pages deploy (পরিষ্কার ক্রম)

1. `FRICAA_REWARDS_PROJECT.zip` extract করে repository root-এ `package.json`, `wrangler.jsonc`, `functions/`, `migrations/`, `public/` রাখুন। Repository-তে zip-এর ভেতরের `fricaa-project/` folder নয়, তার contents root-এ থাকা ভালো।
2. GitHub repository তৈরি করে সব source commit/push করুন। `.dev.vars`, private keys, API tokens বা production secrets commit করবেন না।
3. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git → repository select করুন।
4. Framework preset: **None**; Build command: ফাঁকা (অথবা `npm run check` কেবল build verification হিসেবে); Build output directory: `public`; Root directory: repository root। Pages Functions-এর জন্য repository root-এ `functions/` directory থাকতে হবে।
5. D1 তৈরি করে `wrangler.jsonc`-এ আসল `database_id` বসান; তারপর `npx wrangler d1 migrations apply fricaa --remote` চালান।
6. R2 bucket `fricaa-media` তৈরি করুন। Cloudflare Pages project-এর Settings → Bindings থেকে D1 `DB` ও R2 `AVATARS` binding-এর নাম config-এর সঙ্গে মিলিয়ে দিন। Git deployment-এ `wrangler.jsonc` bindings সঠিকভাবে apply হয়েছে কি না deployment logs-এ যাচাই করুন।
7. Live chat চালাতে `live-worker` আলাদা Worker হিসেবে deploy করুন। সেটির `LIVE_INTERNAL_SECRET` এবং Pages secret-এর value এক হতে হবে। Pages Durable Object binding-এর `script_name`-এ deployed Worker name `fricaa-live` ঠিক থাকতে হবে।
8. Pages Settings → Variables and Secrets-এ `APP_ORIGIN`, `GOOGLE_CLIENT_ID`, `TURNSTILE_SITE_KEY`, `EMAIL_FROM` variables; এবং `APP_ENCRYPTION_KEY`, `ADMIN_BOOTSTRAP_SECRET`, `ADMIN_EMAIL`, `LIVE_INTERNAL_SECRET`, Turnstile secret ও Email provider key secrets configure করুন।
9. `APP_ORIGIN`-এ production URL বসিয়ে deployment পুনরায় চালান।
10. Deployment URL-এ `/api/health`, `/`, `/admin-panel` খুলে যাচাই করুন। `/admin-panel` login page দেখানোই expected; এটি unauthenticated অবস্থায় admin data দেখাবে না।
11. সবশেষে Admin bootstrap করে test admin login করুন।

### Deploy-এর পরে route smoke test

```bash
curl -i https://YOUR-PAGES-DOMAIN/
curl -i https://YOUR-PAGES-DOMAIN/admin-panel
curl -i https://YOUR-PAGES-DOMAIN/api/health
curl -i https://YOUR-PAGES-DOMAIN/api/admin/overview
```

শেষ command-এ logged-in browser cookie বা API auth ছাড়া 401/403 পাওয়া expected। Admin login-এর পর browser-এর DevTools Network-এ `POST /api/auth/admin-login` successful এবং `GET /api/admin/overview` successful হয়েছে কি না দেখুন।

### v1.1 route/security update

- Dedicated `public/admin-panel/index.html` route.
- Admin-only `POST /api/auth/admin-login` endpoint.
- Admin email/password ও Google login endpoint-এ separate rate-limit bucket (5 attempts / 15 min per email+IP key) এবং configured Turnstile verification. Google Admin login কেবল আগে থেকে bootstrap করা active admin account-কে অনুমতি দেয়; এটি নতুন সাধারণ user-কে admin বানায় না.
- Admin login UI-তে regular user registration নেই.
- User-এর root URL ও admin-এর `/admin-panel` URL পৃথক.
- Admin path noindex/noarchive.
- Admin logout করলে `/admin-panel` login page-এই থাকে.
- Existing D1 prepared statements, session cookie, API admin guards, provider HMAC callbacks ও wallet ledger অপরিবর্তিত আছে.

**Production status reminder:** Provider-specific Offerwall/Shortlink adapters, supplier API schema, payout approval, email delivery, Google OAuth client, Turnstile keys এবং Cloudflare account bindings তোমার নিজের account credentials দিয়ে configure ও sandbox/live test করতে হবে। Project files deploy করা মানেই external provider বা top-up supplier connected হয়ে যায় না।

## Cloudflare deployment error fix (v1.1.1)

যদি deployment log-এ `Script fricaa-live not found` দেখায়, আগে আলাদা `fricaa-live` Durable Object Worker deploy করতে হবে। Updated `_redirects` ও Worker Git deployment configuration-সহ ধাপগুলো `CLOUDFLARE_DEPLOY_FIX_BN.md`-এ দেওয়া আছে।
