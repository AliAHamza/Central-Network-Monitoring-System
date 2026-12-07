/* مكتبة رسوم SVG صغيرة (خطي، دائري، أعمدة) دون أي اعتماد خارجي، لتعمل في الشبكات المعزولة. */
(function (NOC) {
  'use strict';
  const { L, fmt } = NOC;
  const { h, clear, empty } = NOC.ui;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs = {}, ...kids) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.append(...kids);
    return el;
  };
  const COLORS = ['#3d9bff', '#d4af37', '#2fc48d', '#e8679b', '#9d7bff', '#ff8c42', '#35c9d6', '#c0d252'];

  /**
   * رسم زمني. series: [{name, points:[{t, v, min, max}]}]. النقر على المفتاح يخفي السلسلة.
   * المحور الزمني من اليسار إلى اليمين في اللغتين.
   */
  function line(container, { series, units = '', step = false, from, till, height = 240 }) {
    const data = series.map((s, i) => ({ ...s, color: COLORS[i % COLORS.length], hidden: false })).filter((s) => s.points.length);
    if (!data.length) { clear(container, empty(L('لا توجد قيم مسجلة في هذه الفترة.', 'No values recorded in this period.'))); return; }
    const plot = h('div.chart-plot', { dir: 'ltr' });
    const tip = h('div.chart-tip', { hidden: true });
    const legend = h('div.legend', data.map((s) => {
      const last = s.points[s.points.length - 1].v;
      return h('button.legend-item', { type: 'button', 'aria-pressed': 'true', title: s.name, onclick: (e) => {
        s.hidden = !s.hidden; e.currentTarget.setAttribute('aria-pressed', String(!s.hidden)); draw();
      } }, h('i', { style: `background:${s.color}` }), h('span', { dir: 'auto' }, s.name), h('b', { dir: 'ltr' }, fmt.value(last, units)));
    }));
    clear(container, plot, legend);

    function draw() {
      const W = Math.max(260, plot.clientWidth || container.clientWidth || 600), H = height;
      const m = { l: 72, r: 12, t: 10, b: 24 };
      const visible = data.filter((s) => !s.hidden);
      let t0 = from ?? Infinity, t1 = till ?? -Infinity, lo = Infinity, hi = -Infinity;
      for (const s of visible) for (const p of s.points) {
        if (from === undefined) t0 = Math.min(t0, p.t);
        if (till === undefined) t1 = Math.max(t1, p.t);
        lo = Math.min(lo, p.v); hi = Math.max(hi, p.v);
      }
      if (!visible.length) { clear(plot, empty(L('كل السلاسل مخفية.', 'All series are hidden.'))); return; }
      if (t1 <= t0) t1 = t0 + 60;
      if (lo > 0 && (units === '%' || lo < hi * 0.6)) lo = 0;
      if (units === '%' && hi <= 100) hi = Math.max(hi * 1.1, 1) > 100 ? 100 : Math.max(hi * 1.1, 1);
      else hi += (hi - lo) * 0.08;
      if (hi <= lo) hi = lo + 1;
      /* قيم الحالة أعداد صحيحة: محور من الصفر بخطوات صحيحة. */
      let divisions = 4;
      if (step) { lo = Math.min(0, Math.floor(lo)); hi = Math.max(1, Math.ceil(visible.reduce((a, s) => s.points.reduce((b, p) => Math.max(b, p.v), a), 1))); divisions = Math.min(4, hi - lo); hi = lo + Math.ceil((hi - lo) / divisions) * divisions; }
      const x = (t) => m.l + ((t - t0) / (t1 - t0)) * (W - m.l - m.r);
      const y = (v) => H - m.b - ((v - lo) / (hi - lo)) * (H - m.t - m.b);
      const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': visible.map((s) => s.name).join(', ') });
      for (let i = 0; i <= divisions; i++) {
        const v = lo + ((hi - lo) * i) / divisions;
        root.append(svg('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'grid-line' }),
          svg('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis' }, fmt.value(v, units)));
      }
      const ticks = Math.max(2, Math.min(6, Math.floor(W / 110)));
      for (let i = 0; i <= ticks; i++) {
        const t = t0 + ((t1 - t0) * i) / ticks;
        root.append(svg('text', { x: x(t), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === ticks ? 'end' : 'middle', class: 'axis' }, fmt.shortTime(t, t1 - t0)));
      }
      for (const s of visible) {
        let d = '', prev = null;
        for (const p of s.points) {
          d += prev === null ? `M${x(p.t)},${y(p.v)}` : step ? `H${x(p.t)}V${y(p.v)}` : `L${x(p.t)},${y(p.v)}`;
          prev = p;
        }
        if (visible.length === 1 && s.points.length > 1)
          root.append(svg('path', { d: `${d}L${x(prev.t)},${y(lo)}L${x(s.points[0].t)},${y(lo)}Z`, fill: s.color, opacity: '0.12' }));
        root.append(svg('path', { d, fill: 'none', stroke: s.color, 'stroke-width': '1.8', 'stroke-linejoin': 'round' }));
        if (s.points.length < 3) for (const p of s.points) root.append(svg('circle', { cx: x(p.t), cy: y(p.v), r: 3.500, fill: s.color }));
      }
      const cursor = svg('line', { y1: m.t, y2: H - m.b, class: 'cursor', visibility: 'hidden' });
      root.append(cursor);
      root.addEventListener('pointermove', (e) => {
        const box = root.getBoundingClientRect();
        const px = ((e.clientX - box.left) / box.width) * W;
        const t = t0 + ((px - m.l) / (W - m.l - m.r)) * (t1 - t0);
        if (t < t0 || t > t1) return;
        const rows = visible.map((s) => ({ s, p: nearest(s.points, t) }));
        const anchor = rows.reduce((a, b) => (Math.abs(b.p.t - t) < Math.abs(a.p.t - t) ? b : a)).p;
        cursor.setAttribute('x1', x(anchor.t)); cursor.setAttribute('x2', x(anchor.t)); cursor.setAttribute('visibility', 'visible');
        clear(tip, h('div', { dir: 'auto' }, fmt.dateTime(anchor.t)), rows.map(({ s, p }) => h('div', h('i', { style: `background:${s.color}` }),
          `${s.name}: `, h('b', fmt.value(p.v, units)), p.min !== undefined && h('small', ` (min ${fmt.value(p.min, units)} / max ${fmt.value(p.max, units)})`))));
        tip.hidden = false;
        tip.style.left = (x(anchor.t) > W / 2 ? 80 : Math.max(0, W - tip.offsetWidth - 16)) + 'px';
      });
      root.addEventListener('pointerleave', () => { tip.hidden = true; cursor.setAttribute('visibility', 'hidden'); });
      clear(plot, root, tip);
    }
    draw();
    let width = plot.clientWidth;
    const observer = new ResizeObserver(() => {
      if (!plot.isConnected) { observer.disconnect(); return; }
      if (Math.abs(plot.clientWidth - width) > 8) { width = plot.clientWidth; draw(); }
    });
    observer.observe(plot);
  }

  function nearest(points, t) {
    let a = 0, b = points.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (points[m].t < t) a = m; else b = m; }
    return Math.abs(points[a].t - t) <= Math.abs(points[b].t - t) ? points[a] : points[b];
  }

  /** حلقة نسبية مع مفتاح قابل للنقر. items: [{label, value, color, onClick}] */
  function donut(container, items) {
    const total = items.reduce((s, i) => s + i.value, 0);
    const R = 54, C = 2 * Math.PI * R;
    const ring = svg('svg', { viewBox: '0 0 140 140', class: 'donut', role: 'img', 'aria-label': items.map((i) => `${i.label}: ${i.value}`).join(', ') },
      svg('circle', { cx: 70, cy: 70, r: R, class: 'donut-track' }));
    let offset = 0;
    for (const item of items.filter((i) => i.value > 0)) {
      const len = (item.value / total) * C;
      const arc = svg('circle', { cx: 70, cy: 70, r: R, class: 'donut-arc', stroke: item.color, 'stroke-dasharray': `${len} ${C - len}`, 'stroke-dashoffset': -offset, transform: 'rotate(-90 70 70)' },
        svg('title', {}, `${item.label}: ${item.value}`));
      if (item.onClick) { arc.addEventListener('click', item.onClick); arc.style.cursor = 'pointer'; }
      ring.append(arc); offset += len;
    }
    ring.append(svg('text', { x: 70, y: 79, 'text-anchor': 'middle', class: 'donut-total' }, String(total)));
    clear(container, h('div.donut-wrap', ring, h('ul.donut-legend', items.map((i) =>
      h('li', h(i.onClick ? 'button' : 'div', { type: i.onClick ? 'button' : null, onclick: i.onClick }, h('i', { style: `background:${i.color}` }), h('span', i.label), h('b', i.value)))))));
  }

  /** أعمدة أفقية. items: [{label, value, color, onClick}] */
  function bars(container, items) {
    const max = Math.max(1, ...items.map((i) => i.value));
    clear(container, h('ul.hbars', items.map((i) => h('li', h(i.onClick ? 'button' : 'div', { type: i.onClick ? 'button' : null, onclick: i.onClick },
      h('span', i.label), h('div.track', h('i', { style: `width:${(i.value / max) * 100}%;background:${i.color || COLORS[0]}` })), h('b', i.value))))));
  }

  /** مدرّج تكراري زمني. buckets: [{t, value}] */
  function columns(container, buckets, span) {
    const max = Math.max(1, ...buckets.map((b) => b.value));
    clear(container, h('div.columns', { dir: 'ltr' }, buckets.map((b) => h('div.column', { title: `${fmt.dateTime(b.t)} — ${b.value}` },
      h('b', b.value || ''), h('i', { style: `height:${(b.value / max) * 100}%` }), h('small', fmt.shortTime(b.t, span))))));
  }

  NOC.charts = { line, donut, bars, columns, COLORS };
})(window.NOC);
