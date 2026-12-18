# FRICAA — A to Z Deploy & Setup Guide (বাংলা)

এই নির্দেশিকা `FRICAA_REWARDS_PROJECT.zip`-এর v1.1.0 build-এর জন্য। এটি Cloudflare Pages + Pages Functions + D1 + R2 + আলাদা Durable Objects Worker ব্যবহার করে।

> গুরুত্বপূর্ণ: source code deploy করলেই Ad Network, Shortlink Provider, Email, Google OAuth বা Free Fire Supplier API স্বয়ংক্রিয়ভাবে connected হয় না। এগুলোর নিজের account, approval, credentials এবং provider-specific integration পরীক্ষা করতে হবে। প্রথমে manual top-up mode-এ চালু করুন।

## 0. কী কী URL পাবেন

ধরা যাক আপনার Cloudflare Pages project name `fricaa`।

- Public user website: `https://fricaa.pages.dev/`
- Admin login: `https://fricaa.pages.dev/admin-panel`
- API health: `https://fricaa.pages.dev/api/health`

নিজের domain যুক্ত করলে একই path থাকবে: `https://YOUR-DOMAIN/` এবং `https://YOUR-DOMAIN/admin-panel`।

## 1. প্রয়োজনীয় account ও tools

1. GitHub account (repository রাখার জন্য)।
2. Cloudflare account (Pages, Workers, D1, R2, Turnstile)।
3. Google Cloud project (Google sign-in চাইলে)।
4. Resend account + verified sender domain (email verification চাইলে)।
5. Approved offerwall/shortlink providers (missions live করার আগে written permission)।
6. Free Fire top-up supplier account + API documentation/test access (automatic delivery-এর আগে)।

PC বা Termux-এ Node.js LTS, npm, Git, OpenSSL এবং curl রাখুন. Termux example:

```bash
pkg update && pkg upgrade
pkg install nodejs-lts git openssl curl
node -v
npm -v
```

## 2. ZIP extract এবং GitHub-এ upload

1. `FRICAA_REWARDS_PROJECT.zip` download করে extract করুন।
2. ZIP-এর ভিতরে `fricaa-project/` folder পাবেন। ওই folder-এর **ভেতরের সব file/folder** repository root-এ রাখুন; repository-র root-এ `package.json`, `wrangler.jsonc`, `functions/`, `migrations/`, `public/`, `live-worker/` দেখা চাই।
3. GitHub-এ নতুন Private repository তৈরি করুন (যেমন `fricaa-rewards`)।
4. PC/Termux থেকে project folder-এ:

```bash
npm install
npm run check
python scripts/validate.py
```

5. GitHub-এ push করুন:

```bash
git init
git branch -M main
git add .
git commit -m "Fricaa rewards v1.1.0"
git remote add origin https://github.com/YOUR-GITHUB-USERNAME/YOUR-REPO.git
git push -u origin main
```

`wrangler.jsonc`-এর `REPLACE_WITH_D1_DATABASE_ID` এখনো পরিবর্তন করা হয়নি—D1 তৈরি করার পরে পরিবর্তন করবেন। `.dev.vars`, `.env`, tokens, provider keys বা production secrets কখনো GitHub-এ push করবেন না। `.gitignore` এগুলো বাদ রাখে; তবু `git status` যাচাই করুন।

## 3. Cloudflare Pages project তৈরি

1. Cloudflare Dashboard → **Workers & Pages** → **Create application** → **Pages** → **Connect to Git**।
2. GitHub authorize করে `fricaa-rewards` repository select করুন।
3. Build configuration:
   - Framework preset: `None`
   - Production branch: `main`
   - Root directory: `/` (repository root)
   - Build command: `exit 0`
   - Build output directory: `public`
4. Save and Deploy করুন।

Cloudflare-এর Static HTML নির্দেশনায় no-build project-এর জন্য `exit 0` এবং output directory ব্যবহার করা যায়; Pages Functions চালাতে `functions/` directory অবশ্যই repository root-এ থাকবে। Cloudflare Pages docs: https://developers.cloudflare.com/pages/framework-guides/deploy-anything/ এবং https://developers.cloudflare.com/pages/functions/get-started/ ।

## 4. D1 database তৈরি

Project root-এ Terminal খুলে:

```bash
npx wrangler login
npx wrangler d1 create fricaa
```

Command output থেকে `database_id` কপি করুন। `wrangler.jsonc` খুলে:

```jsonc
"database_name": "fricaa",
"database_id": "PASTE_REAL_DATABASE_ID_HERE"
```

তারপর migration চালান:

```bash
npx wrangler d1 migrations apply fricaa --remote
```

Cloudflare dashboard-এ Workers & Pages → D1 → `fricaa` খুলে Tables-এ `users`, `sessions`, `wallet_ledger`, `products`, `orders`, `missions`, `providers`, `support_tickets` ইত্যাদি তৈরি হয়েছে কি না দেখুন।

যদি Pages Dashboard থেকে D1 binding আলাদা করে যোগ করতে হয়:

- Pages project → Settings → Bindings → Add → D1 database
- Variable name অবশ্যই `DB`
- Database: `fricaa`
- তারপর নতুন deployment করুন।

## 5. R2 media bucket তৈরি

```bash
npx wrangler r2 bucket create fricaa-media
```

Pages project → Settings → Bindings → R2 bucket binding যোগ করুন:

- Variable name: `AVATARS`
- Bucket: `fricaa-media`

এতে avatar এবং product image upload storage ব্যবহার হবে। `wrangler.jsonc`-এ R2 binding-ও declare করা আছে। Binding পরিবর্তনের পর redeploy করুন।

## 6. Live support / real-time updates Worker

এই project-এ real-time chat/update-এর জন্য `live-worker/`-এ আলাদা Worker ও Durable Object রয়েছে। Project root থেকে:

```bash
cd live-worker
npx wrangler login
openssl rand -hex 32
```

উৎপন্ন random value-টি কপি করে Live Worker secret set করুন:

```bash
npx wrangler secret put LIVE_INTERNAL_SECRET
```

Prompt এ value paste করুন। তারপর deploy:

```bash
npx wrangler deploy
```

Worker-এর নাম `fricaa-live` হতে হবে (config-এ সেট করা)। একই secret value Pages project-এও বসাতে হবে।

Project root-এ ফিরে যান:

```bash
cd ..
```

## 7. Pages Variables ও Secrets

Cloudflare Dashboard → Workers & Pages → আপনার Pages project → Settings → Variables and Secrets। Production environment-এ নিচের values দিন। Secret values কখনো public code-এ লিখবেন না।

### Public Variables (সাধারণ config)

| Name | Value |
|---|---|
| `APP_ORIGIN` | `https://YOUR-PROJECT.pages.dev` (custom domain হলে সেটি) |
| `GOOGLE_CLIENT_ID` | Google OAuth Web Client ID; না থাকলে placeholder রেখে Google login ব্যবহার করবেন না |
| `TURNSTILE_SITE_KEY` | Turnstile-এর public Site Key; optional |
| `EMAIL_FROM` | Resend-এ verify করা sender, যেমন `Fricaa <noreply@yourdomain.com>` |

### Secrets (private values)

```bash
# Project root থেকে; প্রতিটি command prompt-এ আলাদা secret value চাইবে.
npx wrangler pages secret put APP_ENCRYPTION_KEY --project-name fricaa
npx wrangler pages secret put ADMIN_BOOTSTRAP_SECRET --project-name fricaa
npx wrangler pages secret put ADMIN_EMAIL --project-name fricaa
npx wrangler pages secret put LIVE_INTERNAL_SECRET --project-name fricaa
npx wrangler pages secret put TURNSTILE_SECRET_KEY --project-name fricaa
npx wrangler pages secret put RESEND_API_KEY --project-name fricaa
```

- `APP_ENCRYPTION_KEY`: `openssl rand -hex 32` দিয়ে নতুন random 32-byte key বানান। এটি supplier/provider secrets encrypt করে। পরে rotate করলে আগে encrypt করা secrets decrypt করতে সমস্যা হতে পারে—নিরাপদ backup রাখুন।
- `ADMIN_BOOTSTRAP_SECRET`: আলাদা `openssl rand -hex 32` value। এটি শুধু প্রথম admin role bootstrap করার কাজে লাগবে।
- `ADMIN_EMAIL`: যে email-টি প্রথম admin account হবে, lowercase করে দিন।
- `LIVE_INTERNAL_SECRET`: Live Worker-এর secret-এর **একই value** দিতে হবে।
- `TURNSTILE_SECRET_KEY`: Turnstile secret key; Turnstile ব্যবহার না করলে set করবেন না।
- `RESEND_API_KEY`: Resend key; email verification email পাঠাতে চাইলে লাগবে।

যে feature configure করেননি তার optional secret ফাঁকা রাখুন। সব secret value একই random string দেবেন না। Dashboard UI-তে Secrets add করলেও কাজ করবে। CLI command-এর পর Pages project redeploy করুন যাতে binding/config সক্রিয় হয়।

## 8. Google sign-in setup (optional)

1. Google Cloud Console → APIs & Services → Credentials।
2. OAuth Client ID তৈরি করুন → Application type: Web application।
3. Authorized JavaScript origins-এ `https://YOUR-PROJECT.pages.dev` এবং পরে custom domain যোগ করুন।
4. Client ID-টি `GOOGLE_CLIENT_ID` variable-এ বসান।
5. Deploy করুন।
6. Root website-এর Create Account-এ Google button দেখা গেলে পরীক্ষা করুন।
7. Admin-এর Google login `/admin-panel`-এও থাকবে; তবে শুধু আগে থেকে admin role পাওয়া Google account-ই প্রবেশ করতে পারবে।

## 9. Turnstile bot protection (recommended)

1. Cloudflare Dashboard → Turnstile → Add widget।
2. Production hostname যোগ করুন (`YOUR-PROJECT.pages.dev`, custom domain থাকলে সেটিও)।
3. Site Key `TURNSTILE_SITE_KEY` variable-এ এবং Secret Key `TURNSTILE_SECRET_KEY` secret-এ বসান।
4. Deploy করুন।
5. Register, login ও admin login-এ challenge render এবং successful submit পরীক্ষা করুন।

Turnstile secret configured থাকলে token ছাড়া auth submit backend reject করবে।

## 10. Email verification setup (recommended)

1. Resend account-এ sender domain verify করুন।
2. API key তৈরি করে `RESEND_API_KEY` secret-এ দিন।
3. Verified sender address `EMAIL_FROM` variable-এ দিন।
4. Deploy করুন।
5. নতুন test user register করে verification email পান কি না দেখুন। Verification link শেষ হলে email verified হয়ে যাবে।

Resend configure না করলে email/password registration তৈরি হতে পারে, কিন্তু email verification-dependent missions/redeem lock থাকতে পারে। Google verified-email sign-in বিকল্প হিসেবে থাকে।

## 11. প্রথম Admin account তৈরি ও `/admin-panel` login

1. Public website খুলুন: `https://YOUR-PROJECT.pages.dev/`।
2. `ADMIN_EMAIL` secret-এ যে email রেখেছেন, সেই email দিয়ে Create Account করুন। Password অন্তত 10 characters রাখুন।
3. Resend configure থাকলে email verify করুন; না হলে ওই email দিয়ে Google sign-in করুন এবং verified account তৈরি করুন।
4. Bootstrap request পাঠান (Termux/PC-তে curl):

```bash
curl -X POST "https://YOUR-PROJECT.pages.dev/api/admin/bootstrap" \
  -H "content-type: application/json" \
  -H "x-fricaa-bootstrap: YOUR_ADMIN_BOOTSTRAP_SECRET" \
  -d '{"email":"YOUR_ADMIN_EMAIL"}'
```

5. Expected response: `{"ok":true,"message":"Admin role enabled. Sign in again."}`
6. Bootstrap-এর পর public website থেকে logout করুন।
7. Browser-এ লিখুন: `https://YOUR-PROJECT.pages.dev/admin-panel`।
8. Email/password দিয়ে login করুন, অথবা একই admin Google account দিয়ে Google sign-in করুন।
9. Admin Overview খুলবে। Regular user account এই route থেকে Admin login করতে পারবে না।

Bootstrap secret কারও সঙ্গে share করবেন না। Admin তৈরি হয়ে গেলে endpoint আবার ব্যবহার করা যাবে না।

## 12. Domain setup (optional)

Pages project → Custom domains → Set up a custom domain। Domain-এর DNS নির্দেশনা অনুযায়ী record যোগ করুন। SSL certificate active হওয়া পর্যন্ত অপেক্ষা করুন। এরপর `APP_ORIGIN`, Google OAuth origins, Turnstile hostname এবং Resend sender configuration update করুন। `pages.dev` hostname শুরুতে বিনামূল্যে পাওয়া যায়; custom domain registration/renewal আলাদা খরচ হতে পারে।

## 13. First deployment verification

```bash
curl -i https://YOUR-PROJECT.pages.dev/api/health
curl -I https://YOUR-PROJECT.pages.dev/
curl -I https://YOUR-PROJECT.pages.dev/admin-panel
curl -i https://YOUR-PROJECT.pages.dev/api/admin/overview
```

Expected:

- `/api/health`: HTTP 200 এবং `service: fricaa-api`।
- `/`: Public Fricaa homepage।
- `/admin-panel`: Dedicated Admin login screen; browser address bar-এ `/admin-panel` থাকবে।
- `/api/admin/overview` logged-out অবস্থায়: 401/403; এটি security-এর expected result।

Admin login-এর পর `/api/admin/overview` request successful হয় কি না browser DevTools → Network থেকে দেখুন।

## 14. Admin Panel-এর ভিতরে প্রথম setup

1. **Settings:** Site name/tagline, points conversion, fulfilment fee, minimum profit, announcement/support settings ঠিক করুন।
2. **Top-up Products:** প্রথমে একটি test/manual product যোগ করুন। Title, category, supplier SKU, points price, supplier cost, image, start/end time এবং visibility দিন। Less is More event-এর জন্য custom category/image/সময় ব্যবহার করুন।
3. **Missions:** Provider না থাকলে শুধু Daily Check-in-এর মতো internal task test করুন।
4. **Providers:** Offerwall/Shortlink provider-এর লিখিত অনুমোদন পেলে provider account তৈরি করুন; provider webhook secret set করুন।
5. **Users:** Test account search, points ledger, ban/unban এবং level adjustment পরীক্ষা করুন।
6. **Orders:** Test order তৈরি করে Manual approval/Reject/Refund flow যাচাই করুন।
7. **Support:** Test user দিয়ে ticket তৈরি করে Admin Panel থেকে reply দিন।
8. **Announcements/Maintenance:** একটি test notice publish করুন, তারপর real-time update এবং maintenance toggle পরীক্ষা করুন।
9. **Logs/Analytics:** Admin action log এবং totals পরীক্ষা করুন।

## 15. Offerwall, Shortlink, Video, Survey ও Sponsored Tasks

এগুলোর জন্য provider-এর account এবং published terms অনুযায়ী approval প্রয়োজন। `Admin → Providers`-এ provider name, slug, type এবং webhook secret যোগ করুন। তারপর `Admin → Missions`-এ mission তৈরি করে provider select করুন এবং destination URL-এর `{subid}` placeholder ব্যবহার করুন।

Generic callback expectation:

```http
POST /api/postbacks/PROVIDER-SLUG
X-Fricaa-Signature: HMAC_SHA256_OF_RAW_BODY
Content-Type: application/json
```

```json
{
  "attempt_id": "MISSION_ATTEMPT_ID",
  "conversion_id": "UNIQUE_PROVIDER_CONVERSION_ID",
  "status": "approved",
  "revenue_bdt": 10
}
```

সব provider-এর callback parameter/signature একই নয়। Provider-এর official documentation অনুযায়ী adapter না লিখে শুধু provider name বসালে সেটি auto-connect হবে না। Live rewards issue করার আগে sandbox conversion, duplicate callback, invalid signature এবং reversal/chargeback পরীক্ষা করুন। Rewarded Free Fire top-up-এর জন্য provider-এর written approval নিন। সাধারণ AdSense display/click-এর বিনিময়ে points দেবেন না; click-reward নিষিদ্ধ shortener ব্যবহার করবেন না।

## 16. Supplier API ও Manual/Automatic Top-up

1. Supplier-এর কাছ থেকে reseller permission, official API docs, test credentials, Bangladesh region support, current SKU/price list এবং refund/pending behavior নিন।
2. `Admin → Settings → Supplier API`-তে HTTPS Base URL/API token configure করুন। Secret app encryption key দিয়ে encrypted থাকবে।
3. প্রথমে **Manual** mode রাখুন। একটি test request-এ points reserve, approve, complete এবং reject/refund পরীক্ষা করুন।
4. Generic adapter-এর request shape supplier-এর API docs-এর সঙ্গে না মিললে supplier-specific adapter লিখতে হবে।
5. Supplier test environment-এ success/pending/failed/idempotency behavior যাচাই করার পরই Automatic mode enable করুন।
6. supplier price পরিবর্তিত হলে Products-এ supplier cost update করুন। Minimum points price validation-এর নিচে package save হবে না।

কোনো provider/supplier key এই zip-এ নেই। নিজের account-এর credentials ব্যবহার করতে হবে।

## 17. Updates / redeploy

GitHub connected থাকলে code change commit/push করলেই Pages নতুন deployment তৈরি করবে। CLI ব্যবহার করলে project root থেকে:

```bash
npx wrangler pages deploy public --project-name fricaa
```

Live Worker code বদলালে:

```bash
cd live-worker
npx wrangler deploy
```

D1 schema পরিবর্তন হলে নতুন numbered migration SQL যোগ করে:

```bash
npx wrangler d1 migrations apply fricaa --remote
```

Production database migration-এর আগে export/backup রাখুন। Live user data সহ database কখনো delete করে fresh migration চালাবেন না।

## 18. Launch checklist

- [ ] GitHub repository root ঠিক আছে; `functions/` এবং `public/` একই project root-এ আছে।
- [ ] Pages build output directory `public`; build command `exit 0`।
- [ ] D1 database ID config-এ আছে এবং migration applied।
- [ ] `DB` D1 binding এবং `AVATARS` R2 binding configured।
- [ ] `fricaa-live` Worker deployed; Live secret Pages ও Live Worker-এ একই।
- [ ] `APP_ENCRYPTION_KEY`, `ADMIN_EMAIL`, `ADMIN_BOOTSTRAP_SECRET` secret set।
- [ ] Admin role bootstrapped এবং `/admin-panel` login tested।
- [ ] Google OAuth/Turnstile/Resend configured and tested (যেগুলো ব্যবহার করবেন)।
- [ ] Admin APIs logged-out অবস্থায় 401/403 দেয়।
- [ ] Manual top-up flow, failed refund ও duplicate-order behavior tested।
- [ ] Supplier-specific adapter sandbox-এ tested; তারপরেই Auto mode।
- [ ] Reward provider written approval এবং callback test complete।
- [ ] Terms, Privacy, Support, refund, payout, tax/legal compliance review complete।
- [ ] D1 backup/recovery plan আছে।

## 19. Troubleshooting

**`/admin-panel`-এ 404:** GitHub repository-তে `public/admin-panel/index.html` আছে কি না দেখুন; Pages build output `public` কি না দেখুন; `_redirects` production assets-এ deploy হয়েছে কি না দেখুন। Latest deployment complete হওয়ার পরে test করুন।

**Admin login rejected:** `ADMIN_EMAIL` দিয়ে account তৈরি হয়েছে কি না, email verified কি না, bootstrap response successful কি না, database user role `admin` কি না এবং account status `active` কি না যাচাই করুন। Google login করলে Client ID ও authorized origin মিলিয়ে দেখুন।

**`/api/health` কাজ করে কিন্তু D1 API fails:** Pages Settings → Bindings-এ variable name `DB` কি না এবং correct D1 database select হয়েছে কি না দেখুন; redeploy করুন; migration remote apply করুন।

**Avatar/Product upload fails:** R2 binding name `AVATARS` এবং bucket name `fricaa-media` মিলিয়ে দেখুন।

**Live chat not updating:** `fricaa-live` deploy হয়েছে কি না, `LIVE_HUB` binding-এর script name সঠিক কি না, Pages/Worker-এর `LIVE_INTERNAL_SECRET` একই কি না দেখুন।

**Google login button না আসে:** `GOOGLE_CLIENT_ID`, origin allow-list এবং browser console-এ CSP errors দেখুন।

**Rewards issue হচ্ছে না:** Provider callback signature, attempt ID, conversion ID, provider secret, provider `enabled` status এবং provider-specific callback adapter যাচাই করুন। শুধু click count reward দেওয়ার প্রমাণ নয়।

**Automatic top-up ব্যর্থ:** Auto mode বন্ধ করে Manual করুন। Supplier API URL, token, SKU, UID/region, request/response schema এবং idempotency support supplier-এর docs অনুযায়ী verify করুন।

---

## Final note

এই project-এর code/route/config deploy-ready starter হিসেবে প্রস্তুত, কিন্তু account-level deployment এবং third-party approval/credentials এখানে থেকে তোমার হয়ে সম্পন্ন করা হয়নি। Production-এ চালু করার আগে উপরের smoke test, provider approval, supplier sandbox এবং manual refund test অবশ্যই সম্পন্ন করো।
