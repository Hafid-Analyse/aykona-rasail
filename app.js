/* رسائل أيقونة — للتنفيذ فقط: الدفعات + الشحنات (المستخدمون ونصوص الرسائل تُدار من الشيت) */
const API = (window.RASAIL_CONFIG || {}).API_URL;
const $ = id => document.getElementById(id);
const APP_VERSION = 'v13';
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let AUTH = { user: '', pin: '' };
let DATA = null;          // { pay, ship, company, user }
let MOD = 'pay';          // pay | ship
let TAB = 'ready';
let OVR = {};             // تعديلات يدوية للرصيد القبلي: id → رقم
const PENDING = new Set();
const UNDONE = new Set();
let LAST_COUNT = null;
let REG = { pay: '', ship: '' };   // فلتر المنطقة لكل قسم ('' = الكل)
try { REG = Object.assign(REG, JSON.parse(localStorage.getItem('rasail_reg') || '{}')); } catch (e) {}
const regOf = x => x.region || 'بلا منطقة';
/** القائمة بعد فلتر المنطقة الحالي */
const vis = list => REG[MOD] ? list.filter(x => regOf(x) === REG[MOD]) : list;

try { AUTH = JSON.parse(localStorage.getItem('rasail_auth') || 'null') || AUTH; } catch (e) {}
try { MOD = localStorage.getItem('rasail_mod') || 'pay'; } catch (e) {}
try { if (localStorage.getItem('rasail_dark') === '1') document.body.classList.add('dark'); } catch (e) {}

const TABS = {
  pay:  [['ready', 'جاهزة'], ['sent', 'أُرسلت'], ['diffs', 'الفروق']],
  ship: [['sready', 'جاهزة'], ['ssent', 'أُرسلت']]
};
const ic = (name, cls) => '<svg class="ic' + (cls ? ' ' + cls : '') + '"><use href="#i-' + name + '"/></svg>';

// ============================================================
// أدوات
// ============================================================
function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// نقطة بين كل 3 أرقام (300.751,00): المسافة تجعل الرقم ينقلب داخل النص العربي
function money(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const [i, d] = Math.abs(v).toFixed(2).split('.');
  return (v < 0 ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + d;
}
const N = v => '<span class="num">' + v + '</span>';
function dmy(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[3] + '/' + m[2] + '/' + m[1] : (iso || '—');
}
const DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
function dayLabel(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const d = new Date(+m[1], +m[2] - 1, +m[3]), t = new Date(); t.setHours(0, 0, 0, 0);
  const diff = Math.round((t - d) / 864e5);
  if (diff === 0) return 'اليوم · ' + dmy(iso);
  if (diff === 1) return 'أمس · ' + dmy(iso);
  return DAYS[d.getDay()] + ' · ' + dmy(iso);
}
function timeAgo(iso) {
  const d = new Date(iso); if (isNaN(d)) return '';
  const p = n => ('0' + n).slice(-2);
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const hm = p(d.getHours()) + ':' + p(d.getMinutes());
  return (d >= t ? 'اليوم ' : p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ') + hm;
}
function parseMoney(v) {
  let s = String(v || '').trim().replace(/\s/g, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, '');
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}
/** دائرة بالحرف الأول ولون ثابت لكل اسم */
function avatar(name) {
  const s = String(name || '?').trim();
  let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return '<span class="avatar" style="--h:' + h + '">' + esc(s.charAt(0).toUpperCase()) + '</span>';
}
function toast(html, ms, action) {
  const t = $('toast');
  ms = ms || 3200;
  t.innerHTML = '<span class="t-msg">' + html + '</span>' + (action ? '<button class="toast-btn" id="toastAct">' + action.label + '</button>' : '') +
    '<span class="timer" style="animation-duration:' + ms + 'ms"></span>';
  t.hidden = false;
  if (action) $('toastAct').addEventListener('click', () => { t.hidden = true; action.run(); });
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms);
}
function loading(on) { $('loading').hidden = !on; }
let BUSY = 0;
function busy(on) {
  BUSY = Math.max(0, BUSY + (on ? 1 : -1));
  document.body.classList.toggle('busy', BUSY > 0);
  $('refreshBtn').classList.toggle('spin', BUSY > 0);
}
const cacheKey = () => 'rasail_data_' + (AUTH.user || '').toLowerCase();
function saveLocal() { try { localStorage.setItem(cacheKey(), JSON.stringify(DATA)); } catch (e) {} }
function readLocal() { try { return JSON.parse(localStorage.getItem(cacheKey()) || 'null'); } catch (e) { return null; } }
const perms = () => (DATA && DATA.user && DATA.user.perms) || {};

/** محادثة واتساب بيزنس مع الرقم والنص جاهز (أندرويد)، وwa.me على باقي الأجهزة */
function waLink(num, text) {
  const intl = '213' + String(num).replace(/^0/, '');
  const fallback = 'https://wa.me/' + intl + '?text=' + encodeURIComponent(text);
  if (!/Android/i.test(navigator.userAgent)) return fallback;
  return 'intent://send?phone=' + intl + '&text=' + encodeURIComponent(text) +
    '#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=' + encodeURIComponent(fallback) + ';end';
}
/**
 * تعبئة نص الرسالة. كل سطر يبدأ بعلامة اتجاه (RLM) حتى يعرضه واتساب من اليمين
 * ولا يختلط الاسم اللاتيني أو الرقم بالكلام العربي.
 */
function fill(tpl, map) {
  return String(tpl || '').replace(/\{([^}]+)\}/g, (m, k) => (k in map ? map[k] : m))
    .replace(/[ \t]+\n/g, '\n').replace(/[ \t]+$/g, '').trim()
    .split('\n').map(l => l.trim() ? '\u200F' + l : l).join('\n');
}
/** عرض تنسيق واتساب في المعاينة: *عريض* _مائل_ ~مشطوب~ `مميّز` */
function waFormat(text) {
  return esc(text)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/(^|[\s\u200F(])\*([^*\n]+)\*(?=$|[\s.,:)!؟،])/gm, '$1<b>$2</b>')
    .replace(/(^|[\s\u200F(])_([^_\n]+)_(?=$|[\s.,:)!؟،])/gm, '$1<i>$2</i>')
    .replace(/(^|[\s\u200F(])~([^~\n]+)~(?=$|[\s.,:)!؟،])/gm, '$1<s>$2</s>');
}

// ============================================================
// الخادم
// ============================================================
async function api(action, payload) {
  if (!API) throw new Error('لم يُضبط رابط الخادم بعد في config.js');
  let res;
  const base = { action: action, user: AUTH.user, pin: AUTH.pin };
  if (action === 'data' || action === 'login') {
    const q = Object.keys(base).map(k => k + '=' + encodeURIComponent(base[k])).join('&');
    res = await fetch(API + '?' + q + '&t=' + Date.now(), { redirect: 'follow' });
  } else {
    res = await fetch(API, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign(base, payload || {}))
    });
  }
  const j = await res.json();
  if (!j.ok) {
    if (j.error === 'PIN_WRONG') { logout('الاسم أو الرمز غير صحيح'); throw new Error('PIN'); }
    throw new Error(j.error || 'خطأ غير معروف');
  }
  return j;
}

// ============================================================
// الدخول
// ============================================================
function showLogin(err) {
  $('app').hidden = true;
  $('loginScreen').hidden = false;
  $('loginError').hidden = !err;
  $('loginError').textContent = err || '';
  if (err) { const c = $('loginForm'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake'); }
  $('loginName').value = AUTH.user || '';
  renderNames(readNames());
  loadNames();
  if (AUTH.user) setTimeout(() => $('loginPin').focus(), 50);
}
function readNames() { try { return JSON.parse(localStorage.getItem('rasail_names') || '[]'); } catch (e) { return []; } }
function renderNames(names) {
  const box = $('nameList');
  if (!names || !names.length) { box.hidden = true; $('loginName').hidden = false; return; }
  box.hidden = false; $('loginName').hidden = true;
  box.innerHTML = names.map(n => '<button type="button" class="name-btn' + (n === $('loginName').value ? ' active' : '') + '" data-name="' + esc(n) + '">' +
    avatar(n) + '<span>' + esc(n) + '</span></button>').join('');
  box.querySelectorAll('[data-name]').forEach(b => b.addEventListener('click', () => {
    $('loginName').value = b.dataset.name;
    box.querySelectorAll('.name-btn').forEach(x => x.classList.toggle('active', x === b));
    $('loginPin').value = ''; $('loginPin').focus();
  }));
}
async function loadNames() {
  if (!API) return;
  try {
    const r = await (await fetch(API + '?action=names&t=' + Date.now(), { redirect: 'follow' })).json();
    if (r.ok) { try { localStorage.setItem('rasail_names', JSON.stringify(r.names)); } catch (e) {} renderNames(r.names); }
  } catch (e) {}
}
function logout(err) {
  try { localStorage.removeItem(cacheKey()); localStorage.removeItem('rasail_auth'); } catch (e) {}
  AUTH = { user: AUTH.user, pin: '' }; DATA = null; OVR = {}; LAST_COUNT = null;
  showLogin(err);
}
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!$('loginName').value.trim()) { showLogin('اختر اسمك أولاً'); return; }
  AUTH = { user: $('loginName').value.trim(), pin: $('loginPin').value.trim() };
  $('loginError').hidden = true;
  busy(true);
  try {
    const r = await api('login');
    AUTH.user = r.user.name;
    try { localStorage.setItem('rasail_auth', JSON.stringify(AUTH)); } catch (er) {}
    $('loginPin').value = '';
    DATA = null;
    load();
  } catch (er) {
    if (er.message !== 'PIN') showLogin(er.message);
  } finally { busy(false); }
});
$('userBtn').addEventListener('click', () => { if (confirm('تسجيل الخروج من حساب «' + AUTH.user + '»؟')) logout(); });
$('themeBtn').addEventListener('click', () => {
  const dark = document.body.classList.toggle('dark');
  try { localStorage.setItem('rasail_dark', dark ? '1' : '0'); } catch (e) {}
  $('themeBtn').innerHTML = ic(dark ? 'sun' : 'moon');
});
$('themeBtn').innerHTML = ic(document.body.classList.contains('dark') ? 'sun' : 'moon');

// ============================================================
// التحميل
// ============================================================
function mergePending(d) {
  ['pay', 'ship'].forEach(k => {
    const box = d[k]; if (!box) return;
    const p = k === 'pay' ? 'p:' : 's:';
    if (PENDING.size) box.ready = box.ready.filter(g => !PENDING.has(p + g.id));
    if (UNDONE.size) box.sent = box.sent.filter(r => !UNDONE.has(p + r.id));
  });
  return d;
}
async function load() {
  if (!AUTH.pin) return showLogin();
  $('loginScreen').hidden = true;
  $('app').hidden = false;
  if (!DATA) { const c = readLocal(); if (c) { DATA = mergePending(c); render(); } }
  if (!DATA) loading(true); else busy(true);
  try {
    const d = await api('data');
    DATA = mergePending(d);
    saveLocal();
    render();
  } catch (e) {
    if (e.message === 'PIN') return;
    if (DATA) toast('تعذّر التحديث: ' + esc(e.message) + ' — تُعرض آخر بيانات محفوظة', 5000);
    else $('tab-ready').innerHTML = '<div class="empty">' + ic('alert') + '<b>تعذّر الاتصال</b>' + esc(e.message) + '</div>';
  } finally { loading(false); if (DATA) busy(false); }
}
$('refreshBtn').addEventListener('click', load);

// ============================================================
// الهيكل
// ============================================================
function allowedMods() {
  const p = perms(), m = [];
  if (p.pay) m.push(['pay', 'الدفعات', 'wallet']);
  if (p.ship) m.push(['ship', 'الشحنات', 'truck']);
  return m;
}
function render() {
  const mods = allowedMods();
  if (!mods.length) return;
  if (!mods.some(m => m[0] === MOD)) MOD = mods[0][0];
  if (!TABS[MOD].some(t => t[0] === TAB)) TAB = TABS[MOD][0][0];
  const u = DATA.user;
  $('userBtn').innerHTML = esc(u.name) + ' · ' + esc(u.role) + ' · ' + APP_VERSION + ' ' + ic('logout');

  renderChrome();
  if (MOD === 'pay') renderPay(); else renderShip();
  renderHero();
  // بعد أول عرض لا تُعاد حركة دخول البطاقات (حتى لا تبدو الصفحة وكأنها أُعيد تحميلها)
  setTimeout(() => document.body.classList.add('settled'), 900);
}
/** الأقسام والتبويبات والعدّادات وفلتر المناطق — دون لمس القوائم */
function renderChrome() {
  const mods = allowedMods();
  // الأقسام بمقبض ينزلق
  const seg = $('modules');
  seg.hidden = mods.length < 2;
  const idx = mods.findIndex(m => m[0] === MOD);
  seg.style.setProperty('--n', mods.length); seg.style.setProperty('--i', idx);
  seg.innerHTML = '<span class="seg-thumb"></span>' + mods.map(m => {
    const n = (m[0] === 'pay' ? DATA.pay : DATA.ship).ready.length;
    return '<button data-mod="' + m[0] + '" class="' + (m[0] === MOD ? 'active' : '') + '">' + ic(m[2]) + m[1] + '<span class="badge num">' + (n || '') + '</span></button>';
  }).join('');

  // التبويبات بخط ينزلق
  const tabs = TABS[MOD], ti = tabs.findIndex(t => t[0] === TAB);
  $('tabs').style.setProperty('--n', tabs.length); $('tabs').style.setProperty('--i', ti);
  $('tabs').innerHTML = tabs.map(t => '<button data-tab="' + t[0] + '" class="' + (t[0] === TAB ? 'active' : '') + '">' + t[1] +
    '<span class="cnt" id="c-' + t[0] + '"></span></button>').join('') + '<span class="tab-line"></span>';
  document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + TAB; });
  if (MOD === 'pay') { const d = DATA.pay; setCount('ready', vis(d.ready).length); setCount('sent', vis(d.sent).length); setCount('diffs', d.diffs.length, true); }
  else { const d = DATA.ship; setCount('sready', vis(d.ready).length); setCount('ssent', vis(d.sent).length); }
  renderRegions();
  renderHero();
}

/** شرائح المناطق: الكل · CNT · OUST … مع عدد المنتظر في كل منطقة */
function renderRegions() {
  const box = MOD === 'pay' ? DATA.pay : DATA.ship, bar = $('regions');
  const showOn = MOD === 'pay' ? ['ready', 'sent'] : ['sready', 'ssent'];
  const counts = {};
  box.ready.forEach(x => { counts[regOf(x)] = (counts[regOf(x)] || 0) + 1; });
  box.sent.forEach(x => { if (!(regOf(x) in counts)) counts[regOf(x)] = 0; });
  const regs = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
  if (REG[MOD] && !(REG[MOD] in counts)) REG[MOD] = '';
  bar.hidden = regs.length < 2 || showOn.indexOf(TAB) === -1;
  bar.innerHTML = [['', 'الكل', box.ready.length]].concat(regs.map(r => [r, r, counts[r]])).map(r =>
    '<button data-reg="' + esc(r[0]) + '" class="' + (r[0] === REG[MOD] ? 'active' : '') + (r[2] ? '' : ' zero') + '">' + esc(r[1]) +
    '<span class="num">' + r[2] + '</span></button>').join('');
}
function renderHero() {
  const box = MOD === 'pay' ? DATA.pay : DATA.ship;
  const n = vis(box.ready).length;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const sentToday = box.sent.filter(r => new Date(r.sentAt) >= today).length;
  let sub = MOD === 'pay'
    ? (box.export ? 'الكشف: تصدير ' + dmy(box.export.date) : 'لا يوجد كشف بعد')
    : 'الشحنات التي خرجت ابتداءً من ' + dmy(box.start);
  if (sentToday) sub = 'أرسلت اليوم ' + sentToday + ' · ' + sub;
  const el = $('heroCount');
  if (MOD === 'pay' && box.needsConfirm) {
    el.innerHTML = '<div class="hc-done">' + ic('alert') + 'كشف جديد ينتظر تأكيدك</div><div class="hc-sub">' + esc(sub) + '</div>';
  } else if (!n) {
    el.innerHTML = '<div class="hc-done">' + ic('check') + 'لا شيء ينتظر — أحسنت</div><div class="hc-sub">' + esc(sub) + '</div>';
  } else {
    el.innerHTML = '<div class="hc-big"><span class="hc-num num" id="hcNum">' + n + '</span><span class="hc-label">' +
      (MOD === 'pay' ? 'رسالة دفع تنتظر الإرسال' : 'رسالة شحن تنتظر الإرسال') + (REG[MOD] ? ' في ' + esc(REG[MOD]) : '') + '</span></div><div class="hc-sub">' + esc(sub) + '</div>';
    if (LAST_COUNT !== null && LAST_COUNT !== n && !REDUCED) $('hcNum').classList.add('bump');
  }
  LAST_COUNT = n;
}
function setCount(tab, n, warn) {
  const el = $('c-' + tab); if (!el) return;
  el.textContent = n || ''; el.classList.toggle('warn', !!warn && n > 0);
}
$('modules').addEventListener('click', e => {
  const b = e.target.closest('[data-mod]'); if (!b || b.dataset.mod === MOD) return;
  MOD = b.dataset.mod; TAB = TABS[MOD][0][0]; LAST_COUNT = null;
  try { localStorage.setItem('rasail_mod', MOD); } catch (er) {}
  render(); window.scrollTo({ top: 0, behavior: 'smooth' });
});
$('regions').addEventListener('click', e => {
  const b = e.target.closest('[data-reg]'); if (!b) return;
  REG[MOD] = b.dataset.reg;
  try { localStorage.setItem('rasail_reg', JSON.stringify(REG)); } catch (er) {}
  document.body.classList.remove('settled');      // حركة دخول خفيفة للقائمة المفلترة
  renderChrome();
  if (MOD === 'pay') { renderReady(); renderSent(); } else renderShip();
  setTimeout(() => document.body.classList.add('settled'), 700);
});
$('tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  TAB = b.dataset.tab;
  const tabs = TABS[MOD];
  $('tabs').style.setProperty('--i', tabs.findIndex(t => t[0] === TAB));
  document.querySelectorAll('#tabs [data-tab]').forEach(x => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + TAB; });
  renderRegions();
});

// ============================================================
// 💰 الدفعات
// ============================================================
function payText(g) {
  return fill(DATA.pay.template, {
    'الزبون': g.name, 'تاريخ_الكشف': dmy(g.kashf), 'الرصيد_قبل': money(g.before),
    'المبلغ': money(g.amount), 'تاريخ_الدفعة': dmy(g.date), 'الرصيد_بعد': money(g.after),
    'المؤسسة': DATA.pay.company || DATA.company || '', 'الكود': g.code
  });
}
function renderPay() {
  renderConfirm(); renderReady(); renderSent(); renderDiffs();
}
function renderConfirm() {
  const d = DATA.pay, box = $('confirmBox');
  if (MOD !== 'pay' || !d.needsConfirm) { box.innerHTML = ''; return; }
  const sug = d.export ? d.export.date : new Date().toISOString().slice(0, 10);
  box.innerHTML = '<div class="confirm"><h3>وصل كشف جديد' + (d.export ? ' (تصدير ' + esc(dmy(d.export.date)) + ')' : '') + '</h3>' +
    '<p>حتى أي تاريخ أدخلتَ كل الدفعات في البرنامج؟ ما بعده يُطرح من الكشف، فلا يُحسب مبلغ مرتين.</p>' +
    '<div class="confirm-row"><input type="date" id="cutDate" value="' + esc(sug) + '">' +
    '<button class="btn-main" id="cutBtn">تأكيد</button></div></div>';
  $('cutBtn').addEventListener('click', async () => {
    const v = $('cutDate').value; if (!v) return;
    $('cutBtn').disabled = true; busy(true);
    try { await api('confirmCutoff', { date: v }); toast('تم تأكيد الكشف — الرسائل جاهزة'); await load(); }
    catch (e) { toast(esc(e.message)); $('cutBtn').disabled = false; } finally { busy(false); }
  });
}
/** التعديل اليدوي: الدفعة كما هي، والرصيد الجديد يُحسب، والدفعات اللاحقة لنفس الزبون تتبع */
function applyOverrides() {
  const shift = {};
  DATA.pay.ready.forEach(g => {
    if (g._origBefore === undefined) { g._origBefore = g.before; g._origAfter = g.after; }
    let before = g._origBefore + (shift[g.code] || 0);
    if (OVR[g.id] !== undefined) before = OVR[g.id];
    g.before = Math.round(before * 100) / 100;
    g.after = Math.round((before - g.amount) * 100) / 100;
    g.manual = OVR[g.id] !== undefined;
    shift[g.code] = g.after - g._origAfter;
  });
}
function warnsHtml(w) {
  return w && w.length ? '<div class="warns">' + w.map(x => '<div>' + ic('alert') + '<span>' + esc(x) + '</span></div>').join('') + '</div>' : '';
}
function groupByDay(list, cardFn) {
  let html = '', last = '';
  list.forEach((g, i) => {
    if (g.date !== last) { html += '<div class="day"><span>' + esc(dayLabel(g.date)) + '</span></div>'; last = g.date; }
    html += cardFn(g, i);
  });
  return html;
}
function emptyHtml(icon, title, text) { return '<div class="empty">' + ic(icon) + '<b>' + title + '</b>' + text + '</div>'; }

function renderReady() {
  const d = DATA.pay, el = $('tab-ready');
  applyOverrides();
  if (d.needsConfirm) { el.innerHTML = emptyHtml('alert', 'أكّد الكشف أولاً', 'اختر في الأعلى تاريخ آخر دفعة أدخلتها في البرنامج.'); return; }
  const list = vis(d.ready);
  if (!list.length) { el.innerHTML = emptyHtml('plane', REG.pay ? 'لا دفعات تنتظر في ' + esc(REG.pay) : 'كل رسائل الدفع أُرسلت', 'تظهر هنا كل دفعة جديدة تصل في التقارير اليومية.'); return; }
  el.innerHTML = groupByDay(list, (g, i) =>
    '<article class="ticket' + (g.warn && g.warn.length ? ' warned' : '') + '" data-key="p:' + esc(g.id) + '" style="--d:' + Math.min(i, 12) + '">' +
      '<div class="t-top">' + avatar(g.name) +
        '<div class="t-who"><div class="t-name">' + esc(g.name) + '</div><div class="t-meta">' + esc(g.code) + (g.region ? ' · ' + esc(g.region) : '') +
          (g.reps && g.reps.length ? ' · ' + esc(g.reps.join('، ')) : '') + (g.rows.length > 1 ? ' · ' + g.rows.length + ' دفعات' : '') + '</div></div>' +
        '<div class="t-amount">' + N(money(g.amount)) + '<small>دج مستلمة</small></div></div>' +
      '<div class="perf"><i></i><i></i></div>' +
      '<div class="flow">' +
        '<button class="chip-old' + (g.manual ? ' manual' : '') + '" data-edit="' + esc(g.id) + '" title="تعديل الرصيد قبل الدفعة">' + ic('edit') + N(money(g.before)) + '</button>' +
        '<span class="op">−</span><span class="chip-pay">' + N(money(g.amount)) + '</span><span class="op">=</span>' +
        '<span class="chip-new">' + N(money(g.after)) + '</span>' +
        (g.manual ? '<button class="reset" data-reset="' + esc(g.id) + '">الرجوع إلى ' + N(money(g._origBefore)) + '</button>' : '') +
      '</div>' + (g.entered === undefined ? '' : '<div class="state ' + (g.entered ? 'in' : 'out') + '">' +
        (g.entered ? 'مُدخلة في البرنامج — محسوبة من الكشف' : 'لم تُدخل في البرنامج بعد — مطروحة من الكشف') + '</div>') + warnsHtml(g.warn) + actionsHtml('p', g) + '</article>');
  el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
    const g = d.ready.find(x => x.id === b.dataset.edit);
    const v = prompt('الرصيد قبل هذه الدفعة — ' + g.name + '\nالدفعة (' + money(g.amount) + ') تبقى كما هي، والرصيد الجديد يُحسب تلقائياً.', money(g.before));
    if (v === null) return;
    const n = parseMoney(v);
    if (n === null) return toast('رقم غير صالح');
    OVR[g.id] = n; renderReady();
  }));
  el.querySelectorAll('[data-reset]').forEach(b => b.addEventListener('click', () => { delete OVR[b.dataset.reset]; renderReady(); }));
  bindActions(el);
}

function actionsHtml(kind, g) {
  const key = kind + ':' + g.id, text = kind === 'p' ? payText(g) : shipText(g);
  return '<div class="t-actions">' +
    (g.phones.length
      ? g.phones.map(p => '<a class="wa" href="' + esc(waLink(p, text)) + '" data-send="' + esc(key) + '">' + ic('wa') + N(esc(p)) + '</a>').join('')
      : '<button class="copy" data-copy="' + esc(key) + '">' + ic('copy') + 'نسخ النص (لا يوجد رقم)</button>') +
    '<button class="mini" data-preview="' + esc(key) + '" title="معاينة الرسالة">' + ic('eye') + '</button>' +
    '<button class="mini ok" data-mark="' + esc(key) + '" title="أُرسلت (دون فتح واتساب)">' + ic('check') + '</button></div>';
}
function bindActions(el) {
  el.querySelectorAll('[data-send]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); openWa(a.href); sendFly(a.dataset.send, a); }));
  el.querySelectorAll('[data-mark]').forEach(b => b.addEventListener('click', () => sendFly(b.dataset.mark, b)));
  el.querySelectorAll('[data-preview]').forEach(b => b.addEventListener('click', () => openSheet(b.dataset.preview)));
  el.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => copyText(b.dataset.copy)));
}
/** فتح واتساب دون صفحة وسيطة: على أندرويد ينتقل مباشرة إلى التطبيق والصفحة باقية خلفه */
function openWa(href) {
  if (/^intent:/.test(href)) window.location.href = href;
  else window.open(href, '_blank', 'noopener');
}
function splitKey(k) { const i = k.indexOf(':'); return [k.slice(0, i), k.slice(i + 1)]; }
function findItem(key) { const [kind, id] = splitKey(key); return (kind === 'p' ? DATA.pay : DATA.ship).ready.find(x => x.id === id); }
async function copyText(key) {
  const g = findItem(key), kind = splitKey(key)[0];
  try { await navigator.clipboard.writeText(kind === 'p' ? payText(g) : shipText(g)); toast('نُسخ النص'); } catch (e) { toast('تعذّر النسخ'); }
}

/** ✈️ البطاقة تطير ثم تُسجَّل كمرسلة */
function sendFly(key, fromEl) {
  const card = document.querySelector('.ticket[data-key="' + CSS.escape(key) + '"]');
  if (!card || REDUCED) { markSent(key); return; }
  const r = (fromEl || card).getBoundingClientRect();
  const plane = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  plane.setAttribute('class', 'fly-plane'); plane.innerHTML = '<use href="#i-plane"/>';
  plane.style.left = (r.left + r.width / 2 - 17) + 'px'; plane.style.top = (r.top + r.height / 2 - 17) + 'px';
  document.body.appendChild(plane);
  setTimeout(() => plane.remove(), 600);
  const h = card.offsetHeight;                     // نقيس قبل الطيران حتى لا يتقطع الإغلاق
  card.classList.add('flying');
  // يبدأ إغلاق المكان والبطاقة ما زالت تطير، فتبدو الحركة متصلة
  setTimeout(() => {
    card.style.height = h + 'px';
    card.classList.add('collapse');
    requestAnimationFrame(() => requestAnimationFrame(() => { card.style.height = '0px'; card.style.marginBottom = '0px'; }));
    setTimeout(() => markSent(key), 270);
  }, 260);
}

async function markSent(key) {
  const [kind, id] = splitKey(key);
  const box = kind === 'p' ? DATA.pay : DATA.ship;
  const g = box.ready.find(x => x.id === id);
  if (!g) return;
  const text = kind === 'p' ? payText(g) : shipText(g);
  box.ready = box.ready.filter(x => x.id !== id);
  box.sent.unshift(kind === 'p'
    ? { id: g.id, code: g.code, name: g.name, date: g.date, amount: g.amount, kashf: g.kashf, before: g.before, after: g.after,
        phone: g.phones.join(' / '), sentAt: new Date().toISOString(), manual: !!g.manual, sender: AUTH.user, region: g.region }
    : { id: g.id, code: g.code, name: g.name, date: g.date, colis: g.colis, transport: g.transport,
        phone: g.phones.join(' / '), sentAt: new Date().toISOString(), sender: AUTH.user, region: g.region });
  PENDING.add(key); UNDONE.delete(key);
  afterSend(kind); saveLocal();
  if (!vis(box.ready).length) confetti();
  toast('أُرسلت إلى ' + esc(g.name), 6000, { label: ic('undo') + 'تراجع', run: () => undo(key) });
  const payload = { id: id, text: text };
  if (kind === 'p' && OVR[id] !== undefined) payload.before = OVR[id];
  busy(true);
  try { await api(kind === 'p' ? 'markSent' : 'shipSent', payload); if (kind === 'p') delete OVR[id]; }
  catch (e) { toast('لم يُحفظ الإرسال: ' + esc(e.message), 5000); PENDING.delete(key); load(); }
  finally { PENDING.delete(key); busy(false); }
}
/** بعد الإرسال: نحدّث العدّادات وقائمة "أُرسلت" فقط، والبطاقة نفسها خرجت بحركتها — لا إعادة رسم للصفحة */
function afterSend(kind) {
  const el = document.querySelector('.ticket.collapse, .ticket.flying');
  if (el) el.remove();
  document.querySelectorAll('.tab .day').forEach(d => {
    const n = d.nextElementSibling;
    if (!n || n.classList.contains('day')) d.remove();
  });
  renderChrome();
  if (kind === 'p') { renderSent(); if (!vis(DATA.pay.ready).length) renderReady(); }
  else { renderShipSent(); if (!vis(DATA.ship.ready).length) renderShipReady(); }
}
async function undo(key) {
  const [kind, id] = splitKey(key);
  const box = kind === 'p' ? DATA.pay : DATA.ship;
  UNDONE.add(key); PENDING.delete(key);
  box.sent = box.sent.filter(r => r.id !== id);
  render(); toast('تراجعت — تعود إلى «جاهزة» خلال لحظات'); busy(true);
  try { await api(kind === 'p' ? 'undo' : 'shipUndo', { id: id }); UNDONE.delete(key); await load(); }
  catch (e) { UNDONE.delete(key); toast(esc(e.message)); load(); } finally { busy(false); }
}

function sentList(kind, list, lineFn) {
  if (!list.length) return emptyHtml('check', 'لا رسائل مرسلة بعد', 'كل رسالة ترسلها تظهر هنا مع وقتها ومن أرسلها.');
  return list.map((r, i) =>
    '<div class="row" style="--d:' + Math.min(i, 14) + '">' + avatar(r.name) +
      '<div class="row-main"><div class="row-name">' + esc(r.name) + '</div>' +
      '<div class="row-sub">' + lineFn(r) + '</div>' +
      '<div class="row-sub">' + ic('check', 'sent-check') + ' ' + esc(timeAgo(r.sentAt)) + (r.sender ? ' · ' + esc(r.sender) : '') + '</div></div>' +
      '<button class="mini" data-undo="' + esc(kind + ':' + r.id) + '" title="تراجع">' + ic('undo') + '</button></div>').join('');
}
function bindUndo(el) {
  el.querySelectorAll('[data-undo]').forEach(b => b.addEventListener('click', () => {
    if (confirm('إرجاع هذه الرسالة إلى «جاهزة»؟')) undo(b.dataset.undo);
  }));
}
function renderSent() {
  const el = $('tab-sent');
  el.innerHTML = sentList('p', vis(DATA.pay.sent), r => 'دفعة ' + esc(dmy(r.date)) + ' · ' + N(money(r.amount)) + ' دج · الرصيد بعدها ' + N(money(r.after)) +
    (r.manual ? ' <span class="tag">معدّل يدوياً' + (r.computedBefore != null ? ' (المحسوب ' + N(money(r.computedBefore)) + ')' : '') + '</span>' : ''));
  bindUndo(el);
}
function renderDiffs() {
  const el = $('tab-diffs'), d = DATA.pay, list = d.diffs;
  const intro = '<div class="note">بعد كل كشف جديد نقارن آخر رصيد أُرسل لكل زبون بما يقوله البرنامج. الفرق الموجب غالباً فاتورة جديدة، والسالب إرجاع أو دفعة لم تُسجَّل في التقارير.</div>';
  if (!d.prevCutoff) { el.innerHTML = intro + emptyHtml('eye', 'تظهر الفروق من الكشف الثاني', 'بعد التصدير الأسبوعي القادم.'); return; }
  if (!list.length) { el.innerHTML = intro + emptyHtml('check', 'لا فروق', 'كل ما أُرسل مطابق للبرنامج.'); return; }
  el.innerHTML = intro + list.map((r, i) =>
    '<div class="row" style="--d:' + Math.min(i, 14) + '">' + avatar(r.name) +
      '<div class="row-main"><div class="row-name">' + esc(r.name) + '</div>' +
      '<div class="row-sub">أُرسل ' + N(money(r.expected)) + ' · البرنامج ' + N(money(r.actual)) + '</div></div>' +
      '<div class="diff num ' + (r.diff > 0 ? 'plus' : 'minus') + '">' + (r.diff > 0 ? '+' : '') + money(r.diff) + '</div></div>').join('');
}

// ============================================================
// 🚚 الشحنات
// ============================================================
function shipText(g) {
  return fill(DATA.ship.template, {
    'الزبون': g.name, 'تاريخ_الشحن': dmy(g.date), 'الطرود': g.colis || '—', 'الناقل': g.transport || '—',
    'المدينة': g.ville || '', 'الولاية': g.wilaya || '', 'الكود': g.code || '', 'المؤسسة': DATA.company || ''
  });
}
function renderShip() {
  $('confirmBox').innerHTML = '';
  renderShipReady(); renderShipSent();
}
function renderShipReady() {
  const d = DATA.ship, el = $('tab-sready'), list = vis(d.ready);
  if (!list.length) el.innerHTML = emptyHtml('truck', REG.ship ? 'لا شحنات تنتظر في ' + esc(REG.ship) : 'كل رسائل الشحن أُرسلت', 'تظهر هنا كل شحنة يُكتب تاريخ خروجها في GLOBAL 26.');
  else {
    el.innerHTML = groupByDay(list, (g, i) =>
      '<article class="ticket ship' + (g.warn && g.warn.length ? ' warned' : '') + '" data-key="s:' + esc(g.id) + '" style="--d:' + Math.min(i, 12) + '">' +
        '<div class="t-top">' + avatar(g.name) +
          '<div class="t-who"><div class="t-name">' + esc(g.name) + '</div><div class="t-meta">' + esc([g.code, g.region, g.ville].filter(Boolean).join(' · ')) + '</div></div>' +
          '<div class="t-amount">' + N(esc(g.colis || '—')) + '<small>طرود</small></div></div>' +
        '<div class="perf"><i></i><i></i></div>' +
        '<div class="ship-line"><span class="pill">' + ic('truck') + esc(g.transport || 'بلا ناقل') + '</span>' +
          (g.rows.length > 1 ? '<span class="pill plain">' + ic('box') + g.rows.length + ' أسطر</span>' : '') + '</div>' +
        warnsHtml(g.warn) + actionsHtml('s', g) + '</article>');
    bindActions(el);
  }
}
function renderShipSent() {
  const sl = $('tab-ssent');
  sl.innerHTML = sentList('s', vis(DATA.ship.sent), r => 'شحنة ' + esc(dmy(r.date)) + ' · ' + N(esc(r.colis || '')) + ' · ' + esc(r.transport || ''));
  bindUndo(sl);
}

// ============================================================
// معاينة الرسالة كما في واتساب
// ============================================================
function openSheet(key) {
  const g = findItem(key); if (!g) return;
  const kind = splitKey(key)[0], text = kind === 'p' ? payText(g) : shipText(g);
  const now = new Date(), p = n => ('0' + n).slice(-2);
  $('chatAvatar').outerHTML = avatar(g.name).replace('class="avatar"', 'class="avatar chat-avatar" id="chatAvatar"');
  $('chatName').textContent = g.name;
  $('chatPhone').textContent = g.phones.join(' · ') || 'لا يوجد رقم';
  $('chatBubble').innerHTML = waFormat(text) + '<span class="meta">' + p(now.getHours()) + ':' + p(now.getMinutes()) + ' ' + ic('check') + '</span>';
  $('sheetActions').innerHTML = actionsHtml(kind, g).replace('<div class="t-actions">', '<div class="t-actions" style="padding:0;width:100%">')
    .replace(/<button class="mini" data-preview[^]*?<\/button>/, '');
  $('sheet').hidden = false; $('sheet').classList.remove('closing');
  $('sheetActions').querySelectorAll('[data-send],[data-mark]').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    if (a.dataset.send) openWa(a.href);
    closeSheet(); setTimeout(() => sendFly(a.dataset.send || a.dataset.mark), 260);
  }));
  $('sheetActions').querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => copyText(b.dataset.copy)));
}
function closeSheet() {
  const s = $('sheet'); if (s.hidden) return;
  s.classList.add('closing'); setTimeout(() => { s.hidden = true; s.classList.remove('closing'); }, 240);
}
$('sheet').addEventListener('click', e => { if (e.target.hasAttribute('data-close')) closeSheet(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

/** قصاصات وردية وصفراء عندما تفرغ القائمة */
function confetti() {
  if (REDUCED) return;
  const colors = ['#FFE100', '#C2185B', '#E8437C', '#FFFFFF', '#6C3BD9'];
  for (let i = 0; i < 46; i++) {
    const c = document.createElement('i');
    c.className = 'confetti';
    c.style.left = Math.random() * 100 + 'vw';
    c.style.background = colors[i % colors.length];
    c.style.animationDuration = (1.6 + Math.random() * 1.6) + 's';
    c.style.animationDelay = (Math.random() * .4) + 's';
    c.style.transform = 'rotate(' + Math.random() * 360 + 'deg)';
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 3800);
  }
}

// ============================================================
// التثبيت كتطبيق
// ============================================================
let installEvt = null;
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); installEvt = e;
  if (!standalone()) document.querySelectorAll('.install-btn').forEach(b => { b.hidden = false; });
});
document.querySelectorAll('.install-btn').forEach(b => b.addEventListener('click', async () => {
  if (!installEvt) return;
  installEvt.prompt();
  try { await installEvt.userChoice; } catch (e) {}
  installEvt = null;
  document.querySelectorAll('.install-btn').forEach(x => { x.hidden = true; });
}));
window.addEventListener('appinstalled', () => { document.querySelectorAll('.install-btn').forEach(x => { x.hidden = true; }); toast('ثُبّت التطبيق على الهاتف'); });
if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !standalone()) document.querySelectorAll('.ios-hint').forEach(h => { h.hidden = false; });

// عند الرجوع من واتساب: تحديث صامت
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && DATA && AUTH.pin) {
    busy(true);
    api('data').then(d => { DATA = mergePending(d); saveLocal(); render(); }).catch(() => {}).finally(() => busy(false));
  }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
load();
