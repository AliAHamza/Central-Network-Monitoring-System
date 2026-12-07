/* منطق المجال المشترك: الخطورة، تصنيف الأجهزة، حالتها، وجلب البيانات المتوافق مع الإصدارات. */
(function (NOC) {
  'use strict';
  const { L, api, prefs } = NOC;
  const { h, badge } = NOC.ui;

  const SEVERITY_COLORS = ['#8b97a8', '#4f8fe8', '#e8b931', '#f28c28', '#e4572e', '#c81e3c'];
  const severityName = (n) => [L('غير مصنفة', 'Not classified'), L('معلومة', 'Information'), L('تحذير', 'Warning'), L('متوسطة', 'Average'), L('عالية', 'High'), L('كارثية', 'Disaster')][Number(n)] ?? String(n);
  const severityBadge = (n) => badge(severityName(n), 'sev' + Number(n));

  /* الفئات: وسم الجهاز device_type أولاً، ثم نوع الجرد، ثم كلمات في أسماء المجموعات والقوالب والجهاز. */
  const CATEGORIES = [
    { id: 'routers', value: 'router', icon: 'router', ar: 'الموجّهات', en: 'Routers', words: 'router|\\brtr\\b|mikrotik|موجه|موجّه|راوتر' },
    { id: 'switches', value: 'switch', icon: 'switch', ar: 'المبدّلات', en: 'Switches', words: 'switch|\\bsw\\b|مبدل|مبدّل|سويتش' },
    { id: 'cameras', value: 'camera', icon: 'camera', ar: 'كاميرات IP', en: 'IP Cameras', words: 'camera|\\bcam\\b|ipcam|cctv|كاميرا' },
    { id: 'nvr', value: 'nvr', icon: 'nvr', ar: 'مسجلات NVR', en: 'NVR', words: '\\bnvr\\b|\\bdvr\\b|video recorder|مسجل' },
    { id: 'ap', value: 'ap', icon: 'wifi', ar: 'نقاط الوصول', en: 'Access Points', words: 'access ?point|\\bap\\b|wireless|wifi|wi-fi|نقطة وصول' },
    { id: 'ups', value: 'ups', icon: 'battery', ar: 'مزودات UPS', en: 'UPS', words: '\\bups\\b|uninterruptible|مزود طاقة' },
    { id: 'servers', value: 'server', icon: 'server', ar: 'الخوادم', en: 'Servers', words: 'server|linux|windows|vmware|hypervisor|virtual machine|خادم|خوادم|مخدم' },
    { id: 'other', value: 'other', icon: 'device', ar: 'أجهزة أخرى', en: 'Other Devices', words: null }
  ];
  const categoryById = (id) => CATEGORIES.find((c) => c.id === id);
  const categoryName = (id) => { const c = categoryById(id); return c ? L(c.ar, c.en) : id; };
  const INVENTORY_WORDS = CATEGORIES.filter((c) => c.words);
  const normalizeWords = (s) => s.toLowerCase().replace(/[_./\\]+/g, ' ').replace(/-/g, ' ');

  function classifyHost(host) {
    const tag = (host.tags || []).find((t) => t.tag.toLowerCase() === 'device_type');
    if (tag) {
      const c = CATEGORIES.find((x) => x.value === tag.value.toLowerCase() || x.id === tag.value.toLowerCase());
      if (c) return { id: c.id, source: 'tag' };
    }
    const inventory = host.inventory && !Array.isArray(host.inventory) ? [host.inventory.type, host.inventory.type_full].filter(Boolean).join(' ') : '';
    const texts = [['inventory', inventory],
      ['group', (host.groups || []).map((g) => g.name).join(' | ')],
      ['template', (host.parentTemplates || []).map((t) => t.name).join(' | ')],
      ['name', `${host.name} ${host.host}`]];
    for (const [source, text] of texts) {
      if (!text) continue;
      const normal = normalizeWords(text);
      const found = INVENTORY_WORDS.find((c) => new RegExp(c.words, 'i').test(normal));
      if (found) return { id: found.id, source };
    }
    return { id: 'other', source: 'none' };
  }

  const mainInterface = (host) => {
    const list = host.interfaces || [];
    return list.find((i) => i.main === '1') || list[0] || null;
  };
  const interfaceAddress = (i) => (i ? (i.useip === '1' ? i.ip : i.dns) || i.ip || i.dns : '');

  /** up | down | unknown | maintenance | disabled */
  function hostStatus(host) {
    if (host.status === '1') return 'disabled';
    if (host.maintenance_status === '1') return 'maintenance';
    const states = (host.interfaces || []).filter((i) => i.main === '1').map((i) => i.available);
    if (host.active_available !== undefined) states.push(host.active_available);
    if (states.includes('2')) return 'down';
    if (states.includes('1')) return 'up';
    return 'unknown';
  }
  const STATUS = {
    up: { ar: 'متاح', en: 'Available', color: '#2fc48d' }, down: { ar: 'غير متاح', en: 'Unavailable', color: '#e4455a' },
    unknown: { ar: 'غير معروف', en: 'Unknown', color: '#8b97a8' }, maintenance: { ar: 'صيانة', en: 'Maintenance', color: '#e8b931' },
    disabled: { ar: 'معطّل', en: 'Disabled', color: '#5b6472' }
  };
  const statusName = (s) => L(STATUS[s].ar, STATUS[s].en);
  const statusBadge = (s) => badge(statusName(s), 'st-' + s);

  /* أسماء معاملات تغيّرت بين الإصدارات */
  const groupSelect = () => (api.atLeast('6.2') ? { selectHostGroups: ['groupid', 'name'] } : { selectGroups: ['groupid', 'name'] });
  const groupsOf = (host) => host.hostgroups || host.groups || [];

  async function fetchHosts(extra = {}, options) {
    const params = {
      output: ['hostid', 'host', 'name', 'status', 'maintenance_status', 'description', 'flags', ...(api.atLeast('6.2') ? ['active_available'] : [])],
      selectInterfaces: 'extend', selectTags: ['tag', 'value'], selectParentTemplates: ['templateid', 'name'],
      selectInventory: ['type', 'type_full'], ...groupSelect(), sortfield: 'name', ...extra
    };
    const hosts = await api.call('host.get', params, options);
    return hosts.map((host) => {
      const full = { ...host, groups: groupsOf(host), tags: host.tags || [] };
      full.category = classifyHost(full);
      full.state = hostStatus(full);
      full.address = interfaceAddress(mainInterface(full));
      return full;
    });
  }

  /* ذاكرة قصيرة لقائمة الأجهزة كي لا تُطلب مراراً بين الصفحات. */
  let cache = null;
  async function inventory(options = {}) {
    if (!options.force && cache && Date.now() - cache.at < 15000) return cache.hosts;
    const hosts = await fetchHosts({}, options);
    cache = { at: Date.now(), hosts };
    return hosts;
  }
  const invalidate = () => { cache = null; };

  const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

  /** يربط المشكلات/الأحداث بأجهزتها عبر trigger.get (problem.get لا يعيد الأجهزة). */
  async function triggersFor(ids, extra = {}, options) {
    const map = new Map();
    for (const part of chunk([...new Set(ids)], 500)) {
      const list = await api.call('trigger.get', {
        triggerids: part, output: ['triggerid', 'description', 'comments', 'priority', 'manual_close'],
        selectHosts: ['hostid', 'name'], selectItems: ['itemid', 'key_'], expandDescription: true, expandComment: true, ...extra
      }, options);
      for (const t of list) map.set(t.triggerid, t);
    }
    return map;
  }

  /** المشكلات النشطة مع أجهزتها، مع استبعاد مشكلات المشغّلات أو الأجهزة المعطّلة. */
  async function activeProblems(extra = {}, options) {
    const limit = prefs.get('limit', 1000);
    const problems = await api.call('problem.get', {
      output: 'extend', source: 0, object: 0, recent: false, selectAcknowledges: 'extend', selectTags: 'extend',
      sortfield: ['eventid'], sortorder: 'DESC', limit, ...extra
    }, options);
    const triggers = problems.length ? await triggersFor(problems.map((p) => p.objectid), { monitored: true }, options) : new Map();
    const rows = problems.filter((p) => triggers.has(p.objectid)).map((p) => {
      const trigger = triggers.get(p.objectid);
      return { ...p, trigger, hosts: trigger.hosts || [] };
    });
    rows.truncated = problems.length >= limit;
    return rows;
  }

  /** أحداث المشغّلات مع وقت التعافي لكل حدث مشكلة. */
  async function triggerEvents(params = {}, options) {
    const limit = params.limit || prefs.get('limit', 1000);
    const events = await api.call('event.get', {
      output: 'extend', source: 0, object: 0, selectHosts: ['hostid', 'name'], selectAcknowledges: 'extend', selectTags: 'extend',
      sortfield: ['clock', 'eventid'], sortorder: 'DESC', ...params, limit
    }, options);
    const recovery = new Map();
    const ids = events.filter((e) => e.value === '1' && e.r_eventid && e.r_eventid !== '0').map((e) => e.r_eventid);
    for (const part of chunk(ids, 500)) {
      const found = await api.call('event.get', { output: ['eventid', 'clock'], eventids: part }, options);
      for (const e of found) recovery.set(e.eventid, Number(e.clock));
    }
    const rows = events.map((e) => ({ ...e, hosts: e.hosts || [], recoveredAt: recovery.get(e.r_eventid) || null }));
    rows.truncated = events.length >= limit;
    return rows;
  }

  const hostNames = (row) => row.hosts.map((x) => x.name).join('، ') || '—';
  const hostLinks = (row) => row.hosts.length ? row.hosts.map((x) => h('a.host-link', { href: '#/host/' + encodeURIComponent(x.hostid), dir: 'auto' }, x.name)) : '—';

  /* صلاحيات تقريبية حسب نوع المستخدم؛ الفصل النهائي للخادم دائماً. */
  const userType = () => Number(NOC.session?.user?.type || 0);
  function canCall(method) {
    const def = NOC.catalog.methods[method];
    if (NOC.session?.availability?.get(method) === false) return false;
    return !def || !userType() || userType() >= def.t;
  }

  /** تنفيذ متوازٍ بعدد محدود من الطلبات. */
  async function pool(items, size, worker) {
    const out = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) { const i = next++; out[i] = await worker(items[i], i); }
    }));
    return out;
  }

  const truncationNote = (rows) => rows.truncated ? h('p.note.warn', L(`عُرض أحدث ${prefs.get('limit', 1000)} سجل فقط (حد الجلب). ضيّق الفترة أو التصفية، أو ارفع الحد من صفحة الاتصال.`, `Only the latest ${prefs.get('limit', 1000)} records were fetched (fetch limit). Narrow the period or filters, or raise the limit on the connection page.`)) : null;

  NOC.data = { SEVERITY_COLORS, severityName, severityBadge, CATEGORIES, categoryById, categoryName, classifyHost, mainInterface, interfaceAddress, hostStatus, STATUS, statusName, statusBadge, groupSelect, groupsOf, fetchHosts, inventory, invalidate, triggersFor, activeProblems, triggerEvents, hostNames, hostLinks, userType, canCall, pool, chunk, truncationNote };
})(window.NOC);
