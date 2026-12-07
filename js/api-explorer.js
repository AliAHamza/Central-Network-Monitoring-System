/* مستكشف API: قائمة الدوال حسب المجموعة، المعاملات، التنفيذ، وعرض الطلب والاستجابة الحقيقيين. */
(function (NOC) {
  'use strict';
  const { L, api, data } = NOC;
  const { h, clear, button, card, badge, confirmAction, errorBox, loading, empty, copyText, parseJSON } = NOC.ui;

  const READ_ONLY = /\.(get|getsli|version|getscriptsbyhosts|getscriptsbyevents|export|importcompare|checkauthentication)$/i;
  const SECRET_KEYS = /^(auth|token|sessionid|passwd|password|current_passwd|authpassphrase|privpassphrase|tls_psk|smtp_password|passphrase)$/i;
  /** يخفي الأسرار في الطلب المعروض (الاستجابة تُعرض كما أرسلها الخادم). */
  const mask = (value) => (Array.isArray(value) ? value.map(mask) : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET_KEYS.test(k) && typeof v === 'string' && v ? '********' : mask(v)])) : value);
  const MAX_SHOWN = 400000;

  const state = { method: 'host.get', drafts: new Map(), search: '', onlyAvailable: true };

  function mount(root) {
    if (data.userType() < 2) {
      clear(root, card('API Explorer', h('p.note.danger', L('هذا القسم متاح للمستخدم الإداري فقط (Admin أو Super admin).', 'This section is available to administrators only (Admin or Super admin).'))));
      return { refresh: async () => {} };
    }
    const availability = NOC.session.availability || new Map();
    const methods = NOC.catalog.methods;
    const isAvailable = (m) => availability.get(m) !== false && !(methods[m].n && !availability.get(m));
    const list = h('div.method-list'), detail = h('div');

    function drawList() {
      const q = state.search.trim().toLowerCase();
      clear(list, NOC.catalog.groups.map((group) => {
        const found = Object.keys(methods).filter((m) => group.apis.includes(m.split('.')[0])
          && (!state.onlyAvailable || isAvailable(m) || methods[m].n)
          && (!q || m.toLowerCase().includes(q) || methods[m].d.join(' ').toLowerCase().includes(q) || group.ar.includes(q) || group.en.toLowerCase().includes(q)));
        if (!found.length) return null;
        return h('details', { open: !!q || group.apis.includes(state.method.split('.')[0]) },
          h('summary', L(group.ar, group.en), h('small', found.length)),
          found.map((m) => h('button.method', { type: 'button', dir: 'ltr', class: isAvailable(m) ? '' : 'unavailable', 'aria-current': String(m === state.method), onclick: () => { state.method = m; drawList(); drawDetail(); } }, m)));
      }));
    }

    function drawDetail() {
      const name = state.method, def = methods[name];
      const ok = isAvailable(name);
      const params = h('textarea.code', { rows: 12, dir: 'ltr', spellcheck: 'false', 'aria-label': 'Parameters JSON', value: state.drafts.get(name) ?? JSON.stringify(def.e ?? {}, null, 2), oninput: (e) => state.drafts.set(name, e.target.value) });
      const out = h('div');
      const execute = button('Execute · ' + L('تنفيذ', 'Run'), () => run(), 'primary', { disabled: !ok });

      async function send(parsed) {
        execute.disabled = true; clear(out, loading());
        const started = performance.now();
        const shownRequest = { jsonrpc: '2.0', method: name, params: mask(parsed) };
        try {
          const real = JSON.parse(JSON.stringify(parsed).replaceAll('"__CURRENT_TOKEN__"', () => JSON.stringify(api.currentTokenFor(name))));
          const { request, response } = await api.exchange(name, real);
          shownRequest.id = request.body.id;
          if (request.body.auth) shownRequest.auth = '********';
          show({ url: request.url, headers: request.headers, body: shownRequest }, response, Math.round(performance.now() - started));
        } catch (error) { clear(out, errorBox(error), block(L('الطلب', 'Request'), JSON.stringify(shownRequest, null, 2))); }
        finally { execute.disabled = !ok; }
      }
      function run() {
        let parsed;
        try { parsed = parseJSON(params.value.trim() || '{}'); if (parsed === null || typeof parsed !== 'object') throw new Error(L('المعاملات يجب أن تكون كائناً {} أو مصفوفة [].', 'Parameters must be an object {} or an array [].')); }
        catch (error) { clear(out, errorBox(error)); return; }
        if (READ_ONLY.test(name)) { send(parsed); return; }
        confirmAction({ title: L('تأكيد تنفيذ عملية تعديل', 'Confirm write operation'),
          message: L(`الدالة ${name} قد تغيّر بيانات الخادم أو الجلسة. راجع المعاملات.`, `${name} may change server data or the session. Review the parameters.`),
          details: JSON.stringify(mask(parsed), null, 2), typeToConfirm: /\.(delete|clear|massremove|deleteglobal)$/i.test(name) ? name : null,
          onConfirm: async () => { await send(parsed); data.invalidate(); } });
      }

      function show(request, response, ms) {
        clear(out,
          h('div.response-status', response.error ? badge(L('خطأ من Zabbix', 'Zabbix error'), 'st-down') : badge(L('نجاح', 'Success'), 'st-up'), h('span', `${ms} ms`), Array.isArray(response.result) && h('span', L(`${response.result.length} عنصر`, `${response.result.length} items`))),
          response.error && h('div.error-box', { role: 'alert' }, h('strong', `${response.error.code} ${response.error.message}`), h('p', { dir: 'auto' }, response.error.data)),
          block(L('الطلب المرسل (التوكن والأسرار مخفية)', 'Request sent (token and secrets masked)'), JSON.stringify(request, null, 2)),
          block(L('استجابة Zabbix', 'Zabbix response'), JSON.stringify(response, null, 2)));
      }

      clear(detail, card(h('code', { dir: 'ltr' }, name), [
        h('p', L(def.d[0], def.d[1])),
        !ok && h('p.note.danger', def.n === 'removed54' ? L('أُزيلت هذه الدالة من Zabbix ابتداءً من 5.4 (استبدلت بوسوم العناصر).', 'Removed in Zabbix 5.4 (replaced by item tags).') : L(`غير متوفرة في إصدار الخادم ${api.version}.`, `Not available in server version ${api.version}.`)),
        ok && def.t > data.userType() && h('p.note.warn', L(`تتطلب عادةً نوع مستخدم: ${NOC.connection.roleName(def.t)}.`, `Usually requires user type: ${NOC.connection.roleName(def.t)}.`)),
        h('dl.info', h('div', h('dt', L('المعاملات المطلوبة', 'Required')), h('dd', { dir: 'auto' }, def.r)), h('div', h('dt', L('المعاملات الاختيارية', 'Optional')), h('dd', { dir: 'auto' }, def.o)),
          h('div', h('dt', L('التوثيق', 'Documentation')), h('dd', h('a', { href: docUrl(name), target: '_blank', rel: 'noopener noreferrer' }, L('مرجع Zabbix الرسمي ↗', 'Official reference ↗'))))),
        h('label.field', h('span.field-label', 'Parameters (JSON)'), params),
        h('div.actions', execute, button(L('إعادة المثال', 'Reset example'), () => { state.drafts.delete(name); drawDetail(); }), button(L('تنسيق', 'Format'), () => { try { params.value = JSON.stringify(parseJSON(params.value), null, 2); state.drafts.set(name, params.value); } catch (e) { clear(out, errorBox(e)); } })),
        out]));
    }
    const block = (title, text) => h('div.json-block', h('div.card-head', h('h3', title), button(L('نسخ JSON', 'Copy JSON'), () => copyText(text), 'small')),
      h('pre.json', { dir: 'ltr', tabindex: 0 }, text.length > MAX_SHOWN ? text.slice(0, MAX_SHOWN) + '\n…' : text),
      text.length > MAX_SHOWN && h('small.hint', L('اختُصر العرض؛ زر النسخ ينسخ النتيجة كاملة.', 'Display truncated; Copy takes the full result.')));
    const docUrl = (name) => {
      const major = (api.version || '').split('.').slice(0, 2).join('.');
      const [object, method] = name.split('.');
      return `https://www.zabbix.com/documentation/${encodeURIComponent(major || 'current')}/en/manual/api/reference/${object.toLowerCase()}/${method.toLowerCase()}`;
    };

    const total = Object.keys(methods).filter(isAvailable).length;
    clear(root,
      h('p.note.warn', L(`تنبيه: تنفيذ العمليات يعتمد على صلاحيات حساب Zabbix المستخدم، والعمليات تُنفذ على الخادم الحقيقي. المتوفر في إصدارك (${api.version}): ${total} دالة.`, `Note: operations depend on the Zabbix account permissions and run on the real server. Available in your version (${api.version}): ${total} methods.`)),
      h('div.explorer', h('div.card.explorer-side',
        h('input', { type: 'search', placeholder: L('ابحث عن دالة…', 'Search methods…'), value: state.search, oninput: (e) => { state.search = e.target.value; drawList(); } }),
        h('label.check', h('input', { type: 'checkbox', checked: state.onlyAvailable, onchange: (e) => { state.onlyAvailable = e.target.checked; drawList(); } }), L('المتوفرة فقط', 'Available only')),
        list), detail));
    drawList(); drawDetail();
    return { refresh: async () => {} };
  }

  NOC.pages.explorer = { title: () => 'API Explorer', mount, auto: false };
})(window.NOC);
