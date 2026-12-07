/* هيكل التطبيق: الشريط العلوي، القائمة الجانبية، التوجيه، والتحديث التلقائي. */
(function (NOC) {
  'use strict';
  const { L, api, fmt, prefs, data, session } = NOC;
  const { h, clear, button, select, icon, toast, errorBox, badge } = NOC.ui;
  const $ = (id) => document.getElementById(id);

  /* الشعار قابل للاستبدال: ضع ملف الشعار مكان assets/logo/logo.png (الحالي مساحة محجوزة). */
  const logo = 'assets/logo/logo.png';

  let theme = prefs.get('theme', 'dark') === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;

  let current = null;          /* { name, page, view, route, controller } */
  let running = null;          /* تحديث جارٍ */
  let timer = null, failures = 0, lastUpdate = null, lastError = null;
  let interval = prefs.get('interval', 60);

  function parseRoute() {
    const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
    const [name = '', arg = ''] = path.split('/');
    return { name: name || 'dashboard', arg: decodeURIComponent(arg), params: Object.fromEntries(new URLSearchParams(query)) };
  }

  /* ---------- الشريط العلوي ---------- */
  const status = h('a.conn', { href: '#/connection' });
  const updated = h('span.updated', { 'aria-live': 'off' });
  const spinner = h('span.spinner', { hidden: true });

  function drawStatus() {
    const map = { connected: ['ok', L('متصل بخادم Zabbix', 'Zabbix connected')], connecting: ['wait', L('جارٍ الاتصال…', 'Connecting…')], degraded: ['bad', L('تعذّر الوصول للخادم', 'Server unreachable')], expired: ['bad', L('انتهت صلاحية الجلسة', 'Session expired')], disconnected: ['off', L('غير متصل', 'Not connected')] };
    const [kind, text] = map[session.state];
    status.className = 'conn ' + kind;
    status.title = session.error?.message || (session.version ? 'Zabbix ' + session.version : text);
    clear(status, h('i'), h('span', text), session.version && h('small', { dir: 'ltr' }, 'v' + session.version));
  }
  function drawUpdated() {
    updated.textContent = lastUpdate ? L('آخر تحديث: ', 'Last update: ') + fmt.time(lastUpdate) : L('لم يتم التحديث بعد', 'Not updated yet');
    updated.classList.toggle('stale', !!lastError);
  }

  function drawTopbar() {
    clear($('topbar'),
      button(icon('menu'), toggleSidebar, 'ghost', { 'aria-label': L('القائمة', 'Menu') }),
      h('a.brand', { href: '#/dashboard' }, h('img.logo', { src: logo, alt: L('الشعار', 'Logo') }),
        h('div', h('strong', { lang: 'ar' }, 'منصة المراقبة المركزية للشبكات'), h('span', { lang: 'en', dir: 'ltr' }, 'Central Network Monitoring System'))),
      h('div.spacer'),
      status,
      h('div.refresh-box', spinner, updated,
        select([['0', L('تلقائي: متوقف', 'Auto: off')], ['15', L('كل 15 ث', 'Every 15 s')], ['30', L('كل 30 ث', 'Every 30 s')], ['60', L('كل دقيقة', 'Every 1 min')], ['120', L('كل دقيقتين', 'Every 2 min')], ['300', L('كل 5 دقائق', 'Every 5 min')]],
          String(interval), (v) => { interval = Number(v); prefs.set('interval', interval); failures = 0; schedule(); }, { 'aria-label': L('التحديث التلقائي', 'Auto refresh') }),
        button(icon('refresh'), () => refresh(true), 'ghost', { title: L('تحديث الآن', 'Refresh now'), 'aria-label': L('تحديث الآن', 'Refresh now') })),
      button(NOC.getLang() === 'ar' ? 'EN' : 'ع', () => { NOC.setLang(NOC.getLang() === 'ar' ? 'en' : 'ar'); drawShell(); navigate(); }, 'ghost', { title: L('English', 'العربية') }),
      button(icon(theme === 'dark' ? 'sun' : 'moon'), () => { theme = theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = theme; prefs.set('theme', theme); drawTopbar(); }, 'ghost', { title: theme === 'dark' ? L('الوضع النهاري', 'Light mode') : L('الوضع الليلي', 'Dark mode'), 'aria-label': L('تبديل الوضع', 'Toggle theme') }));
    drawStatus(); drawUpdated();
  }

  /* ---------- القائمة الجانبية ---------- */
  const narrow = window.matchMedia('(max-width: 960px)');
  function toggleSidebar() {
    if (narrow.matches) document.body.classList.toggle('menu-open');
    else { document.body.classList.toggle('collapsed'); prefs.set('collapsed', document.body.classList.contains('collapsed')); }
  }
  function drawSidebar() {
    const route = parseRoute();
    const link = (href, ic, label) => {
      const target = href.replace(/^#\//, '');
      const here = route.name + (route.arg ? '/' + route.arg : '');
      return h('a.nav-link', { href, title: label, 'aria-current': here === target ? 'page' : null }, icon(ic), h('span', label));
    };
    const group = (id, label, links) => h('details.nav-group', { open: prefs.get('nav.' + id, true) || links.some((x) => x.hasAttribute('aria-current')), ontoggle: (e) => prefs.set('nav.' + id, e.target.open) }, h('summary', label), links);
    const type = data.userType();
    const hidden = (key) => type > 0 && key === 'roles' && type < 3;
    const manage = Object.entries(NOC.resources.SECTIONS).filter(([key]) => !hidden(key)).map(([key, s]) => link('#/manage/' + key, 'folder', L(s[0], s[1])));
    clear($('sidebar'), h('nav', { 'aria-label': L('التنقل الرئيسي', 'Main navigation') },
      group('mon', L('المراقبة', 'Monitoring'), [link('#/dashboard', 'dashboard', L('لوحة التحكم', 'Dashboard')), link('#/problems', 'alert', L('مركز الأعطال', 'Problems')), link('#/events', 'events', L('الأحداث', 'Events')), link('#/performance', 'chart', L('الأداء', 'Performance')), link('#/reports', 'report', L('التقارير', 'Reports'))]),
      group('dev', L('الأجهزة', 'Devices'), [link('#/devices/all', 'all', L('جميع الأجهزة', 'All devices')), ...data.CATEGORIES.map((c) => link('#/devices/' + c.id, c.icon, L(c.ar, c.en)))]),
      group('cfg', L('إدارة Zabbix', 'Zabbix management'), manage),
      group('sys', L('النظام', 'System'), [type >= 2 && link('#/explorer', 'code', 'API Explorer'), link('#/connection', 'plug', L('إعدادات الاتصال', 'Connection'))].filter(Boolean))));
  }

  function drawShell() { drawTopbar(); drawSidebar(); }

  /* ---------- التوجيه ---------- */
  function navigate() {
    const route = parseRoute();
    const page = NOC.pages[route.name] || NOC.pages.dashboard;
    current?.controller.abort();
    current?.view?.destroy?.();
    clearTimeout(timer); running = null; spinner.hidden = true;
    lastUpdate = null; lastError = null; failures = 0;
    document.body.classList.remove('menu-open');
    document.querySelectorAll('dialog').forEach((d) => { d.close(); d.remove(); });
    clear($('banner'));
    const root = h('div.page');
    const needsConnection = !page.public && !api.version;
    const title = page.title(route);
    document.title = `${title} — ${L('منصة المراقبة المركزية للشبكات', 'Central Network Monitoring System')}`;
    clear($('page'), h('h1.page-title', title), root);
    current = { page, route, view: null, controller: new AbortController() };
    drawSidebar(); drawUpdated();
    if (needsConnection || (!page.public && !api.hasToken)) {
      clear(root, h('div.card.gate', h('h2', L('بانتظار بيانات خادم Zabbix', 'Waiting for Zabbix server details')), h('p', L('لا تُعرض أي بيانات قبل الاتصال بخادم حقيقي.', 'No data is shown until a real server is connected.')), h('a.btn.primary', { href: '#/connection' }, L('إعداد الاتصال', 'Set up connection'))));
      return;
    }
    try { current.view = page.mount(root, route.params, route); }
    catch (error) { clear(root, errorBox(error)); throw error; }
    $('main').scrollTop = 0; window.scrollTo(0, 0);
    refresh(false);
  }

  /* ---------- التحديث ---------- */
  /** تحديث الصفحة الحالية. restart يلغي التحديث الجاري (عند تغيير المرشحات)؛ دونه لا تتراكم الطلبات. */
  async function refresh(restart) {
    const target = current;
    if (!target?.view) return;
    if (running) {
      if (!restart) return;
      target.controller.abort(); target.controller = new AbortController();
    }
    clearTimeout(timer);
    const run = running = { signal: target.controller.signal };
    spinner.hidden = false;
    try {
      await target.view.refresh(run.signal);
      if (running !== run) return;
      failures = 0; lastError = null; lastUpdate = new Date();
      clear($('banner'));
    } catch (error) {
      if (running !== run || error.name === 'AbortError') return;
      failures++; lastError = error;
      if (!(error instanceof NOC.ZabbixError)) window.reportError?.(error); /* أخطاء برمجية تظهر في Console دون إخفائها */
      if (session.state === 'connected' || session.state === 'degraded')
        clear($('banner'), h('div.banner', { role: 'alert' }, h('span', { dir: 'auto' }, L('فشل التحديث: ', 'Refresh failed: ') + error.message), button(L('إعادة المحاولة', 'Retry'), () => refresh(true), 'small')));
    } finally {
      if (running === run) { running = null; spinner.hidden = true; drawUpdated(); schedule(); }
    }
  }
  /* مؤقت واحد يبدأ بعد انتهاء التحديث، مع تباعد تدريجي عند الفشل، ويتوقف حين تكون الصفحة مخفية. */
  function schedule() {
    clearTimeout(timer);
    if (!interval || !current?.view || current.page.auto === false || current.page.public || !api.hasToken || document.hidden) return;
    const delay = Math.min(interval * 2 ** Math.min(failures, 4), Math.max(interval, 600));
    timer = setTimeout(() => { if (!document.querySelector('dialog[open]')) refresh(false); else schedule(); }, delay * 1000);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else if (interval && lastUpdate && Date.now() - lastUpdate >= interval * 1000) refresh(false); else schedule(); });
  window.addEventListener('offline', () => toast(L('انقطع اتصال هذا الجهاز بالشبكة.', 'This device is offline.'), 'err'));
  window.addEventListener('online', () => refresh(false));

  let previousState = session.state;
  NOC.connection.onChange(() => {
    drawStatus();
    const state = session.state;
    if (state === previousState) return;
    const before = previousState; previousState = state;
    drawSidebar();
    if (state === 'expired') {
      toast(L('انتهت صلاحية الجلسة أو التوكن. أعد الاتصال.', 'Session or token expired. Reconnect.'), 'err');
      if (parseRoute().name === 'connection') navigate(); else location.hash = '#/connection';
    } else if (state === 'disconnected' && before !== 'connecting') { clearTimeout(timer); lastUpdate = null; drawUpdated(); }
  });

  NOC.app = { refresh: (restart = true) => refresh(restart), logoSrc: () => logo };

  document.body.classList.toggle('collapsed', !!prefs.get('collapsed', false));
  $('scrim').addEventListener('click', () => document.body.classList.remove('menu-open'));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.body.classList.remove('menu-open'); });
  window.addEventListener('hashchange', navigate);
  drawShell();
  if (!location.hash) location.replace('#/connection');
  navigate();
})(window.NOC);
