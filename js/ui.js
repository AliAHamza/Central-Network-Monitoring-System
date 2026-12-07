/* أدوات DOM ومكوّنات الواجهة. كل بيانات الخادم تُدرج كنص (textContent) وليس HTML لمنع XSS. */
(function (NOC) {
  'use strict';
  const { L } = NOC;

  /** h('div.card#id', {onclick, title}, ...children) */
  function h(spec, attrs, ...children) {
    const [tag, ...classes] = spec.split('.');
    const el = document.createElement(tag || 'div');
    if (classes.length) el.className = classes.join(' ');
    if (attrs !== undefined && attrs !== null && attrs !== false && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
      children.unshift(attrs); attrs = null;
    }
    for (const [key, val] of Object.entries(attrs || {})) {
      if (val === null || val === undefined || val === false) continue;
      if (key.startsWith('on') && typeof val === 'function') el.addEventListener(key.slice(2), val);
      else if (key === 'value') el.value = val;
      else if (key === 'checked') el.checked = !!val;
      else if (key === 'class') el.className += ' ' + val;
      else el.setAttribute(key, val === true ? '' : val);
    }
    append(el, children);
    if (attrs && attrs.value !== undefined && el.tagName === 'SELECT') el.value = attrs.value;
    return el;
  }
  function append(el, children) {
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const clear = (el, ...children) => { el.textContent = ''; return append(el, children); };

  /* أيقونات خطية مرسومة للمشروع (مسارات ثابتة، لا بيانات خارجية). */
  const ICONS = {
    dashboard: 'M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z',
    alert: 'M12 3l10 18H2zM12 10v5M12 18v.5', events: 'M5 4h14v17H5zM8 9h8M8 13h8M8 17h5',
    chart: 'M3 3v18h18M6 15l4-5 4 3 6-8', report: 'M6 3h9l4 4v14H6zM15 3v4h4M9 17v-4M12 17v-7M15 17v-2',
    router: 'M3 13h18v7H3zM7 16.5h.5M11 16.5h.5M16 13V8M12.5 6a5 5 0 017 0M10 3.5a9 9 0 0112 0',
    switch: 'M3 8h18v8H3zM7 12h.5M10.5 12h.5M14 12h.5M17.500 12h.5',
    camera: 'M3 7h12v10H3zM15 10l6-3v10l-6-3z', nvr: 'M3 5h18v14H3zM3 12h18M7 8.500h.5M7 15.500h.5',
    server: 'M4 3h16v7H4zM4 14h16v7H4zM8 6.500h.5M8 17.500h.5',
    wifi: 'M2 9a15 15 0 0120 0M5.500 13a10 10 0 0113 0M9 16.500a5 5 0 016 0M12 20h.5',
    battery: 'M3 7h16v10H3zM21 10v4M11 8.500L8 13h4l-1 3.500 4-5h-4z', device: 'M12 3l9 5v8l-9 5-9-5V8zM12 12l9-4M12 12L3 8M12 12v9',
    all: 'M4 5h16M4 12h16M4 19h16', folder: 'M3 6h6l2 2h10v11H3z', plug: 'M9 3v6M15 3v6M6 9h12v3a6 6 0 01-12 0zM12 18v3',
    code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16', menu: 'M4 6h16M4 12h16M4 18h16',
    sun: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
    moon: 'M20 14a8 8 0 01-10-10 8 8 0 1010 10z', refresh: 'M20 11a8 8 0 10-2 6M20 4v7h-7',
    gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zM12 2l1 3 3-1 1 3 3 1-1 3 3 1-3 1 1 3-3 1-1 3-3-1-1 3-1-3-3 1-1-3-3-1 1-3-3-1 3-1-1-3 3-1 1-3 3 1z'
  };
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICONS[name] || ICONS.device);
    svg.append(path);
    return svg;
  }

  const button = (label, onclick, cls = '', attrs = {}) => h('button.btn' + (cls ? '.' + cls : ''), { type: 'button', onclick, ...attrs }, label);
  const field = (label, control, hint) => h('label.field', h('span.field-label', label), control, hint && h('small.hint', hint));
  const select = (options, value, onchange, attrs = {}) =>
    h('select', { onchange: onchange && ((e) => onchange(e.target.value)), ...attrs, value },
      options.map(([v, label]) => h('option', { value: v }, label)));
  const card = (title, body, actions) =>
    h('section.card', (title || actions) && h('div.card-head', h('h2', title), actions && h('div.actions', actions)), body);
  const empty = (text) => h('div.empty', text || L('لا توجد بيانات.', 'No data.'));
  const loading = () => h('div.loading', h('span.spinner'), L('جارٍ التحميل…', 'Loading…'));
  const badge = (text, kind = '') => h('span.badge' + (kind ? '.' + kind : ''), text);

  function errorBox(error) {
    return h('div.error-box', { role: 'alert' },
      h('strong', L('تعذّر تنفيذ العملية', 'Operation failed')),
      h('p', { dir: 'auto' }, error && error.message ? error.message : String(error)),
      error && error.method && h('code', { dir: 'ltr' }, error.method + (error.code ? `  (${error.code})` : '')));
  }

  function toast(message, kind = 'ok') {
    const el = h('div.toast.' + kind, { dir: 'auto' }, message);
    document.getElementById('toasts').append(el);
    setTimeout(() => el.remove(), kind === 'err' ? 9000 : 4500);
  }

  /** نافذة حوارية. onSubmit غير المتزامنة تُبقي النافذة مفتوحة وتعرض الخطأ عند الفشل. */
  function modal({ title, body, submitLabel, onSubmit, danger, wide }) {
    const previous = document.activeElement;
    const errorSlot = h('div');
    const dialog = h('dialog.modal' + (wide ? '.wide' : ''));
    const close = () => { dialog.close(); dialog.remove(); if (previous && previous.focus) previous.focus(); };
    const submit = onSubmit && h('button.btn.' + (danger ? 'danger' : 'primary'), { type: 'submit' }, submitLabel || L('حفظ', 'Save'));
    const form = h('form', {
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        if (!onSubmit || submit.disabled) return;
        submit.disabled = true; clear(errorSlot);
        try { if ((await onSubmit()) !== false) close(); }
        catch (err) { clear(errorSlot, errorBox(err)); errorSlot.scrollIntoView({ block: 'nearest' }); }
        finally { submit.disabled = false; }
      }
    },
      h('header', h('h2', title), button('✕', close, 'ghost', { 'aria-label': L('إغلاق', 'Close') })),
      h('div.modal-body', body, errorSlot),
      h('footer', submit, button(onSubmit ? L('إلغاء', 'Cancel') : L('إغلاق', 'Close'), close)));
    dialog.append(form);
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.getElementById('overlays').append(dialog);
    dialog.showModal();
    return { close };
  }

  /** تأكيد صريح قبل أي تعديل أو حذف. typeToConfirm يلزم المستخدم بكتابة نص مطابق. */
  function confirmAction({ title, message, details, typeToConfirm, submitLabel, danger = true, onConfirm }) {
    const input = typeToConfirm && h('input', { type: 'text', autocomplete: 'off', dir: 'auto' });
    modal({
      title, danger, submitLabel: submitLabel || L('تأكيد', 'Confirm'),
      body: [h('p', message), details && h('pre.json', { dir: 'ltr' }, details),
        input && field(L(`للتأكيد اكتب: ${typeToConfirm}`, `Type to confirm: ${typeToConfirm}`), input)],
      onSubmit: async () => {
        if (input && input.value.trim() !== String(typeToConfirm).trim())
          throw new Error(L('النص المكتوب غير مطابق.', 'The typed text does not match.'));
        await onConfirm();
      }
    });
  }

  /** جدول بفرز وترقيم صفحات يحافظ على حالته بين التحديثات. */
  function dataTable({ columns, pageSize = 25, onRow, emptyText }) {
    let rows = [], page = 0, sortCol = null, sortDir = 1;
    const root = h('div.table-block');
    function sorted() {
      if (sortCol === null) return rows;
      const col = columns[sortCol];
      const key = col.sort || col.text;
      return [...rows].sort((a, b) => {
        const x = key(a), y = key(b);
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sortDir;
      });
    }
    function draw() {
      if (!rows.length) { clear(root, empty(emptyText)); return; }
      const pages = Math.ceil(rows.length / pageSize);
      page = Math.min(page, pages - 1);
      const head = h('tr', columns.map((c, i) => {
        const sortable = c.sort || c.text;
        return h('th', { 'aria-sort': sortCol === i ? (sortDir > 0 ? 'ascending' : 'descending') : null },
          sortable ? h('button.th-btn', { type: 'button', onclick: () => { sortDir = sortCol === i ? -sortDir : 1; sortCol = i; draw(); } },
            c.label, sortCol === i ? (sortDir > 0 ? ' ▲' : ' ▼') : '') : c.label);
      }));
      const body = sorted().slice(page * pageSize, (page + 1) * pageSize).map((row) =>
        h('tr', onRow ? { class: 'clickable', tabindex: 0,
          onclick: (e) => { if (!e.target.closest('button,a,input,select')) onRow(row); },
          onkeydown: (e) => { if (e.key === 'Enter' && e.target.tagName === 'TR') onRow(row); } } : null,
          columns.map((c) => h('td', { 'data-label': c.label, dir: c.dir }, c.render ? c.render(row) : c.text(row)))));
      const scroller = h('div.table-scroll', h('table', h('thead', head), h('tbody', body)));
      const old = root.querySelector('.table-scroll');
      const left = old ? old.scrollLeft : null;
      clear(root, scroller, h('div.pager',
        h('span', L(`${rows.length} سجل`, `${rows.length} records`)),
        pages > 1 && [button(L('السابق', 'Prev'), () => { page--; draw(); }, 'small', { disabled: page === 0 }),
          h('span', `${page + 1} / ${pages}`),
          button(L('التالي', 'Next'), () => { page++; draw(); }, 'small', { disabled: page >= pages - 1 })]));
      if (left !== null) scroller.scrollLeft = left;
    }
    return { el: root, setRows(next) { rows = next; draw(); }, loading() { if (!rows.length) clear(root, loading()); }, fail(err) { rows = []; clear(root, errorBox(err)); } };
  }

  /** CSV مع BOM للعربية، وتحييد الخلايا التي قد تُفسَّر كمعادلات في برامج الجداول. */
  function toCSV(header, rows) {
    const cell = (v) => {
      let s = v === null || v === undefined ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    return '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  }
  function download(name, content, type = 'text/plain;charset=utf-8') {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = h('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); }
    catch (_) { /* file:// أو HTTP: بديل عبر عنصر نص مؤقت */
      const area = h('textarea.offscreen', { value: text });
      (document.querySelector('dialog[open]') || document.body).append(area); area.select();
      const ok = document.execCommand('copy'); area.remove();
      if (!ok) { toast(L('تعذّر النسخ.', 'Copy failed.'), 'err'); return; }
    }
    toast(L('تم النسخ.', 'Copied.'));
  }
  function parseJSON(text) {
    try { return JSON.parse(text); }
    catch (e) { throw new Error(L('صيغة JSON غير صحيحة: ', 'Invalid JSON: ') + e.message); }
  }
  function debounce(fn, ms = 250) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  NOC.ui = { h, clear, icon, button, field, select, card, empty, loading, badge, errorBox, toast, modal, confirmAction, dataTable, toCSV, download, copyText, parseJSON, debounce };
})(window.NOC);
