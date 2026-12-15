/* رسائل أيقونة — للتنفيذ فقط: الدفعات + الشحنات (المستخدمون ونصوص الرسائل تُدار من الشيت) */
const API = (window.RASAIL_CONFIG || {}).API_URL;
const $ = id => document.getElementById(id);

let AUTH = { user: '', pin: '' };
let DATA = null;          // { pay, ship, company, user }
let MOD = 'pay';          // pay | ship
let TAB = 'ready';
let OVR = {};             // تعديلات يدوية للرصيد القبلي: id → رقم
const PENDING = new Set();   // إرسالات لم يؤكدها الخادم بعد
const UNDONE = new Set();    // تراجعات لم يؤكدها الخادم بعد

try { AUTH = JSON.parse(localStorage.getItem('rasail_auth') || 'null') || AUTH; } catch (e) {}
try { MOD = localStorage.getItem('rasail_mod') || 'pay'; } catch (e) {}

const ROLE_LABEL = { 'الكل': '💰🚚', 'الحسابات': '💰', 'النقل': '🚚' };
const TABS = {
  pay:  [['ready', '📨 جاهزة'], ['sent', '✅ أُرسلت'], ['diffs', '🔍 الفروق']],
  ship: [['sready', '📨 جاهزة'], ['ssent', '✅ أُرسلت']]
};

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
function dmy(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[3] + '/' + m[2] + '/' + m[1] : (iso || '—');
}
function dmyTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  const p = n => ('0' + n).slice(-2);
  return p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function parseMoney(v) {
  let s = String(v || '').trim().replace(/\s/g, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, '');
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}
function toast(html, ms) {
  const t = $('toast');
  t.innerHTML = html;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms || 3500);
}
function loading(on) { $('loading').hidden = !on; }
let BUSY = 0;
function busy(on) { BUSY = Math.max(0, BUSY + (on ? 1 : -1)); document.body.classList.toggle('busy', BUSY > 0); }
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
function fill(tpl, map) {
  return String(tpl || '').replace(/\{([^}]+)\}/g, (m, k) => (k in map ? map[k] : m))
    .replace(/[ \t]+\n/g, '\n').replace(/[ \t]+$/g, '').trim();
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
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // بدون preflight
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
// الدخول والخروج
// ============================================================
function showLogin(err) {
  $('app').hidden = true;
  $('loginScreen').hidden = false;
  $('loginError').hidden = !err;
  $('loginError').textContent = err || '';
  $('loginName').value = AUTH.user || '';
  (AUTH.user ? $('loginPin') : $('loginName')).focus();
}
function logout(err) {
  try { localStorage.removeItem(cacheKey()); localStorage.removeItem('rasail_auth'); } catch (e) {}
  AUTH = { user: AUTH.user, pin: '' }; DATA = null; OVR = {};
  showLogin(err);
}
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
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
    if (er.message !== 'PIN') { $('loginError').hidden = false; $('loginError').textContent = er.message; }
  } finally { busy(false); }
});
$('userBtn').addEventListener('click', () => {
  if (confirm('تسجيل الخروج من حساب «' + AUTH.user + '»؟')) logout();
});

// ============================================================
// التحميل
// ============================================================
function mergePending(d) {
  if (d.pay) {
    if (PENDING.size) d.pay.ready = d.pay.ready.filter(g => !PENDING.has('p:' + g.id));
    if (UNDONE.size) d.pay.sent = d.pay.sent.filter(r => !UNDONE.has('p:' + r.id));
  }
  if (d.ship) {
    if (PENDING.size) d.ship.ready = d.ship.ready.filter(g => !PENDING.has('s:' + g.id));
    if (UNDONE.size) d.ship.sent = d.ship.sent.filter(r => !UNDONE.has('s:' + r.id));
  }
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
    if (DATA) toast('⚠️ تعذّر التحديث: ' + esc(e.message) + ' — تُعرض آخر بيانات محفوظة');
    else $('tab-ready').innerHTML = '<p class="error box">⚠️ ' + esc(e.message) + '</p>';
  } finally { loading(false); if (DATA) busy(false); }
}
$('refreshBtn').addEventListener('click', load);

// ============================================================
// الهيكل: الأقسام والتبويبات
// ============================================================
function allowedMods() {
  const p = perms(), m = [];
  if (p.pay) m.push(['pay', '💰 الدفعات']);
  if (p.ship) m.push(['ship', '🚚 الشحنات']);
  return m;
}
function render() {
  const mods = allowedMods();
  if (!mods.length) { $('tabs').innerHTML = ''; $('modules').innerHTML = ''; return; }
  if (!mods.some(m => m[0] === MOD)) MOD = mods[0][0];
  if (!TABS[MOD].some(t => t[0] === TAB)) TAB = TABS[MOD][0][0];

  const u = DATA.user;
  $('userBtn').innerHTML = esc(u.name) + ' <small>' + esc(ROLE_LABEL[u.role] || u.role) + '</small>';
  $('modules').hidden = mods.length < 2;
  $('modules').innerHTML = mods.map(m => {
    const n = m[0] === 'pay' ? DATA.pay.ready.length : m[0] === 'ship' ? DATA.ship.ready.length : 0;
    return '<button data-mod="' + m[0] + '" class="' + (m[0] === MOD ? 'active' : '') + '">' + m[1] +
      (n ? ' <span class="count">' + n + '</span>' : '') + '</button>';
  }).join('');

  $('tabs').innerHTML = TABS[MOD].map(t => '<button data-tab="' + t[0] + '" class="' + (t[0] === TAB ? 'active' : '') + '">' + t[1] +
    ' <span class="count" id="c-' + t[0] + '"></span></button>').join('');
  $('tabs').hidden = TABS[MOD].length < 2;
  document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + TAB; });

  if (MOD === 'pay') renderPay();
  else renderShip();
}
function setCount(tab, n, warn) {
  const el = $('c-' + tab); if (!el) return;
  el.textContent = n || ''; el.classList.toggle('warn', !!warn && n > 0);
}
$('modules').addEventListener('click', e => {
  const b = e.target.closest('[data-mod]'); if (!b) return;
  MOD = b.dataset.mod; TAB = TABS[MOD][0][0];
  try { localStorage.setItem('rasail_mod', MOD); } catch (er) {}
  render(); window.scrollTo(0, 0);
});
$('tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  TAB = b.dataset.tab;
  document.querySelectorAll('#tabs [data-tab]').forEach(x => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + TAB; });
  window.scrollTo(0, 0);
});

// ============================================================
// 💰 الدفعات
// ============================================================
function payText(g, tpl) {
  return fill(tpl === undefined ? DATA.pay.template : tpl, {
    'الزبون': g.name, 'تاريخ_الكشف': dmy(g.kashf), 'الرصيد_قبل': money(g.before),
    'المبلغ': money(g.amount), 'تاريخ_الدفعة': dmy(g.date), 'الرصيد_بعد': money(g.after),
    'المؤسسة': DATA.pay.company || DATA.company || '', 'الكود': g.code
  });
}
function renderPay() {
  const d = DATA.pay;
  $('topSub').textContent = d.cutoff
    ? '📄 الدفعات مُدخلة حتى ' + dmy(d.cutoff.date) + (d.export ? ' · آخر تصدير ' + dmy(d.export.date) : '')
    : 'لم يُؤكَّد أي كشف بعد';
  setCount('ready', d.ready.length); setCount('sent', d.sent.length); setCount('diffs', d.diffs.length, true);
  renderConfirm(); renderReady(); renderSent(); renderDiffs();
}

function renderConfirm() {
  const d = DATA.pay, box = $('confirmBox');
  if (!d.needsConfirm) { box.innerHTML = ''; return; }
  const sug = d.export ? d.export.date : new Date().toISOString().slice(0, 10);
  box.innerHTML = '<div class="confirm-card">' +
    '<h3>📥 وصل كشف جديد' + (d.export ? ' (تصدير ' + esc(dmy(d.export.date)) + ')' : '') + '</h3>' +
    '<p>قبل الإرسال أكّد: <b>أدخلتَ في البرنامج كل الدفعات حتى تاريخ</b></p>' +
    '<div class="confirm-row"><input type="date" id="cutDate" value="' + esc(sug) + '">' +
    '<button class="btn primary" id="cutBtn">✓ تأكيد</button></div>' +
    '<p class="muted small">الدفعات بعد هذا التاريخ تُطرح من الكشف. لن تظهر أي رسالة قبل التأكيد حتى لا يُطرح مبلغ مرتين.</p></div>';
  $('cutBtn').addEventListener('click', async () => {
    const v = $('cutDate').value; if (!v) return;
    $('cutBtn').disabled = true; busy(true);
    try { await api('confirmCutoff', { date: v }); toast('✓ تم تأكيد الكشف'); await load(); }
    catch (e) { toast('⚠️ ' + esc(e.message)); $('cutBtn').disabled = false; } finally { busy(false); }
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

function renderReady() {
  const d = DATA.pay, el = $('tab-ready');
  applyOverrides();
  if (d.needsConfirm) { el.innerHTML = '<p class="muted box">أكّد تاريخ آخر إدخال في الأعلى لتظهر الرسائل.</p>'; return; }
  if (!d.ready.length) { el.innerHTML = '<p class="muted box">✅ لا توجد دفعات تنتظر الإرسال.</p>'; return; }
  let html = '', lastDate = '';
  d.ready.forEach(g => {
    if (g.date !== lastDate) { html += '<h4 class="day-title">' + esc(dmy(g.date)) + '</h4>'; lastDate = g.date; }
    const text = payText(g), warn = g.warn && g.warn.length;
    html += '<article class="pay-card' + (warn ? ' has-warn' : '') + '">' +
      '<div class="pc-head"><div><div class="pc-name">' + esc(g.name) + '</div>' +
      '<div class="pc-sub">' + esc(g.code) + (g.reps && g.reps.length ? ' · ' + esc(g.reps.join('، ')) : '') +
      (g.rows.length > 1 ? ' · ' + g.rows.length + ' دفعات' : '') + '</div></div>' +
      '<div class="pc-amount">' + money(g.amount) + '<small> دج</small></div></div>' +
      '<div class="pc-bal"><button class="bal-edit' + (g.manual ? ' manual' : '') + '" data-edit="' + esc(g.id) + '" title="تعديل الرصيد القبلي">' +
        money(g.before) + ' ✏️</button><span class="arrow">←</span><b>' + money(g.after) + '</b>' +
        (g.manual ? '<button class="bal-reset" data-reset="' + esc(g.id) + '">↺ ' + money(g._origBefore) + '</button>' : '') + '</div>' +
      (warn ? '<ul class="pc-warn">' + g.warn.map(w => '<li>⚠️ ' + esc(w) + '</li>').join('') + '</ul>' : '') +
      '<details class="pc-preview"><summary>عرض الرسالة</summary><pre>' + esc(text) + '</pre></details>' +
      actionsHtml('p', g, text) + '</article>';
  });
  el.innerHTML = html;
  el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
    const g = d.ready.find(x => x.id === b.dataset.edit);
    const v = prompt('الرصيد قبل هذه الدفعة (' + g.name + '):\nالدفعة ' + money(g.amount) + ' تبقى كما هي، والرصيد الجديد يُحسب تلقائياً.', money(g.before));
    if (v === null) return;
    const n = parseMoney(v);
    if (n === null) return toast('⚠️ رقم غير صالح');
    OVR[g.id] = n; renderReady();
  }));
  el.querySelectorAll('[data-reset]').forEach(b => b.addEventListener('click', () => { delete OVR[b.dataset.reset]; renderReady(); }));
  bindActions(el);
}

function actionsHtml(kind, g, text) {
  const key = kind + ':' + g.id;
  return '<div class="pc-actions">' +
    (g.phones.length
      ? g.phones.map(p => '<a class="btn wa" href="' + esc(waLink(p, text)) + '" target="_blank" rel="noopener" data-send="' + esc(key) + '">💬 ' + esc(p) + '</a>').join('')
      : '<button class="btn" data-copy="' + esc(key) + '">📋 نسخ النص</button>') +
    '<button class="btn ghost" data-mark="' + esc(key) + '" title="تعليمها كمرسلة دون فتح واتساب">✓ أُرسلت</button></div>';
}
function bindActions(el) {
  el.querySelectorAll('[data-send]').forEach(a => a.addEventListener('click', () => markSent(a.dataset.send)));
  el.querySelectorAll('[data-mark]').forEach(b => b.addEventListener('click', () => markSent(b.dataset.mark)));
  el.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => {
    const [kind, id] = splitKey(b.dataset.copy);
    const g = (kind === 'p' ? DATA.pay : DATA.ship).ready.find(x => x.id === id);
    try { await navigator.clipboard.writeText(kind === 'p' ? payText(g) : shipText(g)); toast('📋 نُسخ النص'); } catch (e) { toast('تعذّر النسخ'); }
  }));
}
function splitKey(k) { const i = k.indexOf(':'); return [k.slice(0, i), k.slice(i + 1)]; }

async function markSent(key) {
  const [kind, id] = splitKey(key);
  const box = kind === 'p' ? DATA.pay : DATA.ship;
  const g = box.ready.find(x => x.id === id);
  if (!g) return;
  const text = kind === 'p' ? payText(g) : shipText(g);
  box.ready = box.ready.filter(x => x.id !== id);
  const row = kind === 'p'
    ? { id: g.id, code: g.code, name: g.name, date: g.date, amount: g.amount, kashf: g.kashf, before: g.before, after: g.after,
        phone: g.phones.join(' / '), sentAt: new Date().toISOString(), manual: !!g.manual, sender: AUTH.user }
    : { id: g.id, code: g.code, name: g.name, date: g.date, colis: g.colis, transport: g.transport,
        phone: g.phones.join(' / '), sentAt: new Date().toISOString(), sender: AUTH.user };
  box.sent.unshift(row);
  PENDING.add(key); UNDONE.delete(key);
  render(); saveLocal();
  toast('✅ ' + esc(g.name) + ' — أُرسلت <button class="toast-btn" id="undoLast">تراجع</button>', 6000);
  const u = $('undoLast'); if (u) u.addEventListener('click', () => undo(key));
  const payload = { id: id, text: text };
  if (kind === 'p' && OVR[id] !== undefined) payload.before = OVR[id];
  busy(true);
  try { await api(kind === 'p' ? 'markSent' : 'shipSent', payload); if (kind === 'p') delete OVR[id]; }
  catch (e) { toast('⚠️ لم يُحفظ الإرسال: ' + esc(e.message)); PENDING.delete(key); load(); }
  finally { PENDING.delete(key); busy(false); }
}

async function undo(key) {
  const [kind, id] = splitKey(key);
  const box = kind === 'p' ? DATA.pay : DATA.ship;
  UNDONE.add(key); PENDING.delete(key);
  box.sent = box.sent.filter(r => r.id !== id);
  render(); toast('↩️ تراجعت — تعود إلى الجاهزة خلال لحظات'); busy(true);
  try { await api(kind === 'p' ? 'undo' : 'shipUndo', { id: id }); UNDONE.delete(key); await load(); }
  catch (e) { UNDONE.delete(key); toast('⚠️ ' + esc(e.message)); load(); } finally { busy(false); }
}

function sentListHtml(kind, list, lineFn) {
  if (!list.length) return '<p class="muted box">لم تُرسل أي رسالة بعد.</p>';
  return '<div class="list">' + list.map(r =>
    '<div class="row-card"><div class="rc-main"><div class="pc-name">' + esc(r.name) + '</div>' +
    '<div class="pc-sub">' + lineFn(r) + '</div>' +
    '<div class="pc-sub">أُرسلت ' + esc(dmyTime(r.sentAt)) + (r.sender ? ' · ' + esc(r.sender) : '') + (r.phone ? ' · ' + esc(r.phone) : '') + '</div></div>' +
    '<button class="btn ghost small" data-undo="' + esc(kind + ':' + r.id) + '">↩️ تراجع</button></div>').join('') + '</div>';
}
function bindUndo(el) {
  el.querySelectorAll('[data-undo]').forEach(b => b.addEventListener('click', () => {
    if (confirm('إرجاع هذه الرسالة إلى قائمة "جاهزة"؟')) undo(b.dataset.undo);
  }));
}
function renderSent() {
  const el = $('tab-sent');
  el.innerHTML = sentListHtml('p', DATA.pay.sent, r => 'دفعة ' + esc(dmy(r.date)) + ' · ' + money(r.amount) + ' دج · الرصيد بعدها ' + money(r.after) +
    (r.manual ? ' <span class="tag">✏️ معدّل يدوياً' + (r.computedBefore != null ? ' (المحسوب ' + money(r.computedBefore) + ')' : '') + '</span>' : ''));
  bindUndo(el);
}

function renderDiffs() {
  const el = $('tab-diffs'), d = DATA.pay, list = d.diffs;
  const intro = '<p class="muted small box">بعد كل كشف جديد: نقارن آخر رصيد أرسلناه لكل زبون بما يقوله البرنامج. الفرق الموجب غالباً فاتورة جديدة، والسالب إرجاع أو دفعة لم تُسجَّل في التقارير.</p>';
  if (!d.prevCutoff) { el.innerHTML = intro + '<p class="muted box">تظهر الفروق ابتداءً من الكشف الثاني.</p>'; return; }
  if (!list.length) { el.innerHTML = intro + '<p class="muted box">✅ لا فروق: كل ما أرسلناه مطابق للبرنامج.</p>'; return; }
  el.innerHTML = intro + '<div class="list">' + list.map(r =>
    '<div class="row-card"><div class="rc-main"><div class="pc-name">' + esc(r.name) + ' <span class="pc-sub">' + esc(r.code) + '</span></div>' +
    '<div class="pc-sub">أرسلنا (بعد آخر دفعة ' + esc(dmy(r.lastSentDate)) + '): ' + money(r.expected) + ' · البرنامج: ' + money(r.actual) + '</div></div>' +
    '<div class="diff ' + (r.diff > 0 ? 'plus' : 'minus') + '">' + (r.diff > 0 ? '+' : '') + money(r.diff) + '</div></div>').join('') + '</div>';
}

// ============================================================
// 🚚 الشحنات
// ============================================================
function shipText(g, tpl) {
  return fill(tpl === undefined ? DATA.ship.template : tpl, {
    'الزبون': g.name, 'تاريخ_الشحن': dmy(g.date), 'الطرود': g.colis || '—', 'الناقل': g.transport || '—',
    'المدينة': g.ville || '', 'الولاية': g.wilaya || '', 'الكود': g.code || '', 'المؤسسة': DATA.company || ''
  });
}
function renderShip() {
  const d = DATA.ship;
  $('confirmBox').innerHTML = '';
  $('topSub').textContent = '🚚 الشحنات التي كُتب تاريخها في GLOBAL 26 (ابتداءً من ' + dmy(d.start) + ')';
  setCount('sready', d.ready.length); setCount('ssent', d.sent.length);

  const el = $('tab-sready');
  if (!d.ready.length) el.innerHTML = '<p class="muted box">✅ لا توجد شحنات تنتظر رسالة.</p>';
  else {
    let html = '', lastDate = '';
    d.ready.forEach(g => {
      if (g.date !== lastDate) { html += '<h4 class="day-title">' + esc(dmy(g.date)) + '</h4>'; lastDate = g.date; }
      const text = shipText(g), warn = g.warn && g.warn.length;
      html += '<article class="pay-card ship' + (warn ? ' has-warn' : '') + '">' +
        '<div class="pc-head"><div><div class="pc-name">' + esc(g.name) + '</div>' +
        '<div class="pc-sub">' + esc([g.code, g.ville, g.wilaya].filter(Boolean).join(' · ')) + '</div></div>' +
        '<div class="pc-amount">' + esc(g.colis || '—') + '</div></div>' +
        '<div class="pc-bal">🚛 <b>' + esc(g.transport || '—') + '</b></div>' +
        (warn ? '<ul class="pc-warn">' + g.warn.map(w => '<li>⚠️ ' + esc(w) + '</li>').join('') + '</ul>' : '') +
        '<details class="pc-preview"><summary>عرض الرسالة</summary><pre>' + esc(text) + '</pre></details>' +
        actionsHtml('s', g, text) + '</article>';
    });
    el.innerHTML = html;
    bindActions(el);
  }
  const sl = $('tab-ssent');
  sl.innerHTML = sentListHtml('s', d.sent, r => 'شحنة ' + esc(dmy(r.date)) + ' · ' + esc(r.colis || '') + ' · ' + esc(r.transport || ''));
  bindUndo(sl);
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
window.addEventListener('appinstalled', () => { document.querySelectorAll('.install-btn').forEach(x => { x.hidden = true; }); toast('✅ ثُبّت التطبيق'); });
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
