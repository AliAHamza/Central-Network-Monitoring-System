/* سجل الأحداث والإقرارات. */
(function (NOC) {
  'use strict';
  const { L, fmt, data } = NOC;
  const { h, clear, button, select, card, badge, dataTable, toCSV, download } = NOC.ui;

  function mount(root, params) {
    let rows = [];
    const filters = { hours: 24, value: params.value ?? '', ack: params.ack === 'yes', text: '' };
    const note = h('div');
    const table = dataTable({ onRow: (e) => NOC.problems.openDetails(e.value === '1' ? e : { ...e }), emptyText: L('لا توجد أحداث مطابقة.', 'No matching events.'), columns: [
      { label: L('الوقت', 'Time'), sort: (e) => Number(e.clock), render: (e) => fmt.dateTime(e.clock) },
      { label: L('الحالة', 'State'), sort: (e) => e.value, render: (e) => (e.value === '1' ? badge(L('مشكلة', 'Problem'), 'st-down') : badge(L('تعافٍ', 'Resolved'), 'st-up')) },
      { label: L('الخطورة', 'Severity'), sort: (e) => Number(e.severity), render: (e) => (e.value === '1' ? data.severityBadge(e.severity) : '—') },
      { label: L('الجهاز', 'Host'), sort: data.hostNames, render: data.hostLinks },
      { label: L('الحدث', 'Event'), dir: 'auto', text: (e) => e.name },
      { label: L('الإقرارات', 'Acknowledges'), sort: (e) => (e.acknowledges || []).length, render: (e) => {
        const list = e.acknowledges || [];
        if (!list.length) return '—';
        const last = list[0];
        return h('span', { title: list.map((a) => `${a.username || a.userid}: ${a.message || NOC.problems.actionNames(a.action)}`).join('\n') }, badge(String(list.length), 'info'), ' ', last.message || NOC.problems.actionNames(last.action));
      } }
    ] });

    const matching = () => {
      const q = filters.text.trim().toLowerCase();
      return rows.filter((e) => (!filters.ack || (e.acknowledges || []).length) && (!q || `${e.name} ${data.hostNames(e)}`.toLowerCase().includes(q)));
    };
    const draw = () => table.setRows(matching());

    clear(root, card(null, [h('div.toolbar',
      h('input', { type: 'search', placeholder: L('بحث…', 'Search…'), oninput: (e) => { filters.text = e.target.value; draw(); } }),
      select([['1', L('آخر ساعة', 'Last hour')], ['24', L('آخر 24 ساعة', 'Last 24 h')], ['168', L('آخر 7 أيام', 'Last 7 days')], ['720', L('آخر 30 يوماً', 'Last 30 days')]], '24', (v) => { filters.hours = Number(v); NOC.app.refresh(true); }, { 'aria-label': L('الفترة', 'Period') }),
      select([['', L('كل الأحداث', 'All events')], ['1', L('مشكلات', 'Problems')], ['0', L('تعافٍ', 'Recoveries')]], filters.value, (v) => { filters.value = v; NOC.app.refresh(true); }, { 'aria-label': L('النوع', 'Type') }),
      h('label.check', h('input', { type: 'checkbox', checked: filters.ack, onchange: (e) => { filters.ack = e.target.checked; draw(); } }), L('ذات إقرارات فقط', 'With acknowledges only')),
      button(L('تصدير CSV', 'Export CSV'), () => download('events.csv', toCSV(
        [L('الوقت', 'Time'), L('الحالة', 'State'), L('الخطورة', 'Severity'), L('الجهاز', 'Host'), L('الحدث', 'Event'), L('الإقرارات', 'Acknowledges')],
        matching().map((e) => [fmt.dateTime(e.clock), e.value === '1' ? 'PROBLEM' : 'RESOLVED', e.value === '1' ? data.severityName(e.severity) : '', data.hostNames(e), e.name, (e.acknowledges || []).map((a) => a.message).filter(Boolean).join(' | ')])), 'text/csv;charset=utf-8'))),
      note, table.el]));
    table.loading();

    return {
      async refresh(signal) {
        try {
          const query = { time_from: Math.floor(Date.now() / 1000) - filters.hours * 3600 };
          if (filters.value !== '') query.value = Number(filters.value);
          rows = await data.triggerEvents(query, { signal });
          clear(note, data.truncationNote(rows)); draw();
        } catch (error) { if (error.name !== 'AbortError') table.fail(error); throw error; }
      }
    };
  }

  NOC.pages.events = { title: () => L('الأحداث', 'Events'), mount };
})(window.NOC);
