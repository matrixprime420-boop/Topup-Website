# Fricaa Rewards v1.1.0 — Release Notes

## New in this build

- Clean, direct `/admin-panel` URL that serves a dedicated administrator login page.
- Public homepage remains at `/`.
- Admin dashboard remains at `/admin-panel` after successful sign-in and after refresh.
- Dedicated backend password login endpoint that accepts only active database users with `role='admin'`.
- Dedicated Google admin login endpoint that only accepts an already-bootstrapped active admin account; it cannot create a new admin user.
- Separate admin login rate-limit buckets and Turnstile verification when configured.
- Mobile-responsive administrator login page with website return link.
- `/admin-panel` noindex metadata and response headers.
- Explicit Pages rewrite for the clean admin URL.
- Service worker cache version bumped to prevent stale shell files.
- Full Bengali deploy guide updated with route, environment variables, D1/R2, live worker, admin bootstrap, provider and supplier steps.
- Fixed an existing frontend syntax issue: async admin support-ticket modal now declares `async`.

## Checks performed

- Node syntax checks passed for all JS files.
- D1 SQL migration parsed successfully against SQLite.
- Release validation confirms 18 tables, 12 default avatars, admin route documents, admin backend login checks, redirect config and noindex metadata.
- Static local-server smoke check confirmed `/`, `/admin-panel`, `/admin-panel/`, and the app assets serve successfully.
- ZIP integrity check is performed when packaging.

## Still requires owner setup

- Cloudflare account, project, database ID, R2 bucket and bindings.
- Pages/Live Worker secrets and variables.
- Google OAuth, Turnstile and Resend credentials (as applicable).
- Approved Offerwall/Shortlink provider account and provider-specific postback adapter.
- Free Fire supplier API credentials and provider-specific request/response adapter.
- Provider/supplier sandbox tests, compliance and payout setup.

This release is a deployable code package, not a claim that external services are connected or a live Cloudflare deployment has been performed.
