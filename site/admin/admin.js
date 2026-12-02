/* Lughati admin panel (web). Talks only to the `ai-gateway` Edge Function with `{ admin: <action> }`;
   the server checks the caller's role (read from auth.users by the Auth server) on every call, so
   hiding a control here is never the protection. Everything from the server is written with
   textContent / createElement (never innerHTML). The token lives in sessionStorage (cleared with the tab). */
(function () {
  'use strict';

  var CFG = window.LUGHATI_ADMIN || {};
  var URL_BASE = String(CFG.url || '').replace(/\/+$/, '');
  var TASKS = ['tutor', 'speaking', 'writing', 'quiz', 'pronunciation', 'planner'];
  var FEATURE_NAMES = { tutor: 'المعلّم', speaking: 'المحادثة', writing: 'الكتابة', quiz: 'الاختبار', pronunciation: 'النطق', planner: 'المخطِّط' };
  var STATUS_NAMES = { reserved: 'قيد التنفيذ', ok: 'ناجح', error: 'خطأ', rate_limited: 'تجاوز الحد', invalid: 'رد غير صالح', unavailable: 'غير متاح', cache_hit: 'من الذاكرة' };
  var TABS = [
    ['overview', 'نظرة عامة'],
    ['assistant', 'المساعد الذكي'],
    ['providers', 'المزوّدون'],
    ['models', 'النماذج والتوجيه'],
    ['users', 'المستخدمون'],
    ['usage', 'سجل الاستخدام'],
    ['prompts', 'التعليمات'],
    ['audit', 'سجل التدقيق'],
  ];
  var ACTION_NAMES = {
    'models.upsert': 'تعديل نموذج', 'models.refresh': 'فحص التوفّر', 'routing.set': 'تعديل التوجيه',
    'users.setLimit': 'تعديل الحد اليومي', 'users.setBanned': 'إيقاف/تفعيل حساب', 'prompts.set': 'تعديل التعليمات',
    'providers.upsert': 'إضافة/تعديل مزوّد', 'providers.setKey': 'تغيير مفتاح مزوّد', 'providers.delete': 'حذف مزوّد',
    'features.set': 'تعديل ميزة', 'settings.set': 'تعديل الحدود العامة',
  };
  var LEGACY_PROVIDER = 'opencode-zen';
  // Starting points only: the owner checks each URL in the provider's own docs (the test button proves it).
  var PROVIDER_PRESETS = [
    ['openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1'],
    ['groq', 'Groq', 'https://api.groq.com/openai/v1'],
    ['mistral', 'Mistral', 'https://api.mistral.ai/v1'],
    ['deepseek', 'DeepSeek', 'https://api.deepseek.com/v1'],
    ['openai', 'OpenAI', 'https://api.openai.com/v1'],
    ['together', 'Together', 'https://api.together.xyz/v1'],
    ['gemini', 'Google Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    [LEGACY_PROVIDER, 'OpenCode Zen', ''],
  ];
  var TAB_IDS = TABS.map(function (t) { return t[0]; });
  var LIMITS = [10, 40, 100];
  var KEY_STORE = 'lughati-admin-anon-key';
  var SESSION_STORE = 'lughati-admin-session';

  var root = document.getElementById('app');
  var toasts = document.getElementById('toasts');
  var state = {
    tab: tabFromHash(), session: null, page: 1,
    chartDays: 30, modelFilter: 'all', modelQuery: '', userQuery: '', userDetail: null,
    usageFilter: {}, usageRows: [], openRow: null,
  };

  // ---------- helpers ----------
  function el(tag, props) {
    var node = document.createElement(tag);
    props = props || {};
    Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.indexOf('on') === 0) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : String(v));
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined || c === false) continue;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return node;
  }
  var SVG = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs) {
    var node = document.createElementNS(SVG, tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, String(attrs[k])); });
    return node;
  }
  function ltr(text) { return el('bdi', { dir: 'ltr', text: text }); }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function append(parent, child) { if (child) parent.appendChild(child); }
  function fmtDate(iso) { return iso ? new Date(iso).toLocaleString('ar') : '—'; }
  function fmtNum(n) { return Number(n || 0).toLocaleString('ar'); }
  function fmtPct(x) { return (Math.round((x || 0) * 1000) / 10).toLocaleString('ar') + '٪'; }
  function featureName(f) { return FEATURE_NAMES[f] || f; }
  function tabFromHash() {
    var h = String(location.hash || '').replace('#', '');
    return TAB_IDS.indexOf(h) >= 0 ? h : 'overview';
  }
  function anonKey() {
    var fromConfig = String(CFG.anonKey || '');
    if (fromConfig) return fromConfig;
    try { return localStorage.getItem(KEY_STORE) || ''; } catch (e) { return ''; }
  }
  function saveSession(s) {
    state.session = s;
    try {
      if (s) sessionStorage.setItem(SESSION_STORE, JSON.stringify(s));
      else sessionStorage.removeItem(SESSION_STORE);
    } catch (e) { /* session kept in memory only */ }
  }
  function loadSession() {
    try {
      var raw = sessionStorage.getItem(SESSION_STORE);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  // ---------- network ----------
  function api(path, options) {
    options = options || {};
    var headers = { apikey: anonKey(), 'Content-Type': 'application/json' };
    if (options.token) headers.Authorization = 'Bearer ' + options.token;
    return fetch(URL_BASE + path, { method: options.method || 'POST', headers: headers, body: options.body ? JSON.stringify(options.body) : undefined }).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        if (!res.ok) {
          var err = new Error('http_' + res.status);
          err.status = res.status;
          err.code = data && (data.error || data.error_code || data.msg) ? String(data.error || data.error_code || data.msg) : '';
          throw err;
        }
        return data;
      });
    });
  }
  function signIn(email, password) {
    return api('/auth/v1/token?grant_type=password', { body: { email: email, password: password } }).then(keepTokens);
  }
  function refresh() {
    if (!state.session || !state.session.refresh_token) return Promise.reject(new Error('no_session'));
    return api('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: state.session.refresh_token } }).then(keepTokens);
  }
  function keepTokens(data) {
    saveSession({ access_token: data.access_token, refresh_token: data.refresh_token });
    return data;
  }
  function admin(body) {
    function send() {
      return api('/functions/v1/ai-gateway', { token: state.session && state.session.access_token, body: body });
    }
    return send().catch(function (err) {
      if (err.status !== 401) throw err;
      return refresh().then(send);
    });
  }
  function explain(err) {
    var code = err && err.code;
    if (code === 'cannot_enable_unverified') return 'غير مسموح: يلزم سعر معروف وتوثيق قبل تفعيل النموذج.';
    if (code === 'cannot_ban_self') return 'لا يمكنك إيقاف حسابك أنت.';
    if (code === 'cannot_ban_admin') return 'لا يمكن إيقاف حساب مشرف من اللوحة.';
    if (code === 'same_primary_fallback') return 'لا يجوز أن يكون النموذج الاحتياطي هو النموذج الأساسي نفسه.';
    if (code === 'unknown_provider') return 'هذا المزوّد غير موجود. أضفه أولاً من «المزوّدون».';
    if (code === 'model_exists') return 'يوجد نموذج بهذا المعرّف. عدّله من بطاقته في القائمة.';
    if (code === 'provider_in_use') return 'لا يمكن حذف مزوّد ما زالت نماذج تستخدمه. انقل نماذجه أو احذفها أولاً.';
    if (code === 'provider_not_configured') return 'المزوّد معطّل أو بلا مفتاح.';
    if (code === 'provider_unreachable') return 'تعذّر الوصول إلى المزوّد: تحقق من العنوان والمفتاح.';
    if (code === 'ai_not_configured') return 'لا يوجد مزوّد مفعّل بمفتاح. أضف مزوّداً من «المزوّدون».';
    if (err && (err.status === 401 || err.status === 403)) return 'هذا الحساب ليس مشرفاً أو انتهت الجلسة.';
    if (err && err.status === 400) return 'رفض الخادم هذا التغيير.';
    if (err && err.status === 503) return 'مزوّد الذكاء الاصطناعي غير مُهيّأ على الخادم.';
    if (err && err.name === 'TypeError') return 'لا يوجد اتصال بالخادم.';
    return 'فشل الطلب. حاول مرة أخرى.';
  }

  // ---------- feedback ----------
  function toast(text, kind) {
    var t = el('div', { class: 'toast ' + (kind || ''), text: text });
    toasts.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, kind === 'err' ? 7000 : 4000);
  }
  /** Runs an admin change, reports it in the live region, then re-renders the current tab. */
  function act(change, done) {
    state.health = null;
    return change().then(
      function () { toast(done || 'تم الحفظ.'); render(); },
      function (err) { toast(explain(err), 'err'); render(); },
    );
  }

  // ---------- widgets ----------
  function button(label, onClick, kind, extra) {
    var b = el('button', { type: 'button', class: 'btn ' + (kind || ''), onclick: onClick, text: label });
    Object.keys(extra || {}).forEach(function (k) { b.setAttribute(k, extra[k]); });
    return b;
  }
  function chip(label, selected, onClick) {
    return el('button', { type: 'button', class: 'chip' + (selected ? ' on' : ''), 'aria-pressed': selected ? 'true' : 'false', onclick: onClick, text: label });
  }
  // A two-state switch: the label never changes, the state is shown by aria-pressed and the visual track.
  function toggle(label, on, onClick) {
    return el('button', { type: 'button', class: 'toggle', 'aria-pressed': on ? 'true' : 'false', onclick: onClick },
      el('span', { class: 'track', 'aria-hidden': 'true' }, el('span', { class: 'thumb' })),
      el('span', { text: label }),
      el('span', { class: 'state', text: on ? 'مفعّل' : 'معطّل' }));
  }
  function card() {
    var c = el('section', { class: 'card' });
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) c.appendChild(arguments[i]);
    return c;
  }
  function note(text, kind) {
    return text ? el('p', { class: 'note ' + (kind || ''), role: kind === 'err' ? 'alert' : null, text: text }) : null;
  }
  /** Key/value rows. A value is plain (RTL) text unless it is a node, e.g. ltr(id) for ids and e-mails. */
  function kv(entries) {
    var box = el('div', { class: 'kv' });
    entries.forEach(function (e) {
      box.appendChild(el('div', { class: 'k' }, typeof e[0] === 'string' ? e[0] : e[0]));
      box.appendChild(el('div', { class: 'v' }, typeof e[1] === 'string' || typeof e[1] === 'number' ? String(e[1]) : e[1]));
    });
    return box;
  }
  function field(labelText, control) {
    var id = control.id || ('f-' + Math.random().toString(36).slice(2, 8));
    control.id = id;
    return el('div', { class: 'field' }, el('label', { for: id, text: labelText }), control);
  }
  function select(options, value) {
    var s = el('select');
    options.forEach(function (o) { s.appendChild(el('option', { value: o[0], text: o[1], selected: o[0] === value })); });
    return s;
  }
  function skeleton(host, blocks) {
    clear(host);
    host.setAttribute('aria-busy', 'true');
    var box = el('div', { class: 'host' }, el('span', { class: 'sr-only', text: 'جارٍ التحميل…' }));
    (blocks || [64, 140, 140]).forEach(function (h) { box.appendChild(el('div', { class: 'skeleton', style: 'height:' + h + 'px' })); });
    host.appendChild(box);
  }
  function ready(host) { clear(host); host.removeAttribute('aria-busy'); }
  function failed(host, err, retry) {
    ready(host);
    append(host, note(explain(err), 'err'));
    host.appendChild(button('إعادة المحاولة', retry));
  }
  function heading(title, onRefresh, stamp) {
    var right = el('div', { class: 'row' });
    if (stamp) right.appendChild(el('span', { class: 'muted', text: 'آخر تحديث: ' + stamp }));
    if (onRefresh) right.appendChild(button('تحديث', onRefresh, 'small', { 'aria-label': 'تحديث ' + title }));
    return el('div', { class: 'head' }, el('h2', { text: title }), right);
  }

  // ---------- overview ----------
  function statCard(label, value, sub) {
    return el('div', { class: 'stat' }, el('span', { class: 'muted', text: label }), el('span', { class: 'num', text: value }), sub ? el('span', { class: 'muted', text: sub }) : null);
  }
  /** Bar chart of requests per day (errors stacked on top), plain SVG, with a text summary for screen readers. */
  function chart(days) {
    var W = 600, H = 160, pad = 4;
    var max = Math.max(1, Math.max.apply(null, days.map(function (d) { return d.requests; })));
    var bw = (W - pad * 2) / days.length;
    var total = days.reduce(function (n, d) { return n + d.requests; }, 0);
    var errors = days.reduce(function (n, d) { return n + d.errors; }, 0);
    var label = 'طلبات آخر ' + fmtNum(days.length) + ' يوماً: ' + fmtNum(total) + '، منها ' + fmtNum(errors) + ' فاشلة. الأعلى في يوم واحد: ' + fmtNum(max) + '.';
    var s = svg('svg', { class: 'chart', viewBox: '0 0 ' + W + ' ' + (H + 6), role: 'img', 'aria-label': label, preserveAspectRatio: 'none' });
    var title = svg('title');
    title.textContent = label;
    s.appendChild(title);
    s.appendChild(svg('line', { class: 'axis', x1: 0, x2: W, y1: H + 1, y2: H + 1 }));
    days.forEach(function (d, i) {
      // Oldest day on the right in RTL reading order.
      var x = W - pad - (i + 1) * bw + 1;
      var h = (d.requests / max) * (H - 8);
      var he = (d.errors / max) * (H - 8);
      var g = svg('g');
      var t = svg('title');
      t.textContent = d.date + ': ' + d.requests + ' طلب، ' + d.errors + ' فاشل';
      g.appendChild(t);
      if (h > 0) g.appendChild(svg('rect', { class: 'bar', x: x, y: H - h, width: Math.max(1, bw - 2), height: h - he }));
      if (he > 0) g.appendChild(svg('rect', { class: 'err', x: x, y: H - he, width: Math.max(1, bw - 2), height: he }));
      s.appendChild(g);
    });
    return el('div', {}, s, el('div', { class: 'legend' }, el('span', {}, el('i', { style: 'background:var(--bar)' }), 'الطلبات'), el('span', {}, el('i', { style: 'background:var(--bar-err)' }), 'الفاشلة')));
  }
  function overviewTab(host) {
    skeleton(host, [48, 96, 200, 140]);
    admin({ admin: 'overview' }).then(
      function (o) {
        ready(host);
        host.appendChild(heading('نظرة عامة', function () { render(); }, fmtDate(o.generatedAt)));
        host.appendChild(el('div', { class: 'grid' },
          statCard('الحسابات', fmtNum(o.totalUsers)),
          statCard('النشطون (7 أيام)', fmtNum(o.activeUsers7d)),
          statCard('الطلبات (24 ساعة)', fmtNum(o.requests24h)),
          statCard('الطلبات (7 أيام)', fmtNum(o.requests7d)),
          statCard('نسبة الأخطاء (7 أيام)', fmtPct(o.errorRate7d)),
          statCard('الرموز (7 أيام)', fmtNum((o.inputTokens7d || 0) + (o.outputTokens7d || 0)), 'إدخال ' + fmtNum(o.inputTokens7d) + ' · إخراج ' + fmtNum(o.outputTokens7d))));
        if (o.truncated) append(host, note('حجم كبير: الأرقام تشمل آخر 20000 سجل فقط.', 'warn'));
        var days = (o.daily30d || []).slice(-state.chartDays);
        var range = el('div', { class: 'row', role: 'group', 'aria-label': 'المدة' },
          chip('7 أيام', state.chartDays === 7, function () { state.chartDays = 7; render(); }),
          chip('30 يوماً', state.chartDays === 30, function () { state.chartDays = 30; render(); }));
        host.appendChild(card(el('div', { class: 'head' }, el('h3', { text: 'الطلبات يومياً' }), range), days.length ? chart(days) : el('p', { class: 'muted', text: 'لا بيانات بعد.' })));
        var byFeature = Object.keys(o.byFeature7d || {}).map(function (k) { return [featureName(k), fmtNum(o.byFeature7d[k])]; });
        var byModel = Object.keys(o.byModel7d || {}).map(function (k) {
          var m = o.byModel7d[k];
          return [ltr(k), fmtNum(m.requests) + ' طلب · ' + fmtNum(m.inputTokens) + ' إدخال · ' + fmtNum(m.outputTokens) + ' إخراج'];
        });
        var byStatus = Object.keys(o.byStatus24h || {}).map(function (k) { return [STATUS_NAMES[k] || k, fmtNum(o.byStatus24h[k])]; });
        [['حسب الميزة (7 أيام)', byFeature], ['حسب النموذج (7 أيام)', byModel], ['النتائج (24 ساعة)', byStatus]].forEach(function (g) {
          if (g[1].length) host.appendChild(card(el('h3', { text: g[0] }), kv(g[1])));
        });
        if (!o.requests7d) host.appendChild(note('لا طلبات ذكاء اصطناعي خلال 7 أيام. إن جرّب أحد المساعدين ولم يظهر هنا، فراجع «سجل الاستخدام».'));
      },
      function (err) { failed(host, err, function () { overviewTab(host); }); },
    );
  }

  // ---------- models & routing ----------
  var TIER = { free: 'مجاني', paid: 'مدفوع', unknown: 'السعر غير معروف' };
  var HEALTH = { ok: 'سليم', degraded: 'متدهور', down: 'متوقف', unknown: 'لم يُفحص' };
  function routeProblems(routing, models) {
    var byId = {};
    models.forEach(function (m) { byId[m.id] = m; });
    var out = [];
    (routing || []).forEach(function (r) {
      var m = r.primaryModel && byId[r.primaryModel];
      if (!r.primaryModel) out.push({ task: r.task, text: 'لا نموذج أساسي' });
      else if (!m || !m.enabled) out.push({ task: r.task, text: 'النموذج الأساسي «' + r.primaryModel + '» معطّل' });
      else if (m.healthStatus === 'down' || m.healthStatus === 'degraded') out.push({ task: r.task, text: 'النموذج الأساسي «' + r.primaryModel + '» ' + HEALTH[m.healthStatus] + ' في آخر فحص' });
    });
    return out;
  }
  function modelsTab(host) {
    skeleton(host, [48, 120, 120, 120]);
    Promise.all([admin({ admin: 'models.list' }), admin({ admin: 'providers.list' })]).then(
      function (res) {
        var data = res[0];
        state.providerIds = [LEGACY_PROVIDER].concat((res[1].providers || []).map(function (p) { return p.id; })).filter(function (v, i, a) { return a.indexOf(v) === i; });
        ready(host);
        var models = (data.models || []).slice().sort(function (a, b) { return (b.enabled - a.enabled) || a.id.localeCompare(b.id); });
        var stats = data.stats || {};
        var routing = data.routing || [];
        var usable = models.filter(function (m) { return m.enabled && m.verifiedAt; });
        host.appendChild(heading('النماذج', function () { render(); }));
        var problems = routeProblems(routing, models);
        if (problems.length) {
          var list = el('ul');
          problems.forEach(function (p) { list.appendChild(el('li', { text: featureName(p.task) + ': ' + p.text })); });
          host.appendChild(el('div', { class: 'note warn', role: 'alert' }, el('strong', { text: 'تنبيه التوجيه' }), list));
        }
        host.appendChild(el('div', { class: 'row' },
          button('فحص التوفّر الآن', function () {
            act(function () { return admin({ admin: 'models.refresh' }); }, 'حُدّثت الإتاحة. الأسعار والتوثيق لم تتغيّر.');
          })));

        // filter + search (client side: the list is small)
        var search = el('input', { type: 'search', placeholder: 'ابحث باسم النموذج', value: state.modelQuery, 'aria-label': 'ابحث باسم النموذج' });
        var listHost = el('div', { class: 'cards' });
        var filters = el('div', { class: 'row', role: 'group', 'aria-label': 'تصفية النماذج' });
        [['all', 'الكل'], ['enabled', 'مفعّل'], ['disabled', 'معطّل']].forEach(function (f) {
          filters.appendChild(chip(f[1], state.modelFilter === f[0], function () { state.modelFilter = f[0]; render(); }));
        });
        host.appendChild(el('div', { class: 'row' }, filters, search));
        function drawModels() {
          clear(listHost);
          var q = state.modelQuery.toLowerCase();
          var shown = models.filter(function (m) {
            if (state.modelFilter === 'enabled' && !m.enabled) return false;
            if (state.modelFilter === 'disabled' && m.enabled) return false;
            return !q || m.id.toLowerCase().indexOf(q) >= 0;
          });
          if (!shown.length) listHost.appendChild(el('p', { class: 'muted', text: 'لا نماذج مطابقة.' }));
          shown.forEach(function (m) { listHost.appendChild(modelCard(m, stats[m.id])); });
        }
        search.addEventListener('input', function () { state.modelQuery = search.value.trim(); drawModels(); });
        drawModels();
        host.appendChild(listHost);
        host.appendChild(addModelCard());

        host.appendChild(heading('التوجيه'));
        host.appendChild(applyAllCard(usable));
        var routes = el('div', { class: 'cards' });
        TASKS.forEach(function (task) {
          var route = routing.filter(function (r) { return r.task === task; })[0] || { task: task };
          routes.appendChild(routeCard(task, route, usable, problems.filter(function (p) { return p.task === task; })[0]));
        });
        host.appendChild(routes);
      },
      function (err) { failed(host, err, function () { modelsTab(host); }); },
    );
  }
  function modelCard(m, st) {
    var ready2 = m.pricingTier !== 'unknown' && !!m.verifiedAt;
    var actions = el('div', { class: 'row' });
    if (!ready2) {
      actions.appendChild(button('تعليم كمجاني وموثَّق', function () {
        if (!window.confirm('هل تحققتَ من صفحة المزوّد الرسمية أن «' + m.id + '» موجود حرفياً ومجاني الآن؟')) return;
        act(function () { return admin({ admin: 'models.upsert', model: { id: m.id, pricingTier: 'free', verified: true } }); });
      }));
    }
    var t = button(m.enabled ? 'تعطيل' : 'تفعيل', function () {
      act(function () { return admin({ admin: 'models.upsert', model: { id: m.id, enabled: !m.enabled } }); }, m.enabled ? 'عُطّل النموذج.' : 'فُعّل النموذج.');
    }, m.enabled ? 'danger' : 'primary');
    if (!m.enabled && !ready2) t.disabled = true;
    actions.appendChild(t);
    var failRate = st && st.requests ? fmtPct(st.failures / st.requests) : '—';
    var providerSel = select((state.providerIds || [m.provider]).concat(state.providerIds && state.providerIds.indexOf(m.provider) < 0 ? [m.provider] : []).map(function (id) { return [id, id]; }), m.provider);
    providerSel.setAttribute('aria-label', 'مزوّد ' + m.id);
    providerSel.addEventListener('change', function () {
      // The gateway withdraws the verification (and switches the model off): a free model at one
      // provider is not necessarily free, or even the same model, at another.
      if (!window.confirm('نقل «' + m.id + '» إلى المزوّد «' + providerSel.value + '»؟ تأكد أن اسم النموذج نفسه موجود لديه. سيُعطَّل النموذج ويلزم توثيقه من جديد قبل تفعيله.')) { providerSel.value = m.provider; return; }
      act(function () { return admin({ admin: 'models.upsert', model: { id: m.id, provider: providerSel.value } }); }, 'نُقل النموذج. وثّقه من جديد ثم فعّله.');
    });
    actions.appendChild(providerSel);
    return card(
      el('h3', {}, ltr(m.id)),
      el('p', { class: 'muted' }, 'المزوّد: ', ltr(m.provider || LEGACY_PROVIDER), ' · اسمه لدى المزوّد: ', ltr(m.modelId || m.id)),
      el('p', { class: 'muted', text: [TIER[m.pricingTier], m.verifiedAt ? 'موثَّق' : 'غير موثَّق', HEALTH[m.healthStatus] || m.healthStatus, m.enabled ? 'مفعَّل' : 'معطَّل'].join(' · ') }),
      kv([
        ['آخر فحص', fmtDate(m.healthCheckedAt)],
        ['متوسط زمن الاستجابة (7 أيام)', st && st.avgDurationMs !== null ? fmtNum(st.avgDurationMs) + ' مللي ثانية' : '—'],
        ['نسبة الفشل (7 أيام)', st ? failRate + ' من ' + fmtNum(st.requests) : '—'],
      ].map(function (r) { return [r[0], String(r[1])]; })),
      actions,
    );
  }
  /** New models start disabled with an unknown price: enabling them still needs the verify step. */
  function addModelCard() {
    var id = el('input', { type: 'text', dir: 'ltr', autocomplete: 'off', spellcheck: 'false', placeholder: 'llama-3.3-70b' });
    var provider = select((state.providerIds || [LEGACY_PROVIDER]).map(function (x) { return [x, x]; }), (state.providerIds || [])[1] || LEGACY_PROVIDER);
    var remote = el('input', { type: 'text', dir: 'ltr', autocomplete: 'off', spellcheck: 'false', placeholder: 'الاسم كما يكتبه المزوّد', list: 'provider-models' });
    var options = el('datalist', { id: 'provider-models' });
    var fill = function () {
      clear(options);
      ((state.providerModels || {})[provider.value] || []).forEach(function (m) { options.appendChild(el('option', { value: m })); });
    };
    provider.addEventListener('change', fill);
    fill();
    var tier = select([['unknown', TIER.unknown], ['free', TIER.free], ['paid', TIER.paid]], 'unknown');
    return card(
      el('h3', { text: 'إضافة نموذج' }),
      el('p', { class: 'muted', text: 'يُضاف معطّلاً. اضغط «اختبار الاتصال» في صفحة المزوّد ليقترح أسماء نماذجه هنا، ثم وثّق النموذج وفعّله.' }),
      el('div', { class: 'row' }, field('المعرّف داخل لغتي', id), field('المزوّد', provider)),
      el('div', { class: 'row' }, field('اسمه لدى المزوّد', remote), field('التسعير', tier)),
      options,
      button('إضافة النموذج', function () {
        var mid = id.value.trim().toLowerCase();
        if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(mid)) { toast('المعرّف: حروف إنجليزية صغيرة وأرقام و . _ - فقط.', 'err'); return; }
        var r = remote.value.trim() || mid;
        // create: the gateway refuses an id that already exists instead of overwriting that model.
        act(function () { return admin({ admin: 'models.upsert', create: true, model: { id: mid, provider: provider.value, modelId: r, pricingTier: tier.value } }); }, 'أُضيف النموذج (معطّلاً).');
      }, 'primary'),
    );
  }
  function modelOptions(usable) {
    return [['', 'بلا']].concat(usable.map(function (m) { return [m.id, m.id]; }));
  }
  function applyAllCard(usable) {
    var primary = select(modelOptions(usable), '');
    var fallback = select(modelOptions(usable), '');
    return card(
      el('h3', { text: 'تطبيق على كل الميزات' }),
      el('p', { class: 'muted', text: 'يضبط النموذج الأساسي والاحتياطي للميزات الست دفعة واحدة.' }),
      el('div', { class: 'row' }, field('الأساسي', primary), field('الاحتياطي', fallback)),
      button('تطبيق على كل الميزات', function () {
        var p = primary.value || null;
        var f = fallback.value || null;
        if (p && p === f) { toast('لا يجوز أن يكون النموذج الاحتياطي هو النموذج الأساسي نفسه.', 'err'); return; }
        if (!window.confirm('ضبط الأساسي «' + (p || 'بلا') + '» والاحتياطي «' + (f || 'بلا') + '» لكل الميزات الست؟')) return;
        // Clear both slots first so no intermediate state ever has the same model twice.
        act(function () {
          return TASKS.reduce(function (chain, task) {
            return chain
              .then(function () { return admin({ admin: 'routing.set', route: { task: task, primaryModel: null, fallbackModel: null } }); })
              .then(function () { return admin({ admin: 'routing.set', route: { task: task, primaryModel: p, fallbackModel: f } }); });
          }, Promise.resolve());
        }, 'طُبّق التوجيه على كل الميزات.');
      }, 'primary'),
    );
  }
  function routeCard(task, route, usable, problem) {
    var c = card(el('h3', { text: featureName(task) }));
    append(c, problem ? note(problem.text, 'warn') : null);
    [['primaryModel', 'الأساسي'], ['fallbackModel', 'الاحتياطي']].forEach(function (f) {
      c.appendChild(el('p', { class: 'muted', text: f[1] }));
      var row = el('div', { class: 'row', role: 'group', 'aria-label': featureName(task) + ': ' + f[1] });
      row.appendChild(chip('بلا', !route[f[0]], function () {
        var r = { task: task }; r[f[0]] = null;
        act(function () { return admin({ admin: 'routing.set', route: r }); });
      }));
      var other = f[0] === 'primaryModel' ? route.fallbackModel : route.primaryModel;
      usable.forEach(function (m) {
        var b = chip(m.id, route[f[0]] === m.id, function () {
          var r = { task: task }; r[f[0]] = m.id;
          act(function () { return admin({ admin: 'routing.set', route: r }); });
        });
        if (other && other === m.id) {
          b.disabled = true;
          b.title = f[0] === 'primaryModel' ? 'مستخدم كاحتياطي لهذه الميزة' : 'مستخدم كأساسي لهذه الميزة';
        }
        row.appendChild(b);
      });
      c.appendChild(row);
    });
    c.appendChild(toggle('المجاني فقط', route.allowPaid !== true, function () {
      act(function () { return admin({ admin: 'routing.set', route: { task: task, allowPaid: !route.allowPaid } }); });
    }));
    return c;
  }


  // ---------- assistant: features and global limits ----------
  var SETTING_FIELDS = [
    ['dailyRequestLimit', 'الطلبات اليومية لكل مستخدم', 1, 10000],
    ['minuteLimit', 'الطلبات في الدقيقة لكل مستخدم', 1, 120],
    ['maxOutputTokens', 'أقصى طول للرد (رموز)', 50, 4000],
    ['requestTimeoutMs', 'مهلة طلب المزوّد (مللي ثانية)', 1000, 60000],
  ];
  function assistantTab(host) {
    skeleton(host, [48, 140, 140, 140]);
    Promise.all([admin({ admin: 'features.list' }), admin({ admin: 'settings.get' }), admin({ admin: 'models.list' })]).then(
      function (res) {
        var features = res[0].features || [];
        var settings = res[1].settings || {};
        var defaults = res[1].defaults || {};
        var routing = res[2].routing || [];
        ready(host);
        host.appendChild(heading('المساعد الذكي', function () { render(); }));
        host.appendChild(note('تحكّم هنا في الميزات التي يراها المتعلم. الميزة المتوقفة تُخبر المتعلم أنها متوقفة مؤقتاً، ولا تستهلك حصته ولا تستدعي أي نموذج.'));
        var grid = el('div', { class: 'cards' });
        TASKS.forEach(function (task) {
          var f = features.filter(function (x) { return x.feature === task; })[0] || { feature: task, enabled: true, temperature: 0.3 };
          var route = routing.filter(function (r) { return r.task === task; })[0] || {};
          grid.appendChild(featureCard(f, route));
        });
        host.appendChild(grid);
        host.appendChild(limitsCard(settings, defaults));
      },
      function (err) { failed(host, err, function () { assistantTab(host); }); },
    );
  }
  function featureCard(f, route) {
    var temp = el('input', { type: 'number', min: 0, max: 1.5, step: 0.05, value: String(f.temperature), inputmode: 'decimal' });
    var models = [route.primaryModel, route.fallbackModel].filter(Boolean);
    return card(
      el('div', { class: 'head' }, el('h3', { text: featureName(f.feature) }), el('span', { class: 'badge', text: f.enabled ? 'يعمل' : 'متوقف' })),
      toggle('متاح للمتعلمين', f.enabled, function () {
        if (f.enabled && !window.confirm('إيقاف «' + featureName(f.feature) + '» لكل المتعلمين؟ يمكنك إعادة تشغيله في أي وقت.')) return;
        act(function () { return admin({ admin: 'features.set', feature: { feature: f.feature, enabled: !f.enabled } }); }, f.enabled ? 'أُوقفت الميزة.' : 'شُغّلت الميزة.');
      }),
      el('p', { class: 'muted' }, 'النماذج: ', models.length ? ltr(models.join(' ← ')) : 'لا نموذج موجَّه بعد', ' · ', el('a', { href: '#models', text: 'تغيير' }), ' · ', el('a', { href: '#prompts', text: 'التعليمات' })),
      el('div', { class: 'row' },
        field('درجة الإبداع (0 دقيق جداً — 1.5 متنوع)', temp),
        button('حفظ', function () {
          var v = Number(temp.value);
          if (!(v >= 0 && v <= 1.5)) { toast('القيمة بين 0 و1.5.', 'err'); return; }
          act(function () { return admin({ admin: 'features.set', feature: { feature: f.feature, temperature: v } }); }, 'حُفظت درجة الإبداع.');
        }, 'small')),
    );
  }
  function limitsCard(settings, defaults) {
    var inputs = {};
    var c = card(el('h3', { text: 'الحدود العامة' }), el('p', { class: 'muted', text: 'اترك الحقل فارغاً لاستخدام القيمة الافتراضية للخادم (مكتوبة داخل الحقل).' }));
    var row = el('div', { class: 'row' });
    SETTING_FIELDS.forEach(function (sf) {
      var i = el('input', { type: 'number', min: sf[2], max: sf[3], step: 1, inputmode: 'numeric', placeholder: defaults[sf[0]] !== undefined ? 'افتراضي: ' + defaults[sf[0]] : '' });
      if (settings[sf[0]] !== null && settings[sf[0]] !== undefined) i.value = String(settings[sf[0]]);
      inputs[sf[0]] = i;
      row.appendChild(field(sf[1], i));
    });
    c.appendChild(row);
    c.appendChild(button('حفظ الحدود', function () {
      var patch = {};
      for (var k = 0; k < SETTING_FIELDS.length; k++) {
        var sf = SETTING_FIELDS[k];
        var raw = inputs[sf[0]].value.trim();
        if (raw === '') { patch[sf[0]] = null; continue; }
        var v = Number(raw);
        if (!(Number.isInteger(v) && v >= sf[2] && v <= sf[3])) { toast(sf[1] + ': بين ' + sf[2] + ' و' + sf[3] + '.', 'err'); return; }
        patch[sf[0]] = v;
      }
      act(function () { return admin({ admin: 'settings.set', settings: patch }); }, 'حُفظت الحدود.');
    }, 'primary'));
    return c;
  }

  // ---------- providers ----------
  function providersTab(host) {
    skeleton(host, [48, 160, 120]);
    admin({ admin: 'providers.list' }).then(
      function (data) {
        ready(host);
        var providers = data.providers || [];
        var legacy = data.legacy || {};
        host.appendChild(heading('المزوّدون', function () { render(); }));
        host.appendChild(note('يعمل كل نموذج على مزوّد. أي مزوّد متوافق مع واجهة OpenAI (‏chat/completions) يصلح. المفتاح يُحفظ مشفّراً في خزنة Supabase ولا يُعرض بعد حفظه أبداً؛ تظهر آخر 4 خانات فقط.'));
        host.appendChild(note('تنبيه قانوني: كل مزوّد جديد تُرسل إليه رسائل المتعلمين. حدّث سياسة الخصوصية وData Safety (docs/store) بذكر اسمه قبل ربط نماذج به.', 'warn'));
        if (legacy.models && !legacy.overridden) {
          host.appendChild(note(fmtNum(legacy.models) + ' نموذجاً مسجّلاً على «' + LEGACY_PROVIDER + '» يعمل بأسرار الخادم القديمة (' + (legacy.configured ? 'مضبوطة' : 'غير مضبوطة') + '). لإدارته من هنا أضف مزوّداً بالمعرّف نفسه «' + LEGACY_PROVIDER + '».', legacy.configured ? '' : 'warn'));
        }
        var grid = el('div', { class: 'cards' });
        if (!providers.length) grid.appendChild(card(el('p', { class: 'muted', text: 'لا مزوّدين بعد. أضف أول مزوّد من النموذج أدناه.' })));
        providers.forEach(function (p) { grid.appendChild(providerCard(p)); });
        host.appendChild(grid);
        host.appendChild(addProviderCard(providers));
      },
      function (err) { failed(host, err, function () { providersTab(host); }); },
    );
  }
  function providerCard(p) {
    var result = el('div', { 'aria-live': 'polite' });
    var keyBox = el('div');
    var c = card(
      el('div', { class: 'head' }, el('h3', {}, p.name, ' ', el('span', { class: 'muted' }, '(', ltr(p.id), ')')), el('span', { class: 'badge', text: !p.enabled ? 'معطّل' : p.hasKey ? 'جاهز' : 'بلا مفتاح' })),
      kv([
        ['العنوان', ltr(p.baseUrl)],
        ['المفتاح', p.hasKey ? ltr('•••• ' + (p.keyHint || '')) : 'لا يوجد'],
        ['النماذج المرتبطة', fmtNum(p.models || 0)],
        ['المهلة', p.timeoutMs ? fmtNum(p.timeoutMs) + ' مللي ثانية' : 'افتراضية'],
      ]),
      p.notes ? el('p', { class: 'muted', text: p.notes }) : null,
      toggle('استخدام هذا المزوّد', p.enabled, function () {
        act(function () { return admin({ admin: 'providers.upsert', provider: { id: p.id, enabled: !p.enabled } }); }, p.enabled ? 'عُطّل المزوّد.' : 'فُعّل المزوّد.');
      }),
      el('div', { class: 'row' },
        button('اختبار الاتصال', function () {
          clear(result);
          result.appendChild(el('p', { class: 'muted', text: 'جارٍ الاختبار…' }));
          admin({ admin: 'providers.test', id: p.id }).then(
            function (r) {
              clear(result);
              var list = el('details', {}, el('summary', { text: 'النماذج المتاحة لدى المزوّد (' + fmtNum(r.models.length) + ')' }), el('pre', { class: 'prompt', dir: 'ltr', text: r.models.join('\n') }));
              result.appendChild(note('نجح الاتصال: المزوّد أعاد ' + fmtNum(r.models.length) + ' نموذجاً.'));
              result.appendChild(list);
              state.providerModels = state.providerModels || {};
              state.providerModels[p.id] = r.models;
            },
            function (err) { clear(result); result.appendChild(note(explain(err), 'err')); },
          );
        }),
        button(p.hasKey ? 'تغيير المفتاح' : 'إضافة مفتاح', function () {
          clear(keyBox);
          var input = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'الصق المفتاح هنا' });
          keyBox.appendChild(el('div', { class: 'row' }, field('مفتاح ' + p.name + ' الجديد', input), button('حفظ المفتاح', function () {
            var key = input.value.trim();
            if (key.length < 8 || /\s/.test(key)) { toast('المفتاح قصير أو فيه مسافات.', 'err'); return; }
            input.value = '';
            act(function () { return admin({ admin: 'providers.setKey', id: p.id, key: key }); }, 'حُفظ المفتاح (لن يُعرض مرة أخرى).');
          }, 'primary')));
          input.focus();
        }),
        button('تعديل', function () { state.editProvider = p.id; render(); }),
        (function () {
          var d = button('حذف', function () {
            if (!window.confirm('حذف المزوّد «' + p.name + '» ومفتاحه نهائياً؟')) return;
            act(function () { return admin({ admin: 'providers.delete', id: p.id }); }, 'حُذف المزوّد.');
          }, 'danger');
          // The legacy row can always go: its models fall back to the function secrets.
          if (p.models > 0 && p.id !== LEGACY_PROVIDER) { d.disabled = true; d.title = 'تستخدمه نماذج: انقلها أو احذفها أولاً'; }
          return d;
        })()),
      keyBox,
      result,
    );
    if (state.editProvider === p.id) c.appendChild(providerForm(p));
    return c;
  }
  /** The add form (no provider) or the edit form (existing provider: id fixed, key changed separately). */
  function providerForm(p) {
    var editing = !!p;
    var id = el('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', dir: 'ltr', placeholder: 'groq', value: editing ? p.id : '' });
    if (editing) id.disabled = true;
    var name = el('input', { type: 'text', value: editing ? p.name : '' });
    var baseUrl = el('input', { type: 'url', dir: 'ltr', placeholder: 'https://…/v1', value: editing ? p.baseUrl : '' });
    var modelsUrl = el('input', { type: 'url', dir: 'ltr', placeholder: 'اختياري', value: editing && p.modelsUrl ? p.modelsUrl : '' });
    var timeout = el('input', { type: 'number', min: 1000, max: 60000, step: 500, placeholder: 'افتراضية', value: editing && p.timeoutMs ? String(p.timeoutMs) : '' });
    var notes = el('input', { type: 'text', value: editing && p.notes ? p.notes : '' });
    var key = editing ? null : el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'يمكن إضافته لاحقاً' });
    var box = el('div', { class: 'host' });
    if (!editing) {
      var preset = select([['', 'قالب جاهز (اختياري)']].concat(PROVIDER_PRESETS.map(function (x) { return [x[0], x[1]]; })), '');
      preset.addEventListener('change', function () {
        var x = PROVIDER_PRESETS.filter(function (y) { return y[0] === preset.value; })[0];
        if (!x) return;
        id.value = x[0]; name.value = x[1]; baseUrl.value = x[2];
      });
      box.appendChild(field('قالب', preset));
      box.appendChild(el('p', { class: 'muted', text: 'القوالب نقطة بداية: تحقّق من العنوان في وثائق المزوّد، ثم استخدم «اختبار الاتصال».' }));
    }
    box.appendChild(el('div', { class: 'row' }, field('المعرّف (حروف إنجليزية صغيرة وأرقام و-)', id), field('الاسم', name)));
    box.appendChild(el('div', { class: 'row' }, field('عنوان الواجهة (https)', baseUrl), field('عنوان قائمة النماذج', modelsUrl)));
    box.appendChild(el('div', { class: 'row' }, field('المهلة (مللي ثانية)', timeout), field('ملاحظات', notes)));
    if (key) box.appendChild(field('مفتاح الواجهة (API key)', key));
    var actions = el('div', { class: 'row' }, button(editing ? 'حفظ التعديل' : 'إضافة المزوّد', function () {
      var pid = id.value.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(pid)) { toast('المعرّف: حروف إنجليزية صغيرة وأرقام وشرطة، من 2 إلى 40.', 'err'); return; }
      if (!name.value.trim()) { toast('اكتب اسم المزوّد.', 'err'); return; }
      if (!/^https:\/\//.test(baseUrl.value.trim())) { toast('العنوان يجب أن يبدأ بـ https://', 'err'); return; }
      var t = timeout.value.trim();
      var provider = { id: pid, name: name.value.trim(), baseUrl: baseUrl.value.trim(), modelsUrl: modelsUrl.value.trim() || null, timeoutMs: t ? Number(t) : null, notes: notes.value.trim() || null };
      var k = key ? key.value.trim() : '';
      if (k && (k.length < 8 || /\s/.test(k))) { toast('المفتاح قصير أو فيه مسافات.', 'err'); return; }
      // A key belongs to its address: the server deletes it when an address changes.
      var trim = function (u) { return (u || '').replace(/\/+$/, ''); };
      var moved = editing && p.hasKey && (trim(provider.baseUrl) !== trim(p.baseUrl) || (provider.modelsUrl || null) !== (p.modelsUrl || null));
      if (moved && !window.confirm('تغيير العنوان يحذف المفتاح المحفوظ لهذا المزوّد، فلن يُرسَل إلى العنوان الجديد. ستحتاج إلى إدخال المفتاح من جديد. متابعة؟')) return;
      if (key) key.value = '';
      act(function () {
        return admin({ admin: 'providers.upsert', provider: provider }).then(function () {
          state.editProvider = null;
          return k ? admin({ admin: 'providers.setKey', id: pid, key: k }) : null;
        });
      }, editing ? 'حُفظ المزوّد.' : 'أُضيف المزوّد.');
    }, 'primary'));
    if (editing) actions.appendChild(button('إلغاء', function () { state.editProvider = null; render(); }));
    box.appendChild(actions);
    return box;
  }
  function addProviderCard() {
    return card(el('h3', { text: 'إضافة مزوّد' }), providerForm(null));
  }

  // ---------- users ----------
  function usersTab(host) {
    if (state.userDetail) return userDetail(host, state.userDetail);
    skeleton(host, [48, 120, 120]);
    admin({ admin: 'users.list', page: state.page, query: state.userQuery || undefined }).then(
      function (data) {
        ready(host);
        host.appendChild(heading('المستخدمون', function () { render(); }));
        var q = el('input', { type: 'search', placeholder: 'ابحث بالبريد الإلكتروني', value: state.userQuery, 'aria-label': 'ابحث بالبريد الإلكتروني' });
        var form = el('form', { class: 'row', role: 'search', onsubmit: function (e) { e.preventDefault(); state.userQuery = q.value.trim(); state.page = 1; render(); } },
          q, el('button', { type: 'submit', class: 'btn', text: 'بحث' }),
          state.userQuery ? button('مسح البحث', function () { state.userQuery = ''; state.page = 1; render(); }) : null);
        host.appendChild(form);
        var users = data.users || [];
        if (!users.length) host.appendChild(el('p', { class: 'muted', text: state.userQuery ? 'لا حسابات مطابقة.' : 'لا حسابات.' }));
        users.forEach(function (u) { host.appendChild(userCard(u)); });
        var perPage = data.perPage || 50;
        var single = state.page <= 1 && users.length < perPage;
        if (!single && !state.userQuery) {
          var prev = button('الصفحة السابقة', function () { state.page = Math.max(1, state.page - 1); render(); });
          var next = button('الصفحة التالية', function () { state.page += 1; render(); });
          prev.disabled = state.page <= 1;
          next.disabled = users.length < perPage;
          host.appendChild(el('nav', { class: 'row', 'aria-label': 'الصفحات' }, prev, el('span', { class: 'muted', text: 'الصفحة ' + fmtNum(state.page) }), next));
        }
      },
      function (err) { failed(host, err, function () { usersTab(host); }); },
    );
  }
  function userCard(u) {
    var limits = el('div', { class: 'row', role: 'group', 'aria-label': 'الحد اليومي' });
    limits.appendChild(chip('الافتراضي', u.dailyLimit === null, function () {
      act(function () { return admin({ admin: 'users.setLimit', userId: u.id, dailyRequests: null }); });
    }));
    LIMITS.forEach(function (n) {
      limits.appendChild(chip(fmtNum(n), u.dailyLimit === n, function () {
        act(function () { return admin({ admin: 'users.setLimit', userId: u.id, dailyRequests: n }); });
      }));
    });
    var custom = el('input', { type: 'number', min: 0, max: 10000, step: 1, inputmode: 'numeric', placeholder: 'حد مخصّص', 'aria-label': 'حد يومي مخصّص لـ ' + (u.email || u.id), value: u.dailyLimit !== null && LIMITS.indexOf(u.dailyLimit) < 0 ? u.dailyLimit : '' });
    var customForm = el('form', { class: 'row', onsubmit: function (e) {
      e.preventDefault();
      var n = Number(custom.value);
      if (!custom.value || !Number.isInteger(n) || n < 0 || n > 10000) { toast('أدخل عدداً صحيحاً بين 0 و10000.', 'err'); return; }
      act(function () { return admin({ admin: 'users.setLimit', userId: u.id, dailyRequests: n }); });
    } }, custom, el('button', { type: 'submit', class: 'btn', text: 'حفظ الحد' }));
    var c = card(
      el('h3', {}, ltr(u.email || u.id)),
      el('p', { class: 'muted', text: 'آخر دخول: ' + (u.lastSignInAt ? fmtDate(u.lastSignInAt) : 'لم يدخل') + ' · الطلبات (24 ساعة): ' + fmtNum(u.requests24h) + ' · الحد اليومي: ' + (u.dailyLimit === null ? 'الافتراضي' : fmtNum(u.dailyLimit)) }),
      u.isAdmin || u.banned ? el('p', { class: 'badge', text: [u.isAdmin ? 'مشرف' : '', u.banned ? 'موقوف' : ''].filter(Boolean).join(' · ') }) : null,
      el('p', { class: 'muted', text: 'الحد اليومي' }),
      limits,
      customForm,
    );
    var row = el('div', { class: 'row' }, button('تفاصيل الاستهلاك', function () { state.userDetail = { id: u.id, email: u.email }; render(); }));
    if (!u.isAdmin) {
      row.appendChild(button(u.banned ? 'تفعيل الحساب' : 'إيقاف الحساب', function () {
        var msg = u.banned ? 'إعادة تفعيل هذا الحساب؟ سيستطيع صاحبه تسجيل الدخول مجدداً.' : 'إيقاف هذا الحساب؟ لن يستطيع صاحبه تسجيل الدخول حتى تعيد تفعيله. بياناته تبقى محفوظة.';
        if (!window.confirm(msg)) return;
        act(function () { return admin({ admin: 'users.setBanned', userId: u.id, banned: !u.banned }); }, u.banned ? 'فُعّل الحساب.' : 'أُوقف الحساب.');
      }, u.banned ? '' : 'danger'));
    }
    c.appendChild(row);
    return c;
  }
  function userDetail(host, who) {
    skeleton(host, [48, 96, 200]);
    admin({ admin: 'usage.recent', limit: 200, filter: { userId: who.id } }).then(
      function (data) {
        ready(host);
        host.appendChild(el('div', { class: 'head' }, el('h2', {}, 'استهلاك ', ltr(who.email || who.id)), button('رجوع إلى المستخدمين', function () { state.userDetail = null; render(); }, 'small')));
        var rows = data.rows || [];
        var byFeature = {};
        var tokens = 0;
        var failures = 0;
        rows.forEach(function (r) {
          byFeature[r.feature] = (byFeature[r.feature] || 0) + 1;
          tokens += (r.inputTokens || 0) + (r.outputTokens || 0);
          if (r.status !== 'ok' && r.status !== 'cache_hit') failures += 1;
        });
        host.appendChild(el('div', { class: 'grid' },
          statCard('الطلبات (آخر 200)', fmtNum(rows.length)),
          statCard('الفاشلة', fmtNum(failures)),
          statCard('الرموز', fmtNum(tokens))));
        var feats = Object.keys(byFeature).map(function (k) { return [featureName(k), fmtNum(byFeature[k])]; });
        if (feats.length) host.appendChild(card(el('h3', { text: 'حسب الميزة' }), kv(feats.map(function (r) { return [r[0], String(r[1])]; }))));
        host.appendChild(usageTable(rows, false));
      },
      function (err) { failed(host, err, function () { userDetail(host, who); }); },
    );
  }

  // ---------- usage ----------
  function usageTab(host) {
    skeleton(host, [48, 96, 240]);
    var f = state.usageFilter;
    var body = { admin: 'usage.recent', limit: 300, filter: {} };
    ['feature', 'modelId', 'status'].forEach(function (k) { if (f[k]) body.filter[k] = f[k]; });
    if (f.from) body.filter.from = new Date(f.from + 'T00:00:00').toISOString();
    if (f.to) body.filter.to = new Date(f.to + 'T23:59:59').toISOString();
    Promise.all([admin(body), state.modelIds ? Promise.resolve(null) : admin({ admin: 'models.list' }).catch(function () { return null; })]).then(
      function (res) {
        if (res[1]) state.modelIds = (res[1].models || []).map(function (m) { return m.id; });
        ready(host);
        var rows = (res[0] && res[0].rows) || [];
        state.usageRows = rows;
        host.appendChild(heading('سجل الاستخدام', function () { render(); }));
        host.appendChild(usageFilters());
        var tools = el('div', { class: 'row' }, el('span', { class: 'muted', text: fmtNum(rows.length) + ' سجل' }));
        if (rows.length) tools.appendChild(button('تصدير CSV', function () { exportCsv(rows); }, 'small'));
        host.appendChild(tools);
        host.appendChild(usageTable(rows, true));
      },
      function (err) { failed(host, err, function () { usageTab(host); }); },
    );
  }
  function usageFilters() {
    var f = state.usageFilter;
    var feature = select([['', 'كل الميزات']].concat(TASKS.map(function (t) { return [t, featureName(t)]; })), f.feature || '');
    var model = select([['', 'كل النماذج']].concat((state.modelIds || []).map(function (m) { return [m, m]; })), f.modelId || '');
    var status = select([['', 'كل الحالات']].concat(Object.keys(STATUS_NAMES).map(function (s) { return [s, STATUS_NAMES[s]]; })), f.status || '');
    var from = el('input', { type: 'date', value: f.from || '' });
    var to = el('input', { type: 'date', value: f.to || '' });
    return el('form', { class: 'card', onsubmit: function (e) {
      e.preventDefault();
      state.usageFilter = { feature: feature.value, modelId: model.value, status: status.value, from: from.value, to: to.value };
      state.openRow = null;
      render();
    } },
    el('div', { class: 'row' }, field('الميزة', feature), field('النموذج', model), field('الحالة', status), field('من', from), field('إلى', to)),
    el('div', { class: 'row' }, el('button', { type: 'submit', class: 'btn primary', text: 'تطبيق' }), button('مسح الفلاتر', function () { state.usageFilter = {}; render(); })));
  }
  function usageTable(rows, withUser) {
    if (!rows.length) return el('p', { class: 'muted', text: 'لا طلبات مطابقة.' });
    var cols = ['الوقت', 'الميزة', 'الحالة', 'النموذج', 'الرموز', 'الزمن'];
    if (withUser) cols.splice(1, 0, 'المستخدم');
    var head = el('tr');
    cols.forEach(function (c) { head.appendChild(el('th', { scope: 'col', text: c })); });
    var body = el('tbody');
    rows.forEach(function (r) {
      var open = state.openRow === r.id;
      var tr = el('tr', { class: 'click', tabindex: 0, 'aria-expanded': open ? 'true' : 'false', title: 'اضغط لعرض التفاصيل' });
      var cells = [el('td', { text: fmtDate(r.createdAt) })];
      if (withUser) cells.push(el('td', {}, ltr(r.userEmail || r.userId)));
      cells.push(
        el('td', { text: featureName(r.feature) }),
        el('td', { text: (STATUS_NAMES[r.status] || r.status) + (r.errorCode ? ' (' + r.errorCode + ')' : '') }),
        el('td', {}, ltr(r.modelId || '—')),
        el('td', { text: fmtNum(r.inputTokens) + ' / ' + fmtNum(r.outputTokens) }),
        el('td', { text: r.durationMs !== null && r.durationMs !== undefined ? fmtNum(r.durationMs) + ' م.ث' : '—' }));
      cells.forEach(function (c) { tr.appendChild(c); });
      function flip() { state.openRow = open ? null : r.id; var host = tr.closest('.host'); if (host) redrawTable(host, rows, withUser); }
      tr.addEventListener('click', flip);
      tr.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
      body.appendChild(tr);
      if (open) {
        var detail = el('td', { colspan: cols.length },
          kv([
            ['رمز الخطأ', r.errorCode ? ltr(r.errorCode) : '—'],
            ['سبب الفشل', r.errorDetail ? ltr(r.errorDetail) : '—'],
            ['المستخدم', ltr(r.userEmail || r.userId)],
            ['التسعير', r.pricingTier || '—'],
          ]));
        body.appendChild(el('tr', { class: 'detail' }, detail));
      }
    });
    return el('div', { class: 'scroll usage-table' }, el('table', {}, el('thead', {}, head), body));
  }
  function redrawTable(host, rows, withUser) {
    var old = host.querySelector('.usage-table');
    if (!old) return;
    var next = usageTable(rows, withUser);
    old.parentNode.replaceChild(next, old);
    var focus = next.querySelector('tr[aria-expanded="true"]');
    if (focus) focus.focus();
  }
  function exportCsv(rows) {
    var head = ['created_at', 'user_email', 'user_id', 'feature', 'model_id', 'status', 'error_code', 'error_detail', 'input_tokens', 'output_tokens', 'duration_ms'];
    var esc = function (v) {
      var s = v === null || v === undefined ? '' : String(v);
      // Neutralise spreadsheet formulas and quote every field.
      if (/^[=+\-@]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    var lines = [head.join(',')].concat(rows.map(function (r) {
      return [r.createdAt, r.userEmail, r.userId, r.feature, r.modelId, r.status, r.errorCode, r.errorDetail, r.inputTokens, r.outputTokens, r.durationMs].map(esc).join(',');
    }));
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = el('a', { href: URL.createObjectURL(blob), download: 'lughati-usage-' + new Date().toISOString().slice(0, 10) + '.csv' });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
    toast('صُدّر ' + fmtNum(rows.length) + ' سجل.');
  }

  // ---------- prompts ----------
  var PROMPT_MAX = 2000;
  function promptsTab(host) {
    skeleton(host, [48, 160, 160]);
    admin({ admin: 'prompts.list' }).then(
      function (data) {
        ready(host);
        host.appendChild(heading('التعليمات', function () { render(); }));
        host.appendChild(note('تُلحق تعليماتك بعد تعليمات النظام الأصلية لكل ميزة. القواعد الأصلية وصيغة الرد تبقى لها الأولوية دائماً، فلا يمكن لتعليمة إضافية أن تكسر الميزة.'));
        var extras = {};
        (data.extras || []).forEach(function (e) { extras[e.feature] = e; });
        TASKS.forEach(function (task) { host.appendChild(promptCard(task, extras[task], (data.defaults || {})[task])); });
      },
      function (err) { failed(host, err, function () { promptsTab(host); }); },
    );
  }
  function promptCard(task, extra, def) {
    var area = el('textarea', { rows: 4, maxlength: PROMPT_MAX, 'aria-describedby': 'count-' + task, placeholder: 'مثال: اجعل الشرح أقصر، واستخدم أمثلة من الحياة اليومية في الخليج.' });
    area.value = extra ? extra.text : '';
    var counter = el('span', { class: 'muted', id: 'count-' + task });
    var update = function () { counter.textContent = fmtNum(area.value.length) + ' / ' + fmtNum(PROMPT_MAX); };
    area.addEventListener('input', update);
    update();
    var actions = el('div', { class: 'row' },
      button('حفظ', function () {
        var text = area.value.trim();
        if (!text) { toast('اكتب تعليمات أو استخدم «استعادة الافتراضي».', 'err'); return; }
        act(function () { return admin({ admin: 'prompts.set', feature: task, text: text }); }, 'حُفظت تعليمات ' + featureName(task) + '.');
      }, 'primary'));
    if (extra) {
      actions.appendChild(button('استعادة الافتراضي', function () {
        if (!window.confirm('حذف التعليمات الإضافية لـ«' + featureName(task) + '» والعودة إلى التعليمات الأصلية فقط؟')) return;
        act(function () { return admin({ admin: 'prompts.set', feature: task, text: null }); }, 'استُعيدت التعليمات الافتراضية.');
      }));
    }
    var defaults = def ? el('details', {}, el('summary', { text: 'عرض التعليمات الأصلية (للاطلاع)' }), el('pre', { class: 'prompt', dir: 'ltr', text: def })) : null;
    return card(
      el('div', { class: 'head' }, el('h3', { text: featureName(task) }), el('span', { class: 'badge', text: extra ? 'معدّلة · ' + fmtDate(extra.updatedAt) : 'افتراضية' })),
      field('تعليمات إضافية', area),
      counter,
      actions,
      defaults,
    );
  }

  // ---------- audit ----------
  function compact(v) {
    if (v === null || v === undefined) return '—';
    var s = JSON.stringify(v);
    return s.length > 160 ? s.slice(0, 157) + '…' : s;
  }
  function auditTab(host) {
    skeleton(host, [48, 240]);
    admin({ admin: 'audit.list', limit: 200 }).then(
      function (data) {
        ready(host);
        host.appendChild(heading('سجل التدقيق', function () { render(); }));
        var rows = data.rows || [];
        if (!rows.length) { host.appendChild(el('p', { class: 'muted', text: 'لا تغييرات إدارية مسجّلة بعد.' })); return; }
        var head = el('tr');
        ['الوقت', 'المشرف', 'الإجراء', 'الهدف', 'قبل', 'بعد'].forEach(function (c) { head.appendChild(el('th', { scope: 'col', text: c })); });
        var body = el('tbody');
        rows.forEach(function (r) {
          var target = r.target ? (FEATURE_NAMES[r.target] || r.target) : '—';
          body.appendChild(el('tr', {},
            el('td', { text: fmtDate(r.createdAt) }),
            el('td', {}, ltr(r.adminEmail || r.adminId || '—')),
            el('td', { text: ACTION_NAMES[r.action] || r.action }),
            el('td', {}, FEATURE_NAMES[r.target] ? target : ltr(target)),
            el('td', {}, ltr(compact(r.before))),
            el('td', {}, ltr(compact(r.after)))));
        });
        host.appendChild(el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, head), body)));
      },
      function (err) { failed(host, err, function () { auditTab(host); }); },
    );
  }

  // ---------- screens ----------
  function loginScreen() {
    clear(root);
    var email = el('input', { type: 'email', autocomplete: 'username', required: true, id: 'email' });
    var password = el('input', { type: 'password', autocomplete: 'current-password', required: true, id: 'password' });
    var keyInput = anonKey() ? null : el('input', { type: 'text', id: 'key', autocomplete: 'off', placeholder: 'sb_publishable_… أو eyJ…' });
    var errorBox = el('div', { role: 'alert' });
    var form = el(
      'form',
      {
        class: 'card login',
        onsubmit: function (e) {
          e.preventDefault();
          if (keyInput) {
            try { localStorage.setItem(KEY_STORE, keyInput.value.trim()); } catch (err) { /* not persisted */ }
            CFG.anonKey = keyInput.value.trim();
          }
          clear(errorBox);
          signIn(email.value.trim(), password.value).then(
            function () { password.value = ''; checkAdmin(); },
            function (err) { errorBox.appendChild(note(err.status === 400 ? 'البريد أو كلمة المرور غير صحيحة.' : explain(err), 'err')); },
          );
        },
      },
      el('h1', { text: 'لوحة تحكم لغتي' }),
      el('label', { for: 'email', text: 'البريد الإلكتروني' }),
      email,
      el('label', { for: 'password', text: 'كلمة المرور' }),
      password,
      el('p', { class: 'muted', text: 'ادخل بحساب التطبيق نفسه؛ يجب أن يكون الحساب مشرفاً.' }),
      keyInput ? el('label', { for: 'key', text: 'المفتاح العام (anon / publishable) للمشروع. هو مفتاح عام وليس سراً.' }) : null,
      keyInput,
      errorBox,
      el('button', { type: 'submit', class: 'btn primary', text: 'دخول' }),
    );
    root.appendChild(form);
  }

  function checkAdmin() {
    admin({ admin: 'whoami' }).then(
      function () { render(); },
      function (err) {
        saveSession(null);
        loginScreen();
        if (err.status === 401 || err.status === 403) append(root.querySelector('form'), note('هذا الحساب ليس مشرفاً.', 'err'));
      },
    );
  }

  function selectTab(id, focus) {
    state.tab = id;
    state.userDetail = null;
    state.openRow = null;
    state.editProvider = null;
    if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
    render();
    if (focus) { var t = document.getElementById('tab-' + id); if (t) t.focus(); }
  }
  function tablist() {
    var nav = el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'الأقسام' });
    TABS.forEach(function (t, i) {
      var selected = state.tab === t[0];
      var b = el('button', { type: 'button', role: 'tab', id: 'tab-' + t[0], class: 'chip tab', 'aria-selected': selected ? 'true' : 'false', 'aria-controls': 'panel', tabindex: selected ? 0 : -1, text: t[1], onclick: function () { selectTab(t[0]); } });
      b.addEventListener('keydown', function (e) {
        // RTL: the next tab is to the left.
        var step = e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowRight' ? -1 : 0;
        if (e.key === 'Home') { e.preventDefault(); selectTab(TABS[0][0], true); return; }
        if (e.key === 'End') { e.preventDefault(); selectTab(TABS[TABS.length - 1][0], true); return; }
        if (!step) return;
        e.preventDefault();
        selectTab(TABS[(i + step + TABS.length) % TABS.length][0], true);
      });
      nav.appendChild(b);
    });
    return nav;
  }

  /** Banner above every tab when a feature's primary model is off or failed its last check. */
  function healthBanner(slot) {
    if (state.tab === 'models') return;
    var fresh = state.health && Date.now() - state.health.at < 60000;
    var draw = function (problems) {
      clear(slot);
      if (!problems.length) return;
      var list = el('ul');
      problems.forEach(function (p) { list.appendChild(el('li', { text: featureName(p.task) + ': ' + p.text })); });
      slot.appendChild(el('div', { class: 'note warn', role: 'alert' }, el('strong', { text: 'تنبيه: نموذج أساسي لا يعمل' }), list,
        el('a', { href: '#models', text: 'افتح النماذج والتوجيه' })));
    };
    if (fresh) return draw(state.health.problems);
    admin({ admin: 'models.list' }).then(function (d) {
      var problems = routeProblems(d.routing || [], d.models || []).filter(function (p) { return p.text.indexOf('لا نموذج') !== 0; });
      state.health = { at: Date.now(), problems: problems };
      draw(problems);
    }, function () { /* the tab itself reports connection problems */ });
  }

  function render() {
    if (!state.session) return loginScreen();
    clear(root);
    var host = el('main', { class: 'host', id: 'panel', role: 'tabpanel', 'aria-labelledby': 'tab-' + state.tab, tabindex: -1 });
    var banner = el('div');
    root.appendChild(el('header', { class: 'top' }, el('h1', { text: 'لوحة تحكم لغتي' }), button('خروج', function () { saveSession(null); render(); }, 'small')));
    root.appendChild(tablist());
    root.appendChild(banner);
    root.appendChild(host);
    healthBanner(banner);
    ({ overview: overviewTab, assistant: assistantTab, providers: providersTab, models: modelsTab, users: usersTab, usage: usageTab, prompts: promptsTab, audit: auditTab })[state.tab](host);
  }

  window.addEventListener('hashchange', function () {
    var next = tabFromHash();
    if (next !== state.tab && state.session) selectTab(next);
  });

  state.session = loadSession();
  if (!URL_BASE) {
    root.appendChild(note('لم يُضبط عنوان المشروع في config.js.', 'err'));
  } else if (state.session) {
    checkAdmin();
  } else {
    render();
  }
})();
