/* إدارة الأجهزة ومراقبتها: القوائم حسب الفئة، صفحة الجهاز، الإضافة والتعديل والحذف. */
(function (NOC) {
  'use strict';
  const { L, api, fmt, data } = NOC;
  const { h, clear, button, field, select, card, badge, dataTable, modal, confirmAction, toast, errorBox, loading, empty, toCSV, download, icon } = NOC.ui;

  const INTERFACE_TYPES = [['1', 'Zabbix agent', '10050'], ['2', 'SNMP', '161'], ['3', 'IPMI', '623'], ['4', 'JMX', '12345'], ['0', null, '']];
  const categoryBadge = (host) => h('span', { title: L('مصدر التصنيف: ', 'Classified by: ') + ({ tag: L('وسم device_type', 'device_type tag'), inventory: L('الجرد', 'inventory'), group: L('اسم المجموعة', 'group name'), template: L('اسم القالب', 'template name'), name: L('اسم الجهاز', 'host name'), none: L('غير مصنف', 'unclassified') }[host.category.source]) },
    data.categoryName(host.category.id), host.category.source !== 'tag' && host.category.source !== 'none' && h('sup', ' ≈'));

  const canManage = () => data.userType() >= 2;

  async function problemCounts(signal) {
    const rows = await data.activeProblems({ suppressed: false }, { signal });
    const map = new Map();
    for (const p of rows) for (const x of p.hosts) {
      const entry = map.get(x.hostid) || { count: 0, max: 0 };
      entry.count++; entry.max = Math.max(entry.max, Number(p.severity)); map.set(x.hostid, entry);
    }
    return map;
  }

  /* ---------- نموذج الإضافة / التعديل ---------- */
  async function openForm({ hostid, category } = {}) {
    const body = h('div', loading());
    let build = null;
    modal({ title: hostid ? L('تعديل بيانات الجهاز', 'Edit device') : L('إضافة جهاز', 'Add device'), body, wide: true,
      onSubmit: async () => { if (!build) return false; await build(); return true; } });
    try {
      const proxyFields = api.atLeast('7.0') ? ['proxyid', 'name'] : ['proxyid', 'host'];
      const [groups, templates, proxies, found] = await Promise.all([
        api.call('hostgroup.get', { output: ['groupid', 'name'], sortfield: 'name' }),
        api.call('template.get', { output: ['templateid', 'name'], sortfield: 'name' }),
        api.call('proxy.get', { output: proxyFields }).catch((e) => { if (e.kind === 'permission') return null; throw e; }),
        hostid ? data.fetchHosts({ hostids: [hostid], selectTags: ['tag', 'value'], output: 'extend' }) : Promise.resolve([null])]);
      const host = found[0];
      if (hostid && !host) throw new Error(L('الجهاز غير موجود أو لا تملك صلاحية عليه.', 'Host not found or no permission.'));
      const discovered = host?.flags === '4';
      const iface = host ? data.mainInterface(host) : null;
      const details = iface && !Array.isArray(iface.details) ? iface.details || {} : {};
      const input = (value = '', attrs = {}) => h('input', { type: 'text', dir: 'auto', value, ...attrs });

      const technical = input(host?.host, { dir: 'ltr', maxlength: 128, disabled: discovered });
      const visible = input(host?.name, { maxlength: 128, disabled: discovered });
      const type = select(data.CATEGORIES.map((c) => [c.value, data.categoryName(c.id)]), data.categoryById(host?.category.id || category)?.value || 'other');
      const picker = (items, idKey, chosen, disabled) => {
        const boxes = items.map((item) => ({ id: item[idKey], label: item.name, input: h('input', { type: 'checkbox', checked: chosen.has(item[idKey]), disabled }) }));
        const list = h('div.picker-list', boxes.map((b) => h('label.check', b.input, h('span', { dir: 'auto' }, b.label))));
        const filter = h('input', { type: 'search', placeholder: L('تصفية…', 'Filter…'), oninput: () => {
          const q = filter.value.toLowerCase(); boxes.forEach((b) => { b.input.parentElement.hidden = !b.label.toLowerCase().includes(q); });
        } });
        return { el: h('div.picker', filter, list), values: () => boxes.filter((b) => b.input.checked).map((b) => b.id) };
      };
      const groupPick = picker(groups, 'groupid', new Set((host?.groups || []).map((g) => g.groupid)), discovered);
      const templatePick = picker(templates, 'templateid', new Set((host?.parentTemplates || []).map((t) => t.templateid)), false);

      const ifType = select(INTERFACE_TYPES.map(([v, n]) => [v, n || L('بدون واجهة جديدة', 'No interface')]), iface?.type || (['router', 'switch', 'ap', 'ups', 'camera', 'nvr'].includes(type.value) ? '2' : '1'), null, { disabled: discovered || !!iface });
      const ip = input(iface?.ip, { dir: 'ltr', placeholder: '10.0.0.1', disabled: discovered });
      const dns = input(iface?.dns, { dir: 'ltr', maxlength: 255, disabled: discovered });
      const useip = select([['1', 'IP'], ['0', 'DNS']], iface?.useip || '1', null, { disabled: discovered });
      const port = input(iface?.port || INTERFACE_TYPES.find((t) => t[0] === ifType.value)[2], { dir: 'ltr', inputmode: 'numeric', disabled: discovered });
      const snmpVersion = select([['1', 'SNMPv1'], ['2', 'SNMPv2c'], ['3', 'SNMPv3']], String(details.version || '2'));
      const community = input(details.community || '{$SNMP_COMMUNITY}', { dir: 'ltr' });
      const secName = input(details.securityname, { dir: 'ltr' });
      const secLevel = select([['0', 'noAuthNoPriv'], ['1', 'authNoPriv'], ['2', 'authPriv']], String(details.securitylevel || '2'));
      const authProto = select([['0', 'MD5'], ['1', 'SHA1'], ['3', 'SHA256'], ['5', 'SHA512']], String(details.authprotocol || '3'));
      const authPass = input(details.authpassphrase ?? '{$SNMP_AUTH}', { dir: 'ltr' });
      const privProto = select([['0', 'DES'], ['1', 'AES128'], ['3', 'AES256']], String(details.privprotocol || '1'));
      const privPass = input(details.privpassphrase ?? '{$SNMP_PRIV}', { dir: 'ltr' });
      const v12 = field('SNMP community', community, L('يفضّل استخدام ماكرو بدلاً من النص الصريح.', 'Prefer a macro over clear text.'));
      const v3 = h('div.form-grid', field('Security name', secName), field('Security level', secLevel), field('Auth protocol', authProto), field('Auth passphrase', authPass), field('Priv protocol', privProto), field('Priv passphrase', privPass));
      const snmpBox = h('fieldset', h('legend', 'SNMP'), field(L('الإصدار', 'Version'), snmpVersion), v12, v3);
      const syncSnmp = () => { snmpBox.hidden = ifType.value !== '2' || discovered; v12.hidden = snmpVersion.value === '3'; v3.hidden = snmpVersion.value !== '3'; };
      ifType.addEventListener('change', () => { port.value = INTERFACE_TYPES.find((t) => t[0] === ifType.value)[2]; syncSnmp(); });
      snmpVersion.addEventListener('change', syncSnmp); syncSnmp();

      const status = select([['0', L('مفعّل (مراقب)', 'Enabled')], ['1', L('معطّل', 'Disabled')]], host?.status || '0');
      const monitoredBy = host ? (api.atLeast('7.0') ? (host.monitored_by === '2' ? 'group' : host.proxyid || '0') : host.proxy_hostid || '0') : '0';
      const proxy = proxies && monitoredBy !== 'group' ? select([['0', L('الخادم مباشرة', 'Server')], ...proxies.map((p) => [p.proxyid, p.name || p.host])], monitoredBy) : null;
      const description = h('textarea', { rows: 2, maxlength: 65535, dir: 'auto', value: host?.description || '' });

      clear(body,
        discovered && h('p.note.warn', L('جهاز منشأ بالاكتشاف: يمكن تعديل الحالة والوصف والقوالب ونوع الجهاز فقط (ضمن ما يسمح به الخادم).', 'Discovered host: only status, description, templates and device type are editable.')),
        h('div.form-grid', field(L('الاسم التقني *', 'Technical name *'), technical, L('أحرف إنجليزية وأرقام ومسافة و . _ -', 'Letters, digits, space, . _ -')), field(L('الاسم الظاهر', 'Visible name'), visible), field(L('نوع الجهاز', 'Device type'), type, L('يُحفظ كوسم device_type.', 'Stored as the device_type tag.')), field(L('الحالة', 'Status'), status),
          proxy && field(L('المراقبة بواسطة', 'Monitored by'), proxy)),
        h('div.form-grid', field(L('المجموعات *', 'Groups *'), groupPick.el), field(L('القوالب', 'Templates'), templatePick.el, hostid && L('إلغاء تحديد قالب يفك ربطه وتبقى عناصره على الجهاز.', 'Unticking unlinks a template; its items remain on the host.'))),
        h('fieldset', h('legend', L('الواجهة الرئيسية', 'Main interface')), h('div.form-grid', field(L('نوع الواجهة', 'Type'), ifType), field('IP', ip), field('DNS', dns), field(L('الاتصال عبر', 'Connect to'), useip), field(L('المنفذ', 'Port'), port))),
        snmpBox, field(L('الوصف', 'Description'), description));

      const validateInterface = () => {
        const v4 = /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/;
        const address = ip.value.trim(), name = dns.value.trim();
        const macro = (s) => /^\{[$A-Z#]/.test(s);
        if (useip.value === '1' && !(v4.test(address) || (address.includes(':') && /^[0-9a-f:.]+$/i.test(address)) || macro(address))) throw new Error(L('عنوان IP غير صالح.', 'Invalid IP address.'));
        if (useip.value === '0' && !(/^[A-Za-z0-9._-]+$/.test(name) || macro(name))) throw new Error(L('اسم DNS غير صالح.', 'Invalid DNS name.'));
        const p = port.value.trim();
        if (!(macro(p) || (/^\d+$/.test(p) && +p >= 1 && +p <= 65535))) throw new Error(L('رقم المنفذ غير صالح.', 'Invalid port.'));
        const result = { type: Number(ifType.value), main: 1, useip: Number(useip.value), ip: address, dns: name, port: p };
        if (ifType.value === '2') {
          const d = { version: Number(snmpVersion.value), bulk: Number(details.bulk ?? 1) };
          if (d.version === 3) {
            Object.assign(d, { securityname: secName.value.trim(), securitylevel: Number(secLevel.value), contextname: details.contextname || '' });
            if (d.securitylevel >= 1) Object.assign(d, { authprotocol: Number(authProto.value), authpassphrase: authPass.value });
            if (d.securitylevel >= 2) Object.assign(d, { privprotocol: Number(privProto.value), privpassphrase: privPass.value });
          } else {
            if (!community.value.trim()) throw new Error(L('أدخل SNMP community.', 'Enter the SNMP community.'));
            d.community = community.value.trim();
          }
          if (details.max_repetitions !== undefined && d.version !== 1) d.max_repetitions = Number(details.max_repetitions);
          result.details = d;
        }
        return result;
      };

      build = async () => {
        const tags = (host?.tags || []).filter((t) => t.tag.toLowerCase() !== 'device_type').map(({ tag, value }) => ({ tag, value }));
        tags.push({ tag: 'device_type', value: type.value });
        const params = { status: Number(status.value), description: description.value, tags, templates: templatePick.values().map((templateid) => ({ templateid })) };
        let newInterface = null;
        if (!discovered) {
          const name = technical.value.trim();
          if (!/^[A-Za-z0-9._ -]{1,128}$/.test(name)) throw new Error(L('الاسم التقني مطلوب ويقبل الأحرف الإنجليزية والأرقام والمسافة و . _ - فقط.', 'Technical name is required: letters, digits, space, . _ - only.'));
          const chosen = groupPick.values();
          if (!chosen.length) throw new Error(L('اختر مجموعة واحدة على الأقل.', 'Select at least one group.'));
          Object.assign(params, { host: name, name: visible.value.trim() || name, groups: chosen.map((groupid) => ({ groupid })) });
          if (ifType.value !== '0' && (iface || ip.value.trim() || dns.value.trim())) newInterface = validateInterface();
          if (proxy && proxy.value !== monitoredBy) {
            if (api.atLeast('7.0')) Object.assign(params, proxy.value === '0' ? { monitored_by: 0 } : { monitored_by: 1, proxyid: proxy.value });
            else params.proxy_hostid = proxy.value;
          } else if (proxy && !hostid && proxy.value !== '0') Object.assign(params, api.atLeast('7.0') ? { monitored_by: 1, proxyid: proxy.value } : { proxy_hostid: proxy.value });
        } else { delete params.tags; params.tags = tags; }

        const save = async () => {
          if (!hostid) {
            if (newInterface) params.interfaces = [newInterface];
            await api.call('host.create', params);
          } else {
            await api.call('host.update', { hostid, ...params });
            if (newInterface) {
              try {
                if (iface) { const { type: _t, main: _m, ...changes } = newInterface; await api.call('hostinterface.update', { interfaceid: iface.interfaceid, ...changes }); }
                else await api.call('hostinterface.create', { hostid, ...newInterface });
              } catch (error) { error.message = L('حُفظت بيانات الجهاز، لكن فشل حفظ الواجهة: ', 'Host saved, but saving the interface failed: ') + error.message; throw error; }
            }
          }
          data.invalidate();
          toast(L('تم حفظ الجهاز على خادم Zabbix.', 'Device saved on the Zabbix server.'));
          NOC.app.refresh(true);
        };
        if (!hostid) return save();
        const removed = (host.parentTemplates || []).filter((t) => !params.templates.some((x) => x.templateid === t.templateid));
        confirmAction({ title: L('تأكيد التعديل', 'Confirm changes'), danger: removed.length > 0, message: L(`سيتم تعديل الجهاز «${host.name}» على الخادم.`, `The host "${host.name}" will be modified on the server.`) + (removed.length ? L(` سيُفك ربط القوالب: ${removed.map((t) => t.name).join('، ')}`, ` Templates to unlink: ${removed.map((t) => t.name).join(', ')}`) : ''), onConfirm: save });
      };
    } catch (error) { clear(body, errorBox(error)); }
  }

  function remove(host, after) {
    confirmAction({ title: L('حذف جهاز', 'Delete device'), submitLabel: L('حذف نهائي', 'Delete permanently'),
      message: L(`سيحذف الخادم الجهاز «${host.name}» مع عناصره ومشغّلاته وبياناته. لا يمكن التراجع.`, `The server will delete "${host.name}" with its items, triggers and data. This cannot be undone.`),
      typeToConfirm: host.host,
      onConfirm: async () => { await api.call('host.delete', [host.hostid]); data.invalidate(); toast(L('تم حذف الجهاز.', 'Device deleted.')); after?.(); } });
  }

  /* ---------- قائمة الأجهزة ---------- */
  function mountList(root, params, route) {
    const category = data.categoryById(route.arg) ? route.arg : null;
    let hosts = [], counts = new Map();
    const filters = { text: params.q || '', status: params.status || '', group: '', problems: false };
    const summary = h('div.chips'), groupSlot = h('span'), note = h('div');
    const table = dataTable({ onRow: (x) => { location.hash = '#/host/' + x.hostid; }, emptyText: L('لا توجد أجهزة مطابقة.', 'No matching devices.'), columns: [
      { label: L('الحالة', 'Status'), sort: (x) => ['down', 'unknown', 'maintenance', 'up', 'disabled'].indexOf(x.state), render: (x) => data.statusBadge(x.state) },
      { label: L('الجهاز', 'Device'), sort: (x) => x.name, render: (x) => h('a.host-link', { href: '#/host/' + x.hostid, dir: 'auto' }, x.name) },
      { label: L('عنوان IP', 'IP address'), dir: 'ltr', text: (x) => x.address || '—' },
      ...(category ? [] : [{ label: L('النوع', 'Type'), sort: (x) => data.categoryName(x.category.id), render: categoryBadge }]),
      { label: L('المجموعات', 'Groups'), text: (x) => x.groups.map((g) => g.name).join('، ') },
      { label: L('المشكلات', 'Problems'), sort: (x) => { const c = counts.get(x.hostid); return c ? c.max * 10000 + c.count : -1; }, render: (x) => { const c = counts.get(x.hostid); return c ? h('a', { href: '#/host/' + x.hostid }, badge(String(c.count), 'sev' + c.max)) : '0'; } },
      { label: L('إجراءات', 'Actions'), render: (x) => h('div.actions',
        h('a.btn.small', { href: '#/performance?host=' + x.hostid }, L('الأداء', 'Metrics')),
        canManage() && button(L('تعديل', 'Edit'), () => openForm({ hostid: x.hostid }), 'small'),
        canManage() && button(L('حذف', 'Delete'), () => remove(x, () => NOC.app.refresh(true)), 'small.danger')) }
    ] });

    const matching = () => {
      const q = filters.text.trim().toLowerCase();
      return hosts.filter((x) => (!filters.group || x.groups.some((g) => g.groupid === filters.group)) && (!filters.problems || counts.has(x.hostid))
        && (!q || [x.name, x.host, x.address, ...(x.interfaces || []).flatMap((i) => [i.ip, i.dns]), ...x.groups.map((g) => g.name)].join(' ').toLowerCase().includes(q)));
    };
    function draw() {
      const base = matching();
      clear(summary, Object.keys(data.STATUS).map((s) => h('button.chip.st-' + s, { type: 'button', 'aria-pressed': String(filters.status === s), onclick: () => { filters.status = filters.status === s ? '' : s; draw(); } }, data.statusName(s), h('b', base.filter((x) => x.state === s).length))));
      table.setRows(base.filter((x) => !filters.status || x.state === filters.status));
    }
    function drawGroups() {
      const all = new Map(hosts.flatMap((x) => x.groups.map((g) => [g.groupid, g.name])));
      if (filters.group && !all.has(filters.group)) filters.group = '';
      clear(groupSlot, select([['', L('كل المجموعات', 'All groups')], ...[...all].sort((a, b) => a[1].localeCompare(b[1]))], filters.group, (v) => { filters.group = v; draw(); }, { 'aria-label': L('المجموعة', 'Group') }));
    }

    clear(root, card(null, [
      h('div.toolbar',
        h('input', { type: 'search', value: filters.text, placeholder: L('بحث بالاسم أو IP أو المجموعة…', 'Search name, IP or group…'), oninput: (e) => { filters.text = e.target.value; draw(); } }),
        groupSlot,
        h('label.check', h('input', { type: 'checkbox', onchange: (e) => { filters.problems = e.target.checked; draw(); } }), L('ذات مشكلات فقط', 'With problems only')),
        canManage() && button(L('+ إضافة جهاز', '+ Add device'), () => openForm({ category }), 'primary'),
        button(L('تصدير CSV', 'Export CSV'), () => download(`devices-${category || 'all'}.csv`, toCSV(
          [L('الحالة', 'Status'), L('الجهاز', 'Device'), 'IP', L('النوع', 'Type'), L('المجموعات', 'Groups'), L('المشكلات', 'Problems')],
          matching().filter((x) => !filters.status || x.state === filters.status).map((x) => [data.statusName(x.state), x.name, x.address, data.categoryName(x.category.id), x.groups.map((g) => g.name).join(' | '), counts.get(x.hostid)?.count || 0])), 'text/csv;charset=utf-8'))),
      summary, note, table.el,
      category && h('p.hint', L('التصنيف: وسم الجهاز device_type، وإن لم يوجد فمن الجرد أو أسماء المجموعات والقوالب والجهاز (≈ تصنيف تقديري).', 'Classification: the device_type host tag, otherwise inventory, group, template and host names (≈ means inferred).'))]));
    table.loading();

    return {
      async refresh(signal) {
        try {
          const all = await data.inventory({ signal, force: true });
          hosts = category ? all.filter((x) => x.category.id === category) : all;
          drawGroups(); draw();
        } catch (error) { if (error.name !== 'AbortError') table.fail(error); throw error; }
        try { counts = await problemCounts(signal); clear(note); draw(); }
        catch (error) { if (error.name !== 'AbortError') clear(note, errorBox(error)); throw error; }
      }
    };
  }

  /* ---------- صفحة جهاز ---------- */
  function mountHost(root, params, route) {
    const hostid = route.arg;
    const head = h('div', loading()), metrics = h('div', loading()), current = h('div', loading()), failures = h('div', loading());
    const history = dataTable({ pageSize: 15, emptyText: L('لا توجد أعطال مسجلة خلال 30 يوماً.', 'No failures recorded in 30 days.'), onRow: (e) => NOC.problems.openDetails(e), columns: [
      { label: L('وقت العطل', 'Started'), sort: (e) => Number(e.clock), render: (e) => fmt.dateTime(e.clock) },
      { label: L('التعافي', 'Recovered'), render: (e) => (e.recoveredAt ? fmt.dateTime(e.recoveredAt) : badge(L('نشط', 'Active'), 'st-down')) },
      { label: L('المدة', 'Duration'), sort: (e) => (e.recoveredAt || Date.now() / 1000) - e.clock, render: (e) => fmt.duration((e.recoveredAt || Date.now() / 1000) - e.clock) },
      { label: L('الخطورة', 'Severity'), sort: (e) => Number(e.severity), render: (e) => data.severityBadge(e.severity) },
      { label: L('العطل', 'Failure'), dir: 'auto', text: (e) => e.name }
    ] });
    clear(root, head, card(L('مؤشرات الأداء الحالية', 'Current performance indicators'), metrics, h('a.btn.small', { href: '#/performance?host=' + encodeURIComponent(hostid) }, L('الرسوم البيانية', 'Charts'))),
      card(L('المشكلات النشطة', 'Active problems'), current), card(L('تاريخ الأعطال (30 يوماً)', 'Failure history (30 days)'), failures));

    return {
      async refresh(signal) {
        const loadHost = async () => {
          const [host] = await data.fetchHosts({ hostids: [hostid] }, { signal });
          if (!host) { clear(head, errorBox(new Error(L('الجهاز غير موجود أو لا تملك صلاحية عليه.', 'Host not found or no permission.')))); return; }
          const info = [[L('الاسم التقني', 'Technical name'), host.host], [L('النوع', 'Type'), categoryBadge(host)], [L('المجموعات', 'Groups'), host.groups.map((g) => badge(g.name))],
            [L('القوالب', 'Templates'), host.parentTemplates.length ? host.parentTemplates.map((t) => badge(t.name)) : '—'],
            [L('الواجهات', 'Interfaces'), host.interfaces.length ? host.interfaces.map((i) => h('div', h('code', { dir: 'ltr' }, `${INTERFACE_TYPES.find((t) => t[0] === i.type)?.[1] || i.type} ${data.interfaceAddress(i)}:${i.port}`), ' ', data.statusBadge(i.available === '1' ? 'up' : i.available === '2' ? 'down' : 'unknown'), i.error && h('small.err', { dir: 'ltr' }, ' ' + i.error))) : '—'],
            [L('الوسوم', 'Tags'), host.tags.length ? host.tags.map((t) => badge(t.tag + (t.value ? ': ' + t.value : ''))) : '—'], [L('الوصف', 'Description'), host.description || '—']];
          clear(head, card(h('span', icon(data.categoryById(host.category.id).icon), ' ', h('bdi', host.name)),
            h('dl.info', info.map(([k, v]) => h('div', h('dt', k), h('dd', { dir: 'auto' }, v)))),
            [data.statusBadge(host.state), canManage() && button(L('تعديل', 'Edit'), () => openForm({ hostid }), 'small'),
              canManage() && button(L('حذف', 'Delete'), () => remove(host, () => { location.hash = '#/devices/all'; }), 'small.danger')]));
        };
        const loadMetrics = async () => {
          try {
            const list = await NOC.graphs.hostMetrics(hostid, { signal });
            const rows = list.filter((m) => m.items.length);
            clear(metrics, rows.length ? h('div.metric-grid', rows.flatMap((m) => m.items.slice(0, 6).map((item) => h('div.metric', h('span', m.title), h('strong', { dir: 'ltr' }, item.lastclock === '0' ? '—' : NOC.graphs.displayValue(m, item)), h('small', { dir: 'auto' }, NOC.graphs.itemLabel(m, item)), h('em', item.lastclock === '0' ? L('لا توجد قيمة', 'No value') : fmt.dateTime(item.lastclock))))))
              : empty(L('لا توجد عناصر أداء معروفة على هذا الجهاز. اربط قالباً مناسباً.', 'No recognised performance items. Link a suitable template.')));
          } catch (error) { if (error.name !== 'AbortError') clear(metrics, errorBox(error)); throw error; }
        };
        const loadProblems = async () => {
          try {
            const rows = await data.activeProblems({ hostids: [hostid], suppressed: false }, { signal });
            clear(current, rows.length ? h('ul.problem-list', rows.map((p) => h('li', data.severityBadge(p.severity), h('button.linklike', { type: 'button', dir: 'auto', onclick: () => NOC.problems.openDetails(p) }, p.name), h('small', fmt.duration(Date.now() / 1000 - p.clock))))) : empty(L('لا توجد مشكلات نشطة.', 'No active problems.')));
          } catch (error) { if (error.name !== 'AbortError') clear(current, errorBox(error)); throw error; }
        };
        const loadHistory = async () => {
          if (!history.el.isConnected) { clear(failures, history.el); history.loading(); }
          try { history.setRows(await data.triggerEvents({ hostids: [hostid], value: 1, time_from: Math.floor(Date.now() / 1000) - 30 * 86400 }, { signal })); }
          catch (error) { if (error.name !== 'AbortError') history.fail(error); throw error; }
        };
        const results = await Promise.allSettled([loadHost(), loadMetrics(), loadProblems(), loadHistory()]);
        const failed = results.find((r) => r.status === 'rejected');
        if (failed) { if (head.querySelector('.loading')) clear(head, errorBox(failed.reason)); throw failed.reason; }
      }
    };
  }

  NOC.hosts = { openForm, remove };
  NOC.pages.devices = { title: (route) => { const c = data.categoryById(route?.arg); return c ? L(c.ar, c.en) : L('جميع الأجهزة', 'All devices'); }, mount: mountList };
  NOC.pages.host = { title: () => L('تفاصيل الجهاز', 'Device details'), mount: mountHost };
})(window.NOC);
