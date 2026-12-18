import {
  AVATARS, json, fail, readJson, cleanText, isValidEmail, newId, randomToken,
  sha256Hex, hashPassword, verifyPassword, createSession, getAuth, requireAuth,
  requireAdmin, checkOrigin, rateLimit, recordAuthAttempt, clearSessionCookie,
  encryptJson, decryptJson, getSetting, setSetting, audit, notify, broadcast,
  verifyHmacHex, safePublicUser, maybeBlockMaintenance, isSafeHttpsUrl,
  uploadImage, postWallet, reserveOrderPoints, refundOrderPoints,
} from '../_lib.js';

const now = () => new Date().toISOString();
const integer = (v, min = 0, max = 10_000_000) => Number.isSafeInteger(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : null;
const bool = v => v === true || v === 1 || v === '1' || v === 'true';
const obj = v => { try { return JSON.parse(v || '{}'); } catch { return {}; } };

async function verifyTurnstile(token, request, env) {
  if (!env.TURNSTILE_SECRET_KEY) return true;
  if (!token) return false;
  const form = new FormData(); form.set('secret', env.TURNSTILE_SECRET_KEY); form.set('response', token);
  form.set('remoteip', request.headers.get('cf-connecting-ip') || '');
  try { const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form }); return (await r.json()).success === true; }
  catch { return false; }
}


async function issueEmailVerification(env, request, user) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return false;
  const token = randomToken(32), hash = await sha256Hex(token), expires = new Date(Date.now()+24*60*60*1000).toISOString();
  await env.DB.prepare('INSERT INTO email_verification_tokens(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(hash,user.id,expires).run();
  const origin = env.APP_ORIGIN || new URL(request.url).origin;
  const link = `${origin}/?verify=${encodeURIComponent(token)}`;
  const response = await fetch('https://api.resend.com/emails', {
    method:'POST', headers:{'authorization':`Bearer ${env.RESEND_API_KEY}`,'content-type':'application/json'},
    body:JSON.stringify({from:env.EMAIL_FROM,to:[user.email],subject:'Verify your Fricaa email',html:`<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px;color:#222"><h2>Welcome to Fricaa</h2><p>Confirm your email address to unlock missions and rewards.</p><p><a href="${link}" style="background:#e84752;color:#fff;padding:12px 18px;border-radius:9px;text-decoration:none">Verify email</a></p><p>This link expires in 24 hours. If you did not create this account, ignore this email.</p></div>`})
  });
  if (!response.ok) { console.error('Email verification send failed:', await response.text()); return false; }
  return true;
}

async function verifyGoogleCredential(credential, clientId) {
  if (!credential || !clientId) throw new Error('Google sign-in is not configured.');
  const parts = credential.split('.'); if (parts.length !== 3) throw new Error('Invalid Google credential.');
  const decode = t => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(t.length/4)*4,'=')), c => c.charCodeAt(0))));
  const header = decode(parts[0]), claims = decode(parts[1]);
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported Google credential.');
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs', { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!r.ok) throw new Error('Google verification service is unavailable.');
  const jwk = (await r.json()).keys?.find(k => k.kid === header.kid); if (!jwk) throw new Error('Google signing key not found.');
  const key = await crypto.subtle.importKey('jwk', jwk, { name:'RSASSA-PKCS1-v1_5', hash:'SHA-256' }, false, ['verify']);
  const sig = Uint8Array.from(atob(parts[2].replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(parts[2].length/4)*4,'=')), c => c.charCodeAt(0));
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid || !['accounts.google.com','https://accounts.google.com'].includes(claims.iss) || claims.aud !== clientId || !claims.sub || !claims.email || claims.email_verified !== true || Number(claims.exp)*1000 <= Date.now()) throw new Error('Google sign-in could not be verified.');
  return claims;
}

async function referralCode(db) {
  for (let i=0;i<8;i++) { const c=`FR${randomToken(7).replace(/[^a-z0-9]/gi,'').toUpperCase().slice(0,8)}`; if (!await db.prepare('SELECT id FROM users WHERE referral_code=?').bind(c).first()) return c; }
  return `FR${newId().replace(/-/g,'').slice(0,8).toUpperCase()}`;
}
async function newUser(env, { name,email,passwordHash=null,googleSub=null,verified=0,refCode=null }) {
  const id=newId(), code=await referralCode(env.DB); let ref=null;
  if(refCode){ const row=await env.DB.prepare("SELECT id FROM users WHERE referral_code=? AND status='active'").bind(String(refCode).toUpperCase()).first(); if(row && row.id!==id) ref=row.id; }
  await env.DB.prepare('INSERT INTO users(id,full_name,email,password_hash,google_sub,email_verified,referral_code,referred_by) VALUES(?,?,?,?,?,?,?,?)').bind(id,name,email,passwordHash,googleSub,verified,code,ref).run();
  return env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first();
}
async function stats(env){
  const [u,a,o,p,m]=await Promise.all([
    env.DB.prepare('SELECT COUNT(*) n FROM users').first(),env.DB.prepare("SELECT COUNT(*) n FROM users WHERE status='active'").first(),
    env.DB.prepare('SELECT COUNT(*) n FROM orders').first(),env.DB.prepare('SELECT COUNT(*) n FROM products WHERE active=1').first(),
    env.DB.prepare('SELECT COUNT(*) n FROM missions WHERE active=1').first(),
  ]); return {users:+(u?.n||0),active_users:+(a?.n||0),orders:+(o?.n||0),products:+(p?.n||0),missions:+(m?.n||0)};
}
async function publicBootstrap(env){
  const keys=['site_name','site_tagline','maintenance_enabled','maintenance_message','announcement_enabled','announcement_title','announcement_body','fulfillment_mode','support_enabled'];
  const settings=Object.fromEntries(await Promise.all(keys.map(async k=>[k,await getSetting(env.DB,k,'')])));
  const products=await env.DB.prepare(`SELECT id,category,title,description,sku,diamonds,points_price,image_url,metadata_json FROM products WHERE active=1 AND (starts_at IS NULL OR starts_at<=?) AND (ends_at IS NULL OR ends_at>=?) ORDER BY sort_order,created_at DESC LIMIT 60`).bind(now(),now()).all();
  return {settings,products:products.results||[],stats:await stats(env)};
}
async function userDashboard(env,u){
  const [tx,orders,notifications,refs,earned]=await Promise.all([
    env.DB.prepare('SELECT id,entry_type,amount,balance_after,status,description,created_at FROM wallet_ledger WHERE user_id=? ORDER BY created_at DESC LIMIT 8').bind(u.id).all(),
    env.DB.prepare('SELECT id,product_title_snapshot,uid,server,points_reserved,status,fulfillment_mode,created_at,updated_at FROM orders WHERE user_id=? ORDER BY created_at DESC LIMIT 6').bind(u.id).all(),
    env.DB.prepare('SELECT id,title,body,kind,read_at,created_at FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 8').bind(u.id).all(),
    env.DB.prepare('SELECT COUNT(*) n FROM users WHERE referred_by=?').bind(u.id).first(),
    env.DB.prepare("SELECT COALESCE(SUM(amount),0) total FROM wallet_ledger WHERE user_id=? AND entry_type IN ('credit','mission','referral') AND status='posted'").bind(u.id).first(),
  ]);
  return {user:safePublicUser(u),wallet:{points:+u.points,xp:+u.xp,level:+u.level,total_earned:+(earned?.total||0)},transactions:tx.results||[],orders:orders.results||[],notifications:notifications.results||[],referrals:{code:u.referral_code,count:+(refs?.n||0)}};
}
async function adminStats(env){
  const [users,orders,revenue,cost,liability,recent,logs,trend]=await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) total,SUM(status='active') active,SUM(status='banned') banned FROM users`).first(),
    env.DB.prepare(`SELECT COUNT(*) total,SUM(status='completed') completed,SUM(status IN ('pending_approval','approved','processing')) pending FROM orders`).first(),
    env.DB.prepare(`SELECT COALESCE(SUM(amount_bdt),0) total,COALESCE(SUM(status='paid' AND amount_bdt),0) paid,COALESCE(SUM(status='verified' AND amount_bdt),0) verified FROM revenue_records WHERE status IN ('verified','paid')`).first(),
    env.DB.prepare("SELECT COALESCE(SUM(supplier_cost_bdt+fulfillment_fee_bdt),0) total FROM orders WHERE status='completed'").first(),
    env.DB.prepare('SELECT COALESCE(SUM(points),0) total FROM users').first(),
    env.DB.prepare('SELECT o.id,o.product_title_snapshot,o.uid,o.points_reserved,o.status,o.created_at,u.full_name,u.email FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.created_at DESC LIMIT 8').all(),
    env.DB.prepare('SELECT id,action,target_type,target_id,details_json,created_at FROM admin_audit_logs ORDER BY created_at DESC LIMIT 12').all(),
    env.DB.prepare("SELECT substr(created_at,1,10) day,SUM(amount_bdt) revenue FROM revenue_records WHERE status IN ('verified','paid') AND created_at>=datetime('now','-6 days') GROUP BY substr(created_at,1,10) ORDER BY day").all(),
  ]);
  const gross=+(revenue?.total||0),supplier=+(cost?.total||0),points=+(liability?.total||0),pointsPerBdt=integer(await getSetting(env.DB,'points_per_bdt','10'),1,100000)||10;
  const liabilityBdt=Math.ceil(points/pointsPerBdt);
  const sales=await env.DB.prepare("SELECT COALESCE(SUM(points_reserved),0) points FROM orders WHERE status='completed'").first();
  return {users:users||{},orders:orders||{},revenue:revenue||{},supplier_cost_bdt:supplier,points_per_bdt:pointsPerBdt,completed_sales_bdt:Math.floor(+(sales?.points||0)/pointsPerBdt),outstanding_liability_bdt:liabilityBdt,estimated_profit_bdt:gross-supplier-liabilityBdt,outstanding_points:points,recent_orders:recent.results||[],recent_logs:logs.results||[],daily_revenue:trend.results||[]};
}
async function supplierConfig(env){const r=await env.DB.prepare("SELECT value FROM settings WHERE key='supplier_config_enc'").first();if(!r?.value)return null;try{return await decryptJson(env,r.value);}catch{return null;}}
async function saveSupplier(env,cfg,adminId){if(cfg.endpoint&&!isSafeHttpsUrl(cfg.endpoint))throw new Error('Supplier endpoint must be HTTPS on a public hostname with no custom port.');await setSetting(env.DB,'supplier_config_enc',await encryptJson(env,cfg),adminId);await audit(env,adminId,'supplier_config_updated','supplier','primary',{endpoint_set:!!cfg.endpoint,token_set:!!cfg.api_key,enabled:!!cfg.enabled});}
async function sendTopup(env,order,product,cfg){
  if(!cfg?.enabled||!cfg.endpoint||!cfg.api_key)throw new Error('Automatic delivery is not configured.');
  if(!isSafeHttpsUrl(cfg.endpoint))throw new Error('Supplier endpoint is not a permitted HTTPS URL.');
  const r=await fetch(cfg.endpoint,{method:'POST',redirect:'error',headers:{'content-type':'application/json','authorization':`Bearer ${cfg.api_key}`,'x-idempotency-key':order.id},body:JSON.stringify({order_id:order.id,uid:order.uid,server:order.server,product_sku:product.sku,product_title:product.title})});
  const raw=await r.text();let data={};try{data=JSON.parse(raw);}catch{}
  if(!r.ok)throw new Error(`Supplier returned HTTP ${r.status}.`);
  const s=String(data.status||'').toLowerCase();
  if(['success','completed'].includes(s)){
    await env.DB.prepare("UPDATE orders SET status='completed',supplier_reference=?,updated_at=? WHERE id=? AND status IN ('processing','approved')").bind(cleanText(data.transaction_id||data.reference,120),now(),order.id).run();
    await notify(env,order.user_id,'Top-up completed',`${order.product_title_snapshot} has been delivered.`,'success');await broadcast(env,'global',{type:'order_updated',order_id:order.id,status:'completed'});return 'completed';
  }
  if(['pending','processing'].includes(s)){await env.DB.prepare("UPDATE orders SET status='processing',supplier_reference=?,updated_at=? WHERE id=?").bind(cleanText(data.transaction_id||data.reference,120),now(),order.id).run();return 'processing';}
  throw new Error(cleanText(data.message||data.error||'Supplier did not confirm the top-up.',240));
}
async function referralAward(env,userId){
  const u=await env.DB.prepare('SELECT referred_by FROM users WHERE id=?').bind(userId).first();if(!u?.referred_by)return;
  const amount=integer(await getSetting(env.DB,'referral_reward_points','25'),0,100000)||0;if(!amount)return;
  const r=await env.DB.prepare('INSERT OR IGNORE INTO referral_awards(id,referrer_id,referred_user_id,reward_points) VALUES(?,?,?,?)').bind(newId(),u.referred_by,userId,amount).run();
  if((r.meta?.changes||0)!==1)return;
  try{await postWallet(env,u.referred_by,amount,'credit','referral','Referral reward for a verified mission','referral',userId);await notify(env,u.referred_by,'Referral reward received',`${amount} points added for a completed referral.`,'success');}catch(e){console.error('Referral award:',e?.message);}
}
async function awardMission(env,attempt,conversionId,revenueBdt=0){
  const m=await env.DB.prepare('SELECT * FROM missions WHERE id=? AND active=1').bind(attempt.mission_id).first();if(!m)throw new Error('Mission is no longer active.');
  const reward=+m.reward_points,revenue=integer(revenueBdt,0,10_000_000)??+m.expected_revenue_bdt,completionId=newId();
  const insert=env.DB.prepare("INSERT OR IGNORE INTO mission_completions(id,user_id,mission_id,provider_conversion_id,reward_points,revenue_bdt,status) VALUES(?,?,?,?,?,?,'approved')").bind(completionId,attempt.user_id,attempt.mission_id,conversionId,reward,revenue);
  const update=env.DB.prepare('UPDATE users SET points=points+?,xp=xp+?,updated_at=? WHERE id=? AND changes()=1').bind(reward,Math.max(1,Math.floor(reward/5)),now(),attempt.user_id);
  const ledger=env.DB.prepare("INSERT INTO wallet_ledger(id,user_id,entry_type,amount,balance_after,status,description,reference_type,reference_id) SELECT ?,id,'mission',?,points,'posted',?,'mission',? FROM users WHERE id=? AND changes()=1").bind(newId(),Math.max(1,reward),`Completed mission: ${m.title}`,completionId,attempt.user_id);
  const revenueInsert=env.DB.prepare("INSERT OR IGNORE INTO revenue_records(id,provider_id,mission_id,user_id,conversion_id,amount_bdt,status,source) SELECT ?,?,?,?,?,?,'verified','provider' WHERE changes()=1").bind(newId(),m.provider_id,m.id,attempt.user_id,conversionId,revenue);
  const attemptUpdate=env.DB.prepare("UPDATE mission_attempts SET status='approved' WHERE id=?").bind(attempt.id);
  const result=await env.DB.batch([insert,update,ledger,revenueInsert,attemptUpdate]);if((result[0]?.meta?.changes||0)!==1)return {duplicate:true};
  const fresh=await env.DB.prepare('SELECT points,xp FROM users WHERE id=?').bind(attempt.user_id).first();const level=1+Math.floor(Math.sqrt(Math.max(0,+fresh.xp)/250));
  await env.DB.prepare('UPDATE users SET level=? WHERE id=?').bind(level,attempt.user_id).run();
  await notify(env,attempt.user_id,'Mission completed',`${m.title}: ${reward} points added to your wallet.`,'success');await broadcast(env,'global',{type:'mission_completed',mission_id:m.id});if(m.provider_id && revenue>0) await referralAward(env,attempt.user_id);
  return {duplicate:false,points:+fresh.points,level};
}
async function handlePostback(context,slug){
  const {request,env}=context,raw=await request.text();if(raw.length>20000)return fail('Payload too large.',413);
  const p=await env.DB.prepare('SELECT * FROM providers WHERE slug=? AND enabled=1').bind(slug).first();if(!p?.secret_enc)return fail('Provider is not active.',404);
  let cfg;try{cfg=await decryptJson(env,p.secret_enc);}catch{return fail('Provider secret is unavailable.',503);}
  const sig=request.headers.get('x-fricaa-signature')||request.headers.get('x-signature');if(!await verifyHmacHex(cfg.webhook_secret,raw,sig))return fail('Invalid callback signature.',401);
  let body;try{body=JSON.parse(raw);}catch{return fail('Invalid callback JSON.');}
  const attemptId=cleanText(body.attempt_id,80),conversionId=cleanText(body.conversion_id,160),status=cleanText(body.status,20).toLowerCase();
  if(!attemptId||!conversionId||!['approved','rejected','pending'].includes(status))return fail('Callback fields are incomplete.');
  const a=await env.DB.prepare('SELECT a.id,a.user_id,a.mission_id,a.status,m.provider_id FROM mission_attempts a JOIN missions m ON m.id=a.mission_id WHERE a.id=?').bind(attemptId).first();if(!a||a.provider_id!==p.id)return fail('Mission attempt not found.',404);
  if(status==='pending'){await env.DB.prepare("UPDATE mission_attempts SET status='pending' WHERE id=? AND status='started'").bind(a.id).run();return json({ok:true,pending:true});}
  if(status==='rejected'){await env.DB.prepare("UPDATE mission_attempts SET status='rejected' WHERE id=?").bind(a.id).run();return json({ok:true,rejected:true});}
  const result=await awardMission(env,a,conversionId,body.revenue_bdt);return json({ok:true,duplicate:result.duplicate});
}
async function adminGuard(context){const auth=await requireAuth(context.request,context.env);if(auth.response)return {response:auth.response};if(!requireAdmin(auth.user))return {response:fail('Admin access required.',403)};return {user:auth.user};}
async function handleMedia(context,keyParts){
  const key=decodeURIComponent(keyParts.join('/'));if(!/^(avatars|products)\/[a-zA-Z0-9/_-]+\.(jpg|png|webp)$/.test(key))return new Response('Not found',{status:404});
  const object=await context.env.AVATARS?.get(key);if(!object)return new Response('Not found',{status:404});
  const h=new Headers();object.writeHttpMetadata(h);h.set('etag',object.httpEtag);h.set('cache-control','public, max-age=31536000, immutable');h.set('x-content-type-options','nosniff');return new Response(object.body,{headers:h});
}

export async function onRequest(context){
  const {request,env}=context,url=new URL(request.url),method=request.method.toUpperCase();
  const parts=url.pathname.replace(/^\/api\/?/,'').split('/').filter(Boolean).map(decodeURIComponent);
  try{
    if(!['GET','HEAD'].includes(method)&&!await checkOrigin(request))return fail('Cross-origin request blocked.',403);
    if(parts[0]==='health')return json({ok:true,service:'fricaa-api',time:now()});
    if(parts[0]==='media'&&method==='GET')return handleMedia(context,parts.slice(1));
    if(parts[0]==='postbacks'&&method==='POST'&&parts[1])return handlePostback(context,parts[1]);

    if(parts[0]==='admin'&&parts[1]==='bootstrap'&&method==='POST'){
      if(await env.DB.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").first())return fail('An administrator already exists.',409);
      if(!env.ADMIN_BOOTSTRAP_SECRET||request.headers.get('x-fricaa-bootstrap')!==env.ADMIN_BOOTSTRAP_SECRET)return fail('Invalid bootstrap secret.',401);
      const b=await readJson(request),email=cleanText(b.email,254).toLowerCase(),u=await env.DB.prepare('SELECT id,email,email_verified FROM users WHERE email=?').bind(email).first();
      if(!u||(env.ADMIN_EMAIL&&u.email.toLowerCase()!==env.ADMIN_EMAIL.toLowerCase()))return fail('Create an account using the configured admin email first.',404);if(!u.email_verified)return fail('Verify the admin email first, then bootstrap admin access.',403);
      await env.DB.prepare("UPDATE users SET role='admin',updated_at=? WHERE id=?").bind(now(),u.id).run();await audit(env,u.id,'initial_admin_bootstrap','user',u.id,{email});return json({ok:true,message:'Admin role enabled. Sign in again.'});
    }
    if(parts[0]==='auth'&&parts[1]==='verify'&&method==='POST'){
      const b=await readJson(request),token=cleanText(b.token,200);if(!token)return fail('Verification token is missing.');
      const row=await env.DB.prepare('SELECT token_hash,user_id,expires_at,used_at FROM email_verification_tokens WHERE token_hash=?').bind(await sha256Hex(token)).first();
      if(!row||row.used_at||row.expires_at<now())return fail('Verification link is invalid or expired.',400);
      await env.DB.batch([env.DB.prepare('UPDATE users SET email_verified=1,updated_at=? WHERE id=?').bind(now(),row.user_id),env.DB.prepare('UPDATE email_verification_tokens SET used_at=? WHERE token_hash=? AND used_at IS NULL').bind(now(),row.token_hash)]);
      await broadcast(env,`user:${row.user_id}`,{type:'profile_updated'});return json({ok:true,message:'Email verified successfully.'});
    }
    if(parts[0]==='auth'&&parts[1]==='register'&&method==='POST'){
      const b=await readJson(request),name=cleanText(b.full_name,80),email=cleanText(b.email,254).toLowerCase(),pass=String(b.password||''),confirm=String(b.confirm_password||'');
      if(!await verifyTurnstile(b.turnstile_token,request,env))return fail('Complete the security check.');
      if(name.length<2||!isValidEmail(email)||pass.length<10||pass.length>128||pass!==confirm)return fail('Check your name, email and matching password (10–128 characters).');
      const limit=await rateLimit(env.DB,request,email,'register',5);if(!limit)return fail('Too many attempts. Try later.',429);
      if(await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first()){await recordAuthAttempt(env.DB,limit,'register',false);return fail('An account with this email already exists.',409);}
      const u=await newUser(env,{name,email,passwordHash:await hashPassword(pass),refCode:cleanText(b.referral_code,32)});await recordAuthAttempt(env.DB,limit,'register',true);
      const verificationSent=await issueEmailVerification(env,request,u);
      return json({ok:true,user:safePublicUser(u),email_verification_sent:verificationSent},201,{'set-cookie':await createSession(env.DB,u.id,request)});
    }
    if(parts[0]==='auth'&&parts[1]==='login'&&method==='POST'){
      const b=await readJson(request),email=cleanText(b.email,254).toLowerCase(),pass=String(b.password||'');if(!await verifyTurnstile(b.turnstile_token,request,env))return fail('Complete the security check.');
      const limit=await rateLimit(env.DB,request,email,'login',10);if(!limit)return fail('Too many login attempts. Try again in 15 minutes.',429);
      const u=await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first(),valid=u&&u.password_hash&&await verifyPassword(pass,u.password_hash);await recordAuthAttempt(env.DB,limit,'login',!!valid);
      if(!valid||u.status!=='active')return fail('Email/password is incorrect or account unavailable.',401);
      return json({ok:true,user:safePublicUser(u)},200,{'set-cookie':await createSession(env.DB,u.id,request)});
    }
    if(parts[0]==='auth'&&parts[1]==='admin-login'&&method==='POST'){
      const b=await readJson(request),email=cleanText(b.email,254).toLowerCase(),pass=String(b.password||'');
      if(!await verifyTurnstile(b.turnstile_token,request,env))return fail('Complete the security check.');
      const limit=await rateLimit(env.DB,request,email,'admin-login',5);
      if(!limit)return fail('Too many administrator login attempts. Try again in 15 minutes.',429);
      const u=await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
      const valid=!!(u&&u.password_hash&&await verifyPassword(pass,u.password_hash)&&u.role==='admin'&&u.status==='active');
      await recordAuthAttempt(env.DB,limit,'admin-login',valid);
      if(!valid)return fail('Administrator email or password is incorrect.',401);
      return json({ok:true,user:safePublicUser(u)},200,{'set-cookie':await createSession(env.DB,u.id,request)});
    }
    if(parts[0]==='auth'&&parts[1]==='admin-google'&&method==='POST'){
      const b=await readJson(request);
      if(!await verifyTurnstile(b.turnstile_token,request,env))return fail('Complete the security check.');
      const claims=await verifyGoogleCredential(b.credential,env.GOOGLE_CLIENT_ID),email=cleanText(claims.email,254).toLowerCase();
      const limit=await rateLimit(env.DB,request,email,'admin-google',5);
      if(!limit)return fail('Too many administrator sign-in attempts. Try again in 15 minutes.',429);
      const u=await env.DB.prepare("SELECT * FROM users WHERE email=? AND role='admin' LIMIT 1").bind(email).first();
      const valid=!!(u&&u.status==='active'&&(!u.google_sub||u.google_sub===claims.sub));
      await recordAuthAttempt(env.DB,limit,'admin-google',valid);
      if(!valid)return fail('This Google account is not an active Fricaa administrator.',403);
      await env.DB.prepare('UPDATE users SET google_sub=?,email_verified=1,updated_at=? WHERE id=?').bind(claims.sub,now(),u.id).run();
      return json({ok:true,user:safePublicUser({...u,google_sub:claims.sub,email_verified:1})},200,{'set-cookie':await createSession(env.DB,u.id,request)});
    }
    if(parts[0]==='auth'&&parts[1]==='google'&&method==='POST'){
      const b=await readJson(request),claims=await verifyGoogleCredential(b.credential,env.GOOGLE_CLIENT_ID),email=cleanText(claims.email,254).toLowerCase();
      let u=await env.DB.prepare('SELECT * FROM users WHERE google_sub=? OR email=? LIMIT 1').bind(claims.sub,email).first();
      if(!u)u=await newUser(env,{name:cleanText(claims.name||email.split('@')[0],80),email,googleSub:claims.sub,verified:1,refCode:cleanText(b.referral_code,32)});
      else{if(u.status!=='active')return fail('This account is unavailable.',403);if(u.google_sub&&u.google_sub!==claims.sub)return fail('This email is linked to another Google account.',409);await env.DB.prepare('UPDATE users SET google_sub=?,email_verified=1,updated_at=? WHERE id=?').bind(claims.sub,now(),u.id).run();u.google_sub=claims.sub;}
      return json({ok:true,user:safePublicUser(u)},200,{'set-cookie':await createSession(env.DB,u.id,request)});
    }
    if(parts[0]==='auth'&&parts[1]==='logout'&&method==='POST'){
      const match=(request.headers.get('cookie')||'').match(/(?:^|;\s*)fricaa_session=([^;]+)/);if(match)await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256Hex(match[1])).run();return json({ok:true},200,{'set-cookie':clearSessionCookie(request)});
    }
    if(parts[0]==='public'&&parts[1]==='bootstrap'&&method==='GET')return json({ok:true,...await publicBootstrap(env),google_client_id:env.GOOGLE_CLIENT_ID||'',turnstile_site_key:env.TURNSTILE_SITE_KEY||''});

    const auth=await getAuth(request,env);
    if(parts[0]==='realtime'&&method==='GET'){
      if(!await checkOrigin(request))return fail('Cross-origin live connection blocked.',403);
      if(!env.LIVE_HUB)return fail('Live updates are not configured.',503);
      const channel=cleanText(parts[1]||'global',100);
      if(channel!=='global'&&!auth)return fail('Sign in required.',401);
      if(channel==='admins'&&auth?.role!=='admin')return fail('Admin live channel is restricted.',403);
      if(channel!=='global'&&channel!=='admins'&&channel!==`user:${auth?.id}`&&!channel.startsWith('ticket:'))return fail('Invalid channel.',400);
      if(channel.startsWith('ticket:')){const t=await env.DB.prepare('SELECT user_id FROM support_tickets WHERE id=?').bind(channel.slice(7)).first();if(!t||(t.user_id!==auth.id&&auth.role!=='admin'))return fail('Ticket access denied.',403);}
      const stub=env.LIVE_HUB.get(env.LIVE_HUB.idFromName(channel)),h=new Headers(request.headers);h.set('x-fricaa-user-id',auth?.id||'public');h.set('x-fricaa-role',auth?.role||'guest');
      return stub.fetch(new Request(`https://live-hub.internal/connect?channel=${encodeURIComponent(channel)}`,{method:'GET',headers:h}));
    }

    if(parts[0]==='admin')return handleAdmin(context,parts,method,url,auth);
    if(!auth)return fail('Please sign in to continue.',401);
    const maintenance=await maybeBlockMaintenance(request,env,auth);if(maintenance)return maintenance;
    return handleUser(context,parts,method,url,auth);
  }catch(error){
    console.error('Fricaa API error:',error?.stack||error);const m=cleanText(error?.message||'Unexpected error.',240);
    return fail(m==='Invalid JSON body.'||m.includes('body too large')?m:'Something went wrong. Check the configuration and try again.',500);
  }
}

async function handleAdmin(context,parts,method,url,auth){
  const {request,env}=context;const guard=await requireAuth(request,env);if(guard.response)return guard.response;
  const admin=guard.user;if(!requireAdmin(admin))return fail('Admin access required.',403);
  if(parts[1]==='overview'&&method==='GET')return json({ok:true,data:await adminStats(env)});
  if(parts[1]==='analytics'&&method==='GET'){
    const [providers,missions,products,wallet]=await Promise.all([
      env.DB.prepare(`SELECT p.name,p.kind,COUNT(r.id) conversions,COALESCE(SUM(r.amount_bdt),0) revenue_bdt FROM providers p LEFT JOIN revenue_records r ON r.provider_id=p.id AND r.status IN ('verified','paid') GROUP BY p.id ORDER BY revenue_bdt DESC`).all(),
      env.DB.prepare(`SELECT m.title,m.category,COUNT(c.id) completions,COALESCE(SUM(c.reward_points),0) points_paid,COALESCE(SUM(c.revenue_bdt),0) revenue_bdt FROM missions m LEFT JOIN mission_completions c ON c.mission_id=m.id AND c.status='approved' GROUP BY m.id ORDER BY completions DESC LIMIT 20`).all(),
      env.DB.prepare(`SELECT product_title_snapshot title,COUNT(*) orders,COALESCE(SUM(supplier_cost_bdt),0) supplier_cost_bdt FROM orders WHERE status='completed' GROUP BY product_title_snapshot ORDER BY orders DESC LIMIT 10`).all(),
      env.DB.prepare(`SELECT COALESCE(SUM(points),0) points_liability,COUNT(*) users FROM users WHERE status='active'`).first(),
    ]);return json({ok:true,providers:providers.results||[],missions:missions.results||[],products:products.results||[],wallet:wallet||{}});
  }
  if(parts[1]==='users'&&method==='GET'&&parts.length===2){
    const q=cleanText(url.searchParams.get('q'),80),limit=Math.min(100,Math.max(10,integer(url.searchParams.get('limit'),10,100)||30));
    const r=q?await env.DB.prepare('SELECT id,full_name,email,email_verified,role,status,points,xp,level,referral_code,created_at FROM users WHERE email LIKE ? OR full_name LIKE ? ORDER BY created_at DESC LIMIT ?').bind(`%${q}%`,`%${q}%`,limit).all():await env.DB.prepare('SELECT id,full_name,email,email_verified,role,status,points,xp,level,referral_code,created_at FROM users ORDER BY created_at DESC LIMIT ?').bind(limit).all();
    return json({ok:true,users:r.results||[]});
  }
  if(parts[1]==='users'&&parts[2]&&method==='GET'){
    const id=parts[2];const [u,tx,orders]=await Promise.all([
      env.DB.prepare('SELECT id,full_name,email,role,status,points,xp,level,referral_code,referred_by,default_avatar,custom_avatar_key,created_at,updated_at FROM users WHERE id=?').bind(id).first(),
      env.DB.prepare('SELECT * FROM wallet_ledger WHERE user_id=? ORDER BY created_at DESC LIMIT 30').bind(id).all(),
      env.DB.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC LIMIT 30').bind(id).all(),
    ]);if(!u)return fail('User not found.',404);return json({ok:true,user:u,transactions:tx.results||[],orders:orders.results||[]});
  }
  if(parts[1]==='users'&&parts[2]&&method==='PATCH'){
    const id=parts[2],b=await readJson(request),target=await env.DB.prepare('SELECT id,role,status FROM users WHERE id=?').bind(id).first();if(!target)return fail('User not found.',404);
    if(target.role==='admin')return fail('Administrator accounts are protected from user-management actions.',403);
    if(['active','banned'].includes(b.status)){
      await env.DB.prepare('UPDATE users SET status=?,updated_at=? WHERE id=?').bind(b.status,now(),id).run();
      if(b.status==='banned')await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();
      await audit(env,admin.id,`user_${b.status}`,'user',id);await notify(env,id,b.status==='banned'?'Account suspended':'Account restored',b.status==='banned'?'Your account has been suspended. Contact support for assistance.':'Your account is active again.','warning');
    }
    if(b.points_delta!==undefined){const delta=integer(Math.abs(Number(b.points_delta)),1,1_000_000);if(delta===null||!Number.isInteger(Number(b.points_delta)))return fail('Points adjustment must be a whole number.');
      const result=await postWallet(env,id,delta,Number(b.points_delta)>=0?'credit':'debit',Number(b.points_delta)>=0?'adjustment':'debit',cleanText(b.reason||'Admin wallet adjustment',160),'admin_adjustment',newId(),admin.id);
      await audit(env,admin.id,'user_points_adjusted','user',id,{delta:Number(b.points_delta),balance:result.points});await notify(env,id,'Wallet updated',`${Math.abs(Number(b.points_delta))} points ${Number(b.points_delta)>=0?'added':'deducted'} by admin.`,'info');
    }
    if(b.level!==undefined){const level=integer(b.level,1,10000);if(level===null)return fail('Level must be between 1 and 10,000.');const xp=Math.max(0,(level-1)*(level-1)*250);await env.DB.prepare('UPDATE users SET level=?,xp=?,updated_at=? WHERE id=?').bind(level,xp,now(),id).run();await audit(env,admin.id,'user_level_set','user',id,{level,xp});await notify(env,id,'Player level updated',`Your account level was set to ${level}.`,'info');}
    await broadcast(env,'admins',{type:'user_updated',user_id:id});return json({ok:true});
  }

  if(parts[1]==='products'&&method==='GET'){
    const r=await env.DB.prepare('SELECT * FROM products ORDER BY sort_order,created_at DESC').all();return json({ok:true,products:r.results||[]});
  }
  if(parts[1]==='products'&&method==='POST'){
    const b=await readJson(request),title=cleanText(b.title,100),category=cleanText(b.category,60),points=integer(b.points_price,0,10_000_000),cost=integer(b.supplier_cost_bdt||0,0,10_000_000);
    if(title.length<2||!category||points===null||cost===null)return fail('Product title, category and valid price fields are required.');
    const image=cleanText(b.image_url,500);if(image&&!image.startsWith('/api/media/products/')&&!isSafeHttpsUrl(image))return fail('Product image must be uploaded or HTTPS.');
    const ppb=integer(await getSetting(env.DB,'points_per_bdt','10'),1,100000)||10,fee=integer(await getSetting(env.DB,'fulfillment_fee_bdt','2'),0,100000)||0,minProfit=integer(await getSetting(env.DB,'minimum_profit_bdt','5'),0,100000)||0;
    const minimumPoints=(cost+fee+minProfit)*ppb;if(points<minimumPoints)return fail(`Minimum price for this cost and margin is ${minimumPoints} points. Adjust the price or supplier cost.`);
    const id=newId();await env.DB.prepare(`INSERT INTO products(id,category,title,description,sku,diamonds,points_price,supplier_cost_bdt,image_url,metadata_json,active,sort_order,starts_at,ends_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(id,category,title,cleanText(b.description,500),cleanText(b.sku,80),integer(b.diamonds||0,0,1_000_000),points,cost,image,JSON.stringify(b.metadata||{}),bool(b.active)?1:0,integer(b.sort_order||100,0,100000),b.starts_at||null,b.ends_at||null).run();
    await audit(env,admin.id,'product_created','product',id,{title,category,points_price:points});await broadcast(env,'global',{type:'products_updated'});return json({ok:true,id},201);
  }
  if(parts[1]==='products'&&parts[2]&&method==='PATCH'){
    const id=parts[2],b=await readJson(request),old=await env.DB.prepare('SELECT * FROM products WHERE id=?').bind(id).first();if(!old)return fail('Product not found.',404);
    const f={category:cleanText(b.category??old.category,60),title:cleanText(b.title??old.title,100),description:cleanText(b.description??old.description,500),sku:cleanText(b.sku??old.sku,80),diamonds:integer(b.diamonds??old.diamonds,0,1_000_000),points:integer(b.points_price??old.points_price,0,10_000_000),cost:integer(b.supplier_cost_bdt??old.supplier_cost_bdt,0,10_000_000),image:cleanText(b.image_url??old.image_url,500),meta:JSON.stringify(b.metadata??obj(old.metadata_json)),active:b.active===undefined?old.active:(bool(b.active)?1:0),sort:integer(b.sort_order??old.sort_order,0,100000),start:b.starts_at??old.starts_at,end:b.ends_at??old.ends_at};
    if([f.diamonds,f.points,f.cost,f.sort].some(x=>x===null))return fail('Invalid numeric product field.');if(f.image&&!f.image.startsWith('/api/media/products/')&&!isSafeHttpsUrl(f.image))return fail('Product image must be uploaded or HTTPS.');
    const ppb=integer(await getSetting(env.DB,'points_per_bdt','10'),1,100000)||10,fee=integer(await getSetting(env.DB,'fulfillment_fee_bdt','2'),0,100000)||0,minProfit=integer(await getSetting(env.DB,'minimum_profit_bdt','5'),0,100000)||0;
    const minimumPoints=(f.cost+fee+minProfit)*ppb;if(f.points<minimumPoints)return fail(`Minimum price for this cost and margin is ${minimumPoints} points.`);
    await env.DB.prepare('UPDATE products SET category=?,title=?,description=?,sku=?,diamonds=?,points_price=?,supplier_cost_bdt=?,image_url=?,metadata_json=?,active=?,sort_order=?,starts_at=?,ends_at=?,updated_at=? WHERE id=?').bind(f.category,f.title,f.description,f.sku,f.diamonds,f.points,f.cost,f.image,f.meta,f.active,f.sort,f.start,f.end,now(),id).run();
    await audit(env,admin.id,'product_updated','product',id,{title:f.title});await broadcast(env,'global',{type:'products_updated'});return json({ok:true});
  }
  if(parts[1]==='products'&&parts[2]&&method==='DELETE'){
    await env.DB.prepare('UPDATE products SET active=0,updated_at=? WHERE id=?').bind(now(),parts[2]).run();await audit(env,admin.id,'product_archived','product',parts[2]);await broadcast(env,'global',{type:'products_updated'});return json({ok:true});
  }

  if(parts[1]==='missions'&&method==='GET'){
    const r=await env.DB.prepare('SELECT m.*,p.name provider_name,p.slug provider_slug FROM missions m LEFT JOIN providers p ON p.id=m.provider_id ORDER BY m.sort_order,m.created_at DESC').all();return json({ok:true,missions:r.results||[]});
  }
  if(parts[1]==='missions'&&method==='POST'){
    const b=await readJson(request),cats=['offerwall','shortlink','video','survey','referral','sponsored','daily','other'];if(!cats.includes(b.category))return fail('Invalid mission category.');
    const reward=integer(b.reward_points,1,1_000_000),revenue=integer(b.expected_revenue_bdt||0,0,10_000_000);if(reward===null||revenue===null||cleanText(b.title,100).length<2)return fail('Mission title and valid reward/revenue are required.');
    const dest=cleanText(b.destination_url,1000);if(dest&&!dest.includes('{subid}')&&!isSafeHttpsUrl(dest))return fail('Mission destination must be HTTPS.');
    const id=newId();await env.DB.prepare(`INSERT INTO missions(id,title,description,category,provider_id,task_kind,destination_url,image_url,reward_points,expected_revenue_bdt,daily_limit,per_user_limit,active,featured,sort_order,starts_at,ends_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(id,cleanText(b.title,100),cleanText(b.description,500),b.category,b.provider_id||null,b.task_kind==='daily_checkin'?'daily_checkin':'postback',dest,cleanText(b.image_url,500),reward,revenue,integer(b.daily_limit||1,1,10000),integer(b.per_user_limit||1,1,10000),bool(b.active)?1:0,bool(b.featured)?1:0,integer(b.sort_order||100,0,100000),b.starts_at||null,b.ends_at||null).run();
    await audit(env,admin.id,'mission_created','mission',id,{title:cleanText(b.title,100),category:b.category});await broadcast(env,'global',{type:'missions_updated'});return json({ok:true,id},201);
  }
  if(parts[1]==='missions'&&parts[2]&&method==='PATCH'){
    const id=parts[2],b=await readJson(request),old=await env.DB.prepare('SELECT * FROM missions WHERE id=?').bind(id).first();if(!old)return fail('Mission not found.',404);
    const cats=['offerwall','shortlink','video','survey','referral','sponsored','daily','other'],cat=b.category??old.category;if(!cats.includes(cat))return fail('Invalid category.');
    const reward=integer(b.reward_points??old.reward_points,1,1_000_000),revenue=integer(b.expected_revenue_bdt??old.expected_revenue_bdt,0,10_000_000);if(reward===null||revenue===null)return fail('Invalid mission reward.');
    const dest=cleanText(b.destination_url??old.destination_url,1000);if(dest&&!dest.includes('{subid}')&&!isSafeHttpsUrl(dest))return fail('Mission destination must be HTTPS.');
    await env.DB.prepare('UPDATE missions SET title=?,description=?,category=?,provider_id=?,task_kind=?,destination_url=?,image_url=?,reward_points=?,expected_revenue_bdt=?,daily_limit=?,per_user_limit=?,active=?,featured=?,sort_order=?,starts_at=?,ends_at=?,updated_at=? WHERE id=?')
      .bind(cleanText(b.title??old.title,100),cleanText(b.description??old.description,500),cat,b.provider_id===undefined?old.provider_id:(b.provider_id||null),b.task_kind===undefined?old.task_kind:(b.task_kind==='daily_checkin'?'daily_checkin':'postback'),dest,cleanText(b.image_url??old.image_url,500),reward,revenue,integer(b.daily_limit??old.daily_limit,1,10000),integer(b.per_user_limit??old.per_user_limit,1,10000),b.active===undefined?old.active:(bool(b.active)?1:0),b.featured===undefined?old.featured:(bool(b.featured)?1:0),integer(b.sort_order??old.sort_order,0,100000),b.starts_at??old.starts_at,b.ends_at??old.ends_at,now(),id).run();
    await audit(env,admin.id,'mission_updated','mission',id,{title:cleanText(b.title??old.title,100)});await broadcast(env,'global',{type:'missions_updated'});return json({ok:true});
  }
  if(parts[1]==='missions'&&parts[2]&&method==='DELETE'){await env.DB.prepare('UPDATE missions SET active=0,updated_at=? WHERE id=?').bind(now(),parts[2]).run();await audit(env,admin.id,'mission_disabled','mission',parts[2]);await broadcast(env,'global',{type:'missions_updated'});return json({ok:true});}

  if(parts[1]==='providers'&&method==='GET'){
    const r=await env.DB.prepare('SELECT id,slug,name,kind,integration_type,public_config_json,enabled,notes,created_at,updated_at,secret_enc FROM providers ORDER BY created_at DESC').all();return json({ok:true,providers:(r.results||[]).map(p=>({...p,secret_configured:!!p.secret_enc,secret_enc:undefined}))});
  }
  if(parts[1]==='providers'&&method==='POST'){
    const b=await readJson(request),name=cleanText(b.name,80),slug=cleanText(b.slug,50).toLowerCase().replace(/[^a-z0-9-]/g,'-'),kinds=['offerwall','shortlink','video','survey','sponsored','other'];
    if(name.length<2||slug.length<2||!kinds.includes(b.kind)||String(b.webhook_secret||'').length<16)return fail('Provider name, valid type and webhook secret (16+ characters) are required.');
    const id=newId(),secret=await encryptJson(env,{webhook_secret:String(b.webhook_secret)});
    await env.DB.prepare('INSERT INTO providers(id,slug,name,kind,integration_type,secret_enc,public_config_json,enabled,notes) VALUES(?,?,?,?,?,?,?,?,?)').bind(id,slug,name,b.kind,'generic_hmac',secret,JSON.stringify({embed_url:cleanText(b.embed_url,1000)}),bool(b.enabled)?1:0,cleanText(b.notes,500)).run();
    await audit(env,admin.id,'provider_created','provider',id,{name,kind:b.kind});return json({ok:true,id},201);
  }
  if(parts[1]==='providers'&&parts[2]&&method==='PATCH'){
    const old=await env.DB.prepare('SELECT * FROM providers WHERE id=?').bind(parts[2]).first();if(!old)return fail('Provider not found.',404);const b=await readJson(request);
    const secret=b.webhook_secret?await encryptJson(env,{webhook_secret:String(b.webhook_secret)}):old.secret_enc;if(b.webhook_secret&&String(b.webhook_secret).length<16)return fail('Webhook secret must be 16+ characters.');
    await env.DB.prepare('UPDATE providers SET name=?,kind=?,secret_enc=?,public_config_json=?,enabled=?,notes=?,updated_at=? WHERE id=?').bind(cleanText(b.name??old.name,80),b.kind??old.kind,secret,JSON.stringify(b.public_config??obj(old.public_config_json)),b.enabled===undefined?old.enabled:(bool(b.enabled)?1:0),cleanText(b.notes??old.notes,500),now(),parts[2]).run();
    await audit(env,admin.id,'provider_updated','provider',parts[2]);return json({ok:true});
  }
  if(parts[1]==='providers'&&parts[2]&&method==='DELETE'){await env.DB.prepare('UPDATE providers SET enabled=0,updated_at=? WHERE id=?').bind(now(),parts[2]).run();await audit(env,admin.id,'provider_disabled','provider',parts[2]);return json({ok:true});}

  if(parts[1]==='orders'&&method==='GET'){
    const status=cleanText(url.searchParams.get('status'),30),sql=`SELECT o.*,u.full_name,u.email FROM orders o JOIN users u ON u.id=o.user_id ${status?'WHERE o.status=?':''} ORDER BY o.created_at DESC LIMIT 100`;
    const r=status?await env.DB.prepare(sql).bind(status).all():await env.DB.prepare(sql).all();return json({ok:true,orders:r.results||[]});
  }
  if(parts[1]==='orders'&&parts[2]&&method==='POST'){
    const id=parts[2],b=await readJson(request),o=await env.DB.prepare('SELECT * FROM orders WHERE id=?').bind(id).first();if(!o)return fail('Order not found.',404);
    if(b.action==='approve'){
      if(!['pending_approval','approved'].includes(o.status))return fail('Order cannot be approved in its current state.',409);
      await env.DB.prepare("UPDATE orders SET status='approved',admin_note=?,updated_at=? WHERE id=?").bind(cleanText(b.note,300),now(),id).run();await notify(env,o.user_id,'Top-up approved','Your request is approved and awaits delivery.','success');
    }else if(b.action==='complete'){
      if(!['pending_approval','approved','processing'].includes(o.status))return fail('Order cannot be completed in this state.',409);const ref=cleanText(b.supplier_reference,120);if(!ref)return fail('Enter the supplier transaction reference.');
      await env.DB.prepare("UPDATE orders SET status='completed',supplier_reference=?,admin_note=?,updated_at=? WHERE id=?").bind(ref,cleanText(b.note,300),now(),id).run();await notify(env,o.user_id,'Top-up completed',`${o.product_title_snapshot} marked as delivered. Reference: ${ref}`,'success');
    }else if(b.action==='reject_refund'){
      if(['completed','refunded'].includes(o.status))return fail('This order cannot be refunded.',409);
      try{await refundOrderPoints(env,o,admin.id);await env.DB.prepare('UPDATE orders SET admin_note=? WHERE id=?').bind(cleanText(b.note||'Rejected by admin',300),id).run();}catch(e){return fail(e.message,409);}
      await notify(env,o.user_id,'Top-up refunded',`${o.points_reserved} points returned to your wallet.`,'info');
    }else if(b.action==='send_auto'){
      if(!['pending_approval','approved','processing'].includes(o.status))return fail('Order cannot be sent in this state.',409);
      const cfg=await supplierConfig(env),product=await env.DB.prepare('SELECT * FROM products WHERE id=?').bind(o.product_id).first();await env.DB.prepare("UPDATE orders SET status='processing',updated_at=? WHERE id=?").bind(now(),id).run();
      try{await sendTopup(env,o,product,cfg);}catch(e){await env.DB.prepare("UPDATE orders SET status='approved',admin_note=?,updated_at=? WHERE id=?").bind(cleanText(e.message,240),now(),id).run();return fail(`Supplier request not confirmed: ${cleanText(e.message,180)}`,502);}
    }else return fail('Unknown order action.');
    await audit(env,admin.id,`order_${b.action}`,'order',id,{note:cleanText(b.note,300)});await broadcast(env,'admins',{type:'order_updated',order_id:id,action:b.action});await broadcast(env,`user:${o.user_id}`,{type:'order_updated',order_id:id});return json({ok:true});
  }

  if(parts[1]==='tickets'&&method==='GET'){
    const r=await env.DB.prepare(`SELECT t.*,u.full_name,u.email,(SELECT body FROM support_messages sm WHERE sm.ticket_id=t.id ORDER BY sm.created_at DESC LIMIT 1) last_message FROM support_tickets t JOIN users u ON u.id=t.user_id ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END,t.updated_at DESC LIMIT 100`).all();return json({ok:true,tickets:r.results||[]});
  }
  if(parts[1]==='tickets'&&parts[2]&&parts[3]==='messages'&&method==='GET'){
    const t=await env.DB.prepare('SELECT * FROM support_tickets WHERE id=?').bind(parts[2]).first();if(!t)return fail('Ticket not found.',404);
    const r=await env.DB.prepare('SELECT m.*,u.full_name,u.role FROM support_messages m JOIN users u ON u.id=m.sender_id WHERE m.ticket_id=? ORDER BY m.created_at LIMIT 200').bind(t.id).all();return json({ok:true,ticket:t,messages:r.results||[]});
  }
  if(parts[1]==='tickets'&&parts[2]&&parts[3]==='messages'&&method==='POST'){
    const t=await env.DB.prepare('SELECT * FROM support_tickets WHERE id=?').bind(parts[2]).first();if(!t)return fail('Ticket not found.',404);const b=await readJson(request),message=cleanText(b.message,2000);if(!message)return fail('Message cannot be empty.');
    const mid=newId();await env.DB.batch([env.DB.prepare('INSERT INTO support_messages(id,ticket_id,sender_id,body) VALUES(?,?,?,?)').bind(mid,t.id,admin.id,message),env.DB.prepare('UPDATE support_tickets SET status=\'waiting\',assigned_admin=?,updated_at=? WHERE id=?').bind(admin.id,now(),t.id)]);
    const event={type:'ticket_message',ticket_id:t.id,message:{id:mid,sender_id:admin.id,full_name:admin.full_name,role:'admin',body:message,created_at:now()}};await broadcast(env,`ticket:${t.id}`,event);await notify(env,t.user_id,'Support replied','An administrator replied to your support ticket.','info');return json({ok:true,message_id:mid});
  }
  if(parts[1]==='tickets'&&parts[2]&&method==='PATCH'){
    const b=await readJson(request);if(!['open','waiting','resolved','closed'].includes(b.status))return fail('Invalid ticket status.');
    await env.DB.prepare('UPDATE support_tickets SET status=?,assigned_admin=?,updated_at=? WHERE id=?').bind(b.status,admin.id,now(),parts[2]).run();const t=await env.DB.prepare('SELECT user_id FROM support_tickets WHERE id=?').bind(parts[2]).first();
    if(t){await notify(env,t.user_id,'Support ticket updated',`Ticket status: ${b.status}.`,'info');await broadcast(env,`ticket:${parts[2]}`,{type:'ticket_updated',status:b.status});}await audit(env,admin.id,'ticket_status_updated','ticket',parts[2],{status:b.status});return json({ok:true});
  }

  if(parts[1]==='settings'&&method==='GET'){
    const r=await env.DB.prepare("SELECT key,value,updated_at FROM settings WHERE key NOT LIKE '%_enc' ORDER BY key").all(),s=await supplierConfig(env);
    return json({ok:true,settings:Object.fromEntries((r.results||[]).map(x=>[x.key,x.value])),supplier:{configured:!!(s?.endpoint&&s?.api_key),enabled:!!s?.enabled,endpoint:s?.endpoint||'',token_configured:!!s?.api_key},encryption_ready:!!env.APP_ENCRYPTION_KEY});
  }
  if(parts[1]==='settings'&&method==='POST'){
    const b=await readJson(request),allowed=['site_name','site_tagline','maintenance_enabled','maintenance_message','announcement_enabled','announcement_title','announcement_body','fulfillment_mode','referral_reward_points','points_per_bdt','fulfillment_fee_bdt','minimum_profit_bdt','support_enabled'];
    const proposedPoints=integer(b.points_per_bdt??await getSetting(env.DB,'points_per_bdt','10'),1,100000),proposedFee=integer(b.fulfillment_fee_bdt??await getSetting(env.DB,'fulfillment_fee_bdt','2'),0,100000),proposedProfit=integer(b.minimum_profit_bdt??await getSetting(env.DB,'minimum_profit_bdt','5'),0,100000);
    if(proposedPoints===null||proposedFee===null||proposedProfit===null)return fail('Invalid profit-control settings.');
    if(b.points_per_bdt!==undefined||b.fulfillment_fee_bdt!==undefined||b.minimum_profit_bdt!==undefined){const products=await env.DB.prepare('SELECT title,points_price,supplier_cost_bdt FROM products WHERE active=1').all();const unsafe=(products.results||[]).filter(p=>+p.points_price<(+p.supplier_cost_bdt+proposedFee+proposedProfit)*proposedPoints);if(unsafe.length)return fail(`Profit settings would underprice ${unsafe.length} active product(s). Update their points price first.`,409,{products:unsafe.map(p=>p.title)});}
    for(const k of allowed){if(b[k]===undefined)continue;let v=b[k];if(['maintenance_enabled','announcement_enabled','support_enabled'].includes(k))v=bool(v)?'true':'false';if(k==='fulfillment_mode'&&!['manual','automatic'].includes(v))return fail('Fulfillment mode must be manual or automatic.');if(k==='referral_reward_points'&&(integer(v,0,100000)===null))return fail('Invalid referral points.');if(k==='points_per_bdt'&&(integer(v,1,100000)===null))return fail('Points per BDT must be at least 1.');if(['fulfillment_fee_bdt','minimum_profit_bdt'].includes(k)&&integer(v,0,100000)===null)return fail('Invalid business margin setting.');await setSetting(env.DB,k,cleanText(v,500),admin.id);}
    await audit(env,admin.id,'site_settings_updated','settings','global',b);await broadcast(env,'global',{type:'settings_updated'});return json({ok:true});
  }
  if(parts[1]==='supplier-config'&&method==='GET'){const s=await supplierConfig(env);return json({ok:true,configured:!!(s?.endpoint&&s?.api_key),enabled:!!s?.enabled,endpoint:s?.endpoint||'',token_configured:!!s?.api_key});}
  if(parts[1]==='supplier-config'&&method==='POST'){
    const b=await readJson(request),old=await supplierConfig(env)||{},cfg={endpoint:cleanText(b.endpoint??old.endpoint,500),api_key:cleanText(b.api_key||old.api_key,500),enabled:bool(b.enabled??old.enabled)};
    if(cfg.enabled&&(!cfg.endpoint||!cfg.api_key))return fail('Enter supplier HTTPS endpoint and API token before enabling automation.');await saveSupplier(env,cfg,admin.id);return json({ok:true,configured:!!(cfg.endpoint&&cfg.api_key),enabled:cfg.enabled});
  }
  if(parts[1]==='media'&&method==='POST'){const key=await uploadImage(request,env,'products');await audit(env,admin.id,'product_image_uploaded','media',key);return json({ok:true,url:`/api/media/${encodeURIComponent(key)}`});}
  if(parts[1]==='revenue'&&method==='GET'){
    const r=await env.DB.prepare(`SELECT rr.*,p.name provider_name,m.title mission_title,u.email user_email FROM revenue_records rr LEFT JOIN providers p ON p.id=rr.provider_id LEFT JOIN missions m ON m.id=rr.mission_id LEFT JOIN users u ON u.id=rr.user_id ORDER BY rr.created_at DESC LIMIT 200`).all();return json({ok:true,revenue:r.results||[]});
  }
  if(parts[1]==='revenue'&&parts[2]&&method==='PATCH'){
    const b=await readJson(request);if(!['verified','paid','reversed'].includes(b.status))return fail('Invalid revenue state.');
    await env.DB.prepare('UPDATE revenue_records SET status=?,paid_at=? WHERE id=?').bind(b.status,b.status==='paid'?now():null,parts[2]).run();await audit(env,admin.id,'revenue_status_updated','revenue',parts[2],{status:b.status});return json({ok:true});
  }
  if(parts[1]==='wallet'&&method==='GET'){const r=await env.DB.prepare('SELECT * FROM wallet_ledger ORDER BY created_at DESC LIMIT 100').all();return json({ok:true,transactions:r.results||[]});}
  if(parts[1]==='logs'&&method==='GET'){const r=await env.DB.prepare('SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT 150').all();return json({ok:true,logs:r.results||[]});}
  return fail('Admin endpoint not found.',404);
}

async function handleUser(context,parts,method,url,user){
  const {request,env}=context;
  if(parts[0]==='auth'&&parts[1]==='resend-verification'&&method==='POST'){
    const fresh=await env.DB.prepare('SELECT id,email,email_verified FROM users WHERE id=?').bind(user.id).first();if(fresh.email_verified)return json({ok:true,message:'Email is already verified.'});
    const sent=await issueEmailVerification(env,request,fresh);if(!sent)return fail('Email sending is not configured. Ask the administrator to configure Resend and a verified sender domain.',503);
    return json({ok:true,message:'Verification email sent.'});
  }
  if(parts[0]==='me'&&method==='GET')return json({ok:true,...await userDashboard(env,user)});
  if(parts[0]==='profile'&&method==='PATCH'){
    const b=await readJson(request),name=cleanText(b.full_name??user.full_name,80),avatar=cleanText(b.default_avatar??user.default_avatar,40);
    if(name.length<2)return fail('Name must be at least two characters.');if(!AVATARS.includes(avatar))return fail('Choose a valid avatar.');
    await env.DB.prepare('UPDATE users SET full_name=?,default_avatar=?,custom_avatar_key=NULL,updated_at=? WHERE id=?').bind(name,avatar,now(),user.id).run();await broadcast(env,`user:${user.id}`,{type:'profile_updated'});return json({ok:true});
  }
  if(parts[0]==='profile'&&parts[1]==='password'&&method==='POST'){
    const b=await readJson(request),row=await env.DB.prepare('SELECT password_hash FROM users WHERE id=?').bind(user.id).first();
    if(!row?.password_hash)return fail('Password login is not enabled for this Google account.');if(!await verifyPassword(String(b.current_password||''),row.password_hash))return fail('Current password is incorrect.',401);
    const next=String(b.new_password||'');if(next.length<10||next.length>128)return fail('New password must be 10–128 characters.');
    await env.DB.prepare('UPDATE users SET password_hash=?,updated_at=? WHERE id=?').bind(await hashPassword(next),now(),user.id).run();await audit(env,user.id,'password_changed','user',user.id);return json({ok:true});
  }
  if(parts[0]==='profile'&&parts[1]==='avatar'&&method==='POST'){
    const key=await uploadImage(request,env,`avatars/${user.id}`);await env.DB.prepare('UPDATE users SET custom_avatar_key=?,updated_at=? WHERE id=?').bind(key,now(),user.id).run();await broadcast(env,`user:${user.id}`,{type:'profile_updated'});return json({ok:true,url:`/api/media/${encodeURIComponent(key)}`});
  }
  if(parts[0]==='wallet'&&method==='GET'){
    const r=await env.DB.prepare('SELECT * FROM wallet_ledger WHERE user_id=? ORDER BY created_at DESC LIMIT 100').bind(user.id).all();return json({ok:true,points:user.points,transactions:r.results||[]});
  }
  if(parts[0]==='missions'&&method==='GET'){
    const r=await env.DB.prepare(`SELECT m.id,m.title,m.description,m.category,m.task_kind,m.destination_url,m.image_url,m.reward_points,m.daily_limit,m.per_user_limit,m.featured,p.name provider_name FROM missions m LEFT JOIN providers p ON p.id=m.provider_id WHERE m.active=1 AND (m.starts_at IS NULL OR m.starts_at<=?) AND (m.ends_at IS NULL OR m.ends_at>=?) ORDER BY m.featured DESC,m.sort_order`).bind(now(),now()).all();
    const results=[];for(const m of r.results||[]){const c=m.task_kind==='daily_checkin'?await env.DB.prepare("SELECT COUNT(*) n FROM mission_completions WHERE user_id=? AND mission_id=? AND status='approved' AND completed_at>=date('now')").bind(user.id,m.id).first():await env.DB.prepare("SELECT COUNT(*) n FROM mission_completions WHERE user_id=? AND mission_id=? AND status='approved'").bind(user.id,m.id).first();const global=await env.DB.prepare("SELECT COUNT(*) n FROM mission_completions WHERE mission_id=? AND status='approved' AND completed_at>=date('now')").bind(m.id).first();const userLimit=m.task_kind==='daily_checkin'?+(c?.n||0)<1:+(c?.n||0)<+m.per_user_limit;results.push({...m,completed_count:+(c?.n||0),can_complete:userLimit&&+(global?.n||0)<+m.daily_limit});}
    return json({ok:true,missions:results});
  }
  if(parts[0]==='missions'&&parts[1]&&parts[2]==='start'&&method==='POST'){
    if(!user.email_verified)return fail('Verify your email before starting reward missions.',403);
    const m=await env.DB.prepare('SELECT * FROM missions WHERE id=? AND active=1').bind(parts[1]).first();if(!m)return fail('Mission is not available.',404);if(m.task_kind==='daily_checkin')return fail('Use the daily claim action.');
    const [count,globalCount]=await Promise.all([env.DB.prepare("SELECT COUNT(*) n FROM mission_completions WHERE user_id=? AND mission_id=? AND status='approved'").bind(user.id,m.id).first(),env.DB.prepare("SELECT COUNT(*) n FROM mission_completions WHERE mission_id=? AND status='approved' AND completed_at>=date('now')").bind(m.id).first()]);if(+(count?.n||0)>=+m.per_user_limit||+(globalCount?.n||0)>=+m.daily_limit)return fail('You have reached the mission limit.',409);
    if(!m.provider_id||!m.destination_url)return fail('This mission is waiting for provider setup.',503);const p=await env.DB.prepare('SELECT enabled FROM providers WHERE id=?').bind(m.provider_id).first();if(!p?.enabled)return fail('Mission provider is not active.',503);
    const id=newId();await env.DB.prepare("INSERT INTO mission_attempts(id,user_id,mission_id,status) VALUES(?,?,?,'started')").bind(id,user.id,m.id).run();
    const dest=m.destination_url.replaceAll('{subid}',encodeURIComponent(id)).replaceAll('{attempt_id}',encodeURIComponent(id));if(!isSafeHttpsUrl(dest))return fail('Mission destination must be HTTPS.');return json({ok:true,attempt_id:id,destination_url:dest});
  }
  if(parts[0]==='missions'&&parts[1]&&parts[2]==='claim'&&method==='POST'){
    if(!user.email_verified)return fail('Verify your email before claiming rewards.',403);
    const m=await env.DB.prepare("SELECT * FROM missions WHERE id=? AND active=1 AND task_kind='daily_checkin'").bind(parts[1]).first();if(!m)return fail('Daily check-in not found.',404);
    const global=await env.DB.prepare("SELECT COUNT(*) n FROM mission_completions WHERE mission_id=? AND status='approved' AND completed_at>=date('now')").bind(m.id).first();if(+(global?.n||0)>=+m.daily_limit)return fail('Daily reward limit reached. Try again tomorrow.',409);
    const conversion=`daily:${user.id}:${m.id}:${new Date().toISOString().slice(0,10)}`,attempt={id:newId(),user_id:user.id,mission_id:m.id};const result=await awardMission(env,attempt,conversion,0);if(result.duplicate)return fail('Daily reward already claimed.',409);return json({ok:true,points:m.reward_points});
  }
  if(parts[0]==='products'&&method==='GET'){
    const r=await env.DB.prepare('SELECT id,category,title,description,sku,diamonds,points_price,image_url,metadata_json FROM products WHERE active=1 AND (starts_at IS NULL OR starts_at<=?) AND (ends_at IS NULL OR ends_at>=?) ORDER BY sort_order,created_at DESC').bind(now(),now()).all();return json({ok:true,products:r.results||[]});
  }
  if(parts[0]==='orders'&&method==='GET'){
    const r=await env.DB.prepare('SELECT id,product_title_snapshot,uid,server,points_reserved,status,fulfillment_mode,supplier_reference,admin_note,created_at,updated_at FROM orders WHERE user_id=? ORDER BY created_at DESC LIMIT 100').bind(user.id).all();return json({ok:true,orders:r.results||[]});
  }
  if(parts[0]==='orders'&&method==='POST'){
    if(!user.email_verified)return fail('Verify your email before redeeming rewards.',403);
    const b=await readJson(request),p=await env.DB.prepare('SELECT * FROM products WHERE id=? AND active=1').bind(b.product_id).first();if(!p)return fail('Reward not available.',404);
    const uid=cleanText(b.uid,20),server=cleanText(b.server||'BD',20);if(!/^\d{5,18}$/.test(uid))return fail('Enter a numeric Free Fire UID (5–18 digits).');
    const mode=await getSetting(env.DB,'fulfillment_mode','manual'),cfg=await supplierConfig(env);if(mode==='automatic'&&(!cfg?.enabled||!cfg.endpoint||!cfg.api_key))return fail('Automatic top-up is currently unavailable.',503);
    const fee=integer(await getSetting(env.DB,'fulfillment_fee_bdt','2'),0,100000)||0;const id=newId(),o={id,userId:user.id,productId:p.id,title:p.title,uid,server,points:p.points_price,supplierCost:p.supplier_cost_bdt,fulfillmentFee:fee,status:mode==='automatic'?'processing':'pending_approval',mode};
    try{await reserveOrderPoints(env,o);}catch(e){return fail(e.message,409);}
    await notify(env,user.id,'Top-up request received',`${p.title} request received. Status: ${o.status}.`,'info');
    if(mode==='automatic'){
      try{await sendTopup(env,{...o,user_id:user.id,product_title_snapshot:p.title},p,cfg);}catch(e){await env.DB.prepare("UPDATE orders SET status='approved',admin_note=?,updated_at=? WHERE id=? AND status='processing'").bind(cleanText(e.message,240),now(),id).run();await notify(env,user.id,'Top-up needs admin review','The supplier did not confirm automatically; admin review is required.','warning');}
    }
    const updated=await env.DB.prepare('SELECT status FROM orders WHERE id=?').bind(id).first();await broadcast(env,'admins',{type:'orders_updated'});return json({ok:true,order_id:id,status:updated?.status||o.status});
  }
  if(parts[0]==='referrals'&&method==='GET'){
    const [r,total]=await Promise.all([
      env.DB.prepare("SELECT u.id,u.full_name,u.created_at,CASE WHEN ra.id IS NULL THEN 'pending' ELSE 'rewarded' END reward_status FROM users u LEFT JOIN referral_awards ra ON ra.referred_user_id=u.id WHERE u.referred_by=? ORDER BY u.created_at DESC LIMIT 100").bind(user.id).all(),
      env.DB.prepare('SELECT COUNT(*) n FROM users WHERE referred_by=?').bind(user.id).first(),
    ]);return json({ok:true,code:user.referral_code,count:+(total?.n||0),referrals:r.results||[],reward_points:+(await getSetting(env.DB,'referral_reward_points','25'))});
  }
  if(parts[0]==='notifications'&&method==='GET'){const r=await env.DB.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100').bind(user.id).all();return json({ok:true,notifications:r.results||[]});}
  if(parts[0]==='notifications'&&parts[1]==='read'&&method==='POST'){await env.DB.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').bind(now(),user.id).run();return json({ok:true});}
  if(parts[0]==='support'&&parts[1]==='tickets'&&method==='GET'){const r=await env.DB.prepare('SELECT * FROM support_tickets WHERE user_id=? ORDER BY updated_at DESC LIMIT 50').bind(user.id).all();return json({ok:true,tickets:r.results||[]});}
  if(parts[0]==='support'&&parts[1]==='tickets'&&method==='POST'){
    if(await getSetting(env.DB,'support_enabled','true')!=='true')return fail('Support is temporarily unavailable.',503);const openCount=await env.DB.prepare("SELECT COUNT(*) n FROM support_tickets WHERE user_id=? AND status IN ('open','waiting')").bind(user.id).first();if(+(openCount?.n||0)>=5)return fail('You already have five open tickets. Reply to an existing ticket first.',429);const b=await readJson(request),subject=cleanText(b.subject,100),message=cleanText(b.message,2000);if(subject.length<3||!message)return fail('Enter a subject and message.');
    const id=newId();await env.DB.batch([env.DB.prepare("INSERT INTO support_tickets(id,user_id,subject,category,status) VALUES(?,?,?,?,'open')").bind(id,user.id,subject,cleanText(b.category||'general',40)),env.DB.prepare('INSERT INTO support_messages(id,ticket_id,sender_id,body) VALUES(?,?,?,?)').bind(newId(),id,user.id,message)]);
    await broadcast(env,'admins',{type:'support_ticket_created',ticket_id:id});return json({ok:true,ticket_id:id},201);
  }
  if(parts[0]==='support'&&parts[1]==='tickets'&&parts[2]&&parts[3]==='messages'&&method==='GET'){
    const t=await env.DB.prepare('SELECT * FROM support_tickets WHERE id=? AND user_id=?').bind(parts[2],user.id).first();if(!t)return fail('Ticket not found.',404);
    const r=await env.DB.prepare('SELECT m.id,m.sender_id,m.body,m.created_at,u.full_name,u.role FROM support_messages m JOIN users u ON u.id=m.sender_id WHERE m.ticket_id=? ORDER BY m.created_at LIMIT 200').bind(t.id).all();return json({ok:true,ticket:t,messages:r.results||[]});
  }
  if(parts[0]==='support'&&parts[1]==='tickets'&&parts[2]&&parts[3]==='messages'&&method==='POST'){
    const t=await env.DB.prepare('SELECT * FROM support_tickets WHERE id=? AND user_id=?').bind(parts[2],user.id).first();if(!t)return fail('Ticket not found.',404);if(t.status==='closed')return fail('Ticket is closed.',409);
    const b=await readJson(request),message=cleanText(b.message,2000);if(!message)return fail('Message cannot be empty.');const mid=newId();
    await env.DB.batch([env.DB.prepare('INSERT INTO support_messages(id,ticket_id,sender_id,body) VALUES(?,?,?,?)').bind(mid,t.id,user.id,message),env.DB.prepare("UPDATE support_tickets SET status='open',updated_at=? WHERE id=?").bind(now(),t.id)]);
    await broadcast(env,`ticket:${t.id}`,{type:'ticket_message',ticket_id:t.id,message:{id:mid,sender_id:user.id,full_name:user.full_name,role:user.role,body:message,created_at:now()}});await broadcast(env,'admins',{type:'support_ticket_updated',ticket_id:t.id});return json({ok:true,message_id:mid});
  }
  return fail('API route not found.',404);
}
