/* إدارة جلسة الاتصال وصفحة إعدادات الاتصال. */
(function (NOC) {
  'use strict';
  const { L, api, prefs, fmt } = NOC;
  const { h, clear, button, field, select, card, badge, errorBox, toast, loading } = NOC.ui;

  const VERSIONS = ['auto', '6.0', '6.4', '7.0', '7.2', '7.4'];
  const session = { state: 'disconnected', user: null, availability: null, version: null, report: null, error: null };
  NOC.session = session;

  const listeners = new Set();
  const emit = () => listeners.forEach((fn) => fn(session));
  function setState(state, error = null) { session.state = state; session.error = error; emit(); }

  function disconnect({ error = null } = {}) {
    api.reset();
    Object.assign(session, { user: null, availability: null, version: null, report: null });
    NOC.data.invalidate();
    setState(error ? 'expired' : 'disconnected', error);
  }

  /** اختبار فعلي كامل: الإصدار → التوكن → طلب موثّق → فحص الدوال. يرمي الخطأ مع الخطوة التي فشلت. */
  async function connect({ url, token, version, authPreference, timeout }, onStep) {
    const steps = [];
    const step = async (label, fn) => {
      const entry = { label, ok: null, detail: '' };
      steps.push(entry); onStep(steps);
      const started = performance.now();
      try {
        const value = await fn(entry);
        entry.ok ??= true; entry.ms = Math.round(performance.now() - started); onStep(steps);
        return value;
      } catch (error) {
        entry.ok = false; entry.detail = error.message; onStep(steps);
        throw error;
      }
    };
    api.reset(); setState('connecting');
    try {
      api.configure({ url, timeout });
      const serverVersion = await step(L('الوصول إلى الخادم وقراءة الإصدار (apiinfo.version)', 'Reach server and read version (apiinfo.version)'), async (e) => {
        const v = await api.getVersion(); e.detail = 'Zabbix ' + v; return v;
      });
      api.setVersion(serverVersion, authPreference);
      if (version !== 'auto' && !serverVersion.startsWith(version + '.'))
        steps.push({ label: L('مطابقة الإصدار المختار', 'Selected version check'), ok: 'warn', detail: L(`اخترت ${version} لكن الخادم ${serverVersion}. سيُعتمد إصدار الخادم الفعلي.`, `You chose ${version} but the server is ${serverVersion}. The real server version is used.`) });
      if (!api.atLeast('5.4')) throw new NOC.ZabbixError('state', L('رموز API تتطلب Zabbix 5.4 أو أحدث.', 'API tokens require Zabbix 5.4 or newer.'));
      if (!api.atLeast('6.0')) steps.push({ label: L('توافق الإصدار', 'Version compatibility'), ok: 'warn', detail: L('صُمم المشروع للإصدار 6.0 وما بعده؛ قد لا تعمل بعض الصفحات.', 'Designed for 6.0 and later; some pages may not work.') });

      api.setToken(token);
      const user = await step(L('التحقق من API Token (user.checkAuthentication)', 'Verify API token (user.checkAuthentication)'), async (e) => {
        const u = await api.checkToken();
        e.detail = `${u.username} — ${roleName(u.type)}`; return u;
      });

      const hostCount = await step(L('اختبار طلب موثّق (host.get)', 'Authenticated request test (host.get)'), async (e) => {
        let count;
        try { count = await api.call('host.get', { countOutput: true }); }
        catch (error) {
          /* بعض خوادم الويب تحذف ترويسة Authorization؛ قبل 7.2 يمكن الرجوع إلى خاصية auth. */
          if (error.kind !== 'auth' || authPreference !== 'auto' || api.authMode !== 'header' || api.atLeast('7.2')) throw error;
          api.authMode = 'body';
          count = await api.call('host.get', { countOutput: true });
        }
        e.detail = L(`${count} جهاز مرئي لهذا الحساب`, `${count} hosts visible to this account`) + ` · ${api.authMode === 'header' ? 'Authorization: Bearer' : 'auth'}`;
        return Number(count);
      });

      let availability = new Map();
      await step(L('فحص توفر دوال API (دون تنفيذ أي دالة)', 'Probe API method availability (nothing is executed)'), async (e) => {
        const names = Object.keys(NOC.catalog.methods);
        try {
          availability = await api.probeMethods(names);
          const ok = [...availability.values()].filter(Boolean).length;
          e.detail = L(`${ok} دالة متوفرة، ${availability.size - ok} غير متوفرة في هذا الإصدار`, `${ok} available, ${availability.size - ok} not available in this version`);
        } catch (error) {
          e.ok = 'warn'; e.detail = L('تعذّر الفحص، ويُعتمد الدليل المرجعي: ', 'Probe failed, using the reference catalog: ') + error.message;
          const major = serverVersion.split('.').slice(0, 2).join('.');
          const index = NOC.catalog.reference.indexOf(major);
          if (index >= 0) for (const [name, def] of Object.entries(NOC.catalog.methods)) availability.set(name, def.v.includes(String(index)));
        }
      });

      Object.assign(session, { user, availability, version: serverVersion });
      session.report = { steps, hostCount, testedAt: new Date(), url: api.url };
      api.onAuthError = (error) => disconnect({ error });
      api.onStatus = (ok, error) => {
        if (ok && session.state === 'degraded') setState('connected');
        else if (!ok && session.state === 'connected') setState('degraded', error);
      };
      setState('connected');
      await readServerInfo();
      return session;
    } catch (error) {
      api.reset(); session.user = null; session.availability = null; session.report = null;
      setState('disconnected', error);
      throw error;
    }
  }

  /** معلومات إضافية؛ كل منها اختياري وقد تمنعه صلاحيات الحساب. */
  async function readServerInfo() {
    const wanted = [
      ['host.get', { countOutput: true }, L('الأجهزة', 'Hosts')],
      ['hostgroup.get', { countOutput: true }, L('مجموعات الأجهزة', 'Host groups')],
      ['template.get', { countOutput: true }, L('القوالب', 'Templates')],
      ['item.get', { countOutput: true, monitored: true }, L('العناصر المراقبة', 'Monitored items')],
      ['trigger.get', { countOutput: true, monitored: true }, L('المشغّلات المفعّلة', 'Active triggers')],
      ['hanode.get', { output: 'extend' }, L('عقد التوفر العالي', 'HA nodes')],
      ['settings.get', { output: ['default_timezone'] }, L('المنطقة الزمنية الافتراضية', 'Default timezone')]
    ];
    const info = await Promise.all(wanted.map(async ([method, params, label]) => {
      if (session.availability?.get(method) === false) return [label, L('غير متوفر في هذا الإصدار', 'Not available in this version')];
      try {
        const r = await api.call(method, params);
        if (method === 'hanode.get') return [label, r.length ? r.map((n) => `${n.name || L('خادم مفرد', 'standalone')} ${n.address}:${n.port}`).join(' | ') : L('لا توجد بيانات', 'No data')];
        if (method === 'settings.get') return [label, r.default_timezone];
        return [label, r];
      } catch (error) {
        return [label, error.kind === 'permission' ? L('لا توجد صلاحية', 'No permission') : error.message];
      }
    }));
    if (session.report) { session.report.info = info; emit(); }
  }

  const roleName = (type) => ({ 1: L('مستخدم', 'User'), 2: L('مدير', 'Admin'), 3: L('مدير أعلى (Super admin)', 'Super admin') }[Number(type)] || L('غير معروف', 'Unknown'));

  function securityNotice() {
    return card(L('تنبيهات أمنية مهمة', 'Important security notes'), h('ul.security',
      h('li', h('strong', L('هذه واجهة تعمل في المتصفح فقط، ولا يمكنها إخفاء بيانات المصادقة إخفاءً آمناً تماماً. ', 'This is a browser-only front end; it cannot fully protect authentication data. ')),
        L('أي مستخدم للصفحة يستطيع استخراج API Token من أدوات المطور (تبويب Network أو Memory) أثناء تشغيلها.', 'Anyone using the page can extract the API token from developer tools (Network or Memory tab) while it runs.')),
      h('li', L('يبقى التوكن في ذاكرة الصفحة فقط: لا يُحفظ في الملفات ولا في localStorage، ويُفقد عند إعادة التحميل أو قطع الاتصال.', 'The token stays in page memory only: never written to files or localStorage, and lost on reload or disconnect.')),
      h('li', L('أنشئ حساباً مخصصاً بأقل الصلاحيات اللازمة، مع تاريخ انتهاء للتوكن. لا تستخدم حساب Super Admin.', 'Create a dedicated least-privilege account with an expiring token. Do not use a Super admin account.')),
      h('li', L('استخدم HTTPS للصفحة وللخادم. بدونه يمر التوكن في الشبكة نصاً مكشوفاً.', 'Use HTTPS for the page and the server. Without it the token crosses the network in clear text.')),
      h('li', L('اضبط CORS على خادم Zabbix ليسمح بمصدر هذه الصفحة فقط عند الحاجة (انظر README).', 'Configure CORS on the Zabbix server to allow only this page origin where needed (see README).')),
      h('li', L('إخفاء الأزرار أو الصفحات هنا تسهيل للاستخدام وليس حماية؛ الصلاحيات الفعلية يفرضها خادم Zabbix.', 'Hiding buttons or pages here is a convenience, not security; real permissions are enforced by the Zabbix server.'))));
  }

  /* مسودة النموذج تبقى بين إعادة الرسم (تبديل اللغة) دون التوكن. */
  const draft = prefs.get('connection', { url: '', version: 'auto', authPreference: 'auto', timeout: 30 });

  function mount(root) {
    const stepsBox = h('div'), resultBox = h('div'), warnBox = h('div');
    const url = h('input', { type: 'url', dir: 'ltr', placeholder: 'https://zabbix.example.gov/zabbix', value: draft.url, autocomplete: 'url', required: true });
    const token = h('input', { type: 'password', dir: 'ltr', autocomplete: 'off', spellcheck: 'false', placeholder: api.hasToken ? L('متصل — أدخل توكناً جديداً لإعادة الاتصال', 'Connected — enter a token to reconnect') : '64 hex characters' });
    const reveal = button(L('إظهار', 'Show'), () => { token.type = token.type === 'password' ? 'text' : 'password'; reveal.textContent = token.type === 'password' ? L('إظهار', 'Show') : L('إخفاء', 'Hide'); }, 'small');
    const version = select(VERSIONS.map((v) => [v, v === 'auto' ? L('اكتشاف تلقائي (موصى به)', 'Auto-detect (recommended)') : 'Zabbix ' + v]), draft.version);
    const auth = select([['auto', L('تلقائي حسب الإصدار', 'Automatic by version')], ['header', 'Authorization: Bearer (6.4+)'], ['body', L('خاصية auth (قبل 7.2)', 'auth property (before 7.2)')]], draft.authPreference);
    const timeout = h('input', { type: 'number', min: 5, max: 300, value: draft.timeout });
    const limit = h('input', { type: 'number', min: 100, max: 20000, step: 100, value: prefs.get('limit', 1000), onchange: () => {
      const n = Math.min(20000, Math.max(100, Math.round(Number(limit.value)) || 1000)); limit.value = n; prefs.set('limit', n);
    } });
    const submit = h('button.btn.primary', { type: 'submit' }, 'Test Connection · ' + L('اختبار الاتصال', 'Connect'));

    const drawSteps = (steps) => clear(stepsBox, h('ol.steps', steps.map((s) => h('li', { class: s.ok === null ? 'run' : s.ok === 'warn' ? 'warn' : s.ok ? 'ok' : 'fail' },
      h('span', s.label), s.detail && h('small', { dir: 'auto' }, s.detail), s.ms !== undefined && h('em', s.ms + ' ms')))));

    function drawResult() {
      if (session.state !== 'connected' && session.state !== 'degraded') { clear(resultBox); clear(warnBox); return; }
      const u = session.user;
      clear(warnBox, Number(u.type) === 3 && h('p.note.danger', L('تحذير: هذا التوكن لحساب Super Admin. يوصى بشدة باستخدام حساب مخصص بصلاحيات أقل.', 'Warning: this token belongs to a Super admin account. Use a dedicated lower-privilege account.')),
        api.url.startsWith('http:') && h('p.note.danger', L('تحذير: الاتصال عبر HTTP غير مشفّر.', 'Warning: the connection uses unencrypted HTTP.')));
      const rows = [[L('حالة الاتصال', 'Connection status'), badge(L('متصل', 'Connected'), 'st-up')],
        [L('إصدار Zabbix', 'Zabbix version'), session.version], [L('عنوان API', 'API URL'), h('code', { dir: 'ltr' }, api.url)],
        [L('المستخدم', 'User'), `${u.username} ${u.name || ''} ${u.surname || ''}`], [L('نوع المستخدم', 'User type'), roleName(u.type)],
        [L('نتيجة اختبار API', 'API test result'), badge(L('ناجح', 'Passed'), 'st-up')],
        [L('وقت الاختبار', 'Tested at'), fmt.dateTime(Math.floor(session.report.testedAt / 1000))],
        ...(session.report.info || [])];
      clear(resultBox, card(L('معلومات الخادم', 'Server information'),
        [h('dl.info', rows.map(([k, v]) => h('div', h('dt', k), h('dd', { dir: 'auto' }, v)))), !session.report.info && loading(),
          h('div.actions', h('a.btn.primary', { href: '#/dashboard' }, L('فتح لوحة التحكم', 'Open dashboard')), button(L('قطع الاتصال ومسح التوكن', 'Disconnect and clear token'), () => { disconnect(); clear(stepsBox); drawResult(); }, 'danger'))]));
    }

    const form = h('form.connect-form', { onsubmit: async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      const secret = token.value.trim();
      Object.assign(draft, { url: url.value.trim(), version: version.value, authPreference: auth.value, timeout: Math.min(300, Math.max(5, Number(timeout.value) || 30)) });
      clear(stepsBox); clear(resultBox); clear(warnBox);
      if (!draft.url) { clear(stepsBox, errorBox(new Error(L('أدخل عنوان خادم Zabbix.', 'Enter the Zabbix server URL.')))); return; }
      if (!/^([0-9a-f]{64}|[0-9a-f]{32})$/i.test(secret)) { clear(stepsBox, errorBox(new Error(L('صيغة التوكن غير صحيحة: يجب أن يكون 64 خانة ست عشرية.', 'Invalid token format: expected 64 hexadecimal characters.')))); return; }
      submit.disabled = true;
      try {
        NOC.normalizeUrl(draft.url);
        prefs.set('connection', draft); /* دون التوكن */
        await connect({ ...draft, token: secret, timeout: draft.timeout * 1000 }, drawSteps);
        token.value = ''; token.placeholder = L('متصل — أدخل توكناً جديداً لإعادة الاتصال', 'Connected — enter a token to reconnect');
        toast(L('تم الاتصال بنجاح.', 'Connected successfully.'));
        drawResult();
      } catch (error) {
        stepsBox.append(errorBox(error));
      } finally { submit.disabled = false; }
    } },
      field('Zabbix Server URL', url, L('رابط واجهة Zabbix أو مسار api_jsonrpc.php مباشرة.', 'Zabbix frontend URL or the api_jsonrpc.php path.')),
      h('div.field', h('label', { for: 'api-token' }, h('span.field-label', 'API Token')), h('div.inline', token, reveal), h('small.hint', L('من Zabbix: Users ← API tokens. لا يُحفظ.', 'In Zabbix: Users → API tokens. Never saved.'))),
      field(L('إصدار Zabbix', 'Zabbix version'), version),
      h('details', h('summary', L('خيارات متقدمة', 'Advanced options')),
        field(L('طريقة المصادقة', 'Authentication method'), auth), field(L('مهلة الطلب (ثانية)', 'Request timeout (s)'), timeout),
        field(L('حد جلب السجلات في القوائم', 'Record fetch limit for lists'), limit)),
      submit);
    token.id = 'api-token';

    clear(root, h('div.connect-grid',
      h('div', card(L('إعداد الاتصال بخادم Zabbix', 'Zabbix server connection'), [session.error && session.state !== 'connected' && errorBox(session.error), form, stepsBox]), warnBox, resultBox),
      h('div', securityNotice())));
    if (session.report) drawSteps(session.report.steps);
    drawResult();
    listeners.add(drawResult);
    return { destroy: () => listeners.delete(drawResult), refresh: async () => { if (api.hasToken && session.state !== 'connecting') await readServerInfo(); } };
  }

  NOC.connection = { connect, disconnect, onChange: (fn) => listeners.add(fn), roleName };
  NOC.pages = NOC.pages || {};
  NOC.pages.connection = { title: () => L('إعدادات الاتصال', 'Connection settings'), mount, public: true };
})(window.NOC);
