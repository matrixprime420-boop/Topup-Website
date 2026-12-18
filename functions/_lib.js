const enc = new TextEncoder();
const dec = new TextDecoder();

export const AVATARS = ['fox-mage','teal-adventurer','violet-witch','ice-knight','forest-archer','pink-healer','shadow-ninja','gold-engineer','ice-sorceress','dragon-tamer','lilac-bard','scholar'];

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'permissions-policy': 'camera=(), microphone=(), geolocation=()',
      ...headers,
    },
  });
}

export function fail(message, status = 400, extra = {}) {
  return json({ ok: false, error: message, ...extra }, status);
}

export async function readJson(request, maxBytes = 32_000) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > maxBytes) throw new Error('Request body too large.');
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) throw new Error('Request body too large.');
  try { return raw ? JSON.parse(raw) : {}; } catch { throw new Error('Invalid JSON body.'); }
}

export function cleanText(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

export function isValidEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function newId() { return crypto.randomUUID(); }

export function randomToken(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return toBase64Url(data);
}

export function toBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(value) {
  const normalized = String(value).replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, ch => ch.charCodeAt(0));
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(value)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = 150000;
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
  return `pbkdf2$${iterations}$${toBase64Url(salt)}$${toBase64Url(new Uint8Array(bits))}`;
}

export async function verifyPassword(password, encoded) {
  if (!encoded || typeof encoded !== 'string') return false;
  const parts = encoded.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 500000) return false;
  const salt = fromBase64Url(parts[2]);
  const expected = fromBase64Url(parts[3]);
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const actual = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, expected.length * 8));
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

export function cookieValue(request, name) {
  const cookies = request.headers.get('cookie') || '';
  for (const item of cookies.split(';')) {
    const [key, ...rest] = item.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
}

export function sessionCookie(token, request, maxAge = 60 * 60 * 24 * 14) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `fricaa_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function clearSessionCookie(request) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `fricaa_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export async function createSession(db, userId, request) {
  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  const expires = new Date(Date.now() + 14 * 86400_000).toISOString();
  await db.prepare('INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES(?,?,?,?)')
    .bind(newId(), userId, tokenHash, expires).run();
  return sessionCookie(token, request);
}

export async function getAuth(request, env) {
  const token = cookieValue(request, 'fricaa_session');
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(`
    SELECT u.id,u.full_name,u.email,u.email_verified,u.role,u.status,u.points,u.xp,u.level,u.referral_code,
           u.default_avatar,u.custom_avatar_key,u.created_at,s.id AS session_id
    FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>? LIMIT 1
  `).bind(tokenHash, new Date().toISOString()).first();
  if (!row || row.status !== 'active') return null;
  return row;
}

export async function requireAuth(request, env) {
  const user = await getAuth(request, env);
  return user ? { user } : { response: fail('Please sign in to continue.', 401) };
}

export function requireAdmin(user) {
  return user?.role === 'admin';
}

export async function checkOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

export async function rateLimit(db, request, email, action, max = 10) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const emailHash = await sha256Hex(String(email || '').toLowerCase());
  const ipHash = await sha256Hex(ip);
  const row = await db.prepare(`SELECT COUNT(*) AS count FROM auth_attempts
    WHERE email_hash=? AND ip_hash=? AND action=? AND created_at > datetime('now','-15 minutes')`)
    .bind(emailHash, ipHash, action).first();
  if ((row?.count || 0) >= max) return false;
  return { emailHash, ipHash };
}

export async function recordAuthAttempt(db, keys, action, success) {
  if (!keys) return;
  await db.prepare('INSERT INTO auth_attempts(email_hash,ip_hash,action,success) VALUES(?,?,?,?)')
    .bind(keys.emailHash, keys.ipHash, action, success ? 1 : 0).run();
}

function decodeKey(value) {
  if (!value) throw new Error('APP_ENCRYPTION_KEY is not configured.');
  const raw = String(value).trim();
  if (/^[0-9a-f]{64}$/i.test(raw)) return Uint8Array.from(raw.match(/.{2}/g).map(v => parseInt(v, 16)));
  const bytes = fromBase64Url(raw.replace(/\+/g, '-').replace(/\//g, '_'));
  if (bytes.length !== 32) throw new Error('APP_ENCRYPTION_KEY must be 32 bytes (hex or base64url).');
  return bytes;
}

export async function encryptJson(env, value) {
  const keyBytes = decodeKey(env.APP_ENCRYPTION_KEY);
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(value))));
  return `${toBase64Url(iv)}.${toBase64Url(ciphertext)}`;
}

export async function decryptJson(env, value) {
  if (!value) return null;
  const [ivText, cipherText] = String(value).split('.');
  const keyBytes = decodeKey(env.APP_ENCRYPTION_KEY);
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64Url(ivText) }, key, fromBase64Url(cipherText));
  return JSON.parse(dec.decode(plaintext));
}

export async function getSetting(db, key, fallback = null) {
  const row = await db.prepare('SELECT value FROM settings WHERE key=?').bind(key).first();
  return row ? row.value : fallback;
}

export async function setSetting(db, key, value, userId = null) {
  await db.prepare(`INSERT INTO settings(key,value,updated_by,updated_at) VALUES(?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
    .bind(key, String(value), userId).run();
}

export async function audit(env, adminId, action, targetType = null, targetId = null, details = {}) {
  await env.DB.prepare(`INSERT INTO admin_audit_logs(id,admin_id,action,target_type,target_id,details_json)
    VALUES(?,?,?,?,?,?)`).bind(newId(), adminId, action, targetType, targetId, JSON.stringify(details)).run();
}

export async function notify(env, userId, title, body, kind = 'info') {
  const id = newId();
  await env.DB.prepare('INSERT INTO notifications(id,user_id,title,body,kind) VALUES(?,?,?,?,?)')
    .bind(id, userId, title, body, kind).run();
  await broadcast(env, `user:${userId}`, { type: 'notification', notification: { id, title, body, kind, created_at: new Date().toISOString() } });
}

export async function broadcast(env, channel, event) {
  try {
    if (!env.LIVE_HUB) return;
    const id = env.LIVE_HUB.idFromName(channel);
    const stub = env.LIVE_HUB.get(id);
    await stub.fetch('https://live-hub.internal/broadcast', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-fricaa-internal': env.LIVE_INTERNAL_SECRET || '' },
      body: JSON.stringify(event),
    });
  } catch (error) {
    console.error('Live broadcast failed:', error?.message || error);
  }
}

export async function verifyHmacHex(secret, message, signature) {
  if (!secret || !signature) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
  const expectedHex = [...expected].map(b => b.toString(16).padStart(2, '0')).join('');
  const a = expectedHex.toLowerCase(); const b = String(signature).replace(/^sha256=/i, '').toLowerCase();
  if (a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function safePublicUser(user) {
  return {
    id: user.id, full_name: user.full_name, email: user.email, email_verified: Number(user.email_verified || 0) === 1, role: user.role,
    points: Number(user.points || 0), xp: Number(user.xp || 0), level: Number(user.level || 1),
    referral_code: user.referral_code, default_avatar: user.default_avatar,
    custom_avatar_url: user.custom_avatar_key ? `/api/media/${encodeURIComponent(user.custom_avatar_key)}` : null,
    created_at: user.created_at,
  };
}

export async function maybeBlockMaintenance(request, env, user) {
  const active = await getSetting(env.DB, 'maintenance_enabled', 'false');
  if (active === 'true' && user?.role !== 'admin') {
    const message = await getSetting(env.DB, 'maintenance_message', 'We will be back soon.');
    return fail(message, 503, { maintenance: true });
  }
  return null;
}

export function isSafeHttpsUrl(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    if (u.port && u.port !== '443') return false;
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) return false;
    return true;
  } catch { return false; }
}

export async function uploadImage(request, env, keyPrefix, maxBytes = 2 * 1024 * 1024) {
  if (!env.AVATARS) throw new Error('R2 media bucket binding AVATARS is not configured.');
  const form = await request.formData();
  const file = form.get('file');
  if (!(file instanceof File)) throw new Error('Choose an image file.');
  if (file.size < 1 || file.size > maxBytes) throw new Error('Image must be smaller than 2 MB.');
  const mime = file.type.toLowerCase();
  const allowed = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  if (!allowed[mime]) throw new Error('Only JPG, PNG or WebP images are allowed.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const signatureOk = (mime === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8)
    || (mime === 'image/png' && bytes.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10')
    || (mime === 'image/webp' && dec.decode(bytes.slice(8, 12)) === 'WEBP');
  if (!signatureOk) throw new Error('Image file content does not match its file type.');
  const key = `${keyPrefix}/${newId()}.${allowed[mime]}`;
  await env.AVATARS.put(key, bytes, { httpMetadata: { contentType: mime, cacheControl: 'public, max-age=31536000, immutable' } });
  return key;
}

export async function postWallet(env, userId, amount, direction, entryType, description, referenceType=null, referenceId=null, createdBy=null) {
  const value = Number(amount);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Wallet amount must be a positive whole number.');
  if (!['credit','debit'].includes(direction)) throw new Error('Invalid wallet direction.');
  const delta = direction === 'credit' ? value : -value;
  const update = env.DB.prepare(`UPDATE users SET points=points+?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id=? AND status='active' AND points+?>=0`).bind(delta,userId,delta);
  const ledger = env.DB.prepare(`INSERT INTO wallet_ledger(id,user_id,entry_type,amount,balance_after,status,description,reference_type,reference_id,created_by)
    SELECT ?,id,?,?,points,'posted',?,?,?,? FROM users WHERE id=? AND changes()=1`)
    .bind(newId(),entryType,value,cleanText(description,240),referenceType,referenceId,createdBy,userId);
  const result = await env.DB.batch([update,ledger]);
  if ((result?.[0]?.meta?.changes||0)!==1 || (result?.[1]?.meta?.changes||0)!==1) throw new Error('Wallet update failed or balance is insufficient.');
  const user = await env.DB.prepare('SELECT points FROM users WHERE id=?').bind(userId).first();
  const balance = Number(user?.points||0);
  await broadcast(env,`user:${userId}`,{type:'wallet_updated',points:balance});
  return {points:balance};
}

export async function reserveOrderPoints(env, order) {
  const points=Number(order.points);
  if(!Number.isSafeInteger(points)||points<=0) throw new Error('Invalid redemption points.');
  const update=env.DB.prepare(`UPDATE users SET points=points-?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id=? AND status='active' AND points>=?`).bind(points,order.userId,points);
  const insert=env.DB.prepare(`INSERT INTO orders(id,user_id,product_id,product_title_snapshot,uid,server,points_reserved,supplier_cost_bdt,fulfillment_fee_bdt,status,fulfillment_mode)
    SELECT ?,?,?,?,?,?,?,?,?,?,? FROM users WHERE id=? AND changes()=1`)
    .bind(order.id,order.userId,order.productId,order.title,order.uid,order.server,points,Number(order.supplierCost||0),Number(order.fulfillmentFee||0),order.status,order.mode,order.userId);
  const ledger=env.DB.prepare(`INSERT INTO wallet_ledger(id,user_id,entry_type,amount,balance_after,status,description,reference_type,reference_id)
    SELECT ?,id,'debit',?,points,'posted',?,'order',? FROM users WHERE id=? AND changes()=1`)
    .bind(newId(),points,`Points reserved for order ${order.id}`,order.id,order.userId);
  const result=await env.DB.batch([update,insert,ledger]);
  if((result?.[0]?.meta?.changes||0)!==1||(result?.[1]?.meta?.changes||0)!==1||(result?.[2]?.meta?.changes||0)!==1) throw new Error('Insufficient points or order could not be reserved.');
  const user=await env.DB.prepare('SELECT points FROM users WHERE id=?').bind(order.userId).first();
  const balance=Number(user?.points||0);
  await broadcast(env,`user:${order.userId}`,{type:'wallet_updated',points:balance});
  return {points:balance};
}

export async function refundOrderPoints(env, order, adminId) {
  const updateOrder = env.DB.prepare(`UPDATE orders SET status='refunded',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id=? AND status NOT IN ('completed','refunded')`).bind(order.id);
  const updateUser = env.DB.prepare(`UPDATE users SET points=points+?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id=? AND changes()=1`).bind(order.points_reserved, order.user_id);
  const insertLedger = env.DB.prepare(`INSERT INTO wallet_ledger(id,user_id,entry_type,amount,balance_after,status,description,reference_type,reference_id,created_by)
    SELECT ?,id,'refund',?,points,'posted',?,'order',?,? FROM users WHERE id=? AND changes()=1`)
    .bind(newId(), order.points_reserved, `Refund for order ${order.id}`, order.id, adminId, order.user_id);
  const results = await env.DB.batch([updateOrder, updateUser, insertLedger]);
  if ((results?.[0]?.meta?.changes || 0) !== 1 || (results?.[1]?.meta?.changes || 0) !== 1 || (results?.[2]?.meta?.changes || 0) !== 1) {
    throw new Error('Order was already completed/refunded or points could not be returned.');
  }
  const updated = await env.DB.prepare('SELECT points FROM users WHERE id=?').bind(order.user_id).first();
  await broadcast(env, `user:${order.user_id}`, { type: 'wallet_updated', points: Number(updated?.points || 0) });
  return Number(updated?.points || 0);
}
