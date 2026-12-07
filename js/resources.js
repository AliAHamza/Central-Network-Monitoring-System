/*
 * إدارة بقية مجموعات Zabbix بمحرك واحد: عرض وبحث وتفاصيل وإضافة وتعديل وحذف (حسب الصلاحية)،
 * مع صفحات خاصة لـ History وTrends والإقرارات والتطبيقات والتصدير/الاستيراد.
 */
(function (NOC) {
  'use strict';
  const { L, api, fmt, data, prefs } = NOC;
  const { h, clear, button, field, select, card, badge, dataTable, modal, confirmAction, toast, errorBox, loading, empty, toCSV, download, copyText, parseJSON, debounce } = NOC.ui;

  const col = (ar, en, text, extra = {}) => ({ label: L(ar, en), text, ...extra });
  const names = (list, key = 'name') => (list || []).map((x) => x[key]).join('، ');
  const enabled = (flag) => (flag === '0' ? badge(L('مفعّل', 'Enabled'), 'st-up') : badge(L('معطّل', 'Disabled'), 'st-disabled'));
  const statusCol = (key = 'status') => ({ label: L('الحالة', 'Status'), sort: (r) => r[key], render: (r) => enabled(r[key]) });
  const pick = (object, keys) => Object.fromEntries(keys.filter((k) => object[k] !== undefined).map((k) => [k, object[k]]));
  const hostsCol = col('الجهاز', 'Host', (r) => names(r.hosts));
  const count = (ar, en, key) => col(ar, en, (r) => (Array.isArray(r[key]) ? r[key].length : r[key] ?? '—'), { sort: (r) => Number(Array.isArray(r[key]) ? r[key].length : r[key]) || 0 });

  /*
   * كل نوع: api، id، الاسم، معاملات القراءة، الأعمدة.
   * edit: حقول قابلة للتعديل (ومعاملات select اللازمة، وإعادة تسمية مفاتيح get إلى مفاتيح update).
   * scope: 'host' يضيف اختيار الجهاز لتقييد القوائم الكبيرة. search: حقل البحث على الخادم.
   */
  const KINDS = {
    hostgroups: { api: 'hostgroup', id: 'groupid', search: 'name', params: () => ({ output: 'extend', selectHosts: 'count' }), columns: () => [col('المجموعة', 'Group', (r) => r.name), count('الأجهزة', 'Hosts', 'hosts')], edit: { keys: ['name'] } },
    templategroups: { api: 'templategroup', id: 'groupid', search: 'name', params: () => ({ output: 'extend', selectTemplates: 'count' }), columns: () => [col('المجموعة', 'Group', (r) => r.name), count('القوالب', 'Templates', 'templates')], edit: { keys: ['name'] } },
    templates: { api: 'template', id: 'templateid', search: 'name', params: () => ({ output: ['templateid', 'host', 'name', 'description'], selectHosts: 'count', selectItems: 'count', selectTriggers: 'count' }), columns: () => [col('القالب', 'Template', (r) => r.name), count('الأجهزة المرتبطة', 'Linked hosts', 'hosts'), count('العناصر', 'Items', 'items'), count('المشغّلات', 'Triggers', 'triggers')], edit: { keys: ['host', 'name', 'description'] } },
    items: { api: 'item', id: 'itemid', search: 'name', scope: 'host', params: () => ({ output: ['itemid', 'name', 'key_', 'delay', 'status', 'state', 'error', 'lastvalue', 'lastclock', 'units', 'value_type', 'history', 'trends', 'description', 'type', 'flags'], selectHosts: ['name'], webitems: true }), columns: () => [hostsCol, col('العنصر', 'Item', (r) => r.name), col('المفتاح', 'Key', (r) => r.key_, { dir: 'ltr' }), { label: L('آخر قيمة', 'Last value'), dir: 'ltr', render: (r) => (r.lastclock === '0' ? '—' : fmt.value(r.lastvalue, r.units).slice(0, 80)) }, { label: L('آخر فحص', 'Last check'), sort: (r) => Number(r.lastclock), render: (r) => fmt.dateTime(r.lastclock) }, { label: L('الحالة', 'Status'), render: (r) => (r.state === '1' ? h('span', { title: r.error }, badge(L('غير مدعوم', 'Not supported'), 'st-down')) : enabled(r.status)) }], edit: { keys: ['name', 'key_', 'delay', 'history', 'trends', 'status', 'units', 'description'] } },
    triggers: { api: 'trigger', id: 'triggerid', name: 'description', search: 'description', scope: 'host', params: () => ({ output: 'extend', selectHosts: ['name'], expandExpression: true }), columns: () => [hostsCol, col('المشغّل', 'Trigger', (r) => r.description), { label: L('الخطورة', 'Severity'), sort: (r) => Number(r.priority), render: (r) => data.severityBadge(r.priority) }, col('التعبير', 'Expression', (r) => r.expression, { dir: 'ltr' }), { label: L('القيمة', 'Value'), render: (r) => (r.value === '1' ? badge(L('مشكلة', 'Problem'), 'st-down') : badge('OK', 'st-up')) }, statusCol()], edit: { keys: ['description', 'expression', 'priority', 'status', 'comments', 'manual_close'] } },
    drules: { api: 'drule', id: 'druleid', search: 'name', params: () => ({ output: 'extend', selectDChecks: 'extend' }), columns: () => [col('قاعدة الاكتشاف', 'Discovery rule', (r) => r.name), col('النطاق', 'IP range', (r) => r.iprange, { dir: 'ltr' }), col('الفترة', 'Interval', (r) => r.delay), count('الفحوص', 'Checks', 'dchecks'), statusCol()], edit: { keys: ['name', 'iprange', 'delay', 'status', 'dchecks'] } },
    dhosts: { api: 'dhost', id: 'dhostid', params: () => ({ output: 'extend', selectDServices: 'extend', selectDRules: ['name'] }), name: 'dhostid', columns: () => [col('المعرف', 'ID', (r) => r.dhostid), col('القاعدة', 'Rule', (r) => names(r.drules)), col('العناوين', 'Addresses', (r) => [...new Set((r.dservices || []).map((s) => s.ip))].join(', '), { dir: 'ltr' }), { label: L('الحالة', 'Status'), render: (r) => (r.status === '0' ? badge(L('متاح', 'Up'), 'st-up') : badge(L('غير متاح', 'Down'), 'st-down')) }, col('آخر ظهور', 'Last up', (r) => fmt.dateTime(r.lastup))] },
    lld: { api: 'discoveryrule', id: 'itemid', search: 'name', scope: 'host', params: () => ({ output: ['itemid', 'name', 'key_', 'delay', 'status', 'state', 'error', 'type', 'description'], selectHosts: ['name'] }), columns: () => [hostsCol, col('قاعدة LLD', 'LLD rule', (r) => r.name), col('المفتاح', 'Key', (r) => r.key_, { dir: 'ltr' }), col('الفترة', 'Interval', (r) => r.delay), statusCol()], edit: { keys: ['name', 'key_', 'delay', 'status', 'description'] } },
    maps: { api: 'map', id: 'sysmapid', search: 'name', params: () => ({ output: 'extend', selectSelements: 'extend', selectLinks: 'extend' }), columns: () => [col('الخريطة', 'Map', (r) => r.name), col('الأبعاد', 'Size', (r) => `${r.width}×${r.height}`, { dir: 'ltr' }), count('العناصر', 'Elements', 'selements'), count('الروابط', 'Links', 'links')], edit: { keys: ['name', 'width', 'height'] }, view: { ar: 'رسم الخريطة', en: 'Draw', open: drawMap } },
    graphs: { api: 'graph', id: 'graphid', search: 'name', scope: 'host', params: () => ({ output: 'extend', selectHosts: ['name'], selectGraphItems: 'extend' }), columns: () => [hostsCol, col('الرسم', 'Graph', (r) => r.name), count('السلاسل', 'Series', 'gitems')], edit: { keys: ['name', 'width', 'height'] }, view: { ar: 'عرض', en: 'View', open: drawGraph } },
    dashboards: { api: 'dashboard', id: 'dashboardid', search: 'name', params: () => ({ output: 'extend', selectPages: 'extend' }), columns: () => [col('اللوحة', 'Dashboard', (r) => r.name), count('الصفحات', 'Pages', 'pages'), col('عدد الأدوات', 'Widgets', (r) => (r.pages || []).reduce((s, p) => s + (p.widgets?.length || 0), 0)), col('المشاركة', 'Sharing', (r) => (r.private === '0' ? L('عامة', 'Public') : L('خاصة', 'Private')))], edit: { keys: ['name', 'private', 'display_period', 'auto_start', 'pages'] } },
    users: { api: 'user', id: 'userid', name: 'username', search: 'username', params: () => ({ output: 'extend', selectUsrgrps: ['usrgrpid', 'name'], selectRole: ['name'] }), columns: () => [col('اسم المستخدم', 'Username', (r) => r.username), col('الاسم', 'Name', (r) => `${r.name || ''} ${r.surname || ''}`), col('الدور', 'Role', (r) => r.role?.name || r.roleid || '—'), col('المجموعات', 'Groups', (r) => names(r.usrgrps))], edit: { keys: ['username', 'name', 'surname', 'roleid', 'usrgrps', 'lang', 'autologout'], map: (r) => ({ ...r, usrgrps: (r.usrgrps || []).map((g) => ({ usrgrpid: g.usrgrpid })) }) } },
    tokens: { api: 'token', id: 'tokenid', search: 'name', params: () => ({ output: 'extend' }), columns: () => [col('الرمز', 'Token', (r) => r.name), col('المستخدم', 'User ID', (r) => r.userid), col('ينتهي', 'Expires', (r) => (r.expires_at === '0' ? L('لا ينتهي', 'Never') : fmt.dateTime(r.expires_at))), col('آخر استخدام', 'Last access', (r) => fmt.dateTime(r.lastaccess)), statusCol()], edit: { keys: ['name', 'description', 'status', 'expires_at'] } },
    usergroups: { api: 'usergroup', id: 'usrgrpid', search: 'name', params: () => ({ output: 'extend', selectUsers: ['userid', 'username'] }), columns: () => [col('المجموعة', 'Group', (r) => r.name), col('الأعضاء', 'Members', (r) => names(r.users, 'username')), statusCol('users_status')], edit: { keys: ['name', 'users_status', 'gui_access', 'debug_mode'] } },
    roles: { api: 'role', id: 'roleid', search: 'name', params: () => ({ output: 'extend', selectRules: 'extend', selectUsers: ['userid'] }), columns: () => [col('الدور', 'Role', (r) => r.name), col('النوع', 'Type', (r) => NOC.connection.roleName(r.type)), count('المستخدمون', 'Users', 'users'), col('للقراءة فقط', 'Read-only', (r) => (r.readonly === '1' ? L('نعم', 'Yes') : L('لا', 'No')))], edit: { keys: ['name', 'type', 'rules'] } },
    actions: { api: 'action', id: 'actionid', search: 'name', params: () => ({ output: 'extend', selectOperations: 'extend', selectFilter: 'extend' }), columns: () => [col('الإجراء', 'Action', (r) => r.name), col('المصدر', 'Source', (r) => [L('مشغّلات', 'Triggers'), L('اكتشاف', 'Discovery'), L('تسجيل تلقائي', 'Autoregistration'), L('داخلي', 'Internal'), L('خدمات', 'Services')][r.eventsource] ?? r.eventsource), count('العمليات', 'Operations', 'operations'), statusCol()], edit: { keys: ['name', 'status', 'esc_period', 'filter', 'operations'] } },
    maintenance: { api: 'maintenance', id: 'maintenanceid', search: 'name', params: () => ({ output: 'extend', selectHosts: ['hostid', 'name'], ...(api.atLeast('6.2') ? { selectHostGroups: ['groupid', 'name'] } : { selectGroups: ['groupid', 'name'] }), selectTimeperiods: 'extend' }), columns: () => [col('الصيانة', 'Maintenance', (r) => r.name), { label: L('من', 'From'), render: (r) => fmt.dateTime(r.active_since) }, { label: L('إلى', 'To'), render: (r) => fmt.dateTime(r.active_till) }, col('النطاق', 'Scope', (r) => [names(r.hosts), names(r.hostgroups || r.groups)].filter(Boolean).join(' | ')), { label: L('الحالة', 'State'), render: (r) => { const t = Date.now() / 1000; return t < r.active_since ? badge(L('قادمة', 'Upcoming'), 'info') : t > r.active_till ? badge(L('منتهية', 'Expired'), 'st-disabled') : badge(L('ضمن الفترة', 'In window'), 'st-maintenance'); } }],
      edit: { keys: ['name', 'active_since', 'active_till', 'description', 'hosts', 'groups', 'timeperiods'], map: (r) => ({ ...r, hosts: (r.hosts || []).map((x) => ({ hostid: x.hostid })), groups: (r.hostgroups || r.groups || []).map((x) => ({ groupid: x.groupid })) }) },
      template: (ex) => { const t = Math.floor(Date.now() / 1000); return { ...ex, active_since: t, active_till: t + 86400, timeperiods: [{ timeperiod_type: 0, start_date: t, period: 3600 }] }; } },
    proxies: { api: 'proxy', id: 'proxyid', params: () => ({ output: 'extend' }), name: () => (api.atLeast('7.0') ? 'name' : 'host'), search: () => (api.atLeast('7.0') ? 'name' : 'host'), columns: () => [col('الوكيل', 'Proxy', (r) => r.name || r.host), col('النمط', 'Mode', (r) => (api.atLeast('7.0') ? (r.operating_mode === '0' ? 'Active' : 'Passive') : (r.status === '5' ? 'Active' : 'Passive'))), col('آخر اتصال', 'Last seen', (r) => fmt.dateTime(r.lastaccess)), col('الإصدار', 'Version', (r) => r.version || '—')], edit: { keys: () => (api.atLeast('7.0') ? ['name', 'operating_mode', 'description', 'allowed_addresses', 'address', 'port'] : ['host', 'status', 'description', 'proxy_address']) },
      template: () => (api.atLeast('7.0') ? { name: 'proxy-branch-1', operating_mode: 0 } : { host: 'proxy-branch-1', status: 5 }) },
    proxygroups: { api: 'proxygroup', id: 'proxy_groupid', search: 'name', params: () => ({ output: 'extend' }), columns: () => [col('المجموعة', 'Group', (r) => r.name), col('مهلة التحويل', 'Failover delay', (r) => r.failover_delay), col('أدنى وكلاء متصلين', 'Min online', (r) => r.min_online)], edit: { keys: ['name', 'failover_delay', 'min_online', 'description'] } },
    mediatypes: { api: 'mediatype', id: 'mediatypeid', search: 'name', params: () => ({ output: 'extend' }), columns: () => [col('وسيلة الإشعار', 'Media type', (r) => r.name), col('النوع', 'Type', (r) => ({ 0: 'Email', 1: 'Script', 2: 'SMS', 4: 'Webhook' }[r.type] ?? r.type)), statusCol()], edit: { keys: ['name', 'status', 'description', 'smtp_server', 'smtp_port', 'smtp_email', 'maxattempts', 'attempt_interval'] } },
    slas: { api: 'sla', id: 'slaid', search: 'name', params: () => ({ output: 'extend', selectServiceTags: 'extend', selectSchedule: 'extend' }), columns: () => [col('SLA', 'SLA', (r) => r.name), col('الهدف %', 'SLO %', (r) => r.slo), col('الفترة', 'Period', (r) => [L('يومية', 'Daily'), L('أسبوعية', 'Weekly'), L('شهرية', 'Monthly'), L('ربعية', 'Quarterly'), L('سنوية', 'Annual')][r.period]), col('وسوم الخدمات', 'Service tags', (r) => (r.service_tags || []).map((t) => `${t.tag}:${t.value}`).join(', ')), statusCol('status_')], edit: { keys: ['name', 'slo', 'period', 'timezone', 'status', 'service_tags', 'schedule', 'description'] }, view: { ar: 'مستوى الخدمة', en: 'SLI', method: 'sla.getsli', open: showSli },
      transform: (r) => ({ ...r, status_: r.status === '1' ? '0' : '1' }) },
    services: { api: 'service', id: 'serviceid', search: 'name', params: () => ({ output: 'extend', selectParents: ['serviceid', 'name'], selectChildren: ['serviceid', 'name'], selectProblemTags: 'extend', selectTags: 'extend' }), columns: () => [col('الخدمة', 'Service', (r) => r.name), { label: L('الحالة', 'Status'), sort: (r) => Number(r.status), render: (r) => (r.status === '-1' ? badge('OK', 'st-up') : data.severityBadge(r.status)) }, col('الخدمة الأم', 'Parents', (r) => names(r.parents)), col('الخدمات الفرعية', 'Children', (r) => names(r.children))], edit: { keys: ['name', 'algorithm', 'sortorder', 'weight', 'description', 'problem_tags', 'tags', 'children', 'parents'], map: (r) => ({ ...r, children: (r.children || []).map((x) => ({ serviceid: x.serviceid })), parents: (r.parents || []).map((x) => ({ serviceid: x.serviceid })) }) } }
  };

  /* أقسام القائمة: كل قسم يضم تبويباً أو أكثر. */
  const SECTIONS = {
    hostgroups: ['مجموعات الأجهزة', 'Host groups', [['hostgroups', 'Host groups']]],
    templates: ['القوالب', 'Templates', [['templates', 'Templates'], ['templategroups', 'Template groups', '6.2']]],
    items: ['العناصر', 'Items', [['items', 'Items']]], triggers: ['المشغّلات', 'Triggers', [['triggers', 'Triggers']]],
    history: ['السجل والاتجاهات', 'History & trends', [['history', 'History'], ['trends', 'Trends']]],
    acknowledges: ['الإقرارات', 'Acknowledges', [['acknowledges', 'Acknowledges']]],
    applications: ['التطبيقات', 'Applications', [['applications', 'Applications']]],
    discovery: ['الاكتشاف', 'Discovery', [['drules', 'Network discovery'], ['dhosts', 'Discovered hosts'], ['lld', 'Low-level discovery']]],
    maps: ['الخرائط', 'Maps', [['maps', 'Maps']]], graphs: ['رسوم Zabbix', 'Zabbix graphs', [['graphs', 'Graphs']]], dashboards: ['لوحات Zabbix', 'Zabbix dashboards', [['dashboards', 'Dashboards']]],
    users: ['المستخدمون', 'Users', [['users', 'Users'], ['tokens', 'API tokens']]], usergroups: ['مجموعات المستخدمين', 'User groups', [['usergroups', 'User groups']]], roles: ['الأدوار', 'Roles', [['roles', 'Roles']]],
    actions: ['الإجراءات', 'Actions', [['actions', 'Actions']]], maintenance: ['الصيانة', 'Maintenance', [['maintenance', 'Maintenance']]],
    proxies: ['الوكلاء', 'Proxies', [['proxies', 'Proxies'], ['proxygroups', 'Proxy groups', '7.0']]], mediatypes: ['وسائط الإشعار', 'Media types', [['mediatypes', 'Media types']]],
    slas: ['اتفاقيات SLA', 'SLA', [['slas', 'SLA']]], services: ['الخدمات', 'Services', [['services', 'Services']]],
    configuration: ['التصدير والاستيراد', 'Configuration', [['configuration', 'Configuration']]]
  };

  const resolve = (v) => (typeof v === 'function' ? v() : v);
  const available = (method) => NOC.session.availability?.get(method) !== false;

  function showJSON(title, value) {
    const text = JSON.stringify(value, null, 2);
    modal({ title, wide: true, body: [button(L('نسخ JSON', 'Copy JSON'), () => copyText(text), 'small'), h('pre.json', { dir: 'ltr' }, text)] });
  }

  /* ---------- عروض خاصة ---------- */
  function drawGraph(row) {
    const holder = h('div', loading());
    modal({ title: row.name, wide: true, body: holder });
    (async () => {
      const items = await api.call('item.get', { output: ['itemid', 'name', 'value_type', 'units'], itemids: row.gitems.map((g) => g.itemid), webitems: true });
      const numeric = items.filter((i) => ['0', '3'].includes(i.value_type)).slice(0, 8);
      const till = Math.floor(Date.now() / 1000), from = till - 86400;
      const results = await data.pool(numeric, 4, (i) => NOC.graphs.series(i, from, till));
      clear(holder, h('p.hint', L('آخر 24 ساعة (حتى 8 سلاسل).', 'Last 24 hours (up to 8 series).')), h('div'));
      NOC.charts.line(holder.lastChild, { from, till, units: numeric[0]?.units || '', series: numeric.map((i, n) => ({ name: i.name, points: NOC.graphs.downsample(results[n].points) })) });
    })().catch((e) => clear(holder, errorBox(e)));
  }

  /** رسم مبسّط للخريطة: مواقع العناصر وروابطها كما في Zabbix (دون صور الأيقونات). */
  function drawMap(row) {
    const NS = 'http://www.w3.org/2000/svg';
    const el = (tag, attrs, text) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); if (text) n.textContent = text; return n; };
    const svg = el('svg', { viewBox: `0 0 ${row.width} ${row.height}`, class: 'sysmap', direction: 'ltr' });
    const at = new Map((row.selements || []).map((s) => [s.selementid, { x: Number(s.x) + 24, y: Number(s.y) + 24, s }]));
    for (const link of row.links || []) {
      const a = at.get(link.selementid1), b = at.get(link.selementid2);
      if (a && b) svg.append(el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: '#' + (/^[0-9a-f]{6}$/i.test(link.color) ? link.color : '888888'), 'stroke-width': 2 }));
    }
    for (const { x, y, s } of at.values()) {
      svg.append(el('rect', { x: x - 20, y: y - 20, width: 40, height: 40, rx: 8, class: 'map-node' }),
        el('text', { x, y: y + 36, 'text-anchor': 'middle', class: 'axis' }, s.label.split('\n')[0]));
    }
    modal({ title: row.name, wide: true, body: [h('p.hint', L('عرض تخطيطي: المواقع والروابط من Zabbix دون صور الأيقونات.', 'Schematic view: positions and links from Zabbix, without icon images.')), (row.selements || []).length ? h('div.table-scroll', svg) : empty(L('الخريطة فارغة.', 'The map is empty.'))] });
  }

  function showSli(row) {
    const holder = h('div', loading());
    modal({ title: `SLI — ${row.name}`, wide: true, body: holder });
    (async () => {
      const result = await api.call('sla.getsli', { slaid: row.slaid, periods: 6 });
      if (!result.serviceids.length) { clear(holder, empty(L('لا توجد خدمات مطابقة لوسوم هذه الاتفاقية.', 'No services match this SLA.'))); return; }
      const services = await api.call('service.get', { output: ['serviceid', 'name'], serviceids: result.serviceids });
      const rows = [];
      result.periods.forEach((period, p) => result.serviceids.forEach((id, s) => rows.push({ period, name: services.find((x) => String(x.serviceid) === String(id))?.name || id, ...result.sli[p][s] })));
      const table = dataTable({ columns: [{ label: L('الفترة', 'Period'), render: (r) => `${fmt.dateTime(r.period.period_from)} → ${fmt.dateTime(r.period.period_to)}` }, col('الخدمة', 'Service', (r) => r.name), col('SLI %', 'SLI %', (r) => (r.sli < 0 ? '—' : fmt.number(r.sli, 4))), { label: L('وقت التشغيل', 'Uptime'), render: (r) => fmt.duration(r.uptime) }, { label: L('وقت التوقف', 'Downtime'), render: (r) => fmt.duration(r.downtime) }] });
      table.setRows(rows.reverse()); clear(holder, table.el);
    })().catch((e) => clear(holder, errorBox(e)));
  }

  /* ---------- المحرك العام ---------- */
  function mountKind(holder, kind) {
    const def = KINDS[kind];
    const nameKey = resolve(def.name) || 'name', searchKey = resolve(def.search);
    const can = (m) => data.canCall(`${def.api}.${m}`);
    let text = '', hostid = '', rows = [];
    const note = h('div');

    async function openCreate() {
      const example = def.template ? def.template(NOC.catalog.methods[`${def.api}.create`].e) : NOC.catalog.methods[`${def.api}.create`].e;
      const area = h('textarea.code', { rows: 16, dir: 'ltr', spellcheck: 'false', value: JSON.stringify(example, null, 2) });
      const meta = NOC.catalog.methods[`${def.api}.create`];
      modal({ title: `${def.api}.create`, wide: true, submitLabel: L('مراجعة وإنشاء', 'Review & create'),
        body: [h('p.hint', L('عدّل القيم بين <...> ثم أرسل. المعاملات المطلوبة: ', 'Replace the <...> placeholders. Required: '), h('code', { dir: 'ltr' }, meta.r)), area],
        onSubmit: () => {
          const params = parseJSON(area.value);
          if (/<[^<>"]{2,40}>/.test(area.value)) throw new Error(L('ما زالت هناك قيم نموذجية بين <...>.', 'Placeholder <...> values remain.'));
          confirmAction({ title: L('تأكيد الإنشاء', 'Confirm creation'), danger: false, message: `${def.api}.create`, details: JSON.stringify(params, null, 2),
            onConfirm: async () => { await api.call(`${def.api}.create`, params); data.invalidate(); toast(L('تم الإنشاء.', 'Created.')); NOC.app.refresh(true); } });
        } });
    }

    async function openEdit(row) {
      const keys = resolve(def.edit.keys);
      const full = def.edit.map ? def.edit.map(row) : row;
      const original = pick(full, keys);
      const area = h('textarea.code', { rows: 18, dir: 'ltr', spellcheck: 'false', value: JSON.stringify(original, null, 2) });
      modal({ title: `${def.api}.update — ${row[nameKey]}`, wide: true, submitLabel: L('مراجعة وحفظ', 'Review & save'),
        body: [h('p.hint', L('تُرسل الحقول التي تغيّرت فقط. القوائم المعدّلة تستبدل القائمة كاملة. يمكن إضافة خصائص أخرى يدعمها الإصدار.', 'Only changed fields are sent. A changed list replaces the whole list. Other properties may be added.')), area],
        onSubmit: () => {
          const edited = parseJSON(area.value);
          const changes = Object.fromEntries(Object.entries(edited).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(original[k])));
          delete changes[def.id];
          if (!Object.keys(changes).length) throw new Error(L('لا توجد تغييرات.', 'No changes.'));
          const params = { [def.id]: row[def.id], ...changes };
          confirmAction({ title: L('تأكيد التعديل', 'Confirm update'), danger: false, message: `${def.api}.update — ${row[nameKey]}`, details: JSON.stringify(params, null, 2),
            onConfirm: async () => { await api.call(`${def.api}.update`, params); data.invalidate(); toast(L('تم الحفظ.', 'Saved.')); NOC.app.refresh(true); } });
        } });
    }

    const remove = (row) => confirmAction({ title: L('تأكيد الحذف', 'Confirm deletion'), submitLabel: L('حذف نهائي', 'Delete permanently'),
      message: L(`سيُنفذ ${def.api}.delete على «${row[nameKey]}». قد تُحذف كيانات تابعة، ولا يمكن التراجع.`, `${def.api}.delete will remove "${row[nameKey]}", possibly with dependent objects. This cannot be undone.`),
      typeToConfirm: row[nameKey],
      onConfirm: async () => { await api.call(`${def.api}.delete`, [row[def.id]]); data.invalidate(); toast(L('تم الحذف.', 'Deleted.')); NOC.app.refresh(true); } });

    const columns = def.columns();
    const table = dataTable({ columns: [...columns, { label: L('إجراءات', 'Actions'), render: (r) => h('div.actions',
      button(L('تفاصيل', 'Details'), () => showJSON(String(r[nameKey]), r), 'small'),
      def.view && (!def.view.method || data.canCall(def.view.method === 'sla.getsli' ? 'sla.getSli' : def.view.method)) && button(L(def.view.ar, def.view.en), () => def.view.open(r), 'small'),
      def.edit && can('update') && button(L('تعديل', 'Edit'), () => openEdit(r), 'small'),
      can('delete') && NOC.catalog.methods[`${def.api}.delete`] && button(L('حذف', 'Delete'), () => remove(r), 'small.danger')) }] });

    if (!available(`${def.api}.get`)) {
      clear(holder, empty(L(`${def.api}.get غير متوفرة في إصدار الخادم (${api.version}).`, `${def.api}.get is not available in this server version (${api.version}).`)));
      return { refresh: async () => {} };
    }
    const hostSlot = h('span');
    clear(holder, h('div.toolbar',
      searchKey && h('input', { type: 'search', placeholder: L('بحث على الخادم…', 'Search on server…'), oninput: debounce((e) => { text = e.target.value.trim(); NOC.app.refresh(true); }, 400) }),
      def.scope === 'host' && hostSlot,
      can('create') && NOC.catalog.methods[`${def.api}.create`] && button(L('+ إضافة', '+ Add'), openCreate, 'primary'),
      button(L('تصدير CSV', 'Export CSV'), () => download(`${kind}.csv`, toCSV(columns.map((c) => c.label), rows.map((r) => columns.map((c) => cellText(c, r)))), 'text/csv;charset=utf-8'))),
      note, table.el);
    table.loading();
    let hostsLoaded = false;

    return {
      async refresh(signal) {
        try {
          if (def.scope === 'host' && !hostsLoaded) {
            const hosts = await data.inventory({ signal });
            clear(hostSlot, select([['', L('كل الأجهزة', 'All hosts')], ...hosts.map((x) => [x.hostid, x.name])], hostid, (v) => { hostid = v; NOC.app.refresh(true); }, { 'aria-label': L('الجهاز', 'Host') }));
            hostsLoaded = true;
          }
          const limit = prefs.get('limit', 1000);
          const params = { ...def.params(), limit };
          if (text) params.search = { [searchKey]: text };
          if (hostid) params.hostids = [hostid];
          const result = await api.call(`${def.api}.get`, params, { signal });
          rows = def.transform ? result.map(def.transform) : result;
          const sorted = [...rows].sort((a, b) => String(a[nameKey]).localeCompare(String(b[nameKey]), undefined, { numeric: true }));
          result.truncated = result.length >= limit;
          clear(note, result.truncated && h('p.note.warn', L(`عُرض ${limit} سجل فقط. استخدم البحث أو اختر جهازاً.`, `Only ${limit} records shown. Search or pick a host.`)));
          table.setRows(sorted);
        } catch (error) { if (error.name !== 'AbortError') table.fail(error); throw error; }
      }
    };
  }
  /* نص خلية للتصدير: إن كان العمود يرسم عنصراً نأخذ نصه. */
  function cellText(column, row) {
    const value = column.render ? column.render(row) : column.text(row);
    return value instanceof Node ? value.textContent : value;
  }

  /* ---------- History / Trends ---------- */
  function mountSeries(holder, source) {
    let hostid = '', itemid = '', hours = 24, items = [], rows = [], item = null;
    const hostSlot = h('span'), itemSlot = h('span'), chart = h('div'), note = h('div');
    const table = dataTable({ pageSize: 50, emptyText: L('لا توجد قيم في هذه الفترة.', 'No values in this period.'), columns: source === 'history'
      ? [{ label: L('الوقت', 'Time'), sort: (r) => Number(r.clock), render: (r) => fmt.dateTime(r.clock) }, col('القيمة', 'Value', (r) => r.value, { dir: 'auto' })]
      : [{ label: L('الساعة', 'Hour'), sort: (r) => Number(r.clock), render: (r) => fmt.dateTime(r.clock) }, col('الأدنى', 'Min', (r) => r.value_min), col('المتوسط', 'Avg', (r) => r.value_avg), col('الأعلى', 'Max', (r) => r.value_max), col('عدد القيم', 'Count', (r) => r.num)] });

    clear(holder, h('div.toolbar', hostSlot, itemSlot,
      select([['1', L('ساعة', '1 h')], ['24', L('24 ساعة', '24 h')], ['168', L('7 أيام', '7 days')], ['720', L('30 يوماً', '30 days')], ['8760', L('سنة', '1 year')]], '24', (v) => { hours = Number(v); NOC.app.refresh(true); }, { 'aria-label': L('الفترة', 'Period') }),
      button(L('تصدير CSV', 'Export CSV'), () => { if (!rows.length) { toast(L('لا توجد بيانات للتصدير.', 'Nothing to export.'), 'err'); return; } const keys = source === 'history' ? ['clock', 'value'] : ['clock', 'value_min', 'value_avg', 'value_max', 'num'];
        download(`${source}-${itemid}.csv`, toCSV(['datetime', ...keys.slice(1)], rows.map((r) => [new Date(r.clock * 1000).toISOString(), ...keys.slice(1).map((k) => r[k])])), 'text/csv;charset=utf-8'); })),
      note, chart, table.el);

    return {
      async refresh(signal) {
        const hosts = await data.inventory({ signal });
        clear(hostSlot, select([['', L('— اختر جهازاً —', '— Select a host —')], ...hosts.map((x) => [x.hostid, x.name])], hostid, (v) => { hostid = v; itemid = ''; items = []; NOC.app.refresh(true); }, { 'aria-label': L('الجهاز', 'Host') }));
        if (hostid) {
          items = await api.call('item.get', { output: ['itemid', 'name', 'value_type', 'units'], hostids: [hostid], webitems: true, sortfield: 'name', ...(source === 'trends' ? { filter: { value_type: ['0', '3'] } } : {}) }, { signal });
          clear(itemSlot, select([['', L('— اختر عنصراً —', '— Select an item —')], ...items.map((i) => [i.itemid, i.name])], itemid, (v) => { itemid = v; NOC.app.refresh(true); }, { 'aria-label': L('العنصر', 'Item') }));
        } else clear(itemSlot);
        item = items.find((i) => i.itemid === itemid);
        if (!item) { rows = []; clear(chart); clear(note, h('p.note', L('اختر جهازاً ثم عنصراً.', 'Select a host, then an item.'))); table.setRows([]); return; }
        const till = Math.floor(Date.now() / 1000), from = till - hours * 3600, limit = prefs.get('limit', 1000);
        try {
          rows = source === 'history'
            ? await api.call('history.get', { output: 'extend', history: Number(item.value_type), itemids: [itemid], time_from: from, time_till: till, sortfield: 'clock', sortorder: 'DESC', limit }, { signal })
            : (await api.call('trend.get', { output: ['clock', 'num', 'value_min', 'value_avg', 'value_max'], itemids: [itemid], time_from: from - (from % 3600), time_till: till }, { signal })).sort((a, b) => b.clock - a.clock);
        } catch (error) { if (error.name !== 'AbortError') table.fail(error); throw error; }
        clear(note, source === 'history' && rows.length >= limit && h('p.note.warn', L(`عُرضت أحدث ${limit} قيمة فقط.`, `Only the latest ${limit} values shown.`)));
        table.setRows(rows);
        if (['0', '3'].includes(item.value_type) && rows.length) NOC.charts.line(chart, { units: item.units, series: [{ name: item.name, points: NOC.graphs.downsample([...rows].reverse().map((r) => (source === 'history' ? { t: +r.clock, v: +r.value } : { t: +r.clock, v: +r.value_avg, min: +r.value_min, max: +r.value_max }))) }] });
        else clear(chart);
      }
    };
  }

  /* ---------- الإقرارات: لا يوجد acknowledge.get؛ تُقرأ مع الأحداث وتُنفذ عبر event.acknowledge ---------- */
  function mountAcks(holder) {
    let days = 30;
    const note = h('div');
    const table = dataTable({ emptyText: L('لا توجد إقرارات في هذه الفترة.', 'No acknowledgements in this period.'), onRow: (r) => NOC.problems.openDetails(r.event), columns: [
      { label: L('وقت الإقرار', 'Time'), sort: (r) => Number(r.clock), render: (r) => fmt.dateTime(r.clock) }, col('المستخدم', 'User', (r) => r.username || r.alias || `#${r.userid}`),
      col('الإجراء', 'Action', (r) => NOC.problems.actionNames(r.action)), col('الرسالة', 'Message', (r) => r.message || '—', { dir: 'auto' }),
      { label: L('الجهاز', 'Host'), render: (r) => data.hostLinks(r.event) }, col('المشكلة', 'Problem', (r) => r.event.name, { dir: 'auto' })] });
    clear(holder, h('div.toolbar', select([['7', L('أحداث آخر 7 أيام', 'Events of last 7 days')], ['30', L('أحداث آخر 30 يوماً', 'Events of last 30 days')], ['90', L('أحداث آخر 90 يوماً', 'Events of last 90 days')]], '30', (v) => { days = Number(v); NOC.app.refresh(true); }, { 'aria-label': L('الفترة', 'Period') })), note, table.el);
    table.loading();
    return { async refresh(signal) {
      try {
        const events = await data.triggerEvents({ value: 1, acknowledged: true, time_from: Math.floor(Date.now() / 1000) - days * 86400 }, { signal });
        clear(note, data.truncationNote(events));
        table.setRows(events.flatMap((event) => (event.acknowledges || []).map((a) => ({ ...a, event }))).sort((a, b) => b.clock - a.clock));
      } catch (error) { if (error.name !== 'AbortError') table.fail(error); throw error; }
    } };
  }

  /* ---------- التطبيقات: أزيلت من Zabbix 5.4 وحلّت محلها وسوم العناصر ---------- */
  function mountApplications(holder) {
    if (available('application.get') && NOC.session.availability?.get('application.get')) {
      return mountLegacy(holder);
    }
    const table = dataTable({ emptyText: L('لا توجد وسوم عناصر.', 'No item tags.'), columns: [col('الوسم', 'Tag', (r) => r.tag), col('القيمة', 'Value', (r) => r.value), col('عدد العناصر', 'Items', (r) => r.count, { sort: (r) => r.count }), col('الأجهزة', 'Hosts', (r) => [...r.hosts].join('، '))] });
    const note = h('div');
    clear(holder, h('p.note', L('أُزيلت Applications من Zabbix ابتداءً من 5.4، ولا توجد دوال application.* في خادمك. البديل الرسمي هو وسوم العناصر، وأكثرها شيوعاً الوسم Application أو component:', 'Applications were removed in Zabbix 5.4 and this server has no application.* methods. Their replacement is item tags (commonly Application or component):')), note, table.el);
    table.loading();
    return { async refresh(signal) {
      try {
        const limit = 20000;
        const items = await api.call('item.get', { output: ['itemid'], selectTags: 'extend', selectHosts: ['name'], monitored: true, limit }, { signal });
        const map = new Map();
        for (const i of items) for (const t of i.tags || []) {
          const key = t.tag + '\u0000' + t.value;
          const entry = map.get(key) || { tag: t.tag, value: t.value, count: 0, hosts: new Set() };
          entry.count++; i.hosts.forEach((x) => entry.hosts.add(x.name)); map.set(key, entry);
        }
        clear(note, items.length >= limit && h('p.note.warn', L(`حُصرت العناصر بأول ${limit}.`, `Limited to the first ${limit} items.`)));
        table.setRows([...map.values()].sort((a, b) => b.count - a.count));
      } catch (error) { if (error.name !== 'AbortError') table.fail(error); throw error; }
    } };
  }
  function mountLegacy(holder) { /* خوادم أقدم من 5.4 تبقى متاحة عبر المستكشف */
    clear(holder, h('p.note', L('الخادم يدعم application.*؛ استخدم API Explorer لإدارتها.', 'This server supports application.*; manage them in the API Explorer.')));
    return { refresh: async () => {} };
  }

  /* ---------- Configuration: تصدير واستيراد ---------- */
  function mountConfiguration(holder) {
    const kinds = () => [['hosts', L('الأجهزة', 'Hosts'), 'host.get', 'hostid'], ['templates', L('القوالب', 'Templates'), 'template.get', 'templateid'],
      api.atLeast('6.2') ? ['host_groups', L('مجموعات الأجهزة', 'Host groups'), 'hostgroup.get', 'groupid'] : ['groups', L('المجموعات', 'Groups'), 'hostgroup.get', 'groupid'],
      ['maps', L('الخرائط', 'Maps'), 'map.get', 'sysmapid'], ['mediaTypes', L('وسائط الإشعار', 'Media types'), 'mediatype.get', 'mediatypeid']];
    let current = 'hosts', options = [];
    const listBox = h('div.picker-list'), format = select([['yaml', 'YAML'], ['xml', 'XML'], ['json', 'JSON']], 'yaml');
    const typeSelect = select(kinds().map((k) => [k[0], k[1]]), current, (v) => { current = v; NOC.app.refresh(true); }, { 'aria-label': L('النوع', 'Type') });
    const exportBtn = button(L('تصدير', 'Export'), async () => {
      const ids = options.filter((o) => o.input.checked).map((o) => o.id);
      if (!ids.length) { toast(L('اختر عنصراً واحداً على الأقل.', 'Select at least one object.'), 'err'); return; }
      try {
        const text = await api.call('configuration.export', { format: format.value, options: { [current]: ids } });
        download(`zabbix-${current}.${format.value}`, text); toast(L('تم التصدير.', 'Exported.'));
      } catch (e) { toast(e.message, 'err'); }
    }, 'primary');

    const file = h('input', { type: 'file', accept: '.yaml,.yml,.xml,.json' });
    const update = h('input', { type: 'checkbox' });
    const result = h('div');
    const rules = () => {
      const base = { createMissing: true, updateExisting: update.checked };
      const names = ['hosts', 'templates', 'items', 'triggers', 'graphs', 'discoveryRules', 'httptests', 'valueMaps', 'templateDashboards', 'maps', 'mediaTypes', 'images',
        ...(api.atLeast('6.2') ? ['host_groups', 'template_groups'] : ['groups'])];
      const out = Object.fromEntries(names.map((n) => [n, { ...base }]));
      out.templateLinkage = { createMissing: true };
      if (!api.atLeast('6.2')) delete out.groups.updateExisting;
      return out;
    };
    async function importFile(compare) {
      const f = file.files[0];
      if (!f) throw new Error(L('اختر ملفاً.', 'Choose a file.'));
      if (f.size > 10 * 1024 * 1024) throw new Error(L('الملف أكبر من 10MB.', 'File larger than 10 MB.'));
      const ext = f.name.split('.').pop().toLowerCase();
      const fmtName = ext === 'yml' ? 'yaml' : ext;
      if (!['yaml', 'xml', 'json'].includes(fmtName)) throw new Error(L('الصيغة غير مدعومة.', 'Unsupported format.'));
      const params = { format: fmtName, source: await f.text(), rules: rules() };
      if (compare) {
        const supported = Object.fromEntries(Object.entries(params.rules).filter(([k]) => !['hosts', 'maps', 'mediaTypes', 'images', 'host_groups', 'groups'].includes(k)));
        return api.call('configuration.importcompare', { ...params, rules: supported });
      }
      return api.call('configuration.import', params);
    }
    const preview = button(L('معاينة تغييرات القوالب', 'Preview template changes'), async () => {
      clear(result, loading());
      try { const diff = await importFile(true); clear(result, h('p.note', L('نتيجة configuration.importcompare (للقوالب فقط، دون تطبيق):', 'configuration.importcompare result (templates only, nothing applied):')), h('pre.json', { dir: 'ltr' }, JSON.stringify(diff, null, 2))); }
      catch (e) { clear(result, errorBox(e)); }
    });
    const apply = button(L('استيراد', 'Import'), () => {
      if (!file.files[0]) { clear(result, errorBox(new Error(L('اختر ملفاً.', 'Choose a file.')))); return; }
      confirmAction({ title: L('تأكيد الاستيراد', 'Confirm import'), message: L(`سيعدّل الاستيراد إعدادات الخادم من الملف «${file.files[0].name}»${update.checked ? ' مع تحديث الكيانات الموجودة' : ''}.`, `Import will modify the server from "${file.files[0].name}"${update.checked ? ', updating existing objects' : ''}.`), typeToConfirm: 'IMPORT',
        onConfirm: async () => { await importFile(false); data.invalidate(); toast(L('تم الاستيراد.', 'Imported.')); clear(result); } });
    }, 'danger');

    clear(holder, h('div.grid.two',
      h('div', h('h3', L('تصدير', 'Export')), h('div.toolbar', typeSelect, format, exportBtn), listBox),
      h('div', h('h3', L('استيراد', 'Import')), data.canCall('configuration.import') ? [field(L('ملف الإعدادات', 'Configuration file'), file), h('label.check', update, L('تحديث الكيانات الموجودة أيضاً', 'Also update existing objects')),
        h('div.actions', data.canCall('configuration.importcompare') && preview, apply), result] : empty(L('حسابك لا يملك صلاحية الاستيراد.', 'Your account cannot import.')))));
    return { async refresh(signal) {
      const [, , method, id] = kinds().find((k) => k[0] === current);
      const kind = current;
      const checked = new Set(options.filter((o) => o.kind === kind && o.input.checked).map((o) => o.id));
      try {
        const list = await api.call(method, { output: [id, 'name'], sortfield: 'name' }, { signal });
        if (kind !== current) return;
        options = list.map((x) => ({ id: x[id], kind, name: x.name, input: h('input', { type: 'checkbox', checked: checked.has(x[id]) }) }));
        clear(listBox, options.length ? options.map((o) => h('label.check', o.input, h('span', { dir: 'auto' }, o.name))) : empty());
      } catch (error) { if (error.name !== 'AbortError') clear(listBox, errorBox(error)); throw error; }
    } };
  }

  function mount(root, params, route) {
    const key = SECTIONS[route.arg] ? route.arg : 'hostgroups';
    const [, , tabs] = SECTIONS[key];
    const usable = tabs.filter((t) => !t[2] || api.atLeast(t[2]));
    let active = usable.some((t) => t[0] === params.tab) ? params.tab : usable[0][0];
    let child = null;
    const bar = h('div.tabs', { role: 'tablist' }), holder = h('div');
    function open() {
      clear(bar, usable.length > 1 && usable.map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === active), onclick: () => { if (id === active) return; active = id; open(); NOC.app.refresh(true); } }, label)));
      const slot = h('div'); clear(holder, slot);
      child = active === 'history' || active === 'trends' ? mountSeries(slot, active) : active === 'acknowledges' ? mountAcks(slot)
        : active === 'applications' ? mountApplications(slot) : active === 'configuration' ? mountConfiguration(slot) : mountKind(slot, active);
    }
    open();
    clear(root, card(null, [bar, holder]));
    return { refresh: (signal) => child.refresh(signal) };
  }

  NOC.resources = { SECTIONS, KINDS };
  NOC.pages.manage = { title: (route) => { const s = SECTIONS[route?.arg] || SECTIONS.hostgroups; return L(s[0], s[1]); }, mount };
})(window.NOC);
