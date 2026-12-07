/* لوحة التحكم الرئيسية. */
(function (NOC) {
  'use strict';
  const { L, api, fmt, data, charts } = NOC;
  const { h, clear, card, badge, dataTable, loading, errorBox, icon } = NOC.ui;

  function kpi(label, kind, href) {
    const value = h('strong', '—'), sub = h('small');
    return { el: h('a.kpi.' + kind, { href }, h('span', label), value, sub), set(v, s = '') { value.textContent = v; sub.textContent = s; } };
  }

  function mount(root) {
    const kpis = {
      hosts: kpi(L('إجمالي الأجهزة', 'Total devices'), 'info', '#/devices/all'),
      up: kpi(L('أجهزة متاحة', 'Available'), 'good', '#/devices/all?status=up'),
      down: kpi(L('أجهزة غير متاحة', 'Unavailable'), 'bad', '#/devices/all?status=down'),
      problems: kpi(L('مشكلات نشطة', 'Active problems'), 'warn', '#/problems'),
      critical: kpi(L('عالية وكارثية', 'High & disaster'), 'bad', '#/problems?min=4'),
      unack: kpi(L('غير مُقرّة', 'Unacknowledged'), 'gold', '#/problems?ack=no')
    };
    const categories = h('div.device-cards'), severity = h('div', loading()), availability = h('div', loading()), timeline = h('div', loading()), top = h('div', loading());
    const recent = dataTable({ pageSize: 10, emptyText: L('لا توجد أحداث.', 'No events.'), columns: [
      { label: L('الوقت', 'Time'), render: (e) => fmt.dateTime(e.clock) },
      { label: L('الحالة', 'State'), render: (e) => (e.value === '1' ? badge(L('مشكلة', 'Problem'), 'st-down') : badge(L('تعافٍ', 'Resolved'), 'st-up')) },
      { label: L('الخطورة', 'Severity'), render: (e) => (e.value === '1' ? data.severityBadge(e.severity) : '—') },
      { label: L('الجهاز', 'Host'), render: data.hostLinks },
      { label: L('الحدث', 'Event'), dir: 'auto', render: (e) => e.name }
    ] });
    const problems = dataTable({ pageSize: 8, emptyText: L('لا توجد مشكلات نشطة.', 'No active problems.'), onRow: (p) => NOC.problems.openDetails(p), columns: [
      { label: L('الخطورة', 'Severity'), render: (p) => data.severityBadge(p.severity) },
      { label: L('الجهاز', 'Host'), render: data.hostLinks },
      { label: L('المشكلة', 'Problem'), dir: 'auto', render: (p) => p.name },
      { label: L('المدة', 'Age'), render: (p) => fmt.duration(Date.now() / 1000 - p.clock) }
    ] });
    const problemNote = h('div');

    clear(root,
      h('div.kpis', Object.values(kpis).map((k) => k.el)),
      categories,
      h('div.grid.three',
        card(L('المشكلات حسب الخطورة', 'Problems by severity'), severity),
        card(L('توفر الأجهزة', 'Device availability'), availability),
        card(L('الأجهزة الأكثر مشكلات', 'Hosts with most problems'), top)),
      card(L('أحداث المشكلات خلال 24 ساعة', 'Problem events, last 24 hours'), timeline),
      h('div.grid.two',
        card(L('المشكلات والأعطال النشطة', 'Active problems'), [problemNote, problems.el], h('a.btn.small', { href: '#/problems' }, L('عرض الكل', 'View all'))),
        card(L('آخر الأحداث', 'Latest events'), recent.el, h('a.btn.small', { href: '#/events' }, L('عرض الكل', 'View all')))));
    recent.loading(); problems.loading();

    async function loadHosts(signal) {
      try {
        const hosts = await data.inventory({ signal, force: true });
        const count = (s) => hosts.filter((x) => x.state === s).length;
        kpis.hosts.set(hosts.length, L(`${count('disabled')} معطّل · ${count('maintenance')} صيانة`, `${count('disabled')} disabled · ${count('maintenance')} maintenance`));
        kpis.up.set(count('up'), L(`${count('unknown')} غير معروف الحالة`, `${count('unknown')} unknown`));
        kpis.down.set(count('down'));
        charts.donut(availability, Object.entries(data.STATUS).map(([key, s]) => ({ label: data.statusName(key), value: count(key), color: s.color, onClick: () => { location.hash = '#/devices/all?status=' + key; } })));
        clear(categories, data.CATEGORIES.map((c) => {
          const list = hosts.filter((x) => x.category.id === c.id);
          const down = list.filter((x) => x.state === 'down').length;
          return h('a.device-card', { href: '#/devices/' + c.id, class: down ? 'has-down' : '' }, icon(c.icon), h('span', data.categoryName(c.id)), h('strong', list.length),
            h('small', h('b.up', `▲ ${list.filter((x) => x.state === 'up').length}`), h('b.down', `▼ ${down}`)));
        }));
      } catch (error) { if (error.name === 'AbortError') throw error; clear(availability, errorBox(error)); clear(categories, errorBox(error)); throw error; }
    }

    async function loadProblems(signal) {
      try {
        const rows = await data.activeProblems({ suppressed: false }, { signal });
        const plus = rows.truncated ? '+' : '';
        kpis.problems.set(rows.length + plus);
        kpis.critical.set(rows.filter((p) => Number(p.severity) >= 4).length + plus);
        kpis.unack.set(rows.filter((p) => p.acknowledged === '0').length + plus);
        charts.donut(severity, [5, 4, 3, 2, 1, 0].map((s) => ({ label: data.severityName(s), color: data.SEVERITY_COLORS[s], value: rows.filter((p) => Number(p.severity) === s).length, onClick: () => { location.hash = `#/problems?sev=${s}`; } })));
        const byHost = new Map();
        for (const p of rows) for (const host of p.hosts) {
          const entry = byHost.get(host.hostid) || { label: host.name, value: 0, onClick: () => { location.hash = '#/host/' + host.hostid; } };
          entry.value++; byHost.set(host.hostid, entry);
        }
        const list = [...byHost.values()].sort((a, b) => b.value - a.value).slice(0, 6);
        if (list.length) charts.bars(top, list); else clear(top, NOC.ui.empty(L('لا توجد مشكلات نشطة.', 'No active problems.')));
        clear(problemNote, data.truncationNote(rows));
        problems.setRows([...rows].sort((a, b) => b.severity - a.severity || b.clock - a.clock));
      } catch (error) { if (error.name === 'AbortError') throw error; problems.fail(error); clear(severity, errorBox(error)); clear(top, errorBox(error)); throw error; }
    }

    async function loadEvents(signal) {
      try {
        const now = Math.floor(Date.now() / 1000), start = Math.floor(now / 3600) * 3600 - 23 * 3600;
        const [latest, day] = await Promise.all([
          data.triggerEvents({ limit: 30 }, { signal }),
          api.call('event.get', { output: ['clock'], source: 0, object: 0, value: 1, time_from: start, sortfield: ['clock'], sortorder: 'DESC', limit: 10000 }, { signal })]);
        recent.setRows(latest);
        const buckets = Array.from({ length: 24 }, (_, i) => ({ t: start + i * 3600, value: 0 }));
        for (const e of day) { const i = Math.floor((e.clock - start) / 3600); if (buckets[i]) buckets[i].value++; }
        charts.columns(timeline, buckets, 86400);
        if (day.length >= 10000) timeline.append(h('p.note.warn', L('العدد يتجاوز 10000 حدث؛ الرسم يمثل أحدثها فقط.', 'Over 10000 events; the chart shows only the latest.')));
      } catch (error) { if (error.name === 'AbortError') throw error; recent.fail(error); clear(timeline, errorBox(error)); throw error; }
    }

    return {
      async refresh(signal) {
        const results = await Promise.allSettled([loadHosts(signal), loadProblems(signal), loadEvents(signal)]);
        const failed = results.find((r) => r.status === 'rejected');
        if (failed) throw failed.reason;
      }
    };
  }

  NOC.pages.dashboard = { title: () => L('لوحة التحكم', 'Dashboard'), mount };
})(window.NOC);
