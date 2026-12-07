/* اللغة والاتجاه وتنسيق القيم. */
window.NOC = window.NOC || {};
(function (NOC) {
  'use strict';

  const prefs = {
    get(key, fallback) {
      try { const v = localStorage.getItem('noc.' + key); return v === null ? fallback : JSON.parse(v); }
      catch (_) { return fallback; } /* التخزين قد يكون محظوراً؛ نعمل بالقيم الافتراضية */
    },
    set(key, value) {
      try { localStorage.setItem('noc.' + key, JSON.stringify(value)); } catch (_) { /* تفضيل فقط */ }
    }
  };

  let lang = prefs.get('lang', 'ar') === 'en' ? 'en' : 'ar';

  /** L('نص عربي', 'English text') — الترجمتان متجاورتان فلا يوجد مفتاح ناقص. */
  const L = (ar, en) => (lang === 'ar' ? ar : en);

  function setLang(next) {
    lang = next === 'en' ? 'en' : 'ar';
    prefs.set('lang', lang);
    applyLang();
  }
  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }

  const locale = () => (lang === 'ar' ? 'ar-SY-u-nu-latn-ca-gregory' : 'en-GB');

  const fmt = {
    dateTime(unix) {
      const n = Number(unix);
      if (!n) return '—';
      return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(n * 1000));
    },
    time(date) { return new Intl.DateTimeFormat(locale(), { timeStyle: 'medium' }).format(date); },
    shortTime(unix, spanSeconds) {
      const opts = spanSeconds > 2 * 86400 ? { month: 'numeric', day: 'numeric' } : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
      return new Intl.DateTimeFormat('en-GB', opts).format(new Date(unix * 1000));
    },
    duration(seconds) {
      let s = Math.max(0, Math.floor(seconds));
      const units = [[86400, L('ي', 'd')], [3600, L('س', 'h')], [60, L('د', 'm')], [1, L('ث', 's')]];
      const parts = [];
      for (const [size, label] of units) {
        if (s >= size) { parts.push(Math.floor(s / size) + ' ' + label); s %= size; }
        if (parts.length === 2) break;
      }
      return parts.join(' ') || '0 ' + L('ث', 's');
    },
    number(value, digits = 2) {
      const n = Number(value);
      return Number.isFinite(n) ? String(Number(n.toFixed(digits))) : '—';
    },
    /** قيمة مع وحدة Zabbix. البايت والبت يُحوّلان إلى بادئات. */
    value(value, units = '') {
      if (value === null || value === undefined || value === '') return '—';
      const n = Number(value);
      if (!Number.isFinite(n)) return String(value);
      if (units === 'uptime') return fmt.duration(n);
      if (units === 's' && Math.abs(n) < 1 && n !== 0) return fmt.number(n * 1000) + ' ms';
      if (['B', 'Bps', 'bps'].includes(units)) {
        const base = units === 'bps' ? 1000 : 1024;
        const prefixes = ['', 'K', 'M', 'G', 'T', 'P'];
        let v = n, i = 0;
        while (Math.abs(v) >= base && i < prefixes.length - 1) { v /= base; i++; }
        return `${fmt.number(v)} ${prefixes[i]}${units}`;
      }
      if (Math.abs(n) >= 1e9) return n.toExponential(2) + (units ? ' ' + units : '');
      return fmt.number(n, Math.abs(n) < 1 ? 4 : 2) + (units ? (units === '%' ? '%' : ' ' + units) : '');
    }
  };

  Object.assign(NOC, { prefs, L, fmt, setLang, applyLang, getLang: () => lang });
  applyLang();
})(window.NOC);
