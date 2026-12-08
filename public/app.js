// Personal AI OS — PWA client. No framework, no build step.
// Every animation reflects a server event; nothing here invents activity.

const T = {
  en: {
    office: 'Office', chat: 'Chat', approvals: 'Approvals', today: 'Today', academic: 'Academic', business: 'Business', email: 'Email', usage: 'Usage', settings: 'Settings',
    stop: 'Emergency stop', resume: 'Resume all', today_tokens: 'Today', send: 'Send', ask: 'Tell your company what you need…',
    approve: 'Approve', reject: 'Reject', none_pending: 'Nothing is waiting for you.', idle: 'Idle', working: 'Working', researching: 'Researching', designing: 'Designing',
    analyzing: 'Analyzing', collaborating: 'In a meeting', scheduled: 'Scheduled', waiting_approval: 'Needs approval', completed: 'Done', error: 'Blocked', offline: 'Offline',
    ceo_office: 'CEO office', executive: 'Executive', personal: 'Personal', academic_dept: 'Academic', business_dept: 'Business', creative: 'Creative studio', research: 'Research',
    technology: 'Technology', finance: 'Finance', operations: 'Operations', security: 'Cybersecurity', innovation: 'Innovation lab', meeting: 'Meeting room', mission: 'Mission control',
    no_ai: 'AI employees are off until an Anthropic API key is set on the server. Everything rule-based still works.',
    halted: 'Emergency stop is on. No employee will start new work.', login: 'Sign in', passphrase: 'Passphrase', code: 'Authenticator code', device: 'This device',
  },
  ar: {
    office: 'المكتب', chat: 'المحادثة', approvals: 'الموافقات', today: 'اليوم', academic: 'الجامعة', business: 'الأعمال', email: 'البريد', usage: 'الاستهلاك', settings: 'الإعدادات',
    stop: 'إيقاف طارئ', resume: 'استئناف', today_tokens: 'اليوم', send: 'إرسال', ask: 'قول لشركتك وش تحتاج…',
    approve: 'موافق', reject: 'رفض', none_pending: 'ما في شي ينتظرك.', idle: 'متفرغ', working: 'يشتغل', researching: 'يبحث', designing: 'يصمم',
    analyzing: 'يحلل', collaborating: 'في اجتماع', scheduled: 'مجدول', waiting_approval: 'ينتظر موافقتك', completed: 'خلص', error: 'متعطل', offline: 'غير متصل',
    ceo_office: 'مكتب الرئيس', executive: 'الإدارة التنفيذية', personal: 'الشؤون الشخصية', academic_dept: 'القسم الأكاديمي', business_dept: 'قسم الأعمال', creative: 'الاستوديو الإبداعي',
    research: 'البحث', technology: 'التقنية', finance: 'المالية', operations: 'العمليات', security: 'الأمن السيبراني', innovation: 'مختبر الابتكار', meeting: 'غرفة الاجتماعات', mission: 'غرفة التحكم',
    no_ai: 'الموظفين الأذكياء متوقفين لين تضيف مفتاح Anthropic في السيرفر. كل شي يعتمد على القواعد شغال.',
    halted: 'الإيقاف الطارئ شغال. ما أحد بيبدأ شغل جديد.', login: 'دخول', passphrase: 'كلمة المرور', code: 'رمز التطبيق', device: 'هذا الجهاز',
  },
};
const S = {
  lang: store('lang') || 'ar', low: store('low') === '1', view: location.hash.slice(1).split('?')[0] || 'office',
  employees: {}, selected: null, feed: [], chat: safeParse(store('chat')) || [], today: { tokens: 0, costQar: null },
  pendingApprovals: 0, halted: false, mode: 'eco', aiConfigured: true, desktopOnline: false, profile: {},
};
const t = (k) => T[S.lang][k] ?? T.en[k] ?? k;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtQar = (v) => (v == null ? '—' : `${Number(v).toFixed(2)} QAR`);
const fmtTime = (d) => new Date(d).toLocaleTimeString(S.lang === 'ar' ? 'ar-QA' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Qatar' });
const fmtDate = (d) => new Date(d).toLocaleString(S.lang === 'ar' ? 'ar-QA' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Qatar' });
function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } }
function safeParse(s) { try { return JSON.parse(s); } catch { return null; } }

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', 'x-aios': '1', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  if (r.status === 401 && !path.startsWith('/api/login') && !path.startsWith('/api/setup')) { renderLogin(); throw new Error('Login required'); }
  const j = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error(j.error || j || r.statusText);
  return j;
}
function toast(msg, level = 'info') {
  const el = document.createElement('div'); el.className = `toast ${level}`; el.textContent = msg;
  $('#toasts').append(el); setTimeout(() => el.remove(), 6000);
}

// ---------------------------------------------------------------- auth screens
async function boot() {
  applyLang();
  document.body.classList.toggle('low', S.low);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  const st = await api('/api/setup/status');
  if (!st.setUp) return renderSetup();
  try { await loadState(); renderApp(); connectStream(); } catch { /* login rendered */ }
}
function applyLang() { document.documentElement.lang = S.lang; document.documentElement.dir = S.lang === 'ar' ? 'rtl' : 'ltr'; }
const deviceName = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : /Mac/.test(navigator.userAgent) ? 'Mac' : /Windows/.test(navigator.userAgent) ? 'Windows PC' : 'Browser');

async function renderSetup() {
  const s = await api('/api/setup/begin', { method: 'POST', body: {} });
  $('#root').innerHTML = `<div class="auth"><form class="panel" id="f">
    <h1>Set up your company</h1>
    <p class="muted">You are the only owner. Sign-in needs your passphrase and a code from an authenticator app (iPhone Passwords, Google or Microsoft Authenticator).</p>
    <label>Your name</label><input name="name" autocomplete="name" required>
    <label>Passphrase (10+ characters)</label><input name="pass" type="password" minlength="10" autocomplete="new-password" required>
    <label>Scan this in your authenticator app</label><img src="${s.qr}" alt="Authenticator QR code"><p class="muted">Or enter the key: <code>${esc(s.secret)}</code></p>
    <label>6-digit code from the app</label><input name="code" inputmode="numeric" pattern="\\d{6}" required autocomplete="one-time-code">
    <p class="err" id="err"></p><button class="btn primary">Create my company</button></form></div>`;
  $('#f').onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    try { await api('/api/setup/finish', { method: 'POST', body: { name: f.get('name'), pass: f.get('pass'), code: f.get('code'), device: deviceName() } }); location.reload(); }
    catch (err) { $('#err').textContent = err.message; }
  };
}
function renderLogin() {
  $('#root').innerHTML = `<div class="auth"><form class="panel" id="f"><h1>${t('login')}</h1>
    <label>${t('passphrase')}</label><input name="pass" type="password" autocomplete="current-password" required>
    <label>${t('code')}</label><input name="code" inputmode="numeric" pattern="\\d{6}" autocomplete="one-time-code" required>
    <p class="err" id="err"></p><button class="btn primary">${t('login')}</button></form></div>`;
  $('#f').onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    try { await api('/api/login', { method: 'POST', body: { pass: f.get('pass'), code: f.get('code'), device: deviceName() } }); location.reload(); }
    catch (err) { $('#err').textContent = err.message; }
  };
}

// ---------------------------------------------------------------- data + stream
async function loadState() {
  const s = await api('/api/state');
  S.employees = Object.fromEntries(s.employees.map((e) => [e.id, e]));
  Object.assign(S, { mode: s.mode, halted: s.halted, pendingApprovals: s.pendingApprovals, aiConfigured: s.aiConfigured, desktopOnline: s.desktopOnline, profile: s.profile || {}, vapid: s.vapidPublicKey });
  const u = await api('/api/usage'); S.today = u.today;
  const ev = await api('/api/events'); S.feed = ev.map((e) => ({ at: e.at, text: FEED_TEXT[e.type]?.({ ...e, taskId: Number(e.taskId) }) })).filter((f) => f.text);
}

function connectStream() {
  const es = new EventSource('/api/stream');
  es.onmessage = (m) => onEvent(JSON.parse(m.data));
  es.onerror = () => { es.close(); setTimeout(async () => { try { await loadState(); render(); } catch {} connectStream(); }, 4000); };
}

const FEED_TEXT = {
  'task.created': (e) => `${nm(e.employeeId)} got a task: ${e.data.title || ''}`,
  'task.completed': (e) => `${nm(e.employeeId)} finished #${e.taskId}`,
  'task.error': (e) => `${nm(e.employeeId)} blocked: ${e.data?.error || ''}`,
  'approval.created': (e) => `${nm(e.employeeId)} needs approval: ${e.data.summary}`,
  'approval.decided': (e) => `Approval ${e.data.decision}d`,
  'tool.used': (e) => `${nm(e.employeeId)} used ${e.data.tool}`,
  'email.synced': (e) => `${e.data.new} new emails, ${e.data.important} important`,
  'system.halted': () => 'Emergency stop', 'system.resumed': () => 'Resumed',
  'integration.error': (e) => `${e.data.provider} error: ${e.data.error}`,
};
const nm = (id) => S.employees[id]?.[S.lang === 'ar' ? 'name_ar' : 'name'] || S.employees[id]?.name || id || 'System';

function onEvent(e) {
  if (e.type === 'toast') { toast(e.data.title + (e.data.body ? ` — ${e.data.body}` : ''), e.data.level); return; }
  const emp = e.employeeId && S.employees[e.employeeId];
  if (e.type === 'employee.state' && emp) {
    emp.state = e.data.state; emp.activity = e.data.activity;
    if (e.taskId !== null && e.taskId !== undefined) emp.current_task_id = e.taskId;
    if (['idle', 'offline'].includes(e.data.state)) { emp.current_task_id = null; emp.progress = null; }
    paintEmployee(e.employeeId);
  }
  if (e.type === 'task.progress' && emp) { emp.progress = e.data.progress; paintEmployee(e.employeeId); }
  if (e.type === 'usage') { S.today.tokens += e.data.input_tokens + e.data.output_tokens + e.data.cache_read_tokens + e.data.cache_write_tokens; if (e.data.costQar != null) S.today.costQar = (S.today.costQar || 0) + e.data.costQar; paintTop(); }
  if (e.type === 'approval.created') { S.pendingApprovals++; paintTop(); if (S.view === 'approvals') render(); }
  if (e.type === 'approval.decided') { S.pendingApprovals = Math.max(0, S.pendingApprovals - 1); paintTop(); }
  if (e.type === 'system.halted' || e.type === 'system.resumed') { S.halted = e.type === 'system.halted'; loadState().then(render); }
  if (['task.completed', 'task.error', 'task.waiting_approval'].includes(e.type)) resolveChat(e.taskId);
  const f = FEED_TEXT[e.type]; if (f) { S.feed.unshift({ at: e.at, text: f(e) }); S.feed = S.feed.slice(0, 40); const ul = $('#feed'); if (ul) ul.innerHTML = feedHtml(); }
  if (S.selected && e.employeeId === S.selected && !['usage'].includes(e.type)) refreshDrawer();
}

// ---------------------------------------------------------------- shell
const ICONS = {
  office: '<path d="M3 21V8l9-5 9 5v13M9 21v-6h6v6"/>', chat: '<path d="M4 5h16v11H8l-4 4z"/>', approvals: '<path d="M5 12l4 4 10-10"/>',
  today: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>', academic: '<path d="M2 9l10-5 10 5-10 5zM6 11v5c3 2 9 2 12 0v-5"/>',
  business: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  usage: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>', settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
};
const VIEWS = ['office', 'chat', 'approvals', 'today', 'academic', 'business', 'email', 'usage', 'settings'];

function renderApp() {
  $('#root').innerHTML = `<div class="app">
    <header class="topbar">
      <div class="brand"><span class="brand-mark" aria-hidden="true"></span><span class="hide-sm">${S.lang === 'ar' ? 'شركتي الذكية' : 'Personal AI OS'}</span></div>
      <div class="spacer"></div>
      <span class="pill hide-sm" id="tok"></span>
      <select class="mode-select" id="mode" aria-label="Operating mode">${['eco', 'balanced', 'performance', 'max'].map((m) => `<option value="${m}" ${S.mode === m ? 'selected' : ''}>${{ eco: 'Eco', balanced: 'Balanced', performance: 'Performance', max: 'Max quality' }[m]}</option>`).join('')}</select>
      <button class="icon-btn" id="lang" aria-label="Language">${S.lang === 'ar' ? 'EN' : 'ع'}</button>
      <button class="stop-btn" id="stop"></button>
    </header>
    <nav class="nav" aria-label="Sections">${VIEWS.map((v) => `<button data-v="${v}" ${S.view === v ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[v]}</svg><span>${t(v)}</span>${v === 'approvals' ? '<span class="count" id="apc"></span>' : ''}</button>`).join('')}</nav>
    <main id="main"></main>
  </div><aside class="drawer" id="drawer" aria-label="Employee details"></aside>`;
  document.querySelectorAll('.nav button').forEach((b) => (b.onclick = () => go(b.dataset.v)));
  $('#lang').onclick = () => { S.lang = S.lang === 'ar' ? 'en' : 'ar'; store('lang', S.lang); applyLang(); api('/api/settings/language', { method: 'PUT', body: { value: S.lang } }).catch(() => {}); renderApp(); };
  $('#mode').onchange = (e) => api('/api/settings/mode', { method: 'PUT', body: { value: e.target.value } }).then(() => { S.mode = e.target.value; toast(`Mode: ${e.target.value}`); });
  $('#stop').onclick = async () => {
    if (!S.halted && !confirm(S.lang === 'ar' ? 'توقف كل الموظفين؟' : 'Stop every employee now?')) return;
    await api('/api/halt', { method: 'POST', body: { on: !S.halted } });
  };
  paintTop(); render();
}
function paintTop() {
  const tok = $('#tok'); if (tok) tok.innerHTML = `${t('today_tokens')}: <b>${S.today.tokens.toLocaleString()}</b> tokens · <b>${fmtQar(S.today.costQar)}</b>`;
  const apc = $('#apc'); if (apc) { apc.textContent = S.pendingApprovals || ''; apc.style.display = S.pendingApprovals ? '' : 'none'; }
  const st = $('#stop'); if (st) { st.textContent = S.halted ? t('resume') : t('stop'); st.classList.toggle('resume', S.halted); }
}
function go(v) {
  S.view = v; if (location.hash.slice(1).split('?')[0] !== v) location.hash = v;
  document.querySelectorAll('.nav button').forEach((b) => (b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  render();
}
window.addEventListener('hashchange', () => { const v = location.hash.slice(1).split('?')[0]; if (VIEWS.includes(v) && v !== S.view) go(v); });

async function render() {
  const m = $('#main'); if (!m) return;
  const banners = `${!S.aiConfigured ? `<div class="banner">${t('no_ai')}</div>` : ''}${S.halted ? `<div class="banner">${t('halted')}</div>` : ''}`;
  try { m.innerHTML = await (VIEW_FN[S.view] || VIEW_FN.office)(banners); (BIND[S.view] || (() => {}))(); }
  catch (e) { m.innerHTML = `<div class="view">${banners}<p class="err">${esc(e.message)}</p></div>`; }
}

// ---------------------------------------------------------------- office
const ROOMS = [
  { key: 'ceo_office', cls: 'wide ceo', ceo: true }, { key: 'executive', dept: 'executive' }, { key: 'mission', cls: 'tall', mission: true },
  { key: 'personal', dept: 'personal', cls: 'wide' }, { key: 'academic_dept', dept: 'academic' },
  { key: 'business_dept', dept: 'business' }, { key: 'research', dept: 'research' }, { key: 'creative', dept: 'creative' }, { key: 'finance', dept: 'finance' },
  { key: 'technology', dept: 'technology', cls: 'wide' }, { key: 'operations', dept: 'operations' }, { key: 'security', dept: 'security' },
  { key: 'innovation', dept: 'innovation' }, { key: 'meeting', meeting: true, cls: 'wide' },
];
const BUBBLE = { working: '…', researching: '⌕', analyzing: '≈', designing: '✎', collaborating: '⋯', waiting_approval: '!', error: '×', completed: '✓', scheduled: '◷' };
const HAIR = ['#2b1d14', '#1a1a1a', '#4a2f1b', '#3d2a1e', '#5a3a22', '#211812'];

function empHtml(e) {
  const hair = HAIR[[...e.id].reduce((n, c) => n + c.charCodeAt(0), 0) % HAIR.length];
  const b = BUBBLE[e.state];
  return `<button class="emp st-${e.state} ${S.selected === e.id ? 'selected' : ''}" data-emp="${e.id}" aria-label="${esc(e.name)}, ${esc(e.title)}: ${t(e.state)}">
    <div class="station ${e.custom ? '' : 'has-sprite'}">${e.custom
      ? `<div class="monitor"></div><div class="person" style="--c:${e.color};--hair:${hair}"><div class="head"></div><div class="body"></div></div><div class="desk"></div>`
      : `<img class="sprite" src="/agents/${e.id}.webp" alt="" width="60" height="86" loading="lazy" decoding="async">`}${b ? `<span class="bubble">${b}</span>` : ''}</div>
    <span class="emp-name">${esc(nm(e.id))}</span><span class="emp-state" title="${esc(e.activity || '')}">${esc(e.activity && !['idle'].includes(e.state) ? e.activity : t(e.state))}</span>
    ${e.progress && !['idle', 'completed', 'offline'].includes(e.state) ? `<span class="prog"><i style="width:${e.progress}%"></i></span>` : ''}</button>`;
}
function paintEmployee(id) {
  const el = document.querySelector(`[data-emp="${id}"]`); if (!el) return;
  const tmp = document.createElement('div'); tmp.innerHTML = empHtml(S.employees[id]); el.replaceWith(tmp.firstElementChild);
  document.querySelector(`[data-emp="${id}"]`).onclick = () => openDrawer(id);
  const ms = $('#meeting'); if (ms) ms.innerHTML = meetingHtml();
}
const feedHtml = () => S.feed.map((f) => `<li><time>${fmtTime(f.at)}</time><span>${esc(f.text)}</span></li>`).join('') || `<li class="muted">${S.lang === 'ar' ? 'هادي. الأحداث تطلع هنا أول بأول.' : 'Quiet. Events appear here as they happen.'}</li>`;
const meetingHtml = () => { const c = Object.values(S.employees).filter((e) => e.state === 'collaborating'); return c.length ? c.map((e) => `<span><i class="dot" style="background:${e.color}"></i> ${esc(nm(e.id))}</span>`).join('') : '<span>Empty</span>'; };

const VIEW_FN = {};
const BIND = {};
VIEW_FN.office = async (banners) => {
  const emps = Object.values(S.employees);
  const busy = emps.filter((e) => !['idle', 'offline'].includes(e.state)).length;
  const greet = S.lang === 'ar' ? `أهلاً ${esc(S.profile.name || '')}` : `Welcome, ${esc(S.profile.name || 'CEO')}`;
  return `<div class="view">${banners}<div class="floor" role="region" aria-label="Virtual office">
    ${ROOMS.map((r) => {
      let inner;
      if (r.ceo) inner = `<div class="ceo-desk"><strong>${greet}</strong><span>${S.lang === 'ar' ? `${busy} من ${emps.length} موظف يشتغلون الحين` : `${busy} of ${emps.length} employees working right now`}</span>
        <span>${S.pendingApprovals ? `<a href="#approvals">${S.pendingApprovals} ${S.lang === 'ar' ? 'تنتظر موافقتك' : 'waiting for your approval'}</a>` : (S.lang === 'ar' ? 'لا شي ينتظر موافقتك' : 'No approvals waiting')}</span>
        <span>${S.lang === 'ar' ? 'جهاز الكمبيوتر' : 'Desktop'}: ${S.desktopOnline ? (S.lang === 'ar' ? 'متصل' : 'online') : (S.lang === 'ar' ? 'غير متصل — المهام المحلية تنتظر' : 'offline — local tasks wait in queue')}</span></div>`;
      else if (r.mission) inner = `<ul class="feed" id="feed">${feedHtml()}</ul>`;
      else if (r.meeting) inner = `<div class="meeting-seats" id="meeting">${meetingHtml()}</div>`;
      else inner = `<div class="desks">${emps.filter((e) => e.department === r.dept).map(empHtml).join('')}</div>`;
      return `<section class="room ${r.cls || ''}"><span class="room-name">${t(r.key)}</span>${inner}</section>`;
    }).join('')}
  </div>
  <p class="muted" style="margin-top:10px">${S.lang === 'ar' ? 'اضغط على أي موظف تشوف شغله الحقيقي وتتحكم فيه.' : 'Tap any employee to see their real work and control them.'}
  <label style="display:inline-flex;gap:6px;align-items:center;margin-inline-start:12px"><input type="checkbox" id="low" ${S.low ? 'checked' : ''} style="width:auto"> ${S.lang === 'ar' ? 'وضع خفيف' : 'Low-resource display'}</label></p></div>`;
};
BIND.office = () => {
  document.querySelectorAll('[data-emp]').forEach((b) => (b.onclick = () => openDrawer(b.dataset.emp)));
  $('#low').onchange = (e) => { S.low = e.target.checked; store('low', S.low ? '1' : '0'); document.body.classList.toggle('low', S.low); };
};

// ---------------------------------------------------------------- employee drawer
async function openDrawer(id) { S.selected = id; document.querySelectorAll('.emp.selected').forEach((x) => x.classList.remove('selected')); document.querySelector(`[data-emp="${id}"]`)?.classList.add('selected'); await refreshDrawer(); $('#drawer').classList.add('open'); }
function closeDrawer() { S.selected = null; $('#drawer').classList.remove('open'); document.querySelectorAll('.emp.selected').forEach((x) => x.classList.remove('selected')); }
let drawerBusy = false;
async function refreshDrawer() {
  if (drawerBusy || !S.selected) return; drawerBusy = true;
  try {
    const d = await api(`/api/employees/${S.selected}`); const e = d.employee;
    $('#drawer').innerHTML = `<button class="icon-btn close" id="dclose" aria-label="Close">✕</button>
      ${e.custom ? '' : `<img class="portrait" src="/agents/${e.id}.webp" alt="" width="110" height="157">`}<h2>${esc(nm(e.id))}</h2><p class="muted">${esc(e.title)} · ${t(e.state)}${e.paused ? ' · paused' : ''}${!e.enabled ? ' · disabled' : ''}</p>
      <h3>${S.lang === 'ar' ? 'الحين' : 'Right now'}</h3>
      ${d.current ? `<dl class="kv"><dt>Task</dt><dd>#${d.current.id} ${esc(d.current.title)}</dd><dt>Activity</dt><dd>${esc(e.activity || '—')}</dd><dt>Progress</dt><dd>${d.current.progress}%</dd>
        <dt>Model</dt><dd>${esc(d.current.model || '—')}</dd><dt>Task tokens</dt><dd>${d.currentUsage?.tokens?.toLocaleString() ?? 0} · ${fmtQar(d.currentUsage?.costQar)}</dd>
        ${d.current.error ? `<dt>Blocker</dt><dd class="err">${esc(d.current.error)}</dd>` : ''}</dl>
        <div class="row" style="margin-top:8px"><button class="btn danger" data-cancel="${d.current.id}">Cancel task</button>${['error', 'paused'].includes(d.current.status) ? `<button class="btn" data-retry="${d.current.id}">Retry</button>` : ''}</div>`
        : `<p class="muted">${S.lang === 'ar' ? 'ما عنده مهمة الحين.' : 'No task assigned.'}</p>`}
      <h3>${S.lang === 'ar' ? 'كلفه بمهمة' : 'Assign a task'}</h3>
      <form id="assign" class="row"><input name="text" placeholder="${S.lang === 'ar' ? 'وش تبيه يسوي؟' : 'What should they do?'}" required style="flex:1"><select name="p" style="width:auto"><option value="3">Normal</option><option value="2">High</option><option value="1">Urgent</option><option value="4">Low</option></select><button class="btn primary">${t('send')}</button></form>
      <h3>${S.lang === 'ar' ? 'المسؤوليات' : 'Responsibilities'}</h3><p style="margin:0">${esc(e.responsibilities)}</p>
      <p class="muted">Tools: ${(e.tools || []).map(esc).join(', ') || 'none'} · Permission: ${esc(e.permission_level)} · Default model tier: ${esc(e.default_tier)}</p>
      <div class="row"><button class="btn" id="pause">${e.paused ? 'Resume' : 'Pause'}</button><button class="btn" id="toggle">${e.enabled ? 'Disable' : 'Enable'}</button>
        <select id="perm" style="width:auto">${['suggest', 'act_with_approval', 'act'].map((p) => `<option ${p === e.permission_level ? 'selected' : ''}>${p}</option>`).join('')}</select>
        <select id="tier" style="width:auto">${['light', 'mid', 'advanced'].map((p) => `<option ${p === e.default_tier ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
      <h3>${S.lang === 'ar' ? 'الأداء' : 'Performance'}</h3>
      <dl class="kv"><dt>Completed</dt><dd>${d.stats.completed}</dd><dt>Errors</dt><dd>${d.stats.errors}</dd><dt>Avg time</dt><dd>${d.stats.avg_seconds ? d.stats.avg_seconds + 's' : '—'}</dd>
        <dt>Tokens (all time)</dt><dd>${(d.usage.input + d.usage.output).toLocaleString()} (${d.usage.cached.toLocaleString()} cached)</dd><dt>Cost</dt><dd>${fmtQar(d.usage.costQar)}</dd><dt>Model calls</dt><dd>${d.usage.calls}</dd></dl>
      <h3>${S.lang === 'ar' ? 'بالانتظار' : 'Pending'}</h3><ul class="list">${d.pending.map((p) => `<li>#${p.id} ${esc(p.title)} <span class="muted">${p.status} · P${p.priority}</span> <button class="btn" data-up="${p.id}">↑</button> <button class="btn danger" data-cancel="${p.id}">✕</button></li>`).join('') || '<li class="muted">None</li>'}</ul>
      <h3>${S.lang === 'ar' ? 'آخر الأعمال' : 'Recent work'}</h3><ul class="list">${d.done.map((x) => `<li><details><summary>#${x.id} ${esc(x.title)} <span class="muted">${x.status}${x.model ? ' · ' + esc(x.model) : ''}</span></summary>
        ${x.result ? `<div class="result">${esc(x.result)}</div>` : ''}${x.error ? `<p class="err">${esc(x.error)}</p>` : ''}${(x.sources || []).length ? `<p class="muted">Sources: ${x.sources.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a>`).join(', ')}</p>` : ''}</details></li>`).join('') || '<li class="muted">Nothing yet</li>'}</ul>
      <h3>${S.lang === 'ar' ? 'سجل النشاط' : 'Activity history'}</h3><ul class="list">${d.events.map((x) => `<li><span class="muted">${fmtTime(x.at)}</span> ${esc(x.type)} ${esc(x.data?.state || x.data?.tool || x.data?.title || '')}</li>`).join('')}</ul>`;
    $('#dclose').onclick = closeDrawer;
    const patch = (body) => api(`/api/employees/${e.id}`, { method: 'PATCH', body }).then(refreshDrawer);
    $('#pause').onclick = () => patch({ paused: !e.paused });
    $('#toggle').onclick = () => patch({ enabled: !e.enabled });
    $('#perm').onchange = (ev) => patch({ permission_level: ev.target.value });
    $('#tier').onchange = (ev) => patch({ default_tier: ev.target.value });
    $('#assign').onsubmit = async (ev) => { ev.preventDefault(); const f = new FormData(ev.target); const r = await api('/api/command', { method: 'POST', body: { text: f.get('text'), priority: Number(f.get('p')), employeeId: e.id } }); addChat('me', f.get('text')); trackTask(r); toast('Assigned'); ev.target.reset(); };
    $('#drawer').querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = () => api(`/api/tasks/${b.dataset.cancel}/cancel`, { method: 'POST', body: {} }).then(refreshDrawer)));
    $('#drawer').querySelectorAll('[data-retry]').forEach((b) => (b.onclick = () => api(`/api/tasks/${b.dataset.retry}/retry`, { method: 'POST', body: {} }).then(refreshDrawer)));
    $('#drawer').querySelectorAll('[data-up]').forEach((b) => (b.onclick = () => api(`/api/tasks/${b.dataset.up}/priority`, { method: 'POST', body: { priority: 1 } }).then(refreshDrawer)));
  } finally { drawerBusy = false; }
}

// ---------------------------------------------------------------- chat
function addChat(who, text, meta = {}) { S.chat.push({ who, text, at: Date.now(), ...meta }); S.chat = S.chat.slice(-60); store('chat', JSON.stringify(S.chat)); if (S.view === 'chat') paintChat(); }
function trackTask(r) {
  if (r.rules) addChat('ai', r.reply, { by: S.lang === 'ar' ? 'النظام (بدون توكنز)' : 'System (0 tokens)' });
  else addChat('ai', S.lang === 'ar' ? `حوّلتها لـ ${nm(r.task.employeeId)} (مهمة #${r.task.id})…` : `Passed to ${nm(r.task.employeeId)} (task #${r.task.id})…`, { taskId: r.task.id, pending: true, by: nm(r.task.employeeId) });
}
async function resolveChat(taskId) {
  const m = S.chat.find((c) => c.taskId === taskId && c.pending); if (!m) return;
  const d = await api(`/api/tasks/${taskId}`);
  const tok = d.usage.reduce((n, u) => n + u.input_tokens + u.output_tokens, 0);
  m.pending = d.task.status === 'waiting_approval';
  m.text = d.task.status === 'error' ? `⚠ ${d.task.error}` : (d.task.result || '(no text)') + (d.approvals.some((a) => a.status === 'pending') ? `\n\n→ ${S.lang === 'ar' ? 'ينتظر موافقتك في تبويب الموافقات' : 'Waiting for your approval in Approvals'}` : '');
  m.meta = `${d.task.model || ''} · ${tok.toLocaleString()} tokens`;
  store('chat', JSON.stringify(S.chat)); if (S.view === 'chat') paintChat();
}
VIEW_FN.chat = async (banners) => `<div class="chat">${banners ? `<div style="padding:12px 24px 0">${banners}</div>` : ''}<div class="msgs" id="msgs"></div>
  <form class="composer" id="comp"><button type="button" class="icon-btn mic" id="mic" aria-label="Voice">🎙</button><textarea name="text" placeholder="${t('ask')}" aria-label="Message"></textarea><button class="btn primary">${t('send')}</button></form></div>`;
function paintChat() {
  const box = $('#msgs'); if (!box) return;
  box.innerHTML = S.chat.length ? S.chat.map((c) => `<div class="msg ${c.who}">${c.by ? `<div class="who">${esc(c.by)}${c.meta ? ` · ${esc(c.meta)}` : ''}</div>` : ''}${esc(c.text)}</div>`).join('')
    : `<p class="muted">${S.lang === 'ar' ? 'جرب: «جدولي اليوم» أو «المواعيد» أو «كم صرفت» — هذي بدون توكنز. أو اطلب أي شي وراشد يوزعه.' : 'Try "today", "deadlines" or "usage" — those cost zero tokens. Or ask anything and it is routed to the right employee.'}</p>`;
  box.scrollTop = box.scrollHeight;
}
BIND.chat = () => {
  paintChat();
  const send = async (text) => { if (!text.trim()) return; addChat('me', text); try { trackTask(await api('/api/command', { method: 'POST', body: { text } })); } catch (e) { addChat('ai', `⚠ ${e.message}`); } };
  $('#comp').onsubmit = (e) => { e.preventDefault(); const v = e.target.text.value; e.target.text.value = ''; send(v); };
  $('#comp textarea').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#comp').requestSubmit(); } };
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { $('#mic').disabled = true; $('#mic').title = 'Voice not supported in this browser'; return; }
  $('#mic').onclick = () => {
    const r = new SR(); r.lang = S.lang === 'ar' ? 'ar-QA' : 'en-US'; r.interimResults = false;
    $('#mic').classList.add('on'); r.onresult = (ev) => send(ev.results[0][0].transcript); r.onend = () => $('#mic').classList.remove('on'); r.start();
  };
};

// ---------------------------------------------------------------- approvals
VIEW_FN.approvals = async (banners) => {
  const list = await api('/api/approvals?status=pending'); const recent = (await api('/api/approvals')).filter((a) => a.status !== 'pending').slice(0, 15);
  return `<div class="view">${banners}<h1>${t('approvals')}</h1><p class="lede">${S.lang === 'ar' ? 'أي شي يرسل أو يحجز أو يغيّر برا النظام يوقف هنا لين توافق.' : 'Anything that sends, books or changes something outside the system stops here until you decide.'}</p>
    ${list.length ? list.map((a) => `<div class="panel" style="margin-bottom:12px"><h2>${esc(a.summary)}</h2><p class="muted">${esc(a.employee_name || '')} · task #${a.task_id} · ${fmtDate(a.created_at)}</p>
      ${a.action === 'email.reply' ? `<label>Reply text (edit before approving)</label><textarea rows="7" data-body="${a.id}">${esc(a.payload.body)}</textarea>` : `<div class="result">${esc(JSON.stringify(a.payload, null, 2))}</div>`}
      <div class="row" style="margin-top:10px"><button class="btn ok" data-ap="${a.id}">${t('approve')}</button><button class="btn danger" data-rj="${a.id}">${t('reject')}</button></div></div>`).join('') : `<p>${t('none_pending')}</p>`}
    <h2 style="font-size:16px;margin-top:28px">${S.lang === 'ar' ? 'قرارات سابقة' : 'Recent decisions'}</h2><table><tbody>${recent.map((a) => `<tr><td>${esc(a.summary)}</td><td>${a.status}</td><td class="muted">${esc(a.result || '')}</td></tr>`).join('')}</tbody></table></div>`;
};
BIND.approvals = () => {
  document.querySelectorAll('[data-ap]').forEach((b) => (b.onclick = async () => {
    const id = b.dataset.ap; const ta = document.querySelector(`[data-body="${id}"]`); b.disabled = true;
    try { const r = await api(`/api/approvals/${id}/approve`, { method: 'POST', body: ta ? { payload: { body: ta.value } } : {} }); toast(r.result); } catch (e) { toast(e.message, 'warning'); }
    render();
  }));
  document.querySelectorAll('[data-rj]').forEach((b) => (b.onclick = async () => { await api(`/api/approvals/${b.dataset.rj}/reject`, { method: 'POST', body: {} }); render(); }));
};

// ---------------------------------------------------------------- today
VIEW_FN.today = async (banners) => {
  const date = new URLSearchParams(location.hash.split('?')[1]).get('d') || new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const p = await api(`/api/plan?date=${date}`); const todos = await api('/api/todos');
  return `<div class="view">${banners}<div class="row"><h1 style="flex:1">${t('today')}</h1><input type="date" id="pd" value="${date}" style="width:auto"></div>
    <p class="lede">${S.lang === 'ar' ? 'يبنيه المخطط بالكود بدون توكنز: محاضراتك، مواعيدك، المذاكرة قبل التسليمات، استراحات، وقت العائلة والنوم.' : 'Built by plain code, zero tokens: classes, calendar, study before deadlines, breaks, family time and sleep.'}
    ${p.stats.focusMinutes} min focus · ${p.stats.freeMinutesLeft} min free</p>
    ${p.conflicts.length ? `<div class="banner">Conflicts: ${p.conflicts.map((c) => `${esc(c.a)} ↔ ${esc(c.b)} at ${c.at}`).join('; ')}</div>` : ''}
    <div class="grid2"><div><ol class="timeline">${p.blocks.map((b) => `<li><time>${b.from}–${b.to}</time><span class="k-${b.kind}">${esc(b.title)}${b.location ? ` <span class="muted">${esc(b.location)}</span>` : ''}</span></li>`).join('') || '<li>Nothing planned</li>'}</ol>
      ${p.unscheduled.length ? `<p class="muted">Didn't fit today: ${p.unscheduled.map((u) => esc(u.title)).join(', ')}</p>` : ''}${p.notes.map((n) => `<p class="muted">${esc(n)}</p>`).join('')}</div>
    <div class="panel"><h2>To-dos</h2><form id="td" class="row"><input name="title" placeholder="Add a to-do" required style="flex:1"><select name="area" style="width:auto"><option>personal</option><option>academic</option><option>business</option></select><button class="btn">Add</button></form>
      <ul class="list">${todos.map((x) => `<li><label style="display:flex;gap:8px;margin:0;color:inherit"><input type="checkbox" style="width:auto" data-todo="${x.id}" ${x.status === 'done' ? 'checked' : ''}> ${esc(x.title)} <span class="muted">${x.area}${x.due_at ? ' · ' + fmtDate(x.due_at) : ''}</span></label></li>`).join('') || '<li class="muted">No to-dos.</li>'}</ul></div></div></div>`;
};
BIND.today = () => {
  $('#pd').onchange = (e) => { location.hash = `today?d=${e.target.value}`; render(); };
  $('#td').onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target); await api('/api/todos', { method: 'POST', body: { title: f.get('title'), area: f.get('area') } }); render(); };
  document.querySelectorAll('[data-todo]').forEach((c) => (c.onchange = () => api(`/api/todos/${c.dataset.todo}`, { method: 'PATCH', body: { status: c.checked ? 'done' : 'open' } })));
};

// ---------------------------------------------------------------- academic
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
VIEW_FN.academic = async (banners) => {
  const d = await api('/api/academic');
  return `<div class="view">${banners}<h1>${t('academic')}</h1><p class="lede">${S.lang === 'ar' ? 'أضف موادك ومواعيد المحاضرات والتسليمات. التذكيرات تطلع قبل 72 و24 و3 ساعات.' : 'Add courses, class times and deadlines. Reminders go out 72h, 24h and 3h before each one.'}</p>
  <div class="grid2"><div class="panel"><h2>Upcoming (21 days)</h2><table><tbody>${d.upcoming.deadlines.map((x) => `<tr><td>${esc(x.course || '')}</td><td>${esc(x.kind)}: ${esc(x.title)}</td><td class="num">${x.hours_left}h</td><td><button class="btn" data-done="${x.id}">Done</button></td></tr>`).join('') || '<tr><td class="muted">No deadlines recorded.</td></tr>'}</tbody></table></div>
  <div class="panel"><h2>Add a deadline</h2><form id="ai"><label>Course</label><select name="course_id" required>${d.courses.map((c) => `<option value="${c.id}">${esc(c.code)} ${esc(c.name)}</option>`).join('')}</select>
    <div class="row"><div style="flex:1"><label>Type</label><select name="kind"><option>assignment</option><option>exam</option><option>project</option><option>quiz</option><option>reading</option></select></div><div style="flex:1"><label>Est. hours</label><input name="est_hours" type="number" step="0.5" value="3"></div></div>
    <label>Title</label><input name="title" required><label>Due (Qatar time)</label><input name="due" type="datetime-local" required><button class="btn primary" style="margin-top:10px" ${d.courses.length ? '' : 'disabled'}>Add deadline</button></form></div>
  <div class="panel"><h2>Courses</h2><ul class="list">${d.courses.map((c) => `<li><b>${esc(c.code)}</b> ${esc(c.name)} <span class="muted">${(c.schedule || []).map((s) => `${DAYS[s.day]} ${s.start}–${s.end}`).join(', ')}</span></li>`).join('') || '<li class="muted">No courses yet.</li>'}</ul>
    <form id="ac"><div class="row"><div style="flex:1"><label>Code</label><input name="code" required placeholder="CSAI 401"></div><div style="flex:2"><label>Name</label><input name="name" required></div></div>
    <label>Class times (e.g. "Sun 10:00-11:15, Tue 10:00-11:15")</label><input name="times"><button class="btn" style="margin-top:10px">Add course</button></form></div></div></div>`;
};
BIND.academic = () => {
  $('#ac').onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    const schedule = (f.get('times') || '').split(',').map((s) => s.trim().match(/^(\w{3})\w*\s+(\d{1,2}:\d\d)\s*-\s*(\d{1,2}:\d\d)$/i)).filter(Boolean)
      .map((m) => ({ day: DAYS.findIndex((d) => d.toLowerCase() === m[1].toLowerCase()), start: m[2].padStart(5, '0'), end: m[3].padStart(5, '0') })).filter((s) => s.day >= 0);
    await api('/api/courses', { method: 'POST', body: { code: f.get('code'), name: f.get('name'), schedule } }); render();
  };
  $('#ai').onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target);
    await api('/api/academic-items', { method: 'POST', body: { course_id: Number(f.get('course_id')), kind: f.get('kind'), title: f.get('title'), est_hours: Number(f.get('est_hours')), due_at: `${f.get('due')}:00+03:00` } }); render(); };
  document.querySelectorAll('[data-done]').forEach((b) => (b.onclick = () => api(`/api/academic-items/${b.dataset.done}`, { method: 'PATCH', body: { status: 'done' } }).then(render)));
};

// ---------------------------------------------------------------- business
VIEW_FN.business = async (banners) => {
  const ps = await api('/api/business');
  return `<div class="view">${banners}<h1>${t('business')}</h1><p class="lede">${S.lang === 'ar' ? 'سجّل أرقامك الفعلية والتقديرية بشكل منفصل. المحللين ما يخلطون بينهم.' : 'Record actual numbers and estimates separately. The analysts never mix the two.'}</p>
  ${ps.map((p) => `<div class="panel" style="margin-bottom:14px"><div class="row"><h2 style="flex:1">${esc(p.name)}</h2>${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>` : ''}
    <button class="btn" data-analyze="${esc(p.name)}">${S.lang === 'ar' ? 'اطلب تحليل' : 'Ask for analysis'}</button></div>
    <table><thead><tr><th>Date</th><th>Metric</th><th class="num">Value</th><th>Kind</th></tr></thead><tbody>${(p.metrics || []).slice(0, 12).map((m) => `<tr><td>${String(m.period_date).slice(0, 10)}</td><td>${esc(m.metric)}</td><td class="num">${Number(m.value).toLocaleString()}</td><td>${m.kind}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No numbers recorded yet. Add the first one below.</td></tr>'}</tbody></table>
    <form class="row" data-metric="${p.id}" style="margin-top:10px"><input name="period_date" type="date" required style="width:auto"><select name="metric" style="width:auto"><option value="orders">Orders</option><option value="revenue_qar">Revenue (QAR)</option><option value="ad_spend_qar">Ad spend (QAR)</option><option value="visitors">Visitors</option><option value="preorders">Pre-orders</option></select>
      <input name="value" type="number" step="0.01" required placeholder="Value" style="width:120px"><select name="kind" style="width:auto"><option>actual</option><option>estimate</option></select><button class="btn">Record</button></form></div>`).join('')}</div>`;
};
BIND.business = () => {
  document.querySelectorAll('[data-metric]').forEach((f) => (f.onsubmit = async (e) => { e.preventDefault(); const d = new FormData(f);
    await api('/api/business/metrics', { method: 'POST', body: { project_id: Number(f.dataset.metric), metric: d.get('metric'), value: Number(d.get('value')), period_date: d.get('period_date'), kind: d.get('kind') } }); render(); }));
  document.querySelectorAll('[data-analyze]').forEach((b) => (b.onclick = async () => {
    const r = await api('/api/command', { method: 'POST', body: { text: `Review ${b.dataset.analyze}'s recorded metrics for the last 30 days vs the previous 30. Identify the biggest weakness and 3 concrete improvements. Separate actuals from estimates.`, employeeId: 'strategy', priority: 2 } });
    trackTask(r); toast(`${nm('strategy')} is on it (task #${r.task.id})`);
  }));
};

// ---------------------------------------------------------------- email
VIEW_FN.email = async (banners) => {
  const cat = new URLSearchParams(location.hash.split('?')[1]).get('c') || '';
  const list = await api(`/api/emails${cat ? `?category=${cat}` : ''}`);
  const cats = ['', 'important', 'review', 'suspicious', 'normal', 'newsletter', 'promo', 'spam'];
  return `<div class="view">${banners}<div class="row"><h1 style="flex:1">${t('email')}</h1><button class="btn" id="sync">${S.lang === 'ar' ? 'مزامنة الحين' : 'Sync now'}</button></div>
  <p class="lede">${S.lang === 'ar' ? 'القواعد تفرز البريد أولاً بدون توكنز. بس المهم يتلخص بالذكاء، ومرة وحدة فقط. ما ينرسل شي بدون موافقتك.' : 'Rules sort mail first at zero tokens. Only important mail gets an AI summary, once. Nothing is sent without your approval.'}</p>
  <div class="row" style="margin-bottom:12px">${cats.map((c) => `<a class="cat ${cat === c ? 'cat-important' : ''}" href="#email?c=${c}">${c || 'all'}</a>`).join('')}</div>
  <table><tbody>${list.map((m) => `<tr><td style="width:40%"><b>${esc(m.subject || '(no subject)')}</b><br><span class="muted">${esc(m.from_addr)}</span></td>
    <td>${m.summary ? esc(m.summary) : `<span class="muted">${esc(m.snippet || '')}</span>`}${(m.actions || []).length ? `<br><span class="muted">Actions: ${m.actions.map(esc).join('; ')}</span>` : ''}</td>
    <td><span class="cat cat-${m.category}" title="${esc(m.rule)}">${m.category}</span><br><span class="muted">${fmtDate(m.received_at)}</span></td>
    <td>${!m.replied && m.category !== 'spam' ? `<button class="btn" data-draft="${esc(m.id)}">Draft reply</button>` : m.replied ? 'Replied' : ''}</td></tr>`).join('') || `<tr><td class="muted">No email synced yet. Connect Gmail or Outlook in Settings.</td></tr>`}</tbody></table></div>`;
};
BIND.email = () => {
  $('#sync').onclick = async () => { const r = await api('/api/integrations/sync', { method: 'POST', body: {} }); toast(r.skipped ? 'Sync already running' : `${r.new || 0} new emails`); render(); };
  document.querySelectorAll('[data-draft]').forEach((b) => (b.onclick = async () => { const r = await api(`/api/emails/${encodeURIComponent(b.dataset.draft)}/reply-draft`, { method: 'POST', body: {} }); toast(`${nm('email')} is drafting (task #${r.taskId}). It will appear in Approvals.`); }));
};

// ---------------------------------------------------------------- usage
VIEW_FN.usage = async (banners) => {
  const u = await api('/api/usage'); const b = u.budgets;
  const bar = (v, max) => `<span class="prog" style="width:100%;height:6px"><i style="width:${Math.min(100, (v / max) * 100)}%"></i></span>`;
  return `<div class="view">${banners}<h1>${t('usage')}</h1><p class="lede">${S.lang === 'ar' ? 'أرقام حقيقية من ردود الـ API. إذا ما حددت أسعار الموديلات، التكلفة تطلع «—» بدل ما نخمّن.' : 'Real numbers from API responses. If model prices are not configured, cost shows "—" instead of a guess.'}</p>
  ${u.unpricedCalls ? `<div class="banner">${u.unpricedCalls} model calls have no price configured. Set PRICES_JSON on the server (see README) to see costs in QAR.</div>` : ''}
  <div class="grid2"><div class="panel"><h2>Today</h2><p>${u.today.tokens.toLocaleString()} / ${b.dailyTokens.toLocaleString()} tokens</p>${bar(u.today.tokens, b.dailyTokens)}<p>${fmtQar(u.today.costQar)} / ${b.dailySpendQar} QAR</p></div>
  <div class="panel"><h2>This month</h2><p>${u.month.tokens.toLocaleString()} / ${b.monthlyTokens.toLocaleString()} tokens</p>${bar(u.month.tokens, b.monthlyTokens)}<p>${fmtQar(u.month.costQar)} / ${b.monthlySpendQar} QAR</p></div></div>
  <div class="panel" style="margin-top:16px"><h2>By employee and model (this month)</h2><table><thead><tr><th>Employee</th><th>Model</th><th class="num">Calls</th><th class="num">Input</th><th class="num">Output</th><th class="num">Cached</th><th class="num">Cost</th></tr></thead>
  <tbody>${u.byEmployee.map((r) => `<tr><td>${esc(nm(r.employee_id))}</td><td>${esc(r.model)}</td><td class="num">${r.calls}</td><td class="num">${r.input.toLocaleString()}</td><td class="num">${r.output.toLocaleString()}</td><td class="num">${r.cached.toLocaleString()}</td><td class="num">${fmtQar(r.costQar)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No model calls yet.</td></tr>'}</tbody></table></div>
  <div class="panel" style="margin-top:16px"><h2>Budgets</h2><form id="bud" class="grid2">${Object.entries(b).map(([k, v]) => `<div><label>${k.replace(/([A-Z])/g, ' $1').toLowerCase()}</label><input name="${k}" type="number" step="any" value="${v}"></div>`).join('')}
    <div><button class="btn primary" style="margin-top:26px">Save budgets</button></div></form></div></div>`;
};
BIND.usage = () => { $('#bud').onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target); const v = Object.fromEntries([...f].map(([k, x]) => [k, Number(x)])); await api('/api/settings/budgets', { method: 'PUT', body: { value: v } }); toast('Budgets saved'); }; };

// ---------------------------------------------------------------- settings
VIEW_FN.settings = async (banners) => {
  const [integ, mems, devices, sec, settings] = await Promise.all([api('/api/integrations'), api('/api/memories'), api('/api/devices'), api('/api/security'), api('/api/settings')]);
  const em = settings.email;
  return `<div class="view">${banners}<h1>${t('settings')}</h1>
  <div class="grid2">
  <div class="panel" id="integrations"><h2>${S.lang === 'ar' ? 'مركز الربط' : 'Integration center'}</h2><ul class="list">${integ.map((i) => `<li><b>${esc(i.label)}</b><br><span class="muted">${esc(i.status)}${i.account ? ' · ' + esc(i.account) : ''}${i.lastSync ? ' · synced ' + fmtDate(i.lastSync) : ''}</span>
    ${i.lastError ? `<br><span class="err">${esc(i.lastError)}</span>` : ''}
    ${['google', 'microsoft'].includes(i.provider) ? `<div class="row" style="margin-top:6px">${i.appConfigured ? `<a class="btn" href="/api/integrations/${i.provider}/connect">${i.status === 'connected' ? 'Reconnect' : 'Connect'}</a>` : '<span class="muted">Add client ID/secret on the server first</span>'}${i.status === 'connected' ? `<button class="btn danger" data-disc="${i.provider}">Disconnect</button>` : ''}</div>` : ''}</li>`).join('')}</ul></div>
  <div class="panel"><h2>Email rules</h2>
    <label style="display:flex;gap:8px;color:inherit"><input type="checkbox" id="autospam" style="width:auto" ${em.autoMoveSpam ? 'checked' : ''}> Move high-confidence spam to the spam folder automatically</label>
    <label>Always important (one per line)</label><textarea id="vip" rows="3">${esc(em.vipSenders.join('\n'))}</textarea>
    <label>Always spam (one per line)</label><textarea id="blocked" rows="3">${esc(em.blockedSenders.join('\n'))}</textarea><button class="btn" id="saveEmail" style="margin-top:8px">Save rules</button></div>
  <div class="panel"><h2>${S.lang === 'ar' ? 'الذاكرة' : 'Memory'}</h2><p class="muted">Only confirmed items are used. Employees can only propose.</p>
    <ul class="list">${mems.map((m) => `<li>${esc(m.content)} <span class="muted">${m.kind} · ${m.status}</span><div class="row">${m.status === 'proposed' ? `<button class="btn ok" data-mconf="${m.id}">Confirm</button>` : ''}<button class="btn danger" data-mdel="${m.id}">Delete</button></div></li>`).join('') || '<li class="muted">Nothing stored.</li>'}</ul>
    <form id="mem" class="row" style="margin-top:8px"><input name="content" placeholder="Something to remember" required style="flex:1"><select name="kind" style="width:auto"><option>preference</option><option>fact</option><option>routine</option></select><button class="btn">Save</button></form>
    <div class="row" style="margin-top:8px"><a class="btn" href="/api/memories/export">Export</a><label style="display:flex;gap:6px;margin:0;color:inherit"><input type="checkbox" id="memoff" style="width:auto" ${settings.memory?.disabled ? 'checked' : ''}> Disable memory</label>
    <label style="margin:0">Drop unconfirmed after <input id="ret" type="number" value="${settings.memory?.retentionDays || 30}" style="width:70px"> days</label></div></div>
  <div class="panel"><h2>Devices</h2><ul class="list">${devices.map((d) => `<li>${esc(d.device)} ${d.current ? '<b>(this one)</b>' : ''}<br><span class="muted">last seen ${fmtDate(d.lastSeen)}</span> ${d.current ? '' : `<button class="btn danger" data-rev="${d.id}">Sign out</button>`}</li>`).join('')}</ul>
    <div class="row" style="margin-top:8px"><button class="btn" id="push" ${S.vapid ? '' : 'disabled title="Set VAPID keys on the server"'}>Turn on notifications</button><button class="btn" id="logout">Sign out here</button></div></div>
  <div class="panel"><h2>Security review</h2><ul class="list">${sec.findings.map((f) => `<li><b>${f.level}</b> ${esc(f.item)}<br><span class="muted">${esc(f.fix)}</span></li>`).join('') || '<li>No issues found.</li>'}</ul></div>
  <div class="panel"><h2>${S.lang === 'ar' ? 'وظّف موظف جديد' : 'Hire a specialist'}</h2><form id="hire"><label>Name</label><input name="name" required><label>Job title</label><input name="title" required><label>Responsibilities</label><textarea name="responsibilities" rows="3"></textarea>
    <label>Department</label><select name="department">${['innovation', 'business', 'academic', 'personal', 'research', 'creative', 'technology', 'operations', 'finance'].map((d) => `<option>${d}</option>`).join('')}</select><button class="btn primary" style="margin-top:10px">Hire</button></form></div>
  </div></div>`;
};
BIND.settings = () => {
  document.querySelectorAll('[data-disc]').forEach((b) => (b.onclick = () => api(`/api/integrations/${b.dataset.disc}/disconnect`, { method: 'POST', body: {} }).then(render)));
  $('#saveEmail').onclick = async () => {
    const cur = (await api('/api/settings')).email; const lines = (id) => $(id).value.split('\n').map((s) => s.trim()).filter(Boolean);
    await api('/api/settings/email', { method: 'PUT', body: { value: { ...cur, autoMoveSpam: $('#autospam').checked, vipSenders: lines('#vip'), blockedSenders: lines('#blocked') } } }); toast('Rules saved');
  };
  document.querySelectorAll('[data-mconf]').forEach((b) => (b.onclick = () => api(`/api/memories/${b.dataset.mconf}`, { method: 'PATCH', body: { status: 'confirmed' } }).then(render)));
  document.querySelectorAll('[data-mdel]').forEach((b) => (b.onclick = () => api(`/api/memories/${b.dataset.mdel}`, { method: 'DELETE' }).then(render)));
  $('#mem').onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target); await api('/api/memories', { method: 'POST', body: { content: f.get('content'), kind: f.get('kind') } }); render(); };
  const saveMem = () => api('/api/settings/memory', { method: 'PUT', body: { value: { disabled: $('#memoff').checked, retentionDays: Number($('#ret').value) } } });
  $('#memoff').onchange = saveMem; $('#ret').onchange = saveMem;
  document.querySelectorAll('[data-rev]').forEach((b) => (b.onclick = () => api(`/api/devices/${b.dataset.rev}`, { method: 'DELETE' }).then(render)));
  $('#logout').onclick = () => api('/api/logout', { method: 'POST', body: {} }).then(() => location.reload());
  $('#hire').onsubmit = async (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); await api('/api/employees', { method: 'POST', body: f }); await loadState(); toast(`${f.name} hired`); go('office'); };
  $('#push').onclick = async () => {
    try {
      const reg = await navigator.serviceWorker.ready;
      if ((await Notification.requestPermission()) !== 'granted') return toast('Notifications were not allowed', 'warning');
      const key = Uint8Array.from(atob(S.vapid.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (S.vapid.length % 4)) % 4)), (c) => c.charCodeAt(0));
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await api('/api/push/subscribe', { method: 'POST', body: sub.toJSON() }); toast('Notifications on');
    } catch (e) { toast(`Could not turn on notifications: ${e.message}. On iPhone, add the app to your Home Screen first.`, 'warning'); }
  };
};

boot();
