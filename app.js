/* رسائل الدفع — الواجهة */
const API = (window.RASAIL_CONFIG || {}).API_URL;
const $ = id => document.getElementById(id);
let PIN = '';
let DATA = null;
let TAB = 'ready';
let OVR = {};
const PENDING = new Set();   // دفعات أُرسلت ولم يؤكد الخادم حفظها بعد — لا تعود للظهور مع تحديث خلفي
const UNDONE = new Set();    // رسائل تراجعنا عنها ولم يؤكد الخادم بعد   // تعديلات يدوية للرصيد القبلي قبل الإرسال: id → رقم

try { PIN = localStorage.getItem('rasail_pin') || ''; } catch (e) {}

// ---------- أدوات ----------
function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function money(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const neg = v < 0;
  const [i, d] = Math.abs(v).toFixed(2).split('.');
  // نقطة بين كل 3 أرقام (300.751,00): المسافة تجعل الرقم ينقلب داخل النص العربي (000 50 بدل 50 000)
  return (neg ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + d;
}
function dmy(iso) {
  if (!iso) return '—';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[3] + '/' + m[2] + '/' + m[1] : iso;
}
function dmyTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  const p = n => ('0' + n).slice(-2);
  return p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function toast(html, ms) {
  const t = $('toast');
  t.innerHTML = html;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms || 3500);
}
function loading(on) { $('loading').hidden = !on; }
/** شريط رفيع أعلى الشاشة بدل دائرة الانتظار */
let BUSY = 0;
function busy(on) { BUSY = Math.max(0, BUSY + (on ? 1 : -1)); document.body.classList.toggle('busy', BUSY > 0); }
function saveLocal(d) { try { localStorage.setItem('rasail_data', JSON.stringify(d)); } catch (e) {} }
function readLocal() { try { return JSON.parse(localStorage.getItem('rasail_data') || 'null'); } catch (e) { return null; } }
/** يطبّق ما قمنا به ولم يصل بعد إلى الخادم على بيانات جاءت منه */
function mergePending(d) {
  if (PENDING.size) d.ready = d.ready.filter(g => !PENDING.has(g.id));
  if (UNDONE.size) d.sent = d.sent.filter(r => !UNDONE.has(r.id));
  return d;
}

// ---------- الاتصال بالخادم ----------
async function api(action, payload) {
  if (!API) throw new Error('لم يُضبط رابط الخادم بعد في config.js');
  let res;
  if (action === 'data') {
    res = await fetch(API + '?action=data&pin=' + encodeURIComponent(PIN) + '&t=' + Date.now(), { redirect: 'follow' });
  } else {
    res = await fetch(API, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // بدون preflight
      body: JSON.stringify(Object.assign({ action: action, pin: PIN }, payload || {}))
    });
  }
  const j = await res.json();
  if (!j.ok) {
    if (j.error === 'PIN_WRONG') { showPin('الرمز غير صحيح'); throw new Error('PIN'); }
    throw new Error(j.error || 'خطأ غير معروف');
  }
  return j;
}

// ---------- الرمز السري ----------
function showPin(err) {
  $('app').hidden = true;
  $('pinScreen').hidden = false;
  $('pinError').hidden = !err;
  $('pinError').textContent = err || '';
  $('pinInput').focus();
}
$('pinForm').addEventListener('submit', e => {
  e.preventDefault();
  PIN = $('pinInput').value.trim();
  try { localStorage.setItem('rasail_pin', PIN); } catch (er) {}
  load();
});

// ---------- التحميل ----------
async function load() {
  if (!PIN) return showPin();
  $('pinScreen').hidden = true;
  $('app').hidden = false;
  // 1) عرض فوري لآخر بيانات محفوظة في الهاتف
  if (!DATA) { const cached = readLocal(); if (cached) { DATA = mergePending(cached); render(); } }
  // 2) التحديث من الخادم في الخلفية (دائرة الانتظار فقط إن لم يكن هناك شيء نعرضه)
  if (!DATA) loading(true); else busy(true);
  try {
    const d = await api('data');
    saveLocal(d);
    DATA = mergePending(d);
    render();
  } catch (e) {
    if (e.message === 'PIN') return;
    if (DATA) toast('⚠️ تعذّر التحديث: ' + esc(e.message) + ' — تُعرض آخر بيانات محفوظة');
    else $('tab-ready').innerHTML = '<p class="error box">⚠️ ' + esc(e.message) + '</p>';
  } finally { loading(false); if (DATA) busy(false); }
}
$('refreshBtn').addEventListener('click', load);

// ---------- نص الرسالة ----------
function buildText(g, tpl, company) {
  const map = {
    'الزبون': g.name, 'تاريخ_الكشف': dmy(g.kashf), 'الرصيد_قبل': money(g.before),
    'المبلغ': money(g.amount), 'تاريخ_الدفعة': dmy(g.date), 'الرصيد_بعد': money(g.after),
    'المؤسسة': company || '', 'الكود': g.code
  };
  return String(tpl || '').replace(/\{([^}]+)\}/g, (m, k) => (k in map ? map[k] : m))
    .replace(/[ \t]+\n/g, '\n').replace(/[ \t]+$/g, '').trim();
}

/** محادثة واتساب بيزنس مع الرقم والنص جاهز (أندرويد)، وwa.me على باقي الأجهزة */
function waLink(num, text) {
  const intl = '213' + String(num).replace(/^0/, '');
  const fallback = 'https://wa.me/' + intl + '?text=' + encodeURIComponent(text);
  if (!/Android/i.test(navigator.userAgent)) return fallback;
  return 'intent://send?phone=' + intl + '&text=' + encodeURIComponent(text) +
    '#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=' + encodeURIComponent(fallback) + ';end';
}

// ---------- العرض ----------
function render() {
  const d = DATA;
  $('kashfInfo').textContent = d.cutoff
    ? '📄 الكشف: الدفعات مُدخلة حتى ' + dmy(d.cutoff.date) + (d.export ? ' · آخر تصدير ' + dmy(d.export.date) : '')
    : 'لم يُؤكَّد أي كشف بعد';
  $('cReady').textContent = d.ready.length;
  $('cSent').textContent = d.sent.length;
  $('cDiffs').textContent = d.diffs.length;
  $('cDiffs').classList.toggle('warn', d.diffs.length > 0);
  renderConfirm();
  renderReady();
  renderSent();
  renderDiffs();
  renderSettings();
}

function renderConfirm() {
  const d = DATA, box = $('confirmBox');
  if (!d.needsConfirm) { box.innerHTML = ''; return; }
  const sug = d.export ? d.export.date : new Date().toISOString().slice(0, 10);
  box.innerHTML = '<div class="confirm-card">' +
    '<h3>📥 وصل كشف جديد' + (d.export ? ' (تصدير ' + esc(dmy(d.export.date)) + ')' : '') + '</h3>' +
    '<p>قبل الإرسال أكّد: <b>أدخلتَ في البرنامج كل الدفعات حتى تاريخ</b></p>' +
    '<div class="confirm-row"><input type="date" id="cutDate" value="' + esc(sug) + '">' +
    '<button class="btn primary" id="cutBtn">✓ تأكيد</button></div>' +
    '<p class="muted small">الدفعات بعد هذا التاريخ تُطرح من الكشف. لن تظهر أي رسالة قبل التأكيد حتى لا يُطرح مبلغ مرتين.</p></div>';
  $('cutBtn').addEventListener('click', async () => {
    const v = $('cutDate').value;
    if (!v) return;
    $('cutBtn').disabled = true; busy(true);
    try { await api('confirmCutoff', { date: v }); toast('✓ تم تأكيد الكشف'); await load(); }
    catch (e) { toast('⚠️ ' + esc(e.message)); $('cutBtn').disabled = false; } finally { busy(false); }
  });
}

/** يطبّق التعديلات اليدوية: الدفعة كما هي، والرصيد الجديد يُحسب، والدفعات اللاحقة لنفس الزبون تتبع */
function applyOverrides() {
  const shift = {};
  DATA.ready.forEach(g => {
    if (g._origBefore === undefined) { g._origBefore = g.before; g._origAfter = g.after; }
    let before = g._origBefore + (shift[g.code] || 0);
    if (OVR[g.id] !== undefined) before = OVR[g.id];
    g.before = Math.round(before * 100) / 100;
    g.after = Math.round((before - g.amount) * 100) / 100;
    g.manual = OVR[g.id] !== undefined;
    shift[g.code] = g.after - g._origAfter;
  });
}
function parseMoney(v) {
  let s = String(v || '').trim().replace(/\s/g, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, '');
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}

function renderReady() {
  const d = DATA, el = $('tab-ready');
  applyOverrides();
  if (d.needsConfirm) { el.innerHTML = '<p class="muted box">أكّد تاريخ آخر إدخال في الأعلى لتظهر الرسائل.</p>'; return; }
  if (!d.ready.length) { el.innerHTML = '<p class="muted box">✅ لا توجد دفعات تنتظر الإرسال.</p>'; return; }
  let html = '', lastDate = '';
  d.ready.forEach(g => {
    if (g.date !== lastDate) { html += '<h4 class="day-title">' + esc(dmy(g.date)) + '</h4>'; lastDate = g.date; }
    const text = buildText(g, d.template, d.company);
    const warn = g.warn && g.warn.length;
    html += '<article class="pay-card' + (warn ? ' has-warn' : '') + '" data-id="' + esc(g.id) + '">' +
      '<div class="pc-head"><div><div class="pc-name">' + esc(g.name) + '</div>' +
      '<div class="pc-sub">' + esc(g.code) + (g.reps && g.reps.length ? ' · ' + esc(g.reps.join('، ')) : '') +
      (g.rows.length > 1 ? ' · ' + g.rows.length + ' دفعات' : '') + '</div></div>' +
      '<div class="pc-amount">' + money(g.amount) + '<small> دج</small></div></div>' +
      '<div class="pc-bal"><button class="bal-edit' + (g.manual ? ' manual' : '') + '" data-edit="' + esc(g.id) + '" title="تعديل الرصيد القبلي">' +
        money(g.before) + ' ✏️</button><span class="arrow">←</span><b>' + money(g.after) + '</b>' +
        (g.manual ? '<button class="bal-reset" data-reset="' + esc(g.id) + '" title="الرجوع للمحسوب">↺ ' + money(g._origBefore) + '</button>' : '') + '</div>' +
      (warn ? '<ul class="pc-warn">' + g.warn.map(w => '<li>⚠️ ' + esc(w) + '</li>').join('') + '</ul>' : '') +
      '<details class="pc-preview"><summary>عرض الرسالة</summary><pre>' + esc(text) + '</pre></details>' +
      '<div class="pc-actions">' +
        (g.phones.length
          ? g.phones.map(p => '<a class="btn wa" href="' + esc(waLink(p, text)) + '" target="_blank" rel="noopener" data-send="' + esc(g.id) + '">💬 ' + esc(p) + '</a>').join('')
          : '<button class="btn" data-copy="' + esc(g.id) + '">📋 نسخ النص</button>') +
        '<button class="btn ghost" data-mark="' + esc(g.id) + '" title="تعليمها كمرسلة دون فتح واتساب">✓ أُرسلت</button>' +
      '</div></article>';
  });
  el.innerHTML = html;

  el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
    const g = DATA.ready.find(x => x.id === b.dataset.edit);
    const v = prompt('الرصيد قبل هذه الدفعة (' + g.name + '):\nالدفعة ' + money(g.amount) + ' تبقى كما هي، والرصيد الجديد يُحسب تلقائياً.', money(g.before));
    if (v === null) return;
    const n = parseMoney(v);
    if (n === null) return toast('⚠️ رقم غير صالح');
    OVR[g.id] = n;
    renderReady();
  }));
  el.querySelectorAll('[data-reset]').forEach(b => b.addEventListener('click', () => { delete OVR[b.dataset.reset]; renderReady(); }));
  el.querySelectorAll('[data-send]').forEach(a => a.addEventListener('click', () => markSent(a.dataset.send)));
  el.querySelectorAll('[data-mark]').forEach(b => b.addEventListener('click', () => markSent(b.dataset.mark)));
  el.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => {
    const g = DATA.ready.find(x => x.id === b.dataset.copy);
    try { await navigator.clipboard.writeText(buildText(g, DATA.template, DATA.company)); toast('📋 نُسخ النص'); } catch (e) { toast('تعذّر النسخ'); }
  }));
}

async function markSent(id) {
  const g = DATA.ready.find(x => x.id === id);
  if (!g) return;
  const text = buildText(g, DATA.template, DATA.company);
  // تحديث فوري في الواجهة
  DATA.ready = DATA.ready.filter(x => x.id !== id);
  DATA.sent.unshift({ id: g.id, code: g.code, name: g.name, date: g.date, amount: g.amount, kashf: g.kashf,
    before: g.before, after: g.after, phone: g.phones.join(' / '), sentAt: new Date().toISOString(), manual: !!g.manual, _pending: true });
  render();
  toast('✅ ' + esc(g.name) + ' — أُرسلت <button class="toast-btn" id="undoLast">تراجع</button>', 6000);
  const u = $('undoLast'); if (u) u.addEventListener('click', () => undo(id));
  const payload = { id: id, text: text };
  if (OVR[id] !== undefined) payload.before = OVR[id];
  PENDING.add(id); UNDONE.delete(id); saveLocal(DATA); busy(true);
  try { await api('markSent', payload); delete OVR[id]; }
  catch (e) { toast('⚠️ لم يُحفظ الإرسال: ' + esc(e.message)); PENDING.delete(id); load(); }
  finally { PENDING.delete(id); busy(false); }
}

async function undo(id) {
  // فوري: تختفي من "أُرسلت"، وتعود إلى "جاهزة" بالحساب الصحيح بعد رد الخادم
  UNDONE.add(id); PENDING.delete(id);
  DATA.sent = DATA.sent.filter(r => r.id !== id);
  render(); toast('↩️ تراجعت — تعود إلى الجاهزة خلال لحظات'); busy(true);
  try { await api('undo', { id: id }); UNDONE.delete(id); await load(); }
  catch (e) { UNDONE.delete(id); toast('⚠️ ' + esc(e.message)); load(); } finally { busy(false); }
}

function renderSent() {
  const el = $('tab-sent'), list = DATA.sent;
  if (!list.length) { el.innerHTML = '<p class="muted box">لم تُرسل أي رسالة بعد.</p>'; return; }
  el.innerHTML = '<div class="list">' + list.map(r =>
    '<div class="row-card"><div class="rc-main"><div class="pc-name">' + esc(r.name) + '</div>' +
    '<div class="pc-sub">دفعة ' + esc(dmy(r.date)) + ' · ' + money(r.amount) + ' دج · الرصيد بعدها ' + money(r.after) +
    (r.manual ? ' <span class="tag">✏️ معدّل يدوياً' + (r.computedBefore != null ? ' (المحسوب ' + money(r.computedBefore) + ')' : '') + '</span>' : '') + '</div>' +
    '<div class="pc-sub">أُرسلت ' + esc(dmyTime(r.sentAt)) + (r.phone ? ' · ' + esc(r.phone) : '') + '</div></div>' +
    '<button class="btn ghost small" data-undo="' + esc(r.id) + '">↩️ تراجع</button></div>').join('') + '</div>';
  el.querySelectorAll('[data-undo]').forEach(b => b.addEventListener('click', () => {
    if (confirm('إرجاع هذه الدفعة إلى قائمة "جاهزة"؟')) undo(b.dataset.undo);
  }));
}

function renderDiffs() {
  const el = $('tab-diffs'), list = DATA.diffs;
  const intro = '<p class="muted small box">بعد كل كشف جديد: نقارن آخر رصيد أرسلناه لكل زبون بما يقوله البرنامج. الفرق الموجب غالباً فاتورة جديدة، والسالب إرجاع أو دفعة لم تُسجَّل في التقارير.</p>';
  if (!DATA.prevCutoff) { el.innerHTML = intro + '<p class="muted box">تظهر الفروق ابتداءً من الكشف الثاني.</p>'; return; }
  if (!list.length) { el.innerHTML = intro + '<p class="muted box">✅ لا فروق: كل ما أرسلناه مطابق للبرنامج.</p>'; return; }
  el.innerHTML = intro + '<div class="list">' + list.map(r =>
    '<div class="row-card"><div class="rc-main"><div class="pc-name">' + esc(r.name) + ' <span class="pc-sub">' + esc(r.code) + '</span></div>' +
    '<div class="pc-sub">أرسلنا (بعد آخر دفعة ' + esc(dmy(r.lastSentDate)) + '): ' + money(r.expected) + ' · البرنامج: ' + money(r.actual) + '</div></div>' +
    '<div class="diff ' + (r.diff > 0 ? 'plus' : 'minus') + '">' + (r.diff > 0 ? '+' : '') + money(r.diff) + '</div></div>').join('') + '</div>';
}

function renderSettings() {
  const el = $('tab-settings'), d = DATA;
  const sample = d.ready[0] || { name: 'NADIR MOUSTAPHA', code: '116', kashf: d.cutoff ? d.cutoff.date : '2026-12-12', date: '2026-12-15', before: 130000, amount: 50000, after: 80000 };
  const chips = ['الزبون', 'تاريخ_الكشف', 'الرصيد_قبل', 'المبلغ', 'تاريخ_الدفعة', 'الرصيد_بعد', 'المؤسسة', 'الكود'];
  el.innerHTML = '<div class="settings">' +
    '<label>اسم المؤسسة (مكان {المؤسسة})</label><input id="sCompany" value="' + esc(d.company) + '">' +
    '<label>نص الرسالة</label><textarea id="sTpl" rows="10">' + esc(d.template) + '</textarea>' +
    '<div class="chips">' + chips.map(c => '<button class="chip" data-chip="' + c + '">{' + c + '}</button>').join('') + '</div>' +
    '<label>معاينة</label><pre id="sPreview" class="preview"></pre>' +
    '<button class="btn primary" id="sSave">💾 حفظ</button>' +
    '<hr><button class="btn ghost" id="sLogout">🔒 تغيير الرمز / خروج</button></div>';
  const upd = () => { $('sPreview').textContent = buildText(sample, $('sTpl').value, $('sCompany').value); };
  $('sTpl').addEventListener('input', upd); $('sCompany').addEventListener('input', upd); upd();
  el.querySelectorAll('[data-chip]').forEach(b => b.addEventListener('click', () => {
    const t = $('sTpl'), ins = '{' + b.dataset.chip + '}', p = t.selectionStart || t.value.length;
    t.value = t.value.slice(0, p) + ins + t.value.slice(p); t.focus(); upd();
  }));
  $('sSave').addEventListener('click', async () => {
    DATA.template = $('sTpl').value; DATA.company = $('sCompany').value;
    renderReady(); saveLocal(DATA); toast('💾 حُفظ النص'); busy(true);
    try { await api('saveTemplate', { template: DATA.template, company: DATA.company }); }
    catch (e) { toast('⚠️ لم يُحفظ النص في الخادم: ' + esc(e.message)); } finally { busy(false); }
  });
  $('sLogout').addEventListener('click', () => { try { localStorage.removeItem('rasail_pin'); localStorage.removeItem('rasail_data'); } catch (e) {} PIN = ''; DATA = null; showPin(); });
}

// ---------- التبويبات ----------
$('tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  TAB = b.dataset.tab;
  document.querySelectorAll('#tabs [data-tab]').forEach(x => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + TAB; });
  window.scrollTo(0, 0);
});

// عند الرجوع من واتساب: تحديث صامت
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && DATA && PIN) { busy(true); api('data').then(d => { saveLocal(d); DATA = mergePending(d); render(); }).catch(() => {}).finally(() => busy(false)); }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
load();
