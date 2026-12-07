/* مركز مراقبة الأعطال: النشطة والسابقة، التفاصيل، والإقرار. */
(function (NOC) {
  'use strict';
  const { L, api, fmt, data } = NOC;
  const { h, clear, button, field, select, card, badge, dataTable, modal, confirmAction, toast, errorBox, loading } = NOC.ui;

  const ACTION = { close: 1, ack: 2, message: 4, severity: 8, unack: 16 };
  const now = () => Math.floor(Date.now() / 1000);

  function actionNames(bits) {
    const n = Number(bits);
    return [[1, L('إغلاق', 'Close')], [2, L('إقرار', 'Acknowledge')], [4, L('رسالة', 'Message')], [8, L('تغيير الخطورة', 'Severity change')], [16, L('إلغاء الإقرار', 'Unacknowledge')], [32, L('كتم', 'Suppress')], [64, L('إلغاء الكتم', 'Unsuppress')], [128, L('سبب', 'Cause')], [256, L('عرض', 'Symptom')]]
      .filter(([bit]) => n & bit).map(([, name]) => name).join('، ');
  }

  /** نموذج الإقرار لمشكلة أو أكثر. */
  function acknowledge(rows, done) {
    const closable = rows.every((r) => r.trigger?.manual_close === '1' && !r.recoveredAt);
    const check = (label, checked, disabled) => { const input = h('input', { type: 'checkbox', checked, disabled }); return { input, el: h('label.check', input, label) }; };
    const allAcked = rows.every((r) => r.acknowledged === '1');
    const ack = check(allAcked ? L('إلغاء تأكيد الاستلام', 'Remove acknowledgement') : L('تأكيد استلام المشكلة', 'Acknowledge'), !allAcked);
    const close = check(L('إغلاق المشكلة (يتطلب سماح المشغّل بالإغلاق اليدوي)', 'Close problem (trigger must allow manual close)'), false, !closable);
    const message = h('textarea', { rows: 3, maxlength: 2048, dir: 'auto' });
    const severity = select([['', L('دون تغيير', 'Unchanged')], ...[0, 1, 2, 3, 4, 5].map((s) => [String(s), data.severityName(s)])], '');
    modal({ title: L(`تحديث ${rows.length} مشكلة`, `Update ${rows.length} problem(s)`), submitLabel: L('إرسال إلى Zabbix', 'Send to Zabbix'),
      body: [h('ul.plain', rows.slice(0, 8).map((r) => h('li', { dir: 'auto' }, `${data.hostNames(r)} — ${r.name}`)), rows.length > 8 && h('li', '…')),
        ack.el, close.el, field(L('رسالة / ملاحظة', 'Message'), message), field(L('الخطورة', 'Severity'), severity),
        h('p.hint', L('يعتمد التنفيذ على صلاحيات دور المستخدم في Zabbix.', 'Execution depends on the Zabbix user role permissions.'))],
      onSubmit: async () => {
        let action = 0;
        const params = { eventids: rows.map((r) => r.eventid) };
        if (ack.input.checked) action |= allAcked ? ACTION.unack : ACTION.ack;
        if (close.input.checked) action |= ACTION.close;
        if (message.value.trim()) { action |= ACTION.message; params.message = message.value.trim(); }
        if (severity.value !== '') { action |= ACTION.severity; params.severity = Number(severity.value); }
        if (!action) throw new Error(L('اختر إجراءً واحداً على الأقل.', 'Choose at least one action.'));
        const run = async () => {
          await api.call('event.acknowledge', { ...params, action });
          toast(L('تم تنفيذ الإجراء.', 'Action applied.'));
          done?.(); NOC.app.refresh();
        };
        if (action & ACTION.close) {
          confirmAction({ title: L('تأكيد إغلاق المشكلة', 'Confirm problem closure'), message: L(`سيتم طلب إغلاق ${rows.length} مشكلة على الخادم.`, `Closing ${rows.length} problem(s) on the server.`), onConfirm: run });
          return true;
        }
        await run();
        return true;
      } });
  }

  async function openDetails(row) {
    const body = h('div', loading());
    const view = modal({ title: L('تفاصيل المشكلة', 'Problem details'), body, wide: true });
    try {
      const [events, triggers] = await Promise.all([
        data.triggerEvents({ eventids: [row.eventid], limit: 1 }),
        data.triggersFor([row.objectid])]);
      const event = events[0] || row;
      const trigger = triggers.get(row.objectid) || row.trigger;
      const full = { ...event, trigger, hosts: event.hosts?.length ? event.hosts : row.hosts };
      const history = await data.triggerEvents({ objectids: [row.objectid], value: 1, limit: 20 });
      const info = [[L('الجهاز المتأثر', 'Affected host'), data.hostLinks(full)], [L('الخطورة', 'Severity'), data.severityBadge(event.severity)],
        [L('وقت الحدوث', 'Started'), fmt.dateTime(event.clock)], [L('وقت التعافي', 'Recovered'), event.recoveredAt ? fmt.dateTime(event.recoveredAt) : L('ما زالت نشطة', 'Still active')],
        [L('المدة', 'Duration'), fmt.duration((event.recoveredAt || now()) - event.clock)], [L('المشغّل', 'Trigger'), trigger?.description || '—'],
        [L('الوصف', 'Description'), trigger?.comments || L('لا يوجد وصف في المشغّل.', 'The trigger has no description.')],
        [L('البيانات التشغيلية', 'Operational data'), event.opdata || '—'],
        [L('الوسوم', 'Tags'), (event.tags || []).map((t) => badge(t.tag + (t.value ? ': ' + t.value : '')))], ['Event ID', event.eventid]];
      clear(body, h('h3', { dir: 'auto' }, event.name), h('dl.info', info.map(([k, v]) => h('div', h('dt', k), h('dd', { dir: 'auto' }, v)))),
        data.canCall('event.acknowledge') && h('div.actions', button(L('تأكيد الاستلام / تحديث', 'Acknowledge / update'), () => { view.close(); acknowledge([full]); }, 'primary')),
        h('h3', L('سجل الإقرارات', 'Acknowledgements')),
        (event.acknowledges || []).length ? h('ul.timeline', event.acknowledges.map((a) => h('li', h('b', fmt.dateTime(a.clock)), ' ', a.username || a.alias || `#${a.userid}`, ' — ', actionNames(a.action), a.message && h('p', { dir: 'auto' }, a.message)))) : h('p.hint', L('لا توجد إقرارات.', 'None.')),
        h('h3', L('تكرار هذه المشكلة سابقاً', 'Previous occurrences')),
        h('ul.timeline', history.map((e) => h('li', fmt.dateTime(e.clock), ' → ', e.recoveredAt ? `${fmt.dateTime(e.recoveredAt)} (${fmt.duration(e.recoveredAt - e.clock)})` : L('نشطة', 'active')))));
    } catch (error) { clear(body, errorBox(error)); }
  }

  function mount(root, params) {
    let tab = params.tab === 'history' ? 'history' : 'active', rows = [];
    const filters = { sev: params.sev ?? '', min: params.min ?? '', ack: params.ack ?? '', text: params.q ?? '', days: 7, suppressed: false };
    const selected = new Set();
    const tabs = h('div.tabs', { role: 'tablist' });
    const chips = h('div.chips'), note = h('div'), toolbar = h('div.toolbar'), holder = h('div');
    const bulk = button('', () => acknowledge(rows.filter((r) => selected.has(r.eventid)), () => { selected.clear(); }), 'primary', { hidden: true });
    let table;

    const search = h('input', { type: 'search', placeholder: L('بحث بالجهاز أو المشكلة…', 'Search host or problem…'), value: filters.text, oninput: (e) => { filters.text = e.target.value; draw(); } });

    function columns() {
      const cols = [
        { label: L('الخطورة', 'Severity'), sort: (p) => Number(p.severity), render: (p) => data.severityBadge(p.severity) },
        { label: L('التاريخ والوقت', 'Date & time'), sort: (p) => Number(p.clock), render: (p) => fmt.dateTime(p.clock) },
        { label: L('الجهاز المتأثر', 'Affected host'), sort: data.hostNames, render: data.hostLinks },
        { label: L('وصف المشكلة', 'Problem'), dir: 'auto', text: (p) => p.name },
        { label: L('المدة', 'Duration'), sort: (p) => (p.recoveredAt || now()) - p.clock, render: (p) => fmt.duration((p.recoveredAt || now()) - p.clock) },
        { label: L('الاستلام', 'Ack'), render: (p) => (p.acknowledged === '1' ? badge(L('مُقرّة', 'Yes'), 'st-up') : badge(L('لا', 'No'))) }];
      if (tab === 'history') cols.splice(4, 0, { label: L('التعافي', 'Recovered'), sort: (p) => p.recoveredAt || Infinity, render: (p) => (p.recoveredAt ? fmt.dateTime(p.recoveredAt) : badge(L('نشطة', 'Active'), 'st-down')) });
      if (data.canCall('event.acknowledge')) cols.unshift({ label: L('تحديد', 'Select'), render: (p) => h('input', { type: 'checkbox', checked: selected.has(p.eventid), 'aria-label': L('تحديد', 'Select'), onchange: (e) => { e.target.checked ? selected.add(p.eventid) : selected.delete(p.eventid); drawBulk(); } }) });
      return cols;
    }
    function drawBulk() { bulk.hidden = !selected.size; bulk.textContent = L(`تأكيد استلام المحدد (${selected.size})`, `Acknowledge selected (${selected.size})`); }

    function draw() {
      const q = filters.text.trim().toLowerCase();
      const base = rows.filter((p) => (filters.ack === '' || (filters.ack === 'yes') === (p.acknowledged === '1'))
        && (filters.min === '' || Number(p.severity) >= Number(filters.min))
        && (!q || `${p.name} ${data.hostNames(p)}`.toLowerCase().includes(q)));
      clear(chips, [5, 4, 3, 2, 1, 0].map((s) => h('button.chip.sev' + s, { type: 'button', 'aria-pressed': String(filters.sev === String(s)), onclick: () => { filters.sev = filters.sev === String(s) ? '' : String(s); filters.min = ''; draw(); } },
        data.severityName(s), h('b', base.filter((p) => Number(p.severity) === s).length))));
      table.setRows(base.filter((p) => filters.sev === '' || Number(p.severity) === Number(filters.sev)));
      drawBulk();
    }

    function layout() {
      table = dataTable({ columns: columns(), onRow: openDetails, emptyText: tab === 'active' ? L('لا توجد مشكلات نشطة مطابقة.', 'No matching active problems.') : L('لا توجد مشكلات في هذه الفترة.', 'No problems in this period.') });
      clear(holder, table.el); table.loading();
      clear(tabs, [['active', L('المشكلات النشطة', 'Active problems')], ['history', L('المشكلات السابقة', 'Problem history')]].map(([id, label]) =>
        h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === id), onclick: () => { if (tab === id) return; tab = id; rows = []; selected.clear(); layout(); NOC.app.refresh(true); } }, label)));
      clear(toolbar, search,
        select([['', L('كل حالات الاستلام', 'Any ack state')], ['no', L('غير مُقرّة', 'Unacknowledged')], ['yes', L('مُقرّة', 'Acknowledged')]], filters.ack, (v) => { filters.ack = v; draw(); }, { 'aria-label': L('الاستلام', 'Ack') }),
        tab === 'history' ? select([['1', L('آخر 24 ساعة', 'Last 24 h')], ['7', L('آخر 7 أيام', 'Last 7 days')], ['30', L('آخر 30 يوماً', 'Last 30 days')], ['90', L('آخر 90 يوماً', 'Last 90 days')]], String(filters.days), (v) => { filters.days = Number(v); NOC.app.refresh(true); }, { 'aria-label': L('الفترة', 'Period') })
          : h('label.check', h('input', { type: 'checkbox', checked: filters.suppressed, onchange: (e) => { filters.suppressed = e.target.checked; NOC.app.refresh(true); } }), L('إظهار المكتومة (صيانة)', 'Show suppressed')),
        bulk);
    }

    layout();
    clear(root, card(null, [tabs, toolbar, chips, note, holder]));

    return {
      async refresh(signal) {
        const current = tab;
        try {
          const result = current === 'active'
            ? await data.activeProblems(filters.suppressed ? {} : { suppressed: false }, { signal })
            : await data.triggerEvents({ value: 1, time_from: now() - filters.days * 86400 }, { signal });
          if (current === 'history' && result.length) {
            const triggers = await data.triggersFor(result.map((e) => e.objectid), {}, { signal });
            for (const e of result) e.trigger = triggers.get(e.objectid);
          }
          if (current !== tab) return;
          rows = result;
          for (const id of selected) if (!rows.some((r) => r.eventid === id)) selected.delete(id);
          clear(note, data.truncationNote(result));
          draw();
        } catch (error) { if (error.name !== 'AbortError') table.fail(error); throw error; }
      }
    };
  }

  NOC.problems = { openDetails, acknowledge, actionNames };
  NOC.pages.problems = { title: () => L('مركز الأعطال', 'Problem center'), mount };
})(window.NOC);
