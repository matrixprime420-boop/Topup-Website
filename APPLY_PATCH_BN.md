# Fricaa GitHub Fix Pack — বাংলা নির্দেশনা

এই Fix Pack `matrixprime420-boop/Topup-Website`-এর বর্তমান `main` branch-এর source অনুযায়ী তৈরি। এটি সম্পূর্ণ website ZIP নয়; শুধুমাত্র bug-fix patch, validation workflow এবং Cloudflare recovery guide।

## কী কী ঠিক করে

1. D1 `sessions` table-এ `id` column নেই। Session create/query-তে ভুল `id` usage সরানো হয়েছে।
2. `auth_attempts` migration-এ `identifier_hash` ও required `id` আছে; backend-এর ভুল `email_hash` এবং omitted `id` insert ঠিক করা হয়েছে।
3. Repository-তে avatar directory-এর নাম `public/assests`, তাই frontend ও service-worker cache URL একই path-এ আনা হয়েছে।
4. `/admin-panel/` trailing-slash redirect বাদ দেওয়া হয়েছে; কেবল clean `/admin-panel` rewrite রাখা হয়েছে।
5. GitHub Actions validation workflow যোগ করা হয়েছে।

## Termux দিয়ে Apply

প্রথমে Termux-এ:

```bash
pkg update
pkg install git unzip patch nodejs-lts python
```

তারপর repository clone:

```bash
git clone https://github.com/matrixprime420-boop/Topup-Website.git
cd Topup-Website
```

Fix Pack ZIP-টি `/sdcard/Download/`-এ রাখুন। একই path নিশ্চিত করতে Termux থেকে এভাবে extract করুন:

```bash
mkdir -p /sdcard/Download/fricaa-fixpack
unzip -o /sdcard/Download/FRICAA_GITHUB_FIXPACK_1.1.2.zip -d /sdcard/Download/fricaa-fixpack
```

এখন repository-র ভিতরে গিয়ে patch ও workflow copy করুন:

```bash
cp /sdcard/Download/fricaa-fixpack/fricaa-fixpack/fricaa-main-fix.patch .
git apply --check fricaa-main-fix.patch
git apply fricaa-main-fix.patch
mkdir -p .github/workflows
cp /sdcard/Download/fricaa-fixpack/fricaa-fixpack/.github/workflows/validate.yml .github/workflows/validate.yml
npm install
npm run check
npm run validate
```

`git apply` সফল এবং দুটো validation command pass করলে:

```bash
git add functions/_lib.js public/app.js public/sw.js scripts/validate.py public/_redirects .github/workflows/validate.yml
git commit -m "Fix Fricaa auth schema, avatar paths and Pages redirects"
git push origin main
```

GitHub থেকে push permission চাইলে GitHub account দিয়ে authorize করতে হবে। এই Fix Pack কোনো password/API key/Cloudflare secret রাখে না।

## Cloudflare-এ মূল deploy error ঠিক করার ধাপ

Pages deployment log-এর `Error 8000109: Script fricaa-live not found` মানে Pages project একটি external Durable Object Worker খুঁজছে, কিন্তু সেই Worker account-এ deploy করা হয়নি। Cloudflare-এর নিয়ম অনুযায়ী Durable Object Worker আলাদা deploy করতে হয়; Pages project-এর ভিতরে Durable Object class deploy করা যায় না.

### A. `fricaa-live` Worker আলাদা করে GitHub থেকে deploy

1. Cloudflare Dashboard → **Workers & Pages** → **Create application** → **Workers** → **Connect to Git**।
2. GitHub repository: `matrixprime420-boop/Topup-Website` নির্বাচন করুন।
3. **Worker/project name অবশ্যই `fricaa-live`** দিন। `topup-website` বা `fricaa` দেবেন না; root Pages config `script_name: fricaa-live` ব্যবহার করে।
4. Advanced settings খুলে **Root directory** = `live-worker` দিন।
5. Build command খালি রাখুন।
6. Deploy command = `npx wrangler deploy` দিন। Preview command default রাখুন।
7. Save and Deploy চাপুন। সফল হলে Workers তালিকায় `fricaa-live` দেখা যাবে।

গুরুত্বপূর্ণ: একই repository থেকে দুইটি আলাদা Cloudflare project থাকবে—Pages project repository root-এ, এবং Worker project `live-worker/` root-এ। Pages project-কে `live-worker` root-এ বদলাবেন না।

### B. Live Worker Secret

Worker `fricaa-live` → Settings → Variables and Secrets → Add Secret:

- Name: `LIVE_INTERNAL_SECRET`
- Value: Termux-এ `openssl rand -hex 32` চালিয়ে পাওয়া random secret

ঠিক একই value Pages project-এর Production Secret `LIVE_INTERNAL_SECRET` হিসেবেও যোগ করুন। Secret এখানে বা GitHub code-এ রাখবেন না।

### C. Pages redeploy

`fricaa-live` deploy সম্পন্ন হওয়ার পর Pages project → Deployments → Retry deployment চাপুন। Pages config-এর `LIVE_HUB` Durable Object binding-এ `script_name` হলো `fricaa-live`; তাই exact Worker name জরুরি।

## D. D1 ও R2 setup মনে রাখবেন

`wrangler.jsonc`-এ এখনও `REPLACE_WITH_D1_DATABASE_ID` placeholder আছে। D1 তৈরি না করে API live হবে না:

```bash
npx wrangler login
npx wrangler d1 create fricaa
```

Command output-এর real `database_id` `wrangler.jsonc`-এ বসিয়ে GitHub-এ push করুন। এরপর:

```bash
npx wrangler d1 migrations apply fricaa --remote
npx wrangler r2 bucket create fricaa-media
```

Pages project-এর bindings-এর নাম ঠিক রাখুন:

- D1 binding: `DB` → database `fricaa`
- R2 binding: `AVATARS` → bucket `fricaa-media`

Binding/secret পরিবর্তনের পর Pages redeploy করুন।

## E. Final checks

```text
https://YOUR-PAGES-DOMAIN/api/health
https://YOUR-PAGES-DOMAIN/
https://YOUR-PAGES-DOMAIN/admin-panel
```

- `/api/health` HTTP 200 হওয়া উচিত।
- `/` public Fricaa home page দেখাবে।
- `/admin-panel` dedicated administrator login page দেখাবে।
- `/admin-panel`-এ regular user admin privileges পাবে না।

এই Fix Pack code ও schema mismatch ঠিক করে; Cloudflare dashboard-এ Worker/D1/R2 তৈরি, binding, secrets এবং real provider/supplier credentials owner-কেই configure করতে হবে।
