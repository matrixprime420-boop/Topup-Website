'use strict';
const $ = (selector, root=document) => root.querySelector(selector);
const $$ = (selector, root=document) => [...root.querySelectorAll(selector)];
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const num = value => Number(value || 0).toLocaleString('en-US');
const money = value => `৳${num(value)}`;
const avatarNames = ['fox-mage','teal-adventurer','violet-witch','ice-knight','forest-archer','pink-healer','shadow-ninja','gold-engineer','ice-sorceress','dragon-tamer','lilac-bard','scholar'];
const avatarUrl = name => `/assets/avatar-${encodeURIComponent(name || 'fox-mage')}.webp`;
const iconFor = category => ({offerwall:'◈',shortlink:'↗',video:'▷',survey:'▤',referral:'♧',sponsored:'✦',daily:'☼',other:'✧'})[category] || '✦';
const statusPill = status => {const s=String(status||'pending').toLowerCase();const kind=['completed','success','active','approved','paid','rewarded','resolved'].includes(s)?'success':['failed','banned','rejected','refunded','closed'].includes(s)?'danger':['processing','pending','pending_approval','waiting'].includes(s)?'warning':'info';return `<span class="pill ${kind}">${esc(s.replaceAll('_',' '))}</span>`;};

const state = {
  user:null, view:'home', adminEntry:location.pathname.replace(/\/+$/,'')==='/admin-panel', theme:localStorage.getItem('fricaa-theme')||'dark',
  bootstrap:null, dashboard:null, missions:[], products:[], orders:[], referrals:null, walletLedger:[],
  adminTab:'overview', adminOverview:null, adminUsers:[], adminProducts:[], adminMissions:[], providers:[], adminOrders:[], tickets:[], logs:[], analytics:null,
  selectedTicket:null, selectedAvatar:'fox-mage', liveSockets:[], ticketSocket:null, refreshTimer:null, filters:{mission:'all',product:'all'}, editingProduct:null, editingMission:null
};

async function api(path, options={}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof FormData)) headers.set('content-type','application/json');
  const response = await fetch(`/api/${path.replace(/^\//,'')}`, { credentials:'same-origin', ...options, headers });
  const type=response.headers.get('content-type')||'';
  const data=type.includes('application/json')?await response.json():{ok:response.ok,error:await response.text()};
  if (!response.ok || data.ok===false) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
function toast(message, type='success') {
  const node=document.createElement('div');node.className=`toast ${type==='error'?'error':type==='warning'?'warning':''}`;node.textContent=message;
  $('#toast-root').append(node);setTimeout(()=>node.remove(),3800);
}
function closeModal(){ $('#modal-root').innerHTML=''; }
function modal(content, wide=false){$('#modal-root').innerHTML=`<div class="modal-backdrop" data-close-backdrop><section class="modal ${wide?'wide':''}" role="dialog" aria-modal="true">${content}</section></div>`;}
function modalHeader(title, subtitle=''){return `<div class="modal-head"><div><h2>${esc(title)}</h2>${subtitle?`<p>${esc(subtitle)}</p>`:''}</div><button class="modal-close" type="button" data-action="close-modal">×</button></div>`;}
function setTheme(theme){state.theme=theme;document.documentElement.dataset.theme=theme;localStorage.setItem('fricaa-theme',theme);const button=$('#theme-toggle');if(button)button.textContent=theme==='dark'?'☼':'☾';}
function setView(view){
  if(view==='admin'){state.adminEntry=true;if(location.pathname.replace(/\/+$/,'')!=='/admin-panel')history.pushState({fricaaAdmin:true},'', '/admin-panel');}
  else if(view!=='admin-login'&&state.adminEntry){state.adminEntry=false;if(location.pathname.replace(/\/+$/,'')==='/admin-panel')history.pushState({fricaaPublic:true},'', '/');}
  state.view=view;state.adminTab='overview';render();
  if(view==='earn')loadMissions();if(view==='shop')loadProducts();if(view==='orders')loadOrders();if(view==='referrals')loadReferrals();if(view==='support')loadTickets();if(view==='dashboard')loadDashboard();if(view==='wallet')loadWallet();if(view==='profile')state.selectedAvatar=state.user?.default_avatar||'fox-mage';if(view==='admin')loadAdminTab('overview');
}
function updateHeader(){
  const nav=$('#main-nav');
  if(state.adminEntry){
    nav.innerHTML='';
    $('#top-actions').innerHTML=`<button class="icon-btn" data-action="theme-toggle" title="Toggle theme">${state.theme==='dark'?'☼':'☾'}</button><a class="btn btn-ghost btn-small" href="/">Visit website ↗</a>${state.user?.role==='admin'?`<span class="pill success">Administrator</span><button class="btn btn-ghost btn-small" data-action="logout">Log out</button>`:''}`;
    $('#site-footer')?.classList.add('admin-entry-footer');
    return;
  }
  $('#site-footer')?.classList.remove('admin-entry-footer');
  if(state.user){
    const links=[['home','Home'],['earn','Earn'],['shop','Rewards'],['dashboard','Dashboard'],['orders','Orders'],['referrals','Referrals'],['support','Support'],['profile','Profile']];
    if(state.user.role==='admin')links.push(['admin','Admin']);
    nav.innerHTML=links.map(([id,label])=>`<button data-nav="${id}" class="nav-link ${state.view===id?'active':''}">${label}</button>`).join('');
    $('#top-actions').innerHTML=`<button class="icon-btn" data-action="theme-toggle" title="Toggle theme">${state.theme==='dark'?'☼':'☾'}</button><span class="pill warning">${num(state.user.points)} PTS</span><button class="btn btn-ghost btn-small" data-action="logout">Log out</button>`;
  }else{
    nav.innerHTML=[['home','Home'],['earn','Earn'],['shop','Rewards'],['how','How it works']].map(([id,label])=>`<button data-nav="${id}" class="nav-link ${state.view===id?'active':''}">${label}</button>`).join('');
    $('#top-actions').innerHTML=`<button class="icon-btn" data-action="theme-toggle" title="Toggle theme">${state.theme==='dark'?'☼':'☾'}</button><button class="btn btn-ghost btn-small" data-action="login">Log in</button><button class="btn btn-primary btn-small" data-action="register">Create account <span>↗</span></button>`;
  }
}
function footerYear(){const y=$('#year');if(y)y.textContent=new Date().getFullYear();}
function getSetting(key, fallback=''){return state.bootstrap?.settings?.[key] ?? fallback;}
function maintenanceOn(){return getSetting('maintenance_enabled','false')==='true' && state.user?.role!=='admin';}
function announcement(){return getSetting('announcement_enabled','false')==='true';}
function banner(){return announcement()?`<div class="notice-bar">✦ <strong>${esc(getSetting('announcement_title','Announcement'))}</strong> — ${esc(getSetting('announcement_body',''))}</div>`:'';}

function render(){
  updateHeader();footerYear();setTheme(state.theme);
  const main=$('#main');
  if(state.adminEntry){
    main.innerHTML=state.user?.role==='admin'?renderAdmin():renderAdminLogin();
    if(state.view==='admin-login'){loadTurnstile();loadAdminGoogleButton();}
    return;
  }
  if(maintenanceOn()){
    main.innerHTML=`<section class="page-wrap maintenance-screen"><div class="big-icon">🛠️</div><span class="eyebrow">Fricaa is upgrading</span><h1>We’ll be back soon.</h1><p>${esc(getSetting('maintenance_message','We are making Fricaa better. Please check back soon.'))}</p><button class="btn btn-ghost" data-action="refresh">Check again ↻</button></section>`;return;
  }
  const view=state.view;
  if(view==='home')main.innerHTML=renderHome();
  else if(view==='dashboard')main.innerHTML=renderDashboard();
  else if(view==='wallet')main.innerHTML=renderWallet();
  else if(view==='earn')main.innerHTML=renderEarn();
  else if(view==='shop')main.innerHTML=renderShop();
  else if(view==='orders')main.innerHTML=renderOrders();
  else if(view==='referrals')main.innerHTML=renderReferrals();
  else if(view==='profile')main.innerHTML=renderProfile();
  else if(view==='support')main.innerHTML=renderSupport();
  else if(view==='admin')main.innerHTML=renderAdmin();
  else main.innerHTML=renderHome();
  updateHeader();
}

function renderHome(){
  const products=state.bootstrap?.products||[];const stats=state.bootstrap?.stats||{};
  return `${banner()}<section class="hero">
    <div class="hero-copy-wrap"><span class="eyebrow">A new kind of gaming rewards</span><h1>Small missions.<br><span>Big game energy.</span></h1>
      <p class="hero-copy">Turn your spare moments into points. Complete eligible offers, discover new missions and unlock game rewards at your own pace.</p>
      <div class="hero-cta"><button class="btn btn-primary" data-action="${state.user?'go-earn':'register'}">${state.user?'Explore missions':'Start earning'} <span>↗</span></button><button class="btn btn-ghost" data-nav="shop">Explore rewards</button></div>
      <div class="hero-note"><div class="tiny-avatars">${avatarNames.slice(0,4).map(n=>`<img src="${avatarUrl(n)}" alt="">`).join('')}</div><span>Built for players who love progress.</span><span class="pill success">Free to join</span></div>
    </div>
    <div class="hero-visual"><div class="hero-halo"></div><div class="hero-ring"></div><div class="hero-orb"><img src="${avatarUrl('fox-mage')}" alt="Fricaa mascot avatar"></div>
      <div class="floating-chip float-top"><span class="chip-icon gold">✦</span><div><b>Level up</b><span>Every verified mission counts</span></div></div>
      <div class="floating-chip float-bottom"><span class="chip-icon">◈</span><div><b>Rewards unlocked</b><span>Points with purpose</span></div></div>
    </div>
  </section>
  <section class="stat-strip" aria-label="Platform statistics"><div class="stat-cell"><div class="stat-icon">♧</div><b>${num(stats.users||0)}</b><span>Community members</span></div><div class="stat-cell"><div class="stat-icon">✦</div><b>${num(stats.missions||0)}</b><span>Active missions</span></div><div class="stat-cell"><div class="stat-icon">◈</div><b>${num(stats.products||0)}</b><span>Rewards available</span></div><div class="stat-cell"><div class="stat-icon">↗</div><b>${num(stats.orders||0)}</b><span>Requests placed</span></div></section>
  <section class="section"><div class="section-head"><div><div class="section-kicker">Why Fricaa</div><h2 class="section-title">Progress that feels rewarding.</h2><p class="section-subtitle">A clean, transparent rewards experience from your first mission to your next redemption.</p></div><button class="btn btn-ghost btn-small" data-nav="how">How it works ↗</button></div>
    <div class="feature-grid"><article class="feature-card"><div class="feature-icon">◈</div><h3>Earn your way</h3><p>Discover eligible offerwalls, shortlinks, videos, surveys and sponsored missions in one place.</p></article><article class="feature-card"><div class="feature-icon">♛</div><h3>Level up together</h3><p>Collect verified points, build your level and see your progress clearly in your personal dashboard.</p></article><article class="feature-card"><div class="feature-icon">✦</div><h3>Redeem with clarity</h3><p>Explore custom reward packages with visible point prices and order status updates.</p></article></div>
  </section>
  <section class="section" id="how"><div class="section-head"><div><div class="section-kicker">Simple by design</div><h2 class="section-title">Four steps to your next reward.</h2><p class="section-subtitle">No confusing flows. You always know what you earned and what happens next.</p></div></div>
    <div class="step-grid"><article class="step-card"><div class="step-num">01 / JOIN</div><h3>Create your profile</h3><p>Sign up with email and password or continue with Google.</p></article><article class="step-card"><div class="step-num">02 / EARN</div><h3>Complete missions</h3><p>Choose a supported mission and follow its provider instructions.</p></article><article class="step-card"><div class="step-num">03 / COLLECT</div><h3>Build your points</h3><p>Verified rewards arrive in your wallet with a transaction record.</p></article><article class="step-card"><div class="step-num">04 / REDEEM</div><h3>Choose a reward</h3><p>Submit your UID and track manual or automatic fulfilment.</p></article></div>
  </section>
  <section class="section"><div class="callout"><div><h3>Ready to start your next level?</h3><p>Join Fricaa and explore a smarter way to earn gaming rewards.</p></div><button class="btn btn-primary" data-action="${state.user?'go-earn':'register'}">${state.user?'Go to missions':'Create free account'} ↗</button></div></section>
  <section class="section"><div class="section-head"><div><div class="section-kicker">Rewards preview</div><h2 class="section-title">A shop that grows with events.</h2><p class="section-subtitle">Custom packages, memberships and limited-time event rewards appear here when enabled.</p></div><button class="btn btn-ghost btn-small" data-nav="shop">View reward shop ↗</button></div>${products.length?`<div class="product-grid">${products.slice(0,3).map(productCard).join('')}</div>`:`<div class="empty-state"><strong>Reward catalogue is being prepared.</strong>New packages will appear here when the shop opens.</div>`}</section>`;
}

function renderDashboard(){
  if(!state.user)return `<section class="page-wrap"><div class="empty-state"><strong>Your rewards dashboard awaits.</strong>Sign in to continue.<br><br><button class="btn btn-primary" data-action="login">Log in</button></div></section>`;
  const d=state.dashboard||{},w=d.wallet||{points:state.user.points||0,xp:0,level:1,total_earned:0};const xpInLevel=Number(w.xp||0)%250,percent=Math.min(100,xpInLevel/250*100);
  return `${banner()}<section class="page-wrap"><div class="page-heading"><div class="user-welcome"><img class="avatar" src="${d.user?.custom_avatar_url||avatarUrl(d.user?.default_avatar||state.user.default_avatar)}" alt="Your avatar"><div><div class="section-kicker">Player dashboard</div><h1>Welcome back, ${esc((d.user?.full_name||state.user.full_name).split(' ')[0])}.</h1><p>Your next level is one verified mission away.</p></div></div><button class="btn btn-ghost btn-small" data-nav="earn">Explore missions ↗</button></div>
    <div class="dashboard-grid"><div class="wallet-hero"><div class="wallet-label">Available points</div><div class="wallet-balance">${num(w.points??state.user.points)} <span style="font-size:16px;letter-spacing:0;opacity:.75">PTS</span></div><div class="wallet-foot"><span>✦ ${num(w.total_earned||0)} points earned</span><span>•</span><span>Verified rewards only</span></div><button class="btn" data-nav="wallet" data-action="wallet">View wallet history ↗</button></div>
      <div class="surface-card level-card"><div class="level-row"><div><span class="section-kicker">Your player level</span><h2 style="font:700 34px var(--display);margin:4px 0">LVL ${num(w.level||1)}</h2></div><span class="level-badge">✦ PLAYER</span></div><div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div><div class="level-meta"><span>${num(xpInLevel)} / 250 XP</span><span>${num(250-xpInLevel)} XP to next level</span></div></div></div>
    <div class="metric-grid"><div class="metric-card"><span>Total earned</span><b>${num(w.total_earned||0)}</b></div><div class="metric-card"><span>Referrals</span><b>${num(d.referrals?.count||0)}</b></div><div class="metric-card"><span>Recent orders</span><b>${num((d.orders||[]).length)}</b></div></div>
    <div class="content-grid"><section class="surface-card"><h3>Quick actions</h3><div class="inline-list"><div class="list-row"><div><strong>Earn points</strong><small>Browse available missions</small></div><button class="btn btn-ghost btn-small" data-nav="earn">Open ↗</button></div><div class="list-row"><div><strong>Redeem rewards</strong><small>Browse diamonds and event packs</small></div><button class="btn btn-ghost btn-small" data-nav="shop">Open ↗</button></div><div class="list-row"><div><strong>Invite your friends</strong><small>Earn when referrals complete a valid mission</small></div><button class="btn btn-ghost btn-small" data-nav="referrals">Open ↗</button></div></div></section>
    <section class="surface-card"><h3>Recent wallet activity</h3>${(d.transactions||[]).length?`<div class="inline-list">${d.transactions.slice(0,5).map(tx=>`<div class="list-row"><div><strong>${esc(tx.description)}</strong><small>${new Date(tx.created_at).toLocaleDateString()}</small></div><b style="color:${tx.entry_type==='debit'?'var(--red)':'var(--green)'}">${tx.entry_type==='debit'?'-':'+'}${num(tx.amount)}</b></div>`).join('')}</div>`:`<div class="empty-state">Your first verified reward will appear here.</div>`}</section><section class="surface-card"><h3>Notifications & updates <span class="pill info">${num((d.notifications||[]).filter(n=>!n.read_at).length)} new</span></h3>${(d.notifications||[]).length?`<div class="inline-list">${d.notifications.slice(0,5).map(n=>`<div class="list-row"><div><strong>${esc(n.title)}</strong><small>${esc(n.body)}</small><small>${new Date(n.created_at).toLocaleString()}</small></div>${statusPill(n.kind||'info')}</div>`).join('')}</div>`:`<div class="empty-state">Platform notifications will appear here.</div>`}</section></div>
  </section>`;
}

function renderWallet(){
  const rows=state.walletLedger||[];return `<section class="page-wrap"><div class="page-heading"><div><div class="section-kicker">Your points ledger</div><h1>Every point, accounted for.</h1><p>All credits, reservations, adjustments and refunds are recorded here.</p></div><div class="wallet-hero" style="min-height:auto;padding:18px 22px"><div class="wallet-label">Available balance</div><div class="wallet-balance" style="font-size:30px">${num(state.user?.points)} PTS</div></div></div>${rows.length?`<div class="table-wrap"><table><thead><tr><th>Activity</th><th>Reference</th><th>Amount</th><th>Balance after</th><th>Status</th><th>Date</th></tr></thead><tbody>${rows.map(t=>`<tr><td><strong>${esc(t.description)}</strong><small style="display:block;color:var(--muted)">${esc(t.entry_type)}</small></td><td>${esc(t.reference_type||'—')} ${esc(t.reference_id||'')}</td><td style="color:${['debit'].includes(t.entry_type)?'var(--red)':'var(--green)'}">${t.entry_type==='debit'?'-':'+'}${num(t.amount)}</td><td>${num(t.balance_after)}</td><td>${statusPill(t.status)}</td><td>${new Date(t.created_at).toLocaleString()}</td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state">No wallet transactions yet.</div>`}</section>`;
}
function renderEarn(){
  const list=state.missions||[];const filters=[['all','All missions'],['offerwall','Offerwall'],['shortlink','Shortlinks'],['video','Video'],['survey','Surveys'],['sponsored','Sponsored'],['daily','Daily']];
  const visible=state.filters.mission==='all'?list:list.filter(m=>m.category===state.filters.mission);
  return `${banner()}<section class="page-wrap"><div class="page-heading"><div><div class="section-kicker">Earn center</div><h1>Choose your next mission.</h1><p>Rewards are credited only after server-side provider verification.</p></div><div class="pill success">${num(list.length)} active missions</div></div>
    <div class="filter-row">${filters.map(([key,label])=>`<button class="filter-chip ${state.filters.mission===key?'active':''}" data-mission-filter="${key}">${label}</button>`).join('')}</div>
    ${visible.length?`<div class="task-grid">${visible.map(missionCard).join('')}</div>`:`<div class="empty-state"><strong>No missions in this category yet.</strong>New verified tasks will show up here when an administrator activates a provider.</div>`}
    <div class="notice-bar" style="margin-top:20px">Reward safety: never click your own ads or attempt duplicate accounts. Provider reversals can remove invalid rewards.</div>
  </section>`;
}
function missionCard(m){
  const started=m.task_kind==='daily_checkin';const done=!m.can_complete;
  return `<article class="task-card"><div class="task-top"><span class="task-icon">${iconFor(m.category)}</span><span class="pill ${done?'success':'info'}">${done?'Limit reached':esc(m.category)}</span></div><h3>${esc(m.title)}</h3><p>${esc(m.description||'Complete this eligible mission and receive verified points.')}</p><div class="task-bottom"><div><div class="reward-points">+${num(m.reward_points)} PTS</div><span style="font-size:9px;color:var(--muted)">${esc(m.provider_name||'Fricaa mission')}</span></div>${started?`<button class="btn btn-primary btn-small" data-claim-daily="${esc(m.id)}" ${done?'disabled':''}>Claim</button>`:`<button class="btn btn-ghost btn-small" data-start-mission="${esc(m.id)}" ${done?'disabled':''}>Start ↗</button>`}</div></article>`;
}
function productCard(p){
  const metadata=(()=>{try{return JSON.parse(p.metadata_json||'{}')}catch{return {}}})();
  const tag=metadata.event||metadata.tag||'';
  return `<article class="product-card"><div class="product-image">${tag?`<span class="product-tag">${esc(tag)}</span>`:''}${p.image_url?`<img src="${esc(p.image_url)}" alt="${esc(p.title)}">`:`<span class="product-placeholder">${Number(p.diamonds)>0?'💎':'🎁'}</span>`}</div><div class="product-body"><span class="product-category">${esc(p.category)}</span><h3>${esc(p.title)}</h3><p>${esc(p.description||'Redeem this reward using your Fricaa points.')}</p><div class="product-footer"><div class="price-points">${num(p.points_price)} <small>POINTS</small></div><button class="btn btn-primary btn-small" data-buy="${esc(p.id)}">Redeem ↗</button></div></div></article>`;
}
function renderShop(){
  const list=state.products||[];const categories=['all',...new Set(list.map(p=>p.category))];const visible=state.filters.product==='all'?list:list.filter(p=>p.category===state.filters.product);
  return `${banner()}<section class="page-wrap"><div class="page-heading"><div><div class="section-kicker">Rewards shop</div><h1>Rewards worth working for.</h1><p>Point prices and availability are controlled by the Fricaa admin team.</p></div><div class="pill warning">Points wallet</div></div>
    <div class="filter-row">${categories.map(c=>`<button class="filter-chip ${state.filters.product===c?'active':''}" data-product-filter="${esc(c)}">${c==='all'?'All rewards':esc(c)}</button>`).join('')}</div>
    ${visible.length?`<div class="product-grid">${visible.map(productCard).join('')}</div>`:`<div class="empty-state"><strong>The reward shop is getting ready.</strong>Diamond packs, memberships and limited-time events will appear here once added by Admin.</div>`}
  </section>`;
}
function renderOrders(){
  const rows=state.orders||[];
  return `<section class="page-wrap"><div class="page-heading"><div><div class="section-kicker">Your activity</div><h1>Order history.</h1><p>Follow every reward request from review to delivery.</p></div><button class="btn btn-primary btn-small" data-nav="shop">Browse rewards ↗</button></div>
  ${rows.length?`<div class="table-wrap"><table><thead><tr><th>Reward</th><th>UID</th><th>Points</th><th>Mode</th><th>Status</th><th>Created</th></tr></thead><tbody>${rows.map(o=>`<tr><td><strong>${esc(o.product_title_snapshot)}</strong><small style="display:block;color:var(--muted)">${esc(o.id.slice(0,8))}</small></td><td>${esc(o.uid)}</td><td>${num(o.points_reserved)}</td><td>${esc(o.fulfillment_mode)}</td><td>${statusPill(o.status)}</td><td>${new Date(o.created_at).toLocaleDateString()}</td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state"><strong>No orders yet.</strong>Choose a reward from the shop and your order will appear here.</div>`}</section>`;
}
function renderReferrals(){
  const d=state.referrals||{code:state.user?.referral_code,count:0,referrals:[],reward_points:25};const link=`${location.origin}/?ref=${encodeURIComponent(d.code||'')}`;
  return `<section class="page-wrap"><div class="page-heading"><div><div class="section-kicker">Community growth</div><h1>Bring your squad.</h1><p>Share your personal code. Your referral earns you points after their first valid verified mission.</p></div><div class="pill success">${num(d.count||0)} referrals</div></div>
  <div class="content-grid"><section class="surface-card"><h3>Your referral code</h3><div class="referral-box"><div class="referral-code">${esc(d.code||'—')}</div><p class="muted">Invite friends with your unique link.</p><div class="copy-row"><input class="field" id="referral-link" readonly value="${esc(link)}"><button class="btn btn-primary btn-small" data-action="copy-referral">Copy</button></div></div><div class="metric-grid" style="margin-bottom:0"><div class="metric-card"><span>Successful referrals</span><b>${num(d.count||0)}</b></div><div class="metric-card"><span>Reward per qualified referral</span><b>${num(d.reward_points||0)} PTS</b></div></div></section>
  <section class="surface-card"><h3>How referral rewards work</h3><div class="inline-list"><div class="list-row"><div><strong>1. Share your code</strong><small>Your friend enters it during signup.</small></div><span class="pill info">JOIN</span></div><div class="list-row"><div><strong>2. Friend completes an offer</strong><small>Provider must verify the conversion.</small></div><span class="pill warning">VERIFY</span></div><div class="list-row"><div><strong>3. Reward is credited</strong><small>One reward per referred account.</small></div><span class="pill success">EARN</span></div></div></section></div>
  <section class="section" style="padding-bottom:0"><div class="section-head"><div><div class="section-kicker">Your network</div><h2 class="section-title">Referral activity</h2></div></div>${d.referrals?.length?`<div class="table-wrap"><table><thead><tr><th>Member</th><th>Joined</th><th>Reward status</th></tr></thead><tbody>${d.referrals.map(r=>`<tr><td><strong>${esc(r.full_name)}</strong></td><td>${new Date(r.created_at).toLocaleDateString()}</td><td>${statusPill(r.reward_status)}</td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state">Your invited members will appear here.</div>`}</section></section>`;
}
function renderProfile(){
  const u=state.user;if(!u)return '';
  return `<section class="page-wrap"><div class="page-heading"><div><div class="section-kicker">Your identity</div><h1>Profile & settings.</h1><p>Update your Fricaa profile, avatar and password.</p></div></div>
    <div class="profile-layout"><section class="surface-card profile-side"><img class="avatar large" src="${u.custom_avatar_url||avatarUrl(u.default_avatar)}" alt="Profile avatar"><h3>${esc(u.full_name)}</h3><p>${esc(u.email)}</p><span class="level-badge">LEVEL ${num(u.level||1)}</span><div style="margin-top:18px"><button class="btn btn-ghost btn-small" data-action="open-avatar">Choose avatar</button></div></section>
    <div class="surface-card"><h3>Personal information</h3>${u.email_verified?'<div class="notice-bar">✓ Your email address is verified.</div>':'<div class="notice-bar">Your email is not verified. Verify it before starting missions or redeeming rewards. <button class="btn btn-ghost btn-small" data-action="resend-verification">Resend verification email</button></div>'}<form class="form-stack" data-form="profile"><div class="form-field"><label>Full name</label><input class="field" name="full_name" maxlength="80" value="${esc(u.full_name)}" required></div><div class="form-field"><label>Email address</label><input class="field" value="${esc(u.email)}" readonly></div><button class="btn btn-primary" type="submit">Save profile</button></form><div style="height:1px;background:var(--line);margin:24px 0"></div><h3>Change password</h3><form class="form-stack" data-form="password"><div class="form-field"><label>Current password</label><input class="field" type="password" name="current_password" required></div><div class="form-field"><label>New password</label><input class="field" type="password" name="new_password" minlength="10" required></div><button class="btn btn-ghost" type="submit">Update password</button></form><div style="height:1px;background:var(--line);margin:24px 0"></div><div class="form-field"><label>Custom profile picture</label><input class="field" id="avatar-upload" type="file" accept="image/png,image/jpeg,image/webp"><span class="form-help">JPG, PNG or WebP. Maximum 2 MB.</span></div><button class="btn btn-ghost btn-small" style="margin-top:10px" data-action="upload-avatar">Upload custom picture</button></div></div></section>`;
}
function renderSupport(){
  const tickets=state.tickets||[],selected=tickets.find(t=>t.id===state.selectedTicket)||tickets[0];if(selected&&!state.selectedTicket)state.selectedTicket=selected.id;
  const messages=state.ticketMessages||[];
  return `<section class="page-wrap"><div class="page-heading"><div><div class="section-kicker">Live help desk</div><h1>We’re here to help.</h1><p>Create a support ticket and chat with the Fricaa team.</p></div><button class="btn btn-primary btn-small" data-action="new-ticket">+ New ticket</button></div>
    <div class="support-layout"><section class="surface-card"><h3>Your tickets</h3><div class="ticket-list">${tickets.length?tickets.map(t=>`<button class="ticket-item ${selected?.id===t.id?'active':''}" data-ticket="${esc(t.id)}"><strong>${esc(t.subject)}</strong><small style="display:block;color:var(--muted);margin-top:5px">${new Date(t.updated_at).toLocaleDateString()} · ${esc(t.status)}</small></button>`).join(''):`<div class="empty-state">No tickets created yet.</div>`}</div></section>
    <section class="surface-card chat-panel"><div class="modal-head"><div><h3 style="margin:0">${selected?esc(selected.subject):'Select a ticket'}</h3><p>${selected?`Ticket ${esc(selected.id.slice(0,8))} · ${esc(selected.status)}`:'Create a ticket to start chatting.'}</p></div>${selected?statusPill(selected.status):''}</div><div class="chat-messages" id="chat-messages">${messages.length?messages.map(chatBubble).join(''):`<div class="empty-state">${selected?'No messages yet. Say hello to support.':'Choose a ticket or create a new one.'}</div>`}</div>${selected?`<form class="chat-compose" data-form="support-message"><input class="field" name="message" placeholder="Write a message…" maxlength="2000" required><button class="btn btn-primary btn-small" type="submit">Send ↗</button></form>`:''}</section></div></section>`;
}
function chatBubble(m){return `<div class="chat-bubble ${m.sender_id===state.user?.id?'mine':''}"><strong>${esc(m.full_name||'User')}</strong><div>${esc(m.body)}</div><small>${new Date(m.created_at).toLocaleString()}</small></div>`;}

function renderAdminLogin(){
  return `<section class="admin-login-page"><div class="admin-login-card"><div class="admin-login-brand"><span class="brand-mark">F</span><div><strong>Fricaa Control Room</strong><small>SECURE ADMINISTRATOR ACCESS</small></div></div><div class="admin-login-kicker"><span class="online-pulse"></span> PRIVATE MANAGEMENT PORTAL</div><h1>Welcome back,<br><span>Administrator.</span></h1><p class="admin-login-copy">Sign in with your authorized administrator account to manage rewards, orders, users and platform operations.</p><form class="form-stack admin-login-form" data-form="admin-login"><div class="form-field"><label>Administrator email</label><input class="field" name="email" type="email" autocomplete="username" placeholder="admin@example.com" required></div><div class="form-field"><label>Admin password</label><input class="field" name="password" type="password" autocomplete="current-password" placeholder="Enter your admin password" minlength="10" required></div><div id="turnstile-widget"></div><button class="btn btn-primary btn-block" type="submit">Secure sign in <span>↗</span></button></form><div class="divider-text">or continue with Google</div><div class="google-button-wrap" id="admin-google-button"><span class="form-help">Google administrator sign-in loads when configured.</span></div><div class="admin-login-security"><span>◈</span><div><strong>Protected administrator session</strong><small>Server-side role verification · Rate-limited login · HttpOnly session cookie</small></div></div><a class="admin-back-link" href="/">← Return to Fricaa website</a></div><aside class="admin-login-aside"><div class="admin-aside-glow"></div><span class="eyebrow">FRICAA OPERATIONS</span><h2>One control room.<br><span>Every detail.</span></h2><p>Manage your rewards economy with visibility over verified earnings, product margins, member activity and fulfilment.</p><div class="admin-login-feature-list"><div><b>01</b><span>Revenue & profit analytics</span></div><div><b>02</b><span>Mission & provider controls</span></div><div><b>03</b><span>Manual and automatic delivery</span></div><div><b>04</b><span>Security logs & user management</span></div></div><div class="admin-aside-footer">FRICAA · EARN. LEVEL UP. REDEEM.</div></aside></section>`;
}

function renderAdmin(){
  if(state.user?.role!=='admin')return `<section class="page-wrap"><div class="empty-state"><strong>Admin access required.</strong>This area is restricted.</div></section>`;
  const tabs=[['overview','▦','Overview'],['products','◈','Top-up products'],['missions','✦','Missions'],['providers','⇄','Providers'],['orders','▤','Orders'],['revenue','৳','Revenue ledger'],['users','♙','Users'],['tickets','☏','Support tickets'],['analytics','⌁','Analytics'],['settings','⚙','Settings'],['logs','≡','Audit logs']];
  return `<section class="page-wrap"><div class="page-heading"><div><div class="section-kicker">Fricaa control room</div><h1>Admin dashboard.</h1><p>Manage the rewards economy, users, delivery and platform settings.</p></div><span class="pill success">Administrator</span></div>
  <div class="admin-shell"><aside class="admin-sidebar"><div class="admin-sidebar-label">Management</div><div class="admin-nav">${tabs.map(([id,ico,label])=>`<button class="${state.adminTab===id?'active':''}" data-admin-tab="${id}"><span>${ico}</span>${label}</button>`).join('')}</div></aside><div class="admin-content" id="admin-content">${renderAdminPanel()}</div></div></section>`;
}
function renderAdminPanel(){
  const t=state.adminTab;
  if(t==='overview')return adminOverviewHtml();
  if(t==='products')return adminProductsHtml();
  if(t==='missions')return adminMissionsHtml();
  if(t==='providers')return adminProvidersHtml();
  if(t==='orders')return adminOrdersHtml();
  if(t==='revenue')return adminRevenueHtml();
  if(t==='users')return adminUsersHtml();
  if(t==='tickets')return adminTicketsHtml();
  if(t==='analytics')return adminAnalyticsHtml();
  if(t==='settings')return adminSettingsHtml();
  if(t==='logs')return adminLogsHtml();
  return '';
}
function adminOverviewHtml(){
  const d=state.adminOverview||{},u=d.users||{},o=d.orders||{},r=d.revenue||{};
  return `<div class="admin-title"><h2>Business overview</h2><button class="btn btn-ghost btn-small" data-action="refresh-admin">↻ Refresh</button></div>
  <div class="admin-stats"><div class="admin-stat"><span>Total users</span><b>${num(u.total||0)}</b></div><div class="admin-stat"><span>Total orders</span><b>${num(o.total||0)}</b></div><div class="admin-stat"><span>Verified revenue</span><b>${money(r.total||0)}</b></div><div class="admin-stat profit"><span>Estimated profit</span><b>${money(d.estimated_profit_bdt||0)}</b></div></div>
  <div class="admin-stats"><div class="admin-stat"><span>Active users</span><b>${num(u.active||0)}</b></div><div class="admin-stat"><span>Completed sales</span><b>${num(o.completed||0)}</b></div><div class="admin-stat"><span>Supplier + fulfilment</span><b>${money(d.supplier_cost_bdt||0)}</b></div><div class="admin-stat"><span>Points liability</span><b>${money(d.outstanding_liability_bdt||0)}</b></div><div class="admin-stat"><span>Provider payout received</span><b>${money(r.paid||0)}</b></div><div class="admin-stat"><span>Completed sales value</span><b>${money(d.completed_sales_bdt||0)}</b></div></div>
  <div class="admin-panels"><section class="surface-card"><h3>Revenue trend · last 7 days</h3>${chartHtml(d.daily_revenue||[])}</section><section class="surface-card"><h3>Quick controls</h3><div class="inline-list"><div class="list-row"><div><strong>Top-up mode</strong><small>${esc(state.bootstrap?.settings?.fulfillment_mode||'manual')} delivery</small></div><button class="btn btn-ghost btn-small" data-admin-tab="settings">Configure</button></div><div class="list-row"><div><strong>Pending orders</strong><small>${num(o.pending||0)} awaiting action</small></div><button class="btn btn-ghost btn-small" data-admin-tab="orders">Review</button></div><div class="list-row"><div><strong>System notices</strong><small>Announcements and maintenance</small></div><button class="btn btn-ghost btn-small" data-admin-tab="settings">Manage</button></div></div></section></div>
  <section class="surface-card" style="margin-top:14px"><h3>Recent orders</h3>${(d.recent_orders||[]).length?`<div class="table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Reward</th><th>Points</th><th>Status</th></tr></thead><tbody>${d.recent_orders.map(x=>`<tr><td>${esc(x.id.slice(0,8))}</td><td><strong>${esc(x.full_name)}</strong><small style="display:block;color:var(--muted)">${esc(x.email)}</small></td><td>${esc(x.product_title_snapshot)}</td><td>${num(x.points_reserved)}</td><td>${statusPill(x.status)}</td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state">No orders recorded yet.</div>`}</section>`;
}
function chartHtml(rows){if(!rows.length)return `<div class="empty-state">Verified revenue data will appear here.</div>`;const max=Math.max(1,...rows.map(r=>+r.revenue));return `<div class="bar-chart">${rows.map(r=>`<div class="bar-col"><div class="bar" style="height:${Math.max(4,+r.revenue/max*100)}%"></div><small>${esc(r.day.slice(5))}</small></div>`).join('')}</div>`;}
function adminProductsHtml(){
  return `<div class="admin-title"><h2>Top-up products & events</h2><button class="btn btn-primary btn-small" data-action="add-product">+ Add package</button></div><p class="muted">Add diamonds, weekly/monthly memberships and custom event products such as Less is More. Every card has its own title, points price, supplier cost and image.</p>
  ${(state.adminProducts||[]).length?`<div class="table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th>Points</th><th>Cost</th><th>Visibility</th><th>Actions</th></tr></thead><tbody>${state.adminProducts.map(p=>`<tr><td><strong>${esc(p.title)}</strong><small style="display:block;color:var(--muted)">${esc(p.sku||'No SKU')}</small></td><td>${esc(p.category)}</td><td>${num(p.points_price)}</td><td>${money(p.supplier_cost_bdt)}</td><td>${p.active?statusPill('active'):statusPill('disabled')}</td><td><div class="admin-actions"><button class="btn btn-ghost btn-small" data-edit-product="${esc(p.id)}">Edit</button><button class="btn btn-danger btn-small" data-delete-product="${esc(p.id)}">Hide</button></div></td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state"><strong>No reward packages configured.</strong>Add your first diamond or event package.</div>`}`;
}
function adminMissionsHtml(){
  return `<div class="admin-title"><h2>Mission manager</h2><button class="btn btn-primary btn-small" data-action="add-mission">+ Create mission</button></div><p class="muted">Provider-based missions pay only after verified server callbacks. Daily check-in can be rewarded internally.</p>
  ${(state.adminMissions||[]).length?`<div class="table-wrap"><table><thead><tr><th>Mission</th><th>Category</th><th>Provider</th><th>Reward</th><th>Status</th><th>Actions</th></tr></thead><tbody>${state.adminMissions.map(m=>`<tr><td><strong>${esc(m.title)}</strong><small style="display:block;color:var(--muted)">${esc(m.id.slice(0,8))}</small></td><td>${esc(m.category)}</td><td>${esc(m.provider_name||'Internal')}</td><td>${num(m.reward_points)} pts</td><td>${m.active?statusPill('active'):statusPill('disabled')}</td><td><div class="admin-actions"><button class="btn btn-ghost btn-small" data-edit-mission="${esc(m.id)}">Edit</button><button class="btn btn-danger btn-small" data-delete-mission="${esc(m.id)}">Disable</button></div></td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state">No missions created yet. Add your first approved offer or daily task.</div>`}`;
}
function adminProvidersHtml(){
  return `<div class="admin-title"><h2>Reward providers</h2><button class="btn btn-primary btn-small" data-action="add-provider">+ Add provider</button></div><div class="notice-bar">Use only providers that approve incentivized traffic and game-top-up rewards in writing. The generic callback accepts signed Fricaa JSON; provider-specific adapters may be required.</div>
  ${(state.providers||[]).length?`<div class="table-wrap"><table><thead><tr><th>Provider</th><th>Type</th><th>Webhook secret</th><th>Status</th><th>Actions</th></tr></thead><tbody>${state.providers.map(p=>`<tr><td><strong>${esc(p.name)}</strong><small style="display:block;color:var(--muted)">${esc(p.slug)}</small></td><td>${esc(p.kind)}</td><td>${p.secret_configured?'Configured':'Missing'}</td><td>${p.enabled?statusPill('active'):statusPill('disabled')}</td><td><button class="btn btn-ghost btn-small" data-toggle-provider="${esc(p.id)}" data-enabled="${p.enabled?0:1}">${p.enabled?'Disable':'Enable'}</button></td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state">No providers connected. Add an approved provider after receiving publisher access.</div>`}`;
}
function adminOrdersHtml(){
  const rows=state.adminOrders||[];return `<div class="admin-title"><h2>Order management</h2><button class="btn btn-ghost btn-small" data-action="refresh-admin">↻ Refresh</button></div>${rows.length?`<div class="table-wrap"><table><thead><tr><th>Order / Player</th><th>Customer</th><th>Points</th><th>Mode</th><th>Status</th><th>Action</th></tr></thead><tbody>${rows.map(o=>`<tr><td><strong>${esc(o.product_title_snapshot)}</strong><small style="display:block;color:var(--muted)">UID ${esc(o.uid)} · ${esc(o.server)}</small><small style="display:block;color:var(--muted)">${esc(o.id.slice(0,8))}</small></td><td>${esc(o.full_name)}<small style="display:block;color:var(--muted)">${esc(o.email)}</small></td><td>${num(o.points_reserved)}</td><td>${esc(o.fulfillment_mode)}</td><td>${statusPill(o.status)}</td><td><div class="admin-actions">${['pending_approval','approved'].includes(o.status)?`<button class="btn btn-ghost btn-small" data-order-action="approve" data-id="${esc(o.id)}">Approve</button>`:''}${['approved','pending_approval','processing'].includes(o.status)?`<button class="btn btn-primary btn-small" data-order-action="complete" data-id="${esc(o.id)}">Complete</button><button class="btn btn-ghost btn-small" data-order-action="send_auto" data-id="${esc(o.id)}">API</button><button class="btn btn-danger btn-small" data-order-action="reject_refund" data-id="${esc(o.id)}">Refund</button>`:''}</div></td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state">No orders available.</div>`}`;
}
function adminRevenueHtml(){
  const rows=state.adminRevenue||[];const total=rows.filter(r=>['verified','paid'].includes(r.status)).reduce((a,r)=>a+Number(r.amount_bdt||0),0);const paid=rows.filter(r=>r.status==='paid').reduce((a,r)=>a+Number(r.amount_bdt||0),0);
  return `<div class="admin-title"><h2>Provider revenue ledger</h2><button class="btn btn-ghost btn-small" data-action="refresh-admin">↻ Refresh</button></div><div class="admin-stats"><div class="admin-stat"><span>Recorded verified revenue</span><b>${money(total)}</b></div><div class="admin-stat profit"><span>Provider payouts marked received</span><b>${money(paid)}</b></div></div><div class="notice-bar">Mark a conversion as Paid only after the provider has actually sent the payout to your approved payment method. Reversed conversions are excluded from revenue analytics.</div>${rows.length?`<div class="table-wrap"><table><thead><tr><th>Conversion</th><th>Provider / Mission</th><th>Revenue</th><th>Status</th><th>Created</th><th>Action</th></tr></thead><tbody>${rows.map(r=>`<tr><td><strong>${esc((r.conversion_id||r.id).slice(0,20))}</strong><small style="display:block;color:var(--muted)">${esc(r.user_email||'')}</small></td><td>${esc(r.provider_name||'Provider')}<small style="display:block;color:var(--muted)">${esc(r.mission_title||'')}</small></td><td>${money(r.amount_bdt)}</td><td>${statusPill(r.status)}</td><td>${new Date(r.created_at).toLocaleDateString()}</td><td>${r.status==='verified'?`<button class="btn btn-primary btn-small" data-revenue-action="paid" data-id="${esc(r.id)}">Mark paid</button><button class="btn btn-danger btn-small" data-revenue-action="reversed" data-id="${esc(r.id)}">Reverse</button>`:''}</td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state">Verified provider conversions will appear here.</div>`}`;
}
function adminUsersHtml(){
  const rows=state.adminUsers||[];return `<div class="admin-title"><h2>User management</h2><form data-form="user-search" style="display:flex;gap:7px"><input class="field" name="q" placeholder="Search name or email" style="width:190px"><button class="btn btn-ghost btn-small">Search</button></form></div>${rows.length?`<div class="table-wrap"><table><thead><tr><th>User</th><th>Points</th><th>Level</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows.map(u=>`<tr><td><strong>${esc(u.full_name)}</strong><small style="display:block;color:var(--muted)">${esc(u.email)}</small></td><td>${num(u.points)}</td><td>${num(u.level)}</td><td>${statusPill(u.status)}</td><td><div class="admin-actions"><button class="btn btn-ghost btn-small" data-user-detail="${esc(u.id)}">Details</button><button class="btn btn-danger btn-small" data-user-ban="${esc(u.id)}" data-status="${u.status==='banned'?'active':'banned'}">${u.status==='banned'?'Unban':'Ban'}</button><button class="btn btn-ghost btn-small" data-user-points="${esc(u.id)}">± Points</button><button class="btn btn-ghost btn-small" data-user-level="${esc(u.id)}">Level</button></div></td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state">No users match this search.</div>`}`;
}
function adminTicketsHtml(){
  const rows=state.tickets||[];return `<div class="admin-title"><h2>Support inbox</h2><button class="btn btn-ghost btn-small" data-action="refresh-admin">↻ Refresh</button></div>${rows.length?`<div class="table-wrap"><table><thead><tr><th>Ticket</th><th>Customer</th><th>Last message</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows.map(t=>`<tr><td><strong>${esc(t.subject)}</strong><small style="display:block;color:var(--muted)">${esc(t.id.slice(0,8))}</small></td><td>${esc(t.full_name)}<small style="display:block;color:var(--muted)">${esc(t.email)}</small></td><td>${esc(t.last_message||'—').slice(0,55)}</td><td>${statusPill(t.status)}</td><td><button class="btn btn-primary btn-small" data-admin-ticket="${esc(t.id)}">Open chat</button></td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state">No support tickets.</div>`}`;
}
function adminAnalyticsHtml(){
  const a=state.analytics||{};return `<div class="admin-title"><h2>Business analytics</h2><button class="btn btn-ghost btn-small" data-action="refresh-admin">↻ Refresh</button></div><div class="admin-stats"><div class="admin-stat"><span>Point liability</span><b>${num(a.wallet?.points_liability||0)}</b></div><div class="admin-stat"><span>Users</span><b>${num(a.wallet?.users||0)}</b></div><div class="admin-stat"><span>Active providers</span><b>${num(a.providers?.length||0)}</b></div><div class="admin-stat"><span>Tracked products</span><b>${num(a.products?.length||0)}</b></div></div><div class="admin-panels"><section class="surface-card"><h3>Revenue by provider</h3>${a.providers?.length?`<div class="inline-list">${a.providers.map(p=>`<div class="list-row"><div><strong>${esc(p.name)}</strong><small>${esc(p.kind)} · ${num(p.conversions)} conversions</small></div><b>${money(p.revenue_bdt)}</b></div>`).join('')}</div>`:`<div class="empty-state">No verified conversions yet.</div>`}</section><section class="surface-card"><h3>Top redeem products</h3>${a.products?.length?`<div class="inline-list">${a.products.map(p=>`<div class="list-row"><div><strong>${esc(p.title)}</strong><small>${num(p.orders)} orders</small></div><b>${money(p.supplier_cost_bdt)}</b></div>`).join('')}</div>`:`<div class="empty-state">Completed orders will appear here.</div>`}</section></div><section class="surface-card" style="margin-top:14px"><h3>Mission performance</h3>${a.missions?.length?`<div class="table-wrap"><table><thead><tr><th>Mission</th><th>Category</th><th>Completions</th><th>Points issued</th><th>Tracked revenue</th></tr></thead><tbody>${a.missions.map(m=>`<tr><td><strong>${esc(m.title)}</strong></td><td>${esc(m.category)}</td><td>${num(m.completions)}</td><td>${num(m.points_paid)}</td><td>${money(m.revenue_bdt)}</td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state">No completed missions yet.</div>`}</section>`;
}
function adminSettingsHtml(){
  const s=state.adminSettings||{},sup=state.supplierStatus||{};return `<div class="admin-title"><h2>Platform settings</h2><button class="btn btn-ghost btn-small" data-action="refresh-admin">↻ Refresh</button></div><div class="content-grid"><section class="surface-card"><h3>Website & user experience</h3><form class="form-stack" data-form="site-settings"><div class="form-field"><label>Website name</label><input class="field" name="site_name" value="${esc(s.site_name||'Fricaa')}"></div><div class="form-field"><label>Tagline</label><input class="field" name="site_tagline" value="${esc(s.site_tagline||'Earn points. Unlock rewards.')}"></div><div class="form-field"><label>Announcement title</label><input class="field" name="announcement_title" value="${esc(s.announcement_title||'')}"></div><div class="form-field"><label>Announcement text</label><textarea class="field" name="announcement_body">${esc(s.announcement_body||'')}</textarea></div><label class="checkbox-row"><input type="checkbox" name="announcement_enabled" ${s.announcement_enabled==='true'?'checked':''}> Show announcement site-wide</label><div class="form-field"><label>Maintenance message</label><textarea class="field" name="maintenance_message">${esc(s.maintenance_message||'')}</textarea></div><label class="checkbox-row"><input type="checkbox" name="maintenance_enabled" ${s.maintenance_enabled==='true'?'checked':''}> Enable maintenance mode (users only)</label><label class="checkbox-row"><input type="checkbox" name="support_enabled" ${s.support_enabled!=='false'?'checked':''}> Enable user support tickets</label><div class="form-field"><label>Top-up fulfilment mode</label><select class="field" name="fulfillment_mode"><option value="manual" ${s.fulfillment_mode!=='automatic'?'selected':''}>Manual approval</option><option value="automatic" ${s.fulfillment_mode==='automatic'?'selected':''}>Automatic supplier API</option></select></div><div class="form-field"><label>Referral reward (points)</label><input class="field" type="number" min="0" name="referral_reward_points" value="${esc(s.referral_reward_points||25)}"></div><div class="form-field"><label>Points per ৳1 of reward cost</label><input class="field" type="number" min="1" name="points_per_bdt" value="${esc(s.points_per_bdt||10)}"><span class="form-help">Example: 10 points = ৳1 of redemption value.</span></div><div class="form-field"><label>Fulfilment / API fee (BDT)</label><input class="field" type="number" min="0" name="fulfillment_fee_bdt" value="${esc(s.fulfillment_fee_bdt||2)}"></div><div class="form-field"><label>Minimum target profit per redemption (BDT)</label><input class="field" type="number" min="0" name="minimum_profit_bdt" value="${esc(s.minimum_profit_bdt||5)}"></div><button class="btn btn-primary" type="submit">Save platform settings</button></form></section>
  <section class="surface-card"><h3>Supplier API configuration</h3><p class="muted">The API token is encrypted in D1 using APP_ENCRYPTION_KEY. It is never returned to the browser.</p><div class="notice-bar">Generic JSON contract: POST {order_id, uid, server, product_sku, product_title}. Response: {status: success|pending|failed, transaction_id}.</div><form class="form-stack" data-form="supplier-settings"><div class="form-field"><label>Supplier HTTPS endpoint</label><input class="field" name="endpoint" value="${esc(sup.endpoint||'')}" placeholder="https://provider.example/api/topup" required></div><div class="form-field"><label>API token ${sup.token_configured?'(configured; leave blank to keep)':''}</label><input class="field" name="api_key" type="password" placeholder="Paste supplier API token"></div><label class="checkbox-row"><input type="checkbox" name="enabled" ${sup.enabled?'checked':''}> Enable automatic supplier requests</label><button class="btn btn-ghost" type="submit">Save supplier configuration</button></form><p class="form-help" style="margin-top:14px">Encryption key configured: ${sup.encryption_ready?'Yes':'No — set APP_ENCRYPTION_KEY before saving.'}</p></section></div>`;
}
function adminLogsHtml(){
  const rows=state.logs||[];return `<div class="admin-title"><h2>Admin audit logs</h2><button class="btn btn-ghost btn-small" data-action="refresh-admin">↻ Refresh</button></div>${rows.length?`<div class="table-wrap"><table><thead><tr><th>Time</th><th>Admin</th><th>Action</th><th>Target</th><th>Details</th></tr></thead><tbody>${rows.map(l=>`<tr><td>${new Date(l.created_at).toLocaleString()}</td><td>${esc(l.admin_id||'system')}</td><td><strong>${esc(l.action)}</strong></td><td>${esc(l.target_type||'—')} ${esc(l.target_id||'')}</td><td>${esc(l.details_json||'{}').slice(0,90)}</td></tr>`).join('')}</tbody></table></div>`:`<div class="empty-state">Admin actions will be recorded here.</div>`}`;

}

async function loadBootstrap(){try{const d=await api('public/bootstrap');state.bootstrap=d;state.products=d.products||[];}catch(e){console.error(e);state.bootstrap={settings:{},stats:{},products:[]};}render();if(state.user)connectLive();}
async function loadDashboard(){if(!state.user)return;try{state.dashboard=await api('me');state.user=state.dashboard.user;render();}catch(e){if(e.message.includes('sign in')){state.user=null;render();}else toast(e.message,'error');}}
async function loadMissions(){if(!state.user){render();return;}try{state.missions=(await api('missions')).missions||[];if(state.view==='earn')render();}catch(e){toast(e.message,'error');}}
async function loadProducts(){try{state.products=(await api('products')).products||[];if(state.view==='shop')render();}catch(e){toast(e.message,'error');}}
async function loadWallet(){if(!state.user)return;try{state.walletLedger=(await api('wallet')).transactions||[];if(state.view==='wallet')render();}catch(e){toast(e.message,'error');}}
async function loadOrders(){if(!state.user)return;try{state.orders=(await api('orders')).orders||[];if(state.view==='orders')render();}catch(e){toast(e.message,'error');}}
async function loadReferrals(){if(!state.user)return;try{state.referrals=await api('referrals');if(state.view==='referrals')render();}catch(e){toast(e.message,'error');}}
async function loadTickets(){if(!state.user)return;try{state.tickets=(await api('support/tickets')).tickets||[];if(!state.selectedTicket&&state.tickets[0])state.selectedTicket=state.tickets[0].id;if(state.selectedTicket)await loadTicketMessages(state.selectedTicket);if(state.view==='support')render();}catch(e){toast(e.message,'error');}}
async function loadTicketMessages(id){try{state.ticketMessages=(await api(`support/tickets/${encodeURIComponent(id)}/messages`)).messages||[];connectTicketLive(id);}catch(e){state.ticketMessages=[];}}

async function loadAdminTab(tab){
  state.adminTab=tab;
  if(tab==='overview')state.adminOverview=(await api('admin/overview')).data;
  else if(tab==='products')state.adminProducts=(await api('admin/products')).products||[];
  else if(tab==='missions'){state.adminMissions=(await api('admin/missions')).missions||[];state.providers=(await api('admin/providers')).providers||[];}
  else if(tab==='providers')state.providers=(await api('admin/providers')).providers||[];
  else if(tab==='orders')state.adminOrders=(await api('admin/orders')).orders||[];
  else if(tab==='revenue')state.adminRevenue=(await api('admin/revenue')).revenue||[];
  else if(tab==='users')state.adminUsers=(await api('admin/users')).users||[];
  else if(tab==='tickets')state.tickets=(await api('admin/tickets')).tickets||[];
  else if(tab==='analytics')state.analytics=await api('admin/analytics');
  else if(tab==='settings'){const d=await api('admin/settings');state.adminSettings=d.settings;state.supplierStatus={...d.supplier,encryption_ready:d.encryption_ready};}
  else if(tab==='logs')state.logs=(await api('admin/logs')).logs||[];
  const target=$('#admin-content');if(target)target.innerHTML=renderAdminPanel();else render();
}
async function loadAdminData(){try{await loadAdminTab(state.adminTab||'overview');}catch(e){toast(e.message,'error');}}

function openAuth(mode='login'){
  const ref=new URLSearchParams(location.search).get('ref')||'';
  const isRegister=mode==='register';
  modal(`${modalHeader(isRegister?'Create your Fricaa account':'Welcome back to Fricaa',isRegister?'Set up your player profile in a few steps.':'Sign in and continue your rewards journey.')}
    <form class="form-stack" data-form="${isRegister?'register':'login'}">${isRegister?`<div class="form-field"><label>Full name</label><input class="field" name="full_name" autocomplete="name" placeholder="Your full name" maxlength="80" required></div>`:''}
      <div class="form-field"><label>Gmail / Email address</label><input class="field" type="email" name="email" autocomplete="email" placeholder="you@gmail.com" required></div>
      <div class="form-field"><label>Password</label><input class="field" type="password" name="password" autocomplete="${isRegister?'new-password':'current-password'}" minlength="10" placeholder="At least 10 characters" required></div>
      ${isRegister?`<div class="form-field"><label>Confirm password</label><input class="field" type="password" name="confirm_password" autocomplete="new-password" minlength="10" required></div><div class="form-field"><label>Referral code <span style="color:var(--muted);font-weight:400">(optional)</span></label><input class="field" name="referral_code" value="${esc(ref)}" placeholder="FRICAA123"></div>`:''}
      <div id="turnstile-widget"></div><button class="btn btn-primary btn-block" type="submit">${isRegister?'Create account':'Log in'} ↗</button></form>
    <div class="divider-text">or continue with</div><div class="google-button-wrap" id="google-button"><span class="form-help">Google sign-in loads when OAuth is configured.</span></div>
    <div class="auth-toggle">${isRegister?'Already have an account?':'New to Fricaa?'} <button data-action="${isRegister?'login':'register'}">${isRegister?'Log in':'Create an account'}</button></div>
    <p class="form-help" style="text-align:center;margin:14px 0 0">By continuing, you agree to the platform terms and mission-provider rules.</p>`);
  loadGoogleButton();loadTurnstile();
}
let googleScriptLoaded=false,turnstileScriptLoaded=false;
function loadGoogleButton(){
  const cfg=state.bootstrap?.google_client_id;if(!cfg||cfg.startsWith('REPLACE')){$('#google-button').innerHTML='<span class="form-help">Google sign-in not configured yet.</span>';return;}
  window.handleFricaaGoogle=async response=>{try{const data=await api('auth/google',{method:'POST',body:JSON.stringify({credential:response.credential,referral_code:new URLSearchParams(location.search).get('ref')||''})});await afterLogin(data.user);}catch(e){toast(e.message,'error');}};
  const mount=()=>{if(!window.google?.accounts?.id||!$('#google-button'))return;$('#google-button').innerHTML='';window.google.accounts.id.initialize({client_id:cfg,callback:window.handleFricaaGoogle,auto_select:false});window.google.accounts.id.renderButton($('#google-button'),{theme:state.theme==='dark'?'filled_black':'outline',size:'large',shape:'pill',text:'continue_with',width:280});};
  if(window.google?.accounts?.id){mount();return;}if(!googleScriptLoaded){googleScriptLoaded=true;const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.async=true;s.defer=true;s.onload=mount;s.onerror=()=>{$('#google-button').textContent='Google sign-in could not load.';};document.head.append(s);}else setTimeout(mount,400);
}
function loadAdminGoogleButton(){
  const target=$('#admin-google-button');if(!target)return;
  const cfg=state.bootstrap?.google_client_id;
  if(!cfg||cfg.startsWith('REPLACE')){target.innerHTML='<span class="form-help">Google administrator sign-in is not configured.</span>';return;}
  window.handleFricaaAdminGoogle=async response=>{
    try{
      const d=await api('auth/admin-google',{method:'POST',body:JSON.stringify({credential:response.credential,turnstile_token:window.fricaaTurnstileToken||''})});
      window.fricaaTurnstileToken='';state.user=d.user;state.view='admin';render();connectLive();await loadAdminTab('overview');toast('Administrator session started.');
    }catch(e){toast(e.message,'error');}
  };
  const mount=()=>{
    if(!window.google?.accounts?.id||!$('#admin-google-button'))return;
    $('#admin-google-button').innerHTML='';
    window.google.accounts.id.initialize({client_id:cfg,callback:window.handleFricaaAdminGoogle,auto_select:false});
    window.google.accounts.id.renderButton($('#admin-google-button'),{theme:state.theme==='dark'?'filled_black':'outline',size:'large',shape:'pill',text:'continue_with',width:280});
  };
  if(window.google?.accounts?.id){mount();return;}
  if(!googleScriptLoaded){googleScriptLoaded=true;const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.async=true;script.defer=true;script.onload=mount;script.onerror=()=>{const el=$('#admin-google-button');if(el)el.textContent='Google sign-in could not load.';};document.head.append(script);}
  else setTimeout(mount,350);
}
function loadTurnstile(){
  const key=state.bootstrap?.turnstile_site_key;if(!key||key.startsWith('REPLACE'))return;
  const mount=()=>{if(window.turnstile&&$('#turnstile-widget')){window.turnstile.render('#turnstile-widget',{sitekey:key,theme:state.theme,callback:token=>{window.fricaaTurnstileToken=token;},'expired-callback':()=>{window.fricaaTurnstileToken='';}});}};
  if(window.turnstile){mount();return;}if(!turnstileScriptLoaded){turnstileScriptLoaded=true;const s=document.createElement('script');s.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';s.async=true;s.defer=true;s.onload=mount;document.head.append(s);}
}
async function afterLogin(user){if(state.adminEntry){if(user.role!=='admin'){try{await api('auth/logout',{method:'POST',body:'{}'});}catch{}state.user=null;state.view='admin-login';render();toast('This account does not have administrator access.','error');return;}closeModal();state.user=user;state.view='admin';render();connectLive();await loadAdminTab('overview');return;}state.user=user;closeModal();state.view='dashboard';await loadDashboard();connectLive();toast(`Welcome to Fricaa, ${user.full_name.split(' ')[0]}!`);if(user.email_verified===false)toast('Verify your email before starting missions or redeeming rewards.','warning');}

function openAvatarPicker(){
  state.selectedAvatar=state.user?.default_avatar||'fox-mage';
  modal(`${modalHeader('Choose your avatar','Pick a look for your Fricaa player profile. You can change it later.')}
    <div class="avatar-grid">${avatarNames.map(a=>`<button type="button" class="avatar-option ${state.selectedAvatar===a?'selected':''}" data-avatar="${a}" title="${a.replaceAll('-',' ')}"><img src="${avatarUrl(a)}" alt="${a.replaceAll('-',' ')}"></button>`).join('')}</div>
    <div class="avatar-actions"><button class="btn btn-ghost" data-action="cancel-avatar">Cancel</button><button class="btn btn-primary" data-action="save-avatar">Save avatar</button></div>`);
}
function openProductModal(product=null){
  const p=product||{};state.editingProduct=p.id||null;
  modal(`${modalHeader(product?'Edit reward package':'Add a reward package','Create diamonds, memberships or your own limited-time event card.')}
  <form class="form-stack" data-form="admin-product" data-id="${esc(p.id||'')}"><div class="admin-form-grid">
    <div class="form-field"><label>Package title</label><input class="field" name="title" value="${esc(p.title||'')}" placeholder="50 Diamonds / Weekly Membership" required></div>
    <div class="form-field"><label>Category</label><input class="field" name="category" value="${esc(p.category||'Diamonds')}" placeholder="Diamonds / Membership / Less is More" required></div>
    <div class="form-field"><label>Supplier SKU</label><input class="field" name="sku" value="${esc(p.sku||'')}" placeholder="Supplier package code"></div>
    <div class="form-field"><label>Diamonds (optional)</label><input class="field" name="diamonds" type="number" min="0" value="${esc(p.diamonds||0)}"></div>
    <div class="form-field"><label>Points price</label><input class="field" name="points_price" type="number" min="0" value="${esc(p.points_price||0)}" required></div>
    <div class="form-field"><label>Supplier cost (BDT)</label><input class="field" name="supplier_cost_bdt" type="number" min="0" value="${esc(p.supplier_cost_bdt||0)}"></div>
    <div class="form-field full"><label>Card image URL or uploaded image URL</label><input class="field" name="image_url" id="product-image-url" value="${esc(p.image_url||'')}" placeholder="/api/media/products/… or https://…"></div>
    <div class="form-field full"><label>Upload card picture</label><input class="field" id="product-image-file" type="file" accept="image/png,image/jpeg,image/webp"><span class="form-help">JPG, PNG, WebP — maximum 2 MB.</span></div>
    <div class="form-field full"><label>Description</label><textarea class="field" name="description" placeholder="Describe the reward…">${esc(p.description||'')}</textarea></div>
    <div class="form-field full"><label>Event metadata (JSON, optional)</label><input class="field" name="metadata" value="${esc(p.metadata_json||'{}')}" placeholder='{"event":"LESS IS MORE","bonus":"Limited time"}'></div><div class="form-field"><label>Starts at (optional)</label><input class="field" type="datetime-local" name="starts_at" value="${esc(String(p.starts_at||'').slice(0,16))}"></div><div class="form-field"><label>Ends at (optional)</label><input class="field" type="datetime-local" name="ends_at" value="${esc(String(p.ends_at||'').slice(0,16))}"></div>
    <div class="form-field"><label>Sort order</label><input class="field" name="sort_order" type="number" value="${esc(p.sort_order??100)}"></div>
    <div class="form-field"><label class="checkbox-row"><input type="checkbox" name="active" ${p.id?(p.active?'checked':''):'checked'}> Visible in shop</label></div>
  </div><button class="btn btn-primary btn-block" type="submit">${product?'Save changes':'Create reward package'}</button></form>`,true);
}
function openMissionModal(m=null){
  const x=m||{};state.editingMission=x.id||null;
  modal(`${modalHeader(m?'Edit mission':'Create a mission','Configure the task, points and provider verification route.')}
  <form class="form-stack" data-form="admin-mission" data-id="${esc(x.id||'')}"><div class="admin-form-grid">
    <div class="form-field"><label>Mission title</label><input class="field" name="title" value="${esc(x.title||'')}" required></div>
    <div class="form-field"><label>Category</label><select class="field" name="category">${['offerwall','shortlink','video','survey','sponsored','referral','daily','other'].map(c=>`<option value="${c}" ${x.category===c?'selected':''}>${c}</option>`).join('')}</select></div>
    <div class="form-field"><label>Provider</label><select class="field" name="provider_id"><option value="">Internal / none</option>${(state.providers||[]).map(p=>`<option value="${esc(p.id)}" ${x.provider_id===p.id?'selected':''}>${esc(p.name)} (${esc(p.kind)})</option>`).join('')}</select></div>
    <div class="form-field"><label>Task handling</label><select class="field" name="task_kind"><option value="postback" ${x.task_kind!=='daily_checkin'?'selected':''}>Verified provider callback</option><option value="daily_checkin" ${x.task_kind==='daily_checkin'?'selected':''}>Daily check-in (internal)</option></select></div>
    <div class="form-field"><label>Reward points</label><input class="field" type="number" min="0" name="reward_points" value="${esc(x.reward_points||0)}" required></div>
    <div class="form-field"><label>Expected verified revenue (BDT)</label><input class="field" type="number" min="0" name="expected_revenue_bdt" value="${esc(x.expected_revenue_bdt||0)}"></div>
    <div class="form-field"><label>Global daily cap</label><input class="field" type="number" min="1" name="daily_limit" value="${esc(x.daily_limit||100000)}"></div>
    <div class="form-field"><label>Per-user limit</label><input class="field" type="number" min="1" name="per_user_limit" value="${esc(x.per_user_limit||1)}"></div>
    <div class="form-field full"><label>Destination URL (use {subid} placeholder)</label><input class="field" name="destination_url" value="${esc(x.destination_url||'')}" placeholder="https://provider.example/offer?subid={subid}"></div>
    <div class="form-field full"><label>Description</label><textarea class="field" name="description">${esc(x.description||'')}</textarea></div>
    <div class="form-field"><label>Sort order</label><input class="field" name="sort_order" type="number" value="${esc(x.sort_order??100)}"></div>
    <div class="form-field"><label class="checkbox-row"><input type="checkbox" name="active" ${x.id?(x.active?'checked':''):'checked'}> Active</label><label class="checkbox-row"><input type="checkbox" name="featured" ${x.featured?'checked':''}> Featured</label></div>
  </div><button class="btn btn-primary btn-block" type="submit">${m?'Save mission':'Create mission'}</button></form>`,true);
}
function openProviderModal(){
  modal(`${modalHeader('Add a reward provider','Use a provider that has approved your site and incentivized traffic.')}
  <form class="form-stack" data-form="admin-provider"><div class="form-field"><label>Provider name</label><input class="field" name="name" placeholder="Provider name" required></div><div class="form-field"><label>Provider slug</label><input class="field" name="slug" placeholder="provider-name" required></div><div class="form-field"><label>Integration category</label><select class="field" name="kind">${['offerwall','shortlink','video','survey','sponsored','other'].map(x=>`<option value="${x}">${x}</option>`).join('')}</select></div><div class="form-field"><label>Webhook secret (16+ characters)</label><input class="field" type="password" name="webhook_secret" minlength="16" required></div><div class="form-field"><label>Notes / embed URL (optional)</label><input class="field" name="embed_url" placeholder="HTTPS provider URL"></div><div class="form-field"><label>Admin notes</label><textarea class="field" name="notes"></textarea></div><label class="checkbox-row"><input type="checkbox" name="enabled"> Provider approved and ready</label><button class="btn btn-primary btn-block">Save provider</button></form>`,true);
}
function openBuyModal(productId){
  if(!state.user){openAuth('login');return;}const p=(state.products||[]).find(x=>x.id===productId);if(!p)return;
  modal(`${modalHeader(`Redeem ${p.title}`,'Check your Free Fire UID carefully before placing an order.')}
    <div class="referral-box" style="margin-bottom:15px"><div class="product-category">${esc(p.category)}</div><h3 style="margin:5px 0">${esc(p.title)}</h3><div class="referral-code" style="font-size:21px;letter-spacing:0">${num(p.points_price)} PTS</div><small style="color:var(--muted)">Your current balance: ${num(state.user.points)} points</small></div>
    <form class="form-stack" data-form="place-order"><input type="hidden" name="product_id" value="${esc(p.id)}"><div class="form-field"><label>Free Fire UID</label><input class="field" name="uid" inputmode="numeric" pattern="[0-9]{5,18}" maxlength="18" placeholder="Enter numeric UID" required></div><div class="form-field"><label>Server / Region</label><select class="field" name="server"><option value="BD">Bangladesh (BD)</option><option value="Other">Other / confirm with support</option></select></div><p class="form-help">Points are reserved when you place the order. Failed or rejected orders are refunded to your wallet. Check the order status from My Orders.</p><button class="btn btn-primary btn-block" type="submit">Confirm redemption ↗</button></form>`,false);
}
function openNewTicket(){modal(`${modalHeader('Create a support ticket','Tell our team what happened. Include the order ID if relevant.')}<form class="form-stack" data-form="new-ticket"><div class="form-field"><label>Subject</label><input class="field" name="subject" placeholder="e.g. Top-up order is pending" required maxlength="100"></div><div class="form-field"><label>Category</label><select class="field" name="category"><option value="topup">Top-up issue</option><option value="wallet">Wallet / points</option><option value="mission">Mission / offer</option><option value="account">Account</option><option value="general">General</option></select></div><div class="form-field"><label>Message</label><textarea class="field" name="message" placeholder="Describe the issue…" required maxlength="2000"></textarea></div><button class="btn btn-primary btn-block">Create ticket</button></form>`);}
async function openUserDetails(id){
  try{const d=await api(`admin/users/${id}`);const u=d.user;modal(`${modalHeader('User account details',u.email)}<div class="content-grid"><div class="metric-card"><span>Points</span><b>${num(u.points)}</b></div><div class="metric-card"><span>Level</span><b>${num(u.level)}</b></div></div><div class="list-row"><span>Account status</span>${statusPill(u.status)}</div><div class="list-row"><span>Role</span><strong>${esc(u.role)}</strong></div><div class="list-row"><span>Referral code</span><strong>${esc(u.referral_code)}</strong></div><div class="list-row"><span>Joined</span><strong>${new Date(u.created_at).toLocaleString()}</strong></div><h3 style="font:700 15px var(--display);margin:20px 0 10px">Recent wallet transactions</h3>${d.transactions.length?`<div class="inline-list">${d.transactions.slice(0,8).map(t=>`<div class="list-row"><div><strong>${esc(t.description)}</strong><small>${new Date(t.created_at).toLocaleString()}</small></div><b>${t.entry_type==='debit'?'-':'+'}${num(t.amount)}</b></div>`).join('')}</div>`:`<div class="empty-state">No wallet activity.</div>`}<h3 style="font:700 15px var(--display);margin:20px 0 10px">Recent orders</h3>${d.orders.length?`<div class="inline-list">${d.orders.slice(0,6).map(o=>`<div class="list-row"><div><strong>${esc(o.product_title_snapshot)}</strong><small>${esc(o.uid)} · ${new Date(o.created_at).toLocaleDateString()}</small></div>${statusPill(o.status)}</div>`).join('')}</div>`:`<div class="empty-state">No orders.</div>`}`,true);}catch(e){toast(e.message,'error');}
}
function openPointsModal(id){modal(`${modalHeader('Adjust user points','Use a positive number to add points or a negative number to deduct them.')}<form class="form-stack" data-form="user-points" data-id="${esc(id)}"><div class="form-field"><label>Points adjustment (+ / −)</label><input class="field" name="points_delta" type="number" step="1" placeholder="e.g. 100 or -25" required></div><div class="form-field"><label>Reason</label><input class="field" name="reason" maxlength="160" placeholder="Reason for audit log" required></div><button class="btn btn-primary btn-block">Apply adjustment</button></form>`);}
async function openLevelModal(id){modal(`${modalHeader('Set player level','The user XP is reset to the start of the selected level.') }<form class="form-stack" data-form="user-level" data-id="${esc(id)}"><div class="form-field"><label>New level</label><input class="field" type="number" name="level" min="1" max="10000" value="1" required></div><button class="btn btn-primary btn-block">Save level</button></form>`);}
async function openAdminTicket(id){
  try{const d=await api(`admin/tickets/${id}/messages`);const ticket=d.ticket;modal(`${modalHeader(`Support · ${ticket.subject}`,`Ticket ${ticket.id.slice(0,8)} · ${ticket.status}`)}<div class="chat-messages" style="min-height:220px;max-height:360px">${(d.messages||[]).map(chatBubble).join('')||'<div class="empty-state">No messages.</div>'}</div><form class="chat-compose" data-form="admin-ticket-message" data-id="${esc(id)}"><input class="field" name="message" placeholder="Reply to customer…" maxlength="2000" required><button class="btn btn-primary btn-small">Send</button></form><form data-form="ticket-status" data-id="${esc(id)}" style="display:flex;gap:8px;margin-top:12px"><select class="field" name="status"><option value="open" ${ticket.status==='open'?'selected':''}>Open</option><option value="waiting" ${ticket.status==='waiting'?'selected':''}>Waiting</option><option value="resolved" ${ticket.status==='resolved'?'selected':''}>Resolved</option><option value="closed" ${ticket.status==='closed'?'selected':''}>Closed</option></select><button class="btn btn-ghost btn-small">Update status</button></form>`,true);connectTicketLive(id);}catch(e){toast(e.message,'error');}
}
function openOrderComplete(id){modal(`${modalHeader('Complete top-up order','Enter the supplier transaction reference after you have delivered the reward.')}<form class="form-stack" data-form="order-complete" data-id="${esc(id)}"><div class="form-field"><label>Supplier transaction reference</label><input class="field" name="supplier_reference" required maxlength="120" placeholder="Supplier reference / internal proof ID"></div><div class="form-field"><label>Admin note (optional)</label><input class="field" name="note" maxlength="300"></div><button class="btn btn-primary btn-block">Mark as completed</button></form>`);}

async function handleClick(event){
  const nav=event.target.closest('[data-nav]');
  if(nav){event.preventDefault();$('#main-nav')?.classList.remove('open');const v=nav.dataset.nav;if(v==='how'){setView('home');setTimeout(()=>$('#how')?.scrollIntoView({behavior:'smooth'}),80);return;}if(v==='wallet'){setView('wallet');return;}if(['earn','shop','dashboard','orders','referrals','profile','support','admin','home'].includes(v)){if(['dashboard','earn','orders','referrals','profile','support','admin'].includes(v)&&!state.user){openAuth('login');return;}setView(v);return;}}
  const act=event.target.closest('[data-action]')?.dataset.action;
  if(act){
    if(act==='login'||act==='register'){openAuth(act);return;}
    if(act==='close-modal'){closeModal();return;}
    if(act==='go-earn'){setView('earn');return;}
    if(act==='account-menu'){setView(state.user?.role==='admin'?'admin':'dashboard');return;}
    if(act==='refresh'){await loadBootstrap();if(state.user)await loadDashboard();return;}
    if(act==='theme-toggle'){setTheme(state.theme==='dark'?'light':'dark');return;}
    if(act==='open-avatar'){openAvatarPicker();return;}
    if(act==='cancel-avatar'){closeModal();return;}
    if(act==='save-avatar'){try{await api('profile',{method:'PATCH',body:JSON.stringify({default_avatar:state.selectedAvatar,full_name:state.user.full_name})});state.user.default_avatar=state.selectedAvatar;closeModal();await loadDashboard();toast('Avatar updated.');}catch(e){toast(e.message,'error');}return;}
    if(act==='resend-verification'){try{const d=await api('auth/resend-verification',{method:'POST',body:'{}'});toast(d.message||'Verification email sent.');}catch(e){toast(e.message,'error');}return;}
    if(act==='upload-avatar'){const file=$('#avatar-upload')?.files?.[0];if(!file){toast('Choose an image first.','warning');return;}try{const fd=new FormData();fd.append('file',file);const d=await api('profile/avatar',{method:'POST',body:fd});state.user.custom_avatar_url=d.url;closeModal();await loadDashboard();toast('Custom avatar uploaded.');}catch(e){toast(e.message,'error');}return;}
    if(act==='add-product'){openProductModal();return;}
    if(act==='add-mission'){openMissionModal();return;}
    if(act==='add-provider'){openProviderModal();return;}
    if(act==='refresh-admin'){await loadAdminTab(state.adminTab);toast('Admin data refreshed.');return;}
    if(act==='new-ticket'){openNewTicket();return;}
    if(act==='copy-referral'){try{await navigator.clipboard.writeText($('#referral-link')?.value||'');toast('Referral link copied.');}catch{toast('Copy failed. Select and copy the link manually.','error');}return;}
    if(act==='wallet'){setView('dashboard');return;}
    if(act==='logout'){try{await api('auth/logout',{method:'POST',body:'{}'});}catch{}state.user=null;state.dashboard=null;disconnectLive();if(state.adminEntry){state.view='admin-login';render();}else setView('home');connectLive();toast('You have signed out.');return;}
  }
  const tab=event.target.closest('[data-admin-tab]');if(tab){await loadAdminTab(tab.dataset.adminTab);return;}
  const mfilter=event.target.closest('[data-mission-filter]');if(mfilter){state.filters.mission=mfilter.dataset.missionFilter;render();return;}
  const pfilter=event.target.closest('[data-product-filter]');if(pfilter){state.filters.product=pfilter.dataset.productFilter;render();return;}
  const start=event.target.closest('[data-start-mission]');if(start){const win=window.open('about:blank','_blank');if(win)win.opener=null;try{const d=await api(`missions/${start.dataset.startMission}/start`,{method:'POST',body:'{}'});if(win)win.location.href=d.destination_url;else location.href=d.destination_url;}catch(e){if(win)win.close();toast(e.message,'error');}return;}
  const daily=event.target.closest('[data-claim-daily]');if(daily){try{const d=await api(`missions/${daily.dataset.claimDaily}/claim`,{method:'POST',body:'{}'});toast(`+${num(d.points)} points added!`);await loadMissions();await loadDashboard();}catch(e){toast(e.message,'error');}return;}
  const buy=event.target.closest('[data-buy]');if(buy){openBuyModal(buy.dataset.buy);return;}
  const avatar=event.target.closest('[data-avatar]');if(avatar){state.selectedAvatar=avatar.dataset.avatar;$$('[data-avatar]').forEach(x=>x.classList.toggle('selected',x===avatar));return;}
  const editP=event.target.closest('[data-edit-product]');if(editP){openProductModal(state.adminProducts.find(x=>x.id===editP.dataset.editProduct));return;}
  const delP=event.target.closest('[data-delete-product]');if(delP){if(confirm('Hide this package from the shop?'))try{await api(`admin/products/${delP.dataset.deleteProduct}`,{method:'DELETE'});await loadAdminTab('products');toast('Product hidden.');}catch(e){toast(e.message,'error');}return;}
  const editM=event.target.closest('[data-edit-mission]');if(editM){openMissionModal(state.adminMissions.find(x=>x.id===editM.dataset.editMission));return;}
  const delM=event.target.closest('[data-delete-mission]');if(delM){if(confirm('Disable this mission?'))try{await api(`admin/missions/${delM.dataset.deleteMission}`,{method:'DELETE'});await loadAdminTab('missions');toast('Mission disabled.');}catch(e){toast(e.message,'error');}return;}
  const toggleProvider=event.target.closest('[data-toggle-provider]');if(toggleProvider){const p=state.providers.find(x=>x.id===toggleProvider.dataset.toggleProvider);try{await api(`admin/providers/${p.id}`,{method:'PATCH',body:JSON.stringify({enabled:toggleProvider.dataset.enabled==='1'})});await loadAdminTab('providers');toast('Provider status updated.');}catch(e){toast(e.message,'error');}return;}
  const orderAction=event.target.closest('[data-order-action]');if(orderAction){const id=orderAction.dataset.id,action=orderAction.dataset.orderAction;if(action==='complete'){openOrderComplete(id);return;}const msg=action==='reject_refund'?'Reject this order and return the points?':action==='send_auto'?'Send this order to the configured supplier API?':'Approve this top-up request?';if(!confirm(msg))return;try{await api(`admin/orders/${id}`,{method:'POST',body:JSON.stringify({action})});await loadAdminTab('orders');toast('Order updated.');}catch(e){toast(e.message,'error');}return;}
  const userDetail=event.target.closest('[data-user-detail]');if(userDetail){openUserDetails(userDetail.dataset.userDetail);return;}
  const userBan=event.target.closest('[data-user-ban]');if(userBan){const status=userBan.dataset.status;if(!confirm(`${status==='banned'?'Ban':'Unban'} this account?`))return;try{await api(`admin/users/${userBan.dataset.userBan}`,{method:'PATCH',body:JSON.stringify({status})});await loadAdminTab('users');toast(`User ${status==='banned'?'banned':'unbanned'}.`);}catch(e){toast(e.message,'error');}return;}
  const userPoints=event.target.closest('[data-user-points]');if(userPoints){openPointsModal(userPoints.dataset.userPoints);return;}
  const userLevel=event.target.closest('[data-user-level]');if(userLevel){openLevelModal(userLevel.dataset.userLevel);return;}
  const revenueAction=event.target.closest('[data-revenue-action]');if(revenueAction){const status=revenueAction.dataset.revenueAction;if(!confirm(`Mark this conversion as ${status}?`))return;try{await api(`admin/revenue/${revenueAction.dataset.id}`,{method:'PATCH',body:JSON.stringify({status})});await loadAdminTab('revenue');toast('Revenue ledger updated.');}catch(e){toast(e.message,'error');}return;}
  const adminTicket=event.target.closest('[data-admin-ticket]');if(adminTicket){openAdminTicket(adminTicket.dataset.adminTicket);return;}
  const ticket=event.target.closest('[data-ticket]');if(ticket){state.selectedTicket=ticket.dataset.ticket;await loadTicketMessages(state.selectedTicket);render();return;}
}

async function handleSubmit(event){
  const form=event.target.closest('form[data-form]');if(!form)return;event.preventDefault();const type=form.dataset.form,fd=new FormData(form),v=Object.fromEntries(fd.entries());
  const button=form.querySelector('button[type="submit"],button:not([type])');if(button){button.disabled=true;button.dataset.oldText=button.textContent;button.textContent='Working…';}
  const done=()=>{if(button){button.disabled=false;button.textContent=button.dataset.oldText||'Submit';}};
  try{
    if(type==='admin-login'){
      const d=await api('auth/admin-login',{method:'POST',body:JSON.stringify({email:v.email,password:v.password,turnstile_token:window.fricaaTurnstileToken||''})});
      window.fricaaTurnstileToken='';state.user=d.user;state.view='admin';state.adminTab='overview';render();connectLive();await loadAdminTab('overview');toast('Administrator session started.');return;
    }
    if(type==='login'||type==='register'){
      const body={...v,turnstile_token:window.fricaaTurnstileToken||'',referral_code:v.referral_code||new URLSearchParams(location.search).get('ref')||''};
      const d=await api(`auth/${type}`,{method:'POST',body:JSON.stringify(body)});window.fricaaTurnstileToken='';await afterLogin(d.user);return;
    }
    if(type==='profile'){
      await api('profile',{method:'PATCH',body:JSON.stringify(v)});state.user.full_name=v.full_name;await loadDashboard();toast('Profile saved.');return;
    }
    if(type==='password'){
      await api('profile/password',{method:'POST',body:JSON.stringify(v)});form.reset();toast('Password updated.');return;
    }
    if(type==='place-order'){
      const d=await api('orders',{method:'POST',body:JSON.stringify(v)});closeModal();toast(`Order created: ${d.order_id.slice(0,8)} · ${d.status}`);await loadDashboard();return;
    }
    if(type==='new-ticket'){
      const d=await api('support/tickets',{method:'POST',body:JSON.stringify(v)});closeModal();state.selectedTicket=d.ticket_id;await loadTickets();toast('Support ticket created.');return;
    }
    if(type==='support-message'){
      await api(`support/tickets/${state.selectedTicket}/messages`,{method:'POST',body:JSON.stringify(v)});form.reset();await loadTicketMessages(state.selectedTicket);render();return;
    }
    if(type==='admin-ticket-message'){
      await api(`admin/tickets/${form.dataset.id}/messages`,{method:'POST',body:JSON.stringify(v)});await openAdminTicket(form.dataset.id);return;
    }
    if(type==='ticket-status'){
      await api(`admin/tickets/${form.dataset.id}`,{method:'PATCH',body:JSON.stringify(v)});await loadAdminTab('tickets');closeModal();toast('Ticket status updated.');return;
    }
    if(type==='user-search'){
      state.adminUsers=(await api(`admin/users?q=${encodeURIComponent(v.q||'')}`)).users||[];$('#admin-content').innerHTML=renderAdminPanel();return;
    }
    if(type==='user-points'){
      const d=await api(`admin/users/${form.dataset.id}`,{method:'PATCH',body:JSON.stringify({points_delta:Number(v.points_delta),reason:v.reason})});closeModal();await loadAdminTab('users');toast('Wallet adjustment saved.');return;
    }
    if(type==='user-level'){await api(`admin/users/${form.dataset.id}`,{method:'PATCH',body:JSON.stringify({level:Number(v.level)})});closeModal();await loadAdminTab('users');toast('Player level updated.');return;}
    if(type==='order-complete'){
      await api(`admin/orders/${form.dataset.id}`,{method:'POST',body:JSON.stringify({action:'complete',supplier_reference:v.supplier_reference,note:v.note})});closeModal();await loadAdminTab('orders');toast('Order marked as completed.');return;
    }
    if(type==='admin-product'){
      const payload={...v,diamonds:Number(v.diamonds||0),points_price:Number(v.points_price),supplier_cost_bdt:Number(v.supplier_cost_bdt||0),sort_order:Number(v.sort_order||100),active:fd.has('active'),starts_at:v.starts_at?new Date(v.starts_at).toISOString():null,ends_at:v.ends_at?new Date(v.ends_at).toISOString():null};
      try{payload.metadata=v.metadata?JSON.parse(v.metadata):{};}catch{return toast('Event metadata must be valid JSON.','error');}delete payload.metadata_json;
      const file=$('#product-image-file')?.files?.[0];if(file){const imageForm=new FormData();imageForm.append('file',file);const uploaded=await api('admin/media',{method:'POST',body:imageForm});payload.image_url=uploaded.url;}
      if(form.dataset.id)await api(`admin/products/${form.dataset.id}`,{method:'PATCH',body:JSON.stringify(payload)});else await api('admin/products',{method:'POST',body:JSON.stringify(payload)});
      closeModal();await loadAdminTab('products');toast('Reward package saved.');return;
    }
    if(type==='admin-mission'){
      const payload={...v,reward_points:Number(v.reward_points),expected_revenue_bdt:Number(v.expected_revenue_bdt||0),daily_limit:Number(v.daily_limit||1),per_user_limit:Number(v.per_user_limit||1),sort_order:Number(v.sort_order||100),active:fd.has('active'),featured:fd.has('featured')};
      if(form.dataset.id)await api(`admin/missions/${form.dataset.id}`,{method:'PATCH',body:JSON.stringify(payload)});else await api('admin/missions',{method:'POST',body:JSON.stringify(payload)});
      closeModal();await loadAdminTab('missions');toast('Mission saved.');return;
    }
    if(type==='admin-provider'){
      const payload={...v,enabled:fd.has('enabled')};await api('admin/providers',{method:'POST',body:JSON.stringify(payload)});closeModal();await loadAdminTab('providers');toast('Provider added.');return;
    }
    if(type==='site-settings'){
      const payload={site_name:v.site_name,site_tagline:v.site_tagline,announcement_title:v.announcement_title,announcement_body:v.announcement_body,maintenance_message:v.maintenance_message,announcement_enabled:fd.has('announcement_enabled'),maintenance_enabled:fd.has('maintenance_enabled'),fulfillment_mode:v.fulfillment_mode,referral_reward_points:Number(v.referral_reward_points),points_per_bdt:Number(v.points_per_bdt),fulfillment_fee_bdt:Number(v.fulfillment_fee_bdt),minimum_profit_bdt:Number(v.minimum_profit_bdt),support_enabled:fd.has('support_enabled')};
      await api('admin/settings',{method:'POST',body:JSON.stringify(payload)});await loadBootstrap();await loadAdminTab('settings');toast('Platform settings updated.');return;
    }
    if(type==='supplier-settings'){
      const payload={endpoint:v.endpoint,api_key:v.api_key,enabled:fd.has('enabled')};await api('admin/supplier-config',{method:'POST',body:JSON.stringify(payload)});await loadAdminTab('settings');toast('Supplier configuration encrypted and saved.');return;
    }
  }catch(e){toast(e.message,'error');}
  finally{done();}
}

function disconnectLive(){for(const s of state.liveSockets){try{s.close();}catch{}}state.liveSockets=[];if(state.ticketSocket){try{state.ticketSocket.close();}catch{}state.ticketSocket=null;}if(state.refreshTimer){clearInterval(state.refreshTimer);state.refreshTimer=null;}}
function socketFor(channel,onEvent){
  const protocol=location.protocol==='https:'?'wss:':'ws:';const ws=new WebSocket(`${protocol}//${location.host}/api/realtime/${encodeURIComponent(channel)}`);
  ws.onmessage=event=>{try{onEvent(JSON.parse(event.data));}catch{}};ws.onerror=()=>{};return ws;
}
function connectLive(){
  disconnectLive();
  try{
    const global=socketFor('global',event=>{
      if(event.type==='settings_updated')loadBootstrap();if(event.type==='products_updated'){loadBootstrap();if(state.view==='shop')loadProducts();}if(event.type==='missions_updated'){loadBootstrap();if(state.view==='earn')loadMissions();}
    });state.liveSockets.push(global);
    if(state.user){
      const personal=socketFor(`user:${state.user.id}`,event=>{
        if(event.type==='wallet_updated'||event.type==='notification'||event.type==='profile_updated'||event.type==='order_updated'){loadDashboard();if(event.type==='wallet_updated'&&state.view==='wallet')loadWallet();if(event.type==='notification')toast(event.notification?.title||'New notification');if(event.type==='order_updated'&&state.view==='orders')loadOrders();}
      });state.liveSockets.push(personal);
      if(state.user.role==='admin'){
        const admins=socketFor('admins',event=>{if(['orders_updated','order_updated','support_ticket_created','support_ticket_updated','user_updated'].includes(event.type)&&state.view==='admin')loadAdminTab(state.adminTab);});state.liveSockets.push(admins);
      }
    }
  }catch(e){console.warn('Live updates unavailable',e);}
  if(state.user)state.refreshTimer=setInterval(()=>{if(state.user){if(state.view==='dashboard')loadDashboard();else if(state.view==='orders')loadOrders();else if(state.view==='support')loadTickets();}},25000);
}

function connectTicketLive(id){
  if(!state.user||!id)return;if(state.ticketSocket){try{state.ticketSocket.close();}catch{}}
  try{state.ticketSocket=socketFor(`ticket:${id}`,event=>{if(event.type==='ticket_message'&&event.message){state.ticketMessages=state.ticketMessages||[];if(!state.ticketMessages.some(m=>m.id===event.message.id)){state.ticketMessages.push(event.message);const box=$('#chat-messages');if(box){box.insertAdjacentHTML('beforeend',chatBubble(event.message));box.scrollTop=box.scrollHeight;}}}if(event.type==='ticket_updated'&&state.view==='support')loadTickets();});}catch{}
}

// Delegated events keep the responsive SPA lightweight and avoid re-binding after renders.
document.addEventListener('click',event=>{handleClick(event).catch(e=>toast(e.message,'error'));});
document.addEventListener('submit',event=>{handleSubmit(event).catch(e=>toast(e.message,'error'));});
document.addEventListener('click',event=>{if(event.target.matches('[data-close-backdrop]'))closeModal();});
$('#mobile-menu-btn')?.addEventListener('click',()=>$('#main-nav').classList.toggle('open'));
$('#theme-toggle')?.addEventListener('click',()=>setTheme(state.theme==='dark'?'light':'dark'));

function syncRouteFromLocation(){
  const adminPath=location.pathname.replace(/\/+$/,'')==='/admin-panel';
  state.adminEntry=adminPath;
  if(adminPath){state.view=state.user?.role==='admin'?'admin':'admin-login';render();if(state.view==='admin')loadAdminTab('overview');}
  else{if(state.view==='admin'||state.view==='admin-login')state.view=state.user?'dashboard':'home';render();}
}
window.addEventListener('popstate',syncRouteFromLocation);

async function boot(){
  state.adminEntry=location.pathname.replace(/\/+$/,'')==='/admin-panel';
  setTheme(state.theme);footerYear();if('serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js').catch(()=>{});}await loadBootstrap();connectLive();
  const verifyToken=new URLSearchParams(location.search).get('verify');if(verifyToken){try{await api('auth/verify',{method:'POST',body:JSON.stringify({token:verifyToken})});history.replaceState({},'',location.pathname);toast('Your email has been verified.');}catch(e){toast(e.message,'error');}}
  try{const d=await api('me');state.user=d.user;state.dashboard=d;if(state.adminEntry){state.view=d.user.role==='admin'?'admin':'admin-login';}else state.view='dashboard';render();connectLive();if(state.view==='admin')loadAdminTab('overview');}
  catch{state.user=null;state.view=state.adminEntry?'admin-login':'home';render();}
}
boot();
