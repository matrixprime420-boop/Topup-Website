# Fricaa v1.1.1 — Deployment fix

- Fixed Cloudflare Pages `_redirects` by removing the trailing-slash admin rewrite that caused an infinite-loop warning.
- Added `live-worker/package.json` so the Durable Object Worker can be independently deployed from `/live-worker` through Cloudflare Workers Builds.
- Updated the Live Worker Wrangler schema reference to a stable remote schema URL.
- Added `CLOUDFLARE_DEPLOY_FIX_BN.md` with the correct deployment sequence for `fricaa-live` followed by Pages redeployment.

The Pages Functions Durable Object binding still expects the Worker named `fricaa-live` and class `LiveHub`.
