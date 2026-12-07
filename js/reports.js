/* التقارير: تُولّد عند الطلب من بيانات Zabbix الفعلية، وتُصدّر CSV أو تُطبع. */
(function (NOC) {
  'use strict';
  const { L, api, fmt, data, graphs } = NOC;
  const { h, clear, button, field, select, card, dataTable, loading, errorBox, toCSV, download } = NOC.ui;

  const seconds = (s) => fmt.duration(s);
  const stamp = (unix) => (unix ? fmt.dateTime(unix) : '');
  const MAX_ITEMS = 300;

  /** min/avg/max لعنصر في الفترة: من Trends (مرجّحة بعدد القيم) وإلا من History. */
  async function statistics(item, from, till, signal) {
    const r = await graphs.series(item, from, till, { signal, prefer: 'trends' });
    if (!r.points.length) return null;
    let min = Infinity, max = -Infinity, sum = 0, n = 0;
    for (const p of r.points) {
      const w = p.n || 1;
      min = Math.min(min, p.min ?? p.v); max = Math.max(max, p.max ?? p.v); sum += p.v * w; n += w;
    }
    return { min, max, avg: sum / n, source: r.source + (r.truncated ? ' *' : '') };
  }

  /** مدة اتحاد الفترات (حتى لا تُحسب الانقطاعات المتداخلة مرتين). */
  function unionSeconds(intervals) {
    let total = 0, end = -Infinity;
    for (const [a, b] of [...intervals].sort((x, y) => x[0] - y[0])) {
      if (b <= end) continue;
      total += b - Math.max(a, end); end = b;
    }
    return total;
  }

  /** أحداث مشكلات تتقاطع مع الفترة: التي بدأت خلالها + النشطة التي بدأت قبلها. */
  async function problemsInPeriod({ from, till, hostids }, signal) {
    const scope = hostids ? { hostids } : {};
    const [inside, open] = await Promise.all([
      data.triggerEvents({ ...scope, value: 1, time_from: from, time_till: till }, { signal }),
      data.activeProblems({ ...scope, time_till: from - 1 }, { signal })]);
    const rows = [...inside, ...open];
    rows.truncated = inside.truncated || open.truncated;
    return rows;
  }

  const metricRows = async (hosts, metricIds, query, signal, progress) => {
    if (!hosts.length) return [];
    const items = await graphs.numericItems(hosts.map((x) => x.hostid), { signal });
    const matched = graphs.classify(items).filter((m) => metricIds.includes(m.id)).flatMap((m) => m.items.map((item) => ({ metric: m, item })));
    const limited = matched.slice(0, MAX_ITEMS);
    let done = 0;
    const rows = await data.pool(limited, 5, async ({ metric, item }) => {
      const s = await statistics(item, query.from, query.till, signal);
      progress(++done, limited.length);
      if (!s) return null;
      const flip = metric.invert?.(item.key_);
      const [min, avg, max] = flip ? [100 - s.max, 100 - s.avg, 100 - s.min] : [s.min, s.avg, s.max];
      return { host: hosts.find((x) => x.hostid === item.hostid)?.name, metric, item, min, avg, max, source: s.source };
    });
    const result = rows.filter(Boolean);
    result.notes = [];
    if (matched.length > MAX_ITEMS) result.notes.push(L(`اقتُصر التقرير على ${MAX_ITEMS} عنصراً من ${matched.length}. اختر مجموعة لتضييق النطاق.`, `Limited to ${MAX_ITEMS} of ${matched.length} items. Pick a group to narrow the scope.`));
    if (rows.length > result.length) result.notes.push(L(`${rows.length - result.length} عنصر دون قيم في الفترة (مستبعد).`, `${rows.length - result.length} items had no values in the period (excluded).`));
    return result;
  };
  const stat = (label, key) => [label, (r) => fmt.value(r[key], r.item.units), (r) => r[key]];

  const REPORTS = {
    devices: { ar: 'تقرير الأجهزة', en: 'Device report', timed: false, async run(q) {
      return { rows: q.hosts, columns: [[L('الجهاز', 'Device'), (x) => x.name], ['IP', (x) => x.address], [L('النوع', 'Type'), (x) => data.categoryName(x.category.id)], [L('الحالة', 'Status'), (x) => data.statusName(x.state)], [L('المجموعات', 'Groups'), (x) => x.groups.map((g) => g.name).join(' | ')], [L('القوالب', 'Templates'), (x) => x.parentTemplates.map((t) => t.name).join(' | ')]],
        summary: Object.keys(data.STATUS).map((s) => [data.statusName(s), q.hosts.filter((x) => x.state === s).length]) };
    } },
    problems: { ar: 'تقرير الأعطال', en: 'Problem report', timed: true, async run(q, signal) {
      const rows = await problemsInPeriod(q, signal);
      return { rows, notes: rows.truncated ? [L('بلغت النتائج حد الجلب؛ التقرير غير كامل.', 'Fetch limit reached; the report is incomplete.')] : [],
        columns: [[L('البداية', 'Started'), (r) => stamp(r.clock), (r) => Number(r.clock)], [L('التعافي', 'Recovered'), (r) => stamp(r.recoveredAt) || L('نشط', 'Active')], [L('المدة', 'Duration'), (r) => seconds((r.recoveredAt || q.till) - r.clock), (r) => (r.recoveredAt || q.till) - r.clock], [L('الخطورة', 'Severity'), (r) => data.severityName(r.severity), (r) => Number(r.severity)], [L('الجهاز', 'Host'), data.hostNames], [L('المشكلة', 'Problem'), (r) => r.name], [L('مُقرّة', 'Ack'), (r) => (r.acknowledged === '1' ? L('نعم', 'Yes') : L('لا', 'No'))]],
        summary: [[L('الإجمالي', 'Total'), rows.length], ...[5, 4, 3, 2, 1, 0].map((s) => [data.severityName(s), rows.filter((r) => Number(r.severity) === s).length])] };
    } },
    outages: { ar: 'تقرير انقطاع الاتصال', en: 'Connectivity outage report', timed: true, async run(q, signal) {
      const events = await problemsInPeriod(q, signal);
      const triggers = events.length ? await data.triggersFor(events.map((e) => e.objectid), {}, { signal }) : new Map();
      const availability = graphs.METRICS.find((m) => m.id === 'availability'), loss = graphs.METRICS.find((m) => m.id === 'loss');
      const isOutage = (e) => (triggers.get(e.objectid)?.items || []).some((i) => availability.match(i.key_, i) || loss.match(i.key_, i) || /^zabbix\[host,.*,available\]|nodata/.test(i.key_));
      const byHost = new Map();
      for (const e of events.filter(isOutage)) for (const x of e.hosts.length ? e.hosts : triggers.get(e.objectid).hosts) {
        const entry = byHost.get(x.hostid) || { host: x.name, count: 0, intervals: [], last: 0, open: false };
        entry.count++; entry.last = Math.max(entry.last, Number(e.clock)); entry.open ||= !e.recoveredAt;
        entry.intervals.push([Math.max(q.from, Number(e.clock)), Math.min(q.till, e.recoveredAt || q.till)]);
        byHost.set(x.hostid, entry);
      }
      const rows = [...byHost.values()].map((r) => ({ ...r, down: unionSeconds(r.intervals) })).sort((a, b) => b.down - a.down);
      return { rows, notes: [L('يُحتسب الانقطاع من مشكلات المشغّلات المبنية على عناصر التوفر (icmpping، agent.ping، توفر الواجهة، فقدان الحزم، الخدمات). الأجهزة غير المغطاة بمشغّلات كهذه لا تظهر.', 'Outages come from problems of triggers built on availability items (icmpping, agent.ping, interface availability, packet loss, services). Hosts without such triggers do not appear.'), ...(events.truncated ? [L('بلغت النتائج حد الجلب.', 'Fetch limit reached.')] : [])],
        columns: [[L('الجهاز', 'Host'), (r) => r.host], [L('عدد الانقطاعات', 'Outages'), (r) => r.count, (r) => r.count], [L('إجمالي مدة الانقطاع', 'Total downtime'), (r) => seconds(r.down), (r) => r.down], [L('نسبة التوفر التقديرية %', 'Estimated availability %'), (r) => fmt.number(100 * (1 - r.down / (q.till - q.from)), 3), (r) => 1 - r.down / (q.till - q.from)], [L('آخر انقطاع', 'Last outage'), (r) => stamp(r.last), (r) => r.last], [L('ما زال منقطعاً', 'Still down'), (r) => (r.open ? L('نعم', 'Yes') : L('لا', 'No'))]],
        summary: [[L('أجهزة تعرضت لانقطاع', 'Hosts with outages'), rows.length]] };
    } },
    network: { ar: 'تقرير استهلاك الشبكة', en: 'Network usage report', timed: true, async run(q, signal, progress) {
      const rows = await metricRows(q.hosts, ['in', 'out'], q, signal, progress);
      rows.sort((a, b) => b.avg - a.avg);
      return { rows, notes: rows.notes, columns: [[L('الجهاز', 'Host'), (r) => r.host], [L('الاتجاه', 'Direction'), (r) => (r.metric.id === 'in' ? L('وارد', 'In') : L('صادر', 'Out'))], [L('العنصر', 'Item'), (r) => graphs.itemLabel(r.metric, r.item)], stat(L('الأدنى', 'Min'), 'min'), stat(L('المتوسط', 'Avg'), 'avg'), stat(L('الأعلى', 'Max'), 'max'), [L('المصدر', 'Source'), (r) => r.source]] };
    } },
    servers: { ar: 'تقرير أداء الخوادم', en: 'Server performance report', timed: true, async run(q, signal, progress) {
      const rows = await metricRows(q.hosts.filter((x) => x.category.id === 'servers'), ['cpu', 'ram', 'disk', 'response'], q, signal, progress);
      rows.sort((a, b) => String(a.host).localeCompare(String(b.host)));
      return { rows, notes: rows.notes, columns: [[L('الخادم', 'Server'), (r) => r.host], [L('المقياس', 'Metric'), (r) => r.metric.title], [L('العنصر', 'Item'), (r) => graphs.itemLabel(r.metric, r.item)], stat(L('الأدنى', 'Min'), 'min'), stat(L('المتوسط', 'Avg'), 'avg'), stat(L('الأعلى', 'Max'), 'max'), [L('المصدر', 'Source'), (r) => r.source]] };
    } }
  };

  const localInput = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  function mount(root) {
    let running = null, last = null;
    const type = select(Object.entries(REPORTS).map(([id, r]) => [id, L(r.ar, r.en)]), 'devices');
    const from = h('input', { type: 'datetime-local', value: localInput(new Date(Date.now() - 7 * 86400000)) });
    const till = h('input', { type: 'datetime-local', value: localInput(new Date()) });
    const preset = select([['', L('مخصصة', 'Custom')], ['1', L('آخر 24 ساعة', 'Last 24 h')], ['7', L('آخر 7 أيام', 'Last 7 days')], ['30', L('آخر 30 يوماً', 'Last 30 days')], ['90', L('آخر 90 يوماً', 'Last 90 days')]], '7', (v) => {
      if (!v) return; till.value = localInput(new Date()); from.value = localInput(new Date(Date.now() - Number(v) * 86400000));
    });
    [from, till].forEach((x) => x.addEventListener('change', () => { preset.value = ''; }));
    const groupSlot = h('div'), output = h('div.report');
    let group = select([['', L('كل المجموعات', 'All groups')]], '');
    clear(groupSlot, group);
    const csv = button(L('تصدير CSV', 'Export CSV'), () => download(`report-${last.id}-${localInput(new Date()).slice(0, 10)}.csv`,
      toCSV(last.columns.map((c) => c[0]), last.rows.map((r) => last.columns.map((c) => c[1](r)))), 'text/csv;charset=utf-8'), '', { disabled: true });
    const print = button(L('طباعة / PDF', 'Print / PDF'), () => window.print(), '', { disabled: true });
    const generate = button(L('إنشاء التقرير', 'Generate report'), () => run(), 'primary');

    async function run() {
      running?.abort(); running = new AbortController();
      const { signal } = running;
      const id = type.value, report = REPORTS[id];
      csv.disabled = print.disabled = true; last = null;
      const status = h('span');
      clear(output, loading(), status);
      generate.disabled = true;
      try {
        const query = { from: Math.floor(new Date(from.value).getTime() / 1000), till: Math.floor(new Date(till.value).getTime() / 1000) };
        if (report.timed && !(query.from < query.till)) throw new Error(L('الفترة الزمنية غير صحيحة.', 'Invalid time period.'));
        const all = await data.inventory({ signal, force: true });
        query.hosts = group.value ? all.filter((x) => x.groups.some((g) => g.groupid === group.value)) : all;
        if (group.value) query.hostids = query.hosts.map((x) => x.hostid);
        const result = query.hostids && !query.hostids.length ? { rows: [], columns: [[L('النتيجة', 'Result'), () => '']] }
          : await report.run(query, signal, (done, total) => { status.textContent = ` ${done} / ${total}`; });
        last = { id, ...result };
        const table = dataTable({ pageSize: 100000, columns: result.columns.map(([label, text, sort]) => ({ label, text, sort })), emptyText: L('لا توجد بيانات مطابقة لهذه الفترة.', 'No data for this period.') });
        table.setRows(result.rows);
        const groupName = group.selectedOptions[0]?.textContent;
        clear(output,
          h('header.report-head', h('img', { src: NOC.app.logoSrc(), alt: '' }), h('div', h('h1', 'منصة المراقبة المركزية للشبكات — Central Network Monitoring System'), h('h2', L(report.ar, report.en)),
            h('p', report.timed ? `${L('من', 'From')} ${stamp(query.from)} ${L('إلى', 'to')} ${stamp(query.till)}` : stamp(Math.floor(Date.now() / 1000))),
            h('p', `${L('النطاق', 'Scope')}: ${groupName} · ${L('أُنشئ', 'Generated')}: ${fmt.dateTime(Math.floor(Date.now() / 1000))} · ${NOC.session.user?.username || ''}`))),
          result.summary && h('div.chips', result.summary.map(([k, v]) => h('span.chip', k, h('b', v)))),
          (result.notes || []).map((n) => h('p.note', n)), table.el);
        csv.disabled = print.disabled = !result.rows.length;
      } catch (error) { if (error.name !== 'AbortError') clear(output, errorBox(error)); }
      finally { generate.disabled = false; }
    }

    clear(root, card(L('إعداد التقرير', 'Report setup'), h('div.form-grid.no-print', field(L('نوع التقرير', 'Report type'), type), field(L('الفترة', 'Period'), preset), field(L('من', 'From'), from), field(L('إلى', 'To'), till), field(L('مجموعة الأجهزة', 'Host group'), groupSlot)),
      h('div.actions', generate, csv, print)), output);

    let loaded = false;
    return {
      /* التقارير لا تُعاد تلقائياً؛ التحديث يجلب قائمة المجموعات فقط. */
      async refresh(signal) {
        if (loaded) return;
        const groups = await api.call('hostgroup.get', { output: ['groupid', 'name'], sortfield: 'name' }, { signal });
        group = select([['', L('كل المجموعات', 'All groups')], ...groups.map((g) => [g.groupid, g.name])], '');
        clear(groupSlot, group); loaded = true;
      },
      destroy: () => running?.abort()
    };
  }

  NOC.pages.reports = { title: () => L('التقارير', 'Reports'), mount, auto: false };
})(window.NOC);
