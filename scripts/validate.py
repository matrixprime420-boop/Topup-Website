from pathlib import Path
import sqlite3, subprocess, json, re, sys
ROOT = Path(__file__).resolve().parents[1]
# Apply the schema against SQLite to catch migration SQL errors.
db = sqlite3.connect(':memory:')
db.executescript((ROOT/'migrations/0001_init.sql').read_text())
tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
required = {'users','sessions','auth_attempts','settings','wallet_ledger','providers','missions','mission_attempts','mission_completions','revenue_records','products','orders','referral_awards','notifications','support_tickets','support_messages','admin_audit_logs','email_verification_tokens'}
missing = required - tables
if missing: raise SystemExit(f'Missing tables: {sorted(missing)}')
order_columns = {r[1] for r in db.execute('PRAGMA table_info(orders)')}
if not {'supplier_cost_bdt','fulfillment_fee_bdt','points_reserved','status'} <= order_columns: raise SystemExit('Order schema is incomplete')
for path in [ROOT/'functions/_lib.js', ROOT/'functions/api/[[path]].js', ROOT/'public/app.js', ROOT/'live-worker/src/index.js']:
    subprocess.run(['node','--check',str(path)],check=True)
admin_page = ROOT/'public/admin-panel/index.html'
if not admin_page.exists(): raise SystemExit('Dedicated /admin-panel route page is missing')
frontend = (ROOT/'public/app.js').read_text()
backend = (ROOT/'functions/api/[[path]].js').read_text()
if 'auth/admin-login' not in frontend or "parts[1]==='admin-login'" not in backend: raise SystemExit('Admin-only password login route is missing')
if 'auth/admin-google' not in frontend or "parts[1]==='admin-google'" not in backend: raise SystemExit('Admin-only Google login route is missing')
if 'renderAdminLogin' not in frontend or "'/admin-panel'" not in frontend: raise SystemExit('Admin route rendering is missing')
if 'noindex, nofollow, noarchive' not in admin_page.read_text(): raise SystemExit('Admin page indexing protection is missing')
redirects = (ROOT/'public/_redirects').read_text()
if '/admin-panel /admin-panel/index.html 200' not in redirects: raise SystemExit('Clean admin URL rewrite is missing')
if not (ROOT/'public/admin-panel/index.html').exists(): raise SystemExit('Admin page document is missing')
if 'fricaa-shell-v2' not in (ROOT/'public/sw.js').read_text(): raise SystemExit('Service worker cache version was not updated')
avatars = list((ROOT/'public/assets').glob('avatar-*.webp'))
if len(avatars) < 12: raise SystemExit(f'Expected 12 default avatars, found {len(avatars)}')
# Verify no obvious placeholder secret values are committed anywhere outside the config template.
for path in ROOT.rglob('*'):
    if path.is_file() and path.suffix in {'.js','.json','.jsonc','.sql','.md'}:
        text = path.read_text(errors='ignore')
        if 'sk_live_' in text or 'AIzaSy' in text or 'Bearer eyJ' in text:
            raise SystemExit(f'Possible secret found in {path}')
print(f'OK: {len(tables)} database tables; {len(avatars)} avatar images; dedicated admin route and backend guard present; JS syntax checks passed.')
