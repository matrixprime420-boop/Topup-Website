PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT,
  google_sub TEXT UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0,1)),
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','banned','suspended')),
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  xp INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  level INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1),
  referral_code TEXT NOT NULL UNIQUE,
  referred_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  default_avatar TEXT NOT NULL DEFAULT 'fox-mage',
  custom_avatar_key TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_referrer ON users(referred_by);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  ip_hash TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS auth_attempts (
  id TEXT PRIMARY KEY,
  ip_hash TEXT NOT NULL,
  identifier_hash TEXT NOT NULL,
  action TEXT NOT NULL,
  success INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_window ON auth_attempts(action,identifier_hash,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_ip ON auth_attempts(action,ip_hash,created_at DESC);

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_email_verify_user ON email_verification_tokens(user_id,created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT OR IGNORE INTO settings(key,value) VALUES
 ('site_name','Fricaa'),
 ('site_tagline','Earn points. Unlock rewards.'),
 ('maintenance_enabled','false'),
 ('maintenance_message','We are making Fricaa better. Please check back soon.'),
 ('announcement_enabled','false'),
 ('announcement_title','Welcome to Fricaa'),
 ('announcement_body','New missions and rewards will appear here.'),
 ('fulfillment_mode','manual'),
 ('referral_reward_points','25'),
 ('points_per_bdt','10'),
 ('fulfillment_fee_bdt','2'),
 ('minimum_profit_bdt','5'),
 ('support_enabled','true');

CREATE TABLE IF NOT EXISTS wallet_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','pending','reversed')),
  description TEXT NOT NULL DEFAULT '',
  reference_type TEXT,
  reference_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_wallet_user_created ON wallet_ledger(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_ref ON wallet_ledger(reference_type,reference_id);

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  integration_type TEXT NOT NULL DEFAULT 'generic_hmac',
  secret_enc TEXT,
  public_config_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS missions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  provider_id TEXT REFERENCES providers(id) ON DELETE SET NULL,
  task_kind TEXT NOT NULL DEFAULT 'postback' CHECK (task_kind IN ('postback','daily_checkin')),
  destination_url TEXT,
  image_url TEXT,
  reward_points INTEGER NOT NULL DEFAULT 0 CHECK (reward_points >= 0),
  expected_revenue_bdt INTEGER NOT NULL DEFAULT 0 CHECK (expected_revenue_bdt >= 0),
  daily_limit INTEGER NOT NULL DEFAULT 100000 CHECK (daily_limit >= 1),
  per_user_limit INTEGER NOT NULL DEFAULT 1 CHECK (per_user_limit >= 1),
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0,1)),
  featured INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 100,
  starts_at TEXT,
  ends_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_missions_active ON missions(active,sort_order);
CREATE INDEX IF NOT EXISTS idx_missions_provider ON missions(provider_id);

INSERT OR IGNORE INTO missions(id,title,description,category,task_kind,reward_points,expected_revenue_bdt,daily_limit,per_user_limit,active,featured,sort_order)
VALUES ('daily-checkin','Daily check-in','Visit once per day and collect a small reward.','daily','daily_checkin',5,0,1000000,1,1,1,1);

CREATE TABLE IF NOT EXISTS mission_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'started' CHECK (status IN ('started','pending','approved','rejected','expired')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_attempt_user_mission ON mission_attempts(user_id,mission_id,created_at DESC);

CREATE TABLE IF NOT EXISTS mission_completions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  provider_conversion_id TEXT NOT NULL UNIQUE,
  reward_points INTEGER NOT NULL CHECK (reward_points >= 0),
  revenue_bdt INTEGER NOT NULL DEFAULT 0 CHECK (revenue_bdt >= 0),
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved','reversed','pending')),
  completed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_completion_user_mission ON mission_completions(user_id,mission_id,completed_at DESC);
CREATE INDEX IF NOT EXISTS idx_completion_daily ON mission_completions(mission_id,completed_at DESC);

CREATE TABLE IF NOT EXISTS revenue_records (
  id TEXT PRIMARY KEY,
  provider_id TEXT REFERENCES providers(id) ON DELETE SET NULL,
  mission_id TEXT REFERENCES missions(id) ON DELETE SET NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  conversion_id TEXT NOT NULL UNIQUE,
  amount_bdt INTEGER NOT NULL DEFAULT 0 CHECK (amount_bdt >= 0),
  status TEXT NOT NULL DEFAULT 'verified' CHECK (status IN ('verified','paid','reversed')),
  source TEXT NOT NULL DEFAULT 'provider',
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_revenue_status_date ON revenue_records(status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_revenue_provider ON revenue_records(provider_id,created_at DESC);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sku TEXT NOT NULL DEFAULT '',
  diamonds INTEGER NOT NULL DEFAULT 0 CHECK (diamonds >= 0),
  points_price INTEGER NOT NULL CHECK (points_price >= 0),
  supplier_cost_bdt INTEGER NOT NULL DEFAULT 0 CHECK (supplier_cost_bdt >= 0),
  image_url TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 100,
  starts_at TEXT,
  ends_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_products_active_sort ON products(active,sort_order);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  product_title_snapshot TEXT NOT NULL,
  uid TEXT NOT NULL,
  server TEXT NOT NULL DEFAULT 'BD',
  points_reserved INTEGER NOT NULL CHECK (points_reserved > 0),
  supplier_cost_bdt INTEGER NOT NULL DEFAULT 0 CHECK (supplier_cost_bdt >= 0),
  fulfillment_fee_bdt INTEGER NOT NULL DEFAULT 0 CHECK (fulfillment_fee_bdt >= 0),
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','approved','processing','completed','failed','refunded')),
  fulfillment_mode TEXT NOT NULL DEFAULT 'manual' CHECK (fulfillment_mode IN ('manual','automatic')),
  supplier_reference TEXT,
  admin_note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status,created_at DESC);

CREATE TABLE IF NOT EXISTS referral_awards (
  id TEXT PRIMARY KEY,
  referrer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  reward_points INTEGER NOT NULL CHECK (reward_points > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'info',
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id,created_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','waiting','resolved','closed')),
  assigned_admin TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_tickets_status_updated ON support_tickets(status,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON support_tickets(user_id,updated_at DESC);

CREATE TABLE IF NOT EXISTS support_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_messages(ticket_id,created_at);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id TEXT PRIMARY KEY,
  admin_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_admin_logs_created ON admin_audit_logs(created_at DESC);
