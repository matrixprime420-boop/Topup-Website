# Fricaa v1.1.1 — Cloudflare deployment fix (বাংলা)

আপনার আগের Cloudflare Pages deployment log-এ দুটি বিষয় দেখা গিয়েছিল:

1. `Error 8000109: Script fricaa-live not found` — Pages-এর Durable Object binding যে Worker-কে reference করে, সেই Worker আগে deploy করা হয়নি। Cloudflare Pages নিজে Durable Object Worker তৈরি/deploy করে না।
2. `/admin-panel/ /admin-panel/index.html 200` redirect rule-এ infinite-loop warning। এই build-এ trailing-slash rule সরানো হয়েছে; `/admin-panel` clean URL rewrite রাখা হয়েছে।

## A. GitHub update

এই ZIP-এর ভিতরের `fricaa-project/` folder-এর **সব contents** GitHub repository root-এ upload/replace করুন। বিশেষ করে:

- `public/_redirects`
- `live-worker/package.json` (নতুন)
- `live-worker/wrangler.jsonc`

Root-এ `functions/`, `public/`, `migrations/`, `live-worker/`, `package.json`, `wrangler.jsonc` দেখা চাই।

## B. আগে আলাদা Durable Object Worker deploy করুন

Cloudflare Dashboard → Workers & Pages → Create application → Worker → Connect to Git।

- Repository: আপনার Fricaa GitHub repository
- Production branch: `main`
- Root directory: `/live-worker`
- Build command: `npm install`
- Deploy command: `npm run deploy`
- Preview command: খালি/default রাখুন

Deploy করুন। `live-worker/wrangler.jsonc`-এর `name` হলো `fricaa-live`; Deploy শেষে Workers list-এ ঠিক `fricaa-live` নামটি দেখতে হবে। অন্য নামে Worker তৈরি হলে Pages-এর `script_name` match করবে না।

Cloudflare Workers Builds Git repository, root directory, build command এবং deploy command আলাদাভাবে configure করতে দেয়:
https://developers.cloudflare.com/workers/ci-cd/builds/configuration/

### Live Worker secret

Worker `fricaa-live` → Settings → Variables and Secrets → Add → Secret:

- Name: `LIVE_INTERNAL_SECRET`
- Value: নিজে তৈরি করা দীর্ঘ, random secret (কমপক্ষে 32 random bytes)

এই value কপি করে নিরাপদে রাখুন। Pages project-এও একই value Secret হিসেবে দিতে হবে। Secret কখনো GitHub source code-এ লিখবেন না।

## C. Pages project-এ secret ও binding check

Pages project → Settings → Variables and Secrets → Production:

- `LIVE_INTERNAL_SECRET`: Worker-এ দেওয়া একই value

Pages project → Settings → Bindings-এ `LIVE_HUB` Durable Object binding থাকলে তার namespace/Worker হলো `fricaa-live`, class হলো `LiveHub`। Source config `wrangler.jsonc`-এ এই binding ইতিমধ্যে declare করা আছে। Dashboard binding আলাদাভাবে edit করলে Variable name `LIVE_HUB` এবং class `LiveHub` দিন।

## D. Pages redeploy

GitHub-এ corrected files push করার পর Pages project → Deployments → latest failed deployment → Retry deployment। অথবা নতুন commit push হলে স্বয়ংক্রিয় deployment হবে।

Pages deployment-এর log-এ নিচের error আর থাকা যাবে না:

`Script fricaa-live not found`

`Found invalid redirect lines ... Infinite loop detected`

## E. Final test

- `https://YOUR-PAGES-DOMAIN/` — User homepage
- `https://YOUR-PAGES-DOMAIN/admin-panel` — Admin login page
- `https://YOUR-PAGES-DOMAIN/admin-panel/` — Directory index URL fallback (Cloudflare may normalize URL)
- `https://YOUR-PAGES-DOMAIN/api/health` — API health endpoint

প্রথম Admin bootstrap এবং বাকি secrets-এর নির্দেশনার জন্য `DEPLOY_A_TO_Z_BN.md` পড়ুন।

## সতর্কতা

Worker deploy success মানেই সব business integration live নয়। D1 migration, R2 binding, Pages secrets, Google OAuth, Turnstile, email provider, approved offerwall/shortlink adapter, supplier API sandbox ও refund tests আলাদাভাবে সম্পন্ন করতে হবে। প্রথমে manual top-up mode-এ পরীক্ষা করুন।
