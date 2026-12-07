/* مراقبة الأداء: اكتشاف العناصر، وجلب History/Trends، والرسم. */
(function (NOC) {
  'use strict';
  const { L, api, fmt, data, charts } = NOC;
  const { h, clear, button, select, card, errorBox, loading, empty } = NOC.ui;

  const NUMERIC = ['0', '3'];
  /* كل مقياس يُعرّف بأنماط مفاتيح العناصر القياسية في قوالب Zabbix، واحتياطياً باسم العنصر. */
  const METRICS = [
    { id: 'cpu', ar: 'استخدام المعالج', en: 'CPU Usage', match: (k, i) => /^system\.cpu\.util(\[(,?|all,?)\])?$|^system\.cpu\.util\[(?!.*(idle|user|system|iowait|nice|interrupt|softirq|steal|guest))|^vmware\.(hv|vm)\.cpu\.usage\.perf/.test(k) || (i.units === '%' && /cpu (utili[sz]ation|usage|load)/i.test(i.name)) },
    { id: 'ram', ar: 'استخدام الذاكرة', en: 'RAM Usage', match: (k, i) => /^vm\.memory\.(util|utilization)|^vm\.memory\.size\[(pused|pavailable)\]/.test(k) || (i.units === '%' && /(memory|ram).*(utili[sz]ation|usage|used)|(used|available).*memory/i.test(i.name)),
      invert: (k) => /pavailable/.test(k) },
    { id: 'disk', ar: 'استخدام الأقراص', en: 'Disk Usage', match: (k, i) => /^vfs\.fs(\.dependent)?\.(size|pused)\[.*(pused|pfree).*\]|^vfs\.fs(\.dependent)?\.pused/.test(k) || (i.units === '%' && /(disk|filesystem|volume|storage|space).*(utili[sz]ation|usage|used)/i.test(i.name) && !/inode/i.test(i.name)),
      invert: (k) => /pfree/.test(k), exclude: /inode|^vfs\.dev\./i },
    { id: 'traffic', ar: 'حركة الشبكة', en: 'Network Traffic', match: (k, i) => isIn(k, i) || isOut(k, i) },
    { id: 'in', ar: 'الحركة الواردة', en: 'Incoming Traffic', match: (k, i) => isIn(k, i) },
    { id: 'out', ar: 'الحركة الصادرة', en: 'Outgoing Traffic', match: (k, i) => isOut(k, i) },
    { id: 'ifstatus', ar: 'حالة المنافذ', en: 'Interface Status', step: true, match: (k) => /^net\.if\.(status|oper|operstatus)|ifOperStatus/i.test(k) },
    { id: 'loss', ar: 'فقدان الحزم', en: 'Packet Loss', match: (k) => /^icmppingloss/.test(k) },
    { id: 'availability', ar: 'التوفر', en: 'Availability', step: true, match: (k) => /^icmpping(\[|$)|^agent\.ping|^zabbix\[host,(agent|snmp|ipmi|jmx|active_agent),available\]|^net\.tcp\.service\[|^web\.test\.fail/.test(k) },
    { id: 'response', ar: 'زمن الاستجابة', en: 'Response Time', match: (k) => /^icmppingsec|^net\.tcp\.service\.perf|^web\.test\.time|^net\.udp\.service\.perf/.test(k) }
  ];
  const isRate = (i) => ['bps', 'Bps'].includes(i.units);
  function isIn(k, i) { return (/^net\.if\.in(\[|$)/.test(k) && !/errors|dropped|packets|discards|\.errors/i.test(k)) || (isRate(i) && /(incoming|inbound|bits received|received traffic)/i.test(i.name)); }
  function isOut(k, i) { return (/^net\.if\.out(\[|$)/.test(k) && !/errors|dropped|packets|discards|\.errors/i.test(k)) || (isRate(i) && /(outgoing|outbound|bits sent|sent traffic)/i.test(i.name)); }

  const title = (m) => L(m.ar, m.en);
  const displayValue = (metric, item) => {
    const raw = Number(item.lastvalue);
    if (metric.id === 'availability' && /^(icmpping(\[|$)|agent\.ping|net\.tcp\.service\[|zabbix\[host,[a-z_]+,available\])/.test(item.key_) && [0, 1].includes(raw)) return raw === 1 ? L('متصل', 'Up') : L('منقطع', 'Down');
    return fmt.value(metric.invert?.(item.key_) ? 100 - raw : item.lastvalue, item.units);
  };

  /** يوضّح أن القيمة المعروضة محسوبة (100 − المتاح) لعناصر «المتاح/الحر». */
  const itemLabel = (metric, item) => item.name + (metric.invert?.(item.key_) ? L(' (محسوب: المستخدم)', ' (computed: used)') : '');

  async function numericItems(hostids, { signal, extra = {} } = {}) {
    return api.call('item.get', {
      output: ['itemid', 'hostid', 'name', 'key_', 'value_type', 'units', 'lastvalue', 'lastclock'], hostids, monitored: true,
      filter: { value_type: NUMERIC }, sortfield: 'name', ...extra
    }, { signal });
  }
  const classify = (items) => METRICS.map((m) => ({ ...m, title: title(m), items: items.filter((i) => m.match(i.key_, i) && !(m.exclude && m.exclude.test(i.key_ + i.name))) }));
  const hostMetrics = async (hostid, options) => classify(await numericItems([hostid], options)).filter((m) => m.id !== 'traffic');

  /** يقلل عدد النقاط مع الحفاظ على القمم (الحد الأدنى والأعلى لكل خانة). */
  function downsample(points, target = 360) {
    if (points.length <= target) return points;
    const from = points[0].t, size = (points[points.length - 1].t - from) / target || 1;
    const out = [];
    let bucket = null;
    for (const p of points) {
      const index = Math.min(target - 1, Math.floor((p.t - from) / size));
      if (!bucket || bucket.index !== index) { bucket = { index, t: p.t, sum: 0, n: 0, min: Infinity, max: -Infinity }; out.push(bucket); }
      bucket.sum += p.v; bucket.n++; bucket.min = Math.min(bucket.min, p.min ?? p.v); bucket.max = Math.max(bucket.max, p.max ?? p.v);
    }
    return out.map((b) => ({ t: b.t, v: b.sum / b.n, min: b.min, max: b.max }));
  }

  const HISTORY_LIMIT = 10000;
  async function readHistory(item, from, till, signal) {
    const rows = await api.call('history.get', { output: ['clock', 'value'], history: Number(item.value_type), itemids: [item.itemid], time_from: from, time_till: till, sortfield: 'clock', sortorder: 'DESC', limit: HISTORY_LIMIT }, { signal });
    return { source: 'history', truncated: rows.length >= HISTORY_LIMIT, points: rows.reverse().map((r) => ({ t: Number(r.clock), v: Number(r.value) })) };
  }
  async function readTrends(item, from, till, signal) {
    const rows = await api.call('trend.get', { output: ['clock', 'num', 'value_min', 'value_avg', 'value_max'], itemids: [item.itemid], time_from: from - (from % 3600), time_till: till }, { signal });
    return { source: 'trends', points: rows.map((r) => ({ t: Number(r.clock), v: Number(r.value_avg), min: Number(r.value_min), max: Number(r.value_max), n: Number(r.num) })).sort((a, b) => a.t - b.t) };
  }

  /** لا تُكتب Trends قبل انقضاء ساعتها؛ نكمل الجزء الأخير من History مجمّعاً بالساعة. */
  async function appendRecent(item, result, till, signal) {
    const start = result.points[result.points.length - 1].t + 3600;
    if (start >= till) return;
    const recent = await readHistory(item, start, till, signal);
    const hours = new Map();
    for (const p of recent.points) {
      const t = p.t - (p.t % 3600);
      const b = hours.get(t) || { t, sum: 0, n: 0, min: Infinity, max: -Infinity };
      b.sum += p.v; b.n++; b.min = Math.min(b.min, p.v); b.max = Math.max(b.max, p.v); hours.set(t, b);
    }
    if (!hours.size) return;
    result.points.push(...[...hours.values()].map((b) => ({ t: b.t, v: b.sum / b.n, min: b.min, max: b.max, n: b.n })));
    result.source = 'trends+history';
    result.truncated = recent.truncated;
  }

  /**
   * سلسلة زمنية لعنصر: History للفترات القصيرة (حتى 24 ساعة) وTrends للأطول، والمصدر الآخر عند خلوّ الأول.
   */
  async function series(item, from, till, { signal, prefer } = {}) {
    const first = prefer || (till - from <= 86400 ? 'history' : 'trends');
    const readers = first === 'history' ? [readHistory, readTrends] : [readTrends, readHistory];
    let result = await readers[0](item, from, till, signal);
    if (!result.points.length) result = await readers[1](item, from, till, signal);
    if (result.source === 'trends' && result.points.length) await appendRecent(item, result, till, signal);
    return result;
  }

  const RANGES = [[3600, 'ساعة', '1 hour'], [6 * 3600, '6 ساعات', '6 hours'], [86400, '24 ساعة', '24 hours'], [7 * 86400, '7 أيام', '7 days'], [30 * 86400, '30 يوماً', '30 days'], [90 * 86400, '90 يوماً', '90 days']];
  const MAX_SERIES = 8;

  function mount(root, params) {
    let hostid = params.host || '', range = 86400, source = '', items = [], itemsFor = null, custom = '';
    const picked = new Map(); /* metricId → itemids المختارة */
    const hostSlot = h('span'), grid = h('div.chart-grid'), customBox = h('div'), note = h('div');
    const panels = new Map();

    const hostSelect = (hosts) => clear(hostSlot, select([['', L('— اختر جهازاً —', '— Select a host —')], ...hosts.map((x) => [x.hostid, x.name + (x.address ? ` (${x.address})` : '')])], hostid, (v) => { hostid = v; picked.clear(); custom = ''; NOC.app.refresh(true); }, { 'aria-label': L('الجهاز', 'Host') }));

    clear(root, card(null, h('div.toolbar', hostSlot,
      select(RANGES.map(([s, ar, en]) => [String(s), L(ar, en)]), String(range), (v) => { range = Number(v); NOC.app.refresh(true); }, { 'aria-label': L('الفترة', 'Period') }),
      select([['', L('المصدر: تلقائي', 'Source: auto')], ['history', 'History'], ['trends', 'Trends']], source, (v) => { source = v; NOC.app.refresh(true); }, { 'aria-label': L('المصدر', 'Source') }))),
      note, grid, customBox);

    function panel(id, label) {
      if (!panels.has(id)) {
        const chart = h('div', loading()), tools = h('div'), info = h('small.hint');
        const el = card(label, [tools, chart, info]);
        panels.set(id, { el, chart, tools, info });
      }
      return panels.get(id);
    }

    async function drawPanel(metric, list, from, till, signal) {
      const p = panel(metric.id, metric.title);
      if (!list.length) { clear(p.tools); clear(p.chart, empty(L('لا يوجد عنصر مطابق على هذا الجهاز.', 'No matching item on this host.'))); p.info.textContent = ''; return; }
      if (!picked.has(metric.id)) picked.set(metric.id, new Set(list.slice(0, metric.id === 'traffic' ? 4 : 3).map((i) => i.itemid)));
      const chosen = picked.get(metric.id);
      const wasOpen = p.tools.querySelector('details')?.open;
      clear(p.tools, list.length > 1 && h('details.item-picker', { open: wasOpen }, h('summary', L(`العناصر (${chosen.size} من ${list.length})`, `Items (${chosen.size} of ${list.length})`)),
        h('div.picker-list', list.map((i) => h('label.check', h('input', { type: 'checkbox', checked: chosen.has(i.itemid), onchange: (e) => {
          if (e.target.checked && chosen.size >= MAX_SERIES) { e.target.checked = false; NOC.ui.toast(L(`الحد ${MAX_SERIES} سلاسل في الرسم.`, `Up to ${MAX_SERIES} series per chart.`), 'err'); return; }
          e.target.checked ? chosen.add(i.itemid) : chosen.delete(i.itemid); drawPanel(metric, list, from, till).catch((err) => clear(p.chart, errorBox(err)));
        } }), h('span', { dir: 'auto' }, i.name))))));
      const selected = list.filter((i) => chosen.has(i.itemid));
      try {
        const results = await data.pool(selected, 4, (item) => series(item, from, till, { signal, prefer: source || undefined }));
        const units = selected[0]?.units || '';
        const mixed = selected.some((i) => i.units !== units);
        charts.line(p.chart, { units: mixed ? '' : units, step: metric.step, from, till, series: selected.map((item, n) => {
          const flip = metric.invert?.(item.key_);
          const points = results[n].points.map((pt) => (flip ? { t: pt.t, v: 100 - pt.v, min: pt.max === undefined ? undefined : 100 - pt.max, max: pt.min === undefined ? undefined : 100 - pt.min } : pt));
          return { name: itemLabel(metric, item), points: metric.step ? points : downsample(points) };
        }) });
        const used = [...new Set(results.filter((r) => r.points.length).map((r) => ({ history: 'History', trends: L('Trends (متوسط ساعي)', 'Trends (hourly average)'), 'trends+history': L('Trends (متوسط ساعي) مع أحدث ساعة من History', 'Trends (hourly average) plus latest hours from History') })[r.source]))];
        p.info.textContent = (used.length ? L('المصدر: ', 'Source: ') + used.join(' + ') : '') + (results.some((r) => r.truncated) ? L(` — اقتُصر على أحدث ${HISTORY_LIMIT} قيمة، استخدم Trends للفترة كاملة.`, ` — limited to the latest ${HISTORY_LIMIT} values; use Trends for the full period.`) : '') + (mixed ? L(' — وحدات مختلفة', ' — mixed units') : '');
      } catch (error) { if (error.name !== 'AbortError') clear(p.chart, errorBox(error)); throw error; }
    }

    return {
      async refresh(signal) {
        const hosts = await data.inventory({ signal });
        hostSelect(hosts);
        if (!hostid) { clear(grid, empty(L('اختر جهازاً لعرض مؤشرات أدائه.', 'Select a host to view its performance.'))); clear(customBox); clear(note); return; }
        if (itemsFor !== hostid) { panels.clear(); clear(grid, loading()); clear(customBox); }
        const current = hostid;
        items = await numericItems([current], { signal });
        if (current !== hostid) return;
        itemsFor = current;
        const till = Math.floor(Date.now() / 1000), from = till - range;
        const metrics = classify(items);
        const present = metrics.filter((m) => m.items.length), missing = metrics.filter((m) => !m.items.length);
        const wanted = present.map((m) => panel(m.id, m.title).el);
        if (wanted.some((el) => !el.isConnected) || grid.children.length !== wanted.length) clear(grid, wanted);
        clear(note, missing.length > 0 && h('p.note', L('لا توجد على هذا الجهاز عناصر لـ: ', 'No items on this host for: ') + missing.map((m) => m.title).join('، ')));

        const options = items.map((i) => [i.itemid, i.name]);
        const customPanel = panel('custom', L('عنصر مخصص', 'Custom item'));
        if (!customPanel.el.isConnected) clear(customBox, customPanel.el);
        clear(customPanel.tools, items.length ? select([['', L('— اختر أي عنصر رقمي —', '— Pick any numeric item —')], ...options], custom, (v) => { custom = v; NOC.app.refresh(true); }, { 'aria-label': L('عنصر', 'Item') }) : null);
        const tasks = present.map((m) => drawPanel(m, m.items, from, till, signal));
        const item = items.find((i) => i.itemid === custom);
        if (item) tasks.push(series(item, from, till, { signal, prefer: source || undefined }).then((r) => {
          charts.line(customPanel.chart, { units: item.units, from, till, series: [{ name: item.name, points: downsample(r.points) }] });
          customPanel.info.textContent = L('المصدر: ', 'Source: ') + r.source;
        }));
        else clear(customPanel.chart, empty(items.length ? L('اختر عنصراً.', 'Select an item.') : L('لا توجد عناصر رقمية مراقبة على هذا الجهاز.', 'No monitored numeric items on this host.')));
        const results = await Promise.allSettled(tasks);
        const failed = results.find((r) => r.status === 'rejected');
        if (failed) throw failed.reason;
      }
    };
  }

  NOC.graphs = { itemLabel, METRICS, classify, numericItems, hostMetrics, series, readTrends, readHistory, downsample, displayValue };
  NOC.pages.performance = { title: () => L('مراقبة الأداء', 'Performance'), mount };
})(window.NOC);
