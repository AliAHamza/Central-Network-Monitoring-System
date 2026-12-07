/**
 * عميل Zabbix API مركزي (JSON-RPC 2.0 عبر Fetch).
 * - التوكن في متغير خاص داخل الذاكرة فقط: لا يُخزَّن ولا يُطبع في Console.
 * - طريقة المصادقة حسب الإصدار: ترويسة Authorization من 6.4، وخاصية auth قبلها.
 * - دمج طلبات القراءة المتطابقة المتزامنة، مع مهلة وإلغاء.
 */
(function (NOC) {
  'use strict';
  const { L } = NOC;

  const NO_AUTH = new Set(['apiinfo.version', 'user.login', 'user.checkauthentication']);

  class ZabbixError extends Error {
    /** kind: network | timeout | http | protocol | auth | permission | method | api | state */
    constructor(kind, message, extra = {}) {
      super(message);
      this.name = 'ZabbixError';
      this.kind = kind;
      Object.assign(this, extra);
    }
  }

  function normalizeUrl(input) {
    let url;
    try { url = new URL(String(input).trim()); }
    catch (_) { throw new ZabbixError('state', L('عنوان الخادم غير صالح. مثال: https://zabbix.example.gov/zabbix', 'Invalid server URL. Example: https://zabbix.example.gov/zabbix')); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new ZabbixError('state', L('يجب أن يبدأ العنوان بـ https:// أو http://', 'The URL must start with https:// or http://'));
    if (url.username || url.password) throw new ZabbixError('state', L('لا تضع بيانات دخول داخل العنوان.', 'Do not put credentials in the URL.'));
    url.search = ''; url.hash = '';
    if (!url.pathname.endsWith('/api_jsonrpc.php')) url.pathname = url.pathname.replace(/\/(index\.php|zabbix\.php)$/, '').replace(/\/*$/, '') + '/api_jsonrpc.php';
    return url.href;
  }

  const compareVersions = (a, b) => {
    const x = String(a).split('.').map((n) => parseInt(n, 10) || 0), y = String(b).split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
    return 0;
  };

  function classify(err, method) {
    const text = [err.data, err.message].filter(Boolean).join(' — ') || 'Unknown error';
    let kind = 'api';
    if (/not authori[sz]ed|session terminated|re-login|api token expired|invalid api token/i.test(err.data || '')) kind = 'auth';
    else if (err.code === -32601 || /^Incorrect (API|method)/i.test(err.data || '')) kind = 'method';
    else if (/no permissions? to|permission denied|you do not have permission/i.test(err.data || '')) kind = 'permission';
    return new ZabbixError(kind, text, { code: err.code, data: err.data, method });
  }

  const abortError = () => new DOMException('Aborted', 'AbortError');

  class ZabbixClient {
    #token = null;
    #id = 0;
    #inflight = new Map();

    constructor() {
      this.url = null; this.version = null; this.authMode = 'header'; this.timeout = 30000;
      this.onAuthError = null; this.onStatus = null;
    }

    get hasToken() { return this.#token !== null; }
    atLeast(v) { return this.version !== null && compareVersions(this.version, v) >= 0; }

    configure({ url, timeout }) {
      this.reset();
      this.url = normalizeUrl(url);
      if (timeout) this.timeout = timeout;
    }
    reset() {
      for (const entry of this.#inflight.values()) entry.controller.abort();
      this.#inflight.clear();
      this.#token = null; this.version = null; this.url = null;
    }
    setToken(token) { this.#token = token || null; }
    setVersion(version, authPreference = 'auto') {
      this.version = version;
      if (this.atLeast('7.2')) this.authMode = 'header';            // خاصية auth أُزيلت في 7.2
      else if (!this.atLeast('5.4')) this.authMode = 'body';
      else if (authPreference === 'auto') this.authMode = this.atLeast('6.4') ? 'header' : 'body';
      else this.authMode = authPreference === 'body' || !this.atLeast('6.4') ? 'body' : 'header';
    }

    /** للمستكشف فقط: user.checkAuthentication يحتاج التوكن ضمن المعاملات. لا يُمرَّر لأي دالة أخرى. */
    currentTokenFor(method) { return method.toLowerCase() === 'user.checkauthentication' ? this.#token : '__CURRENT_TOKEN__'; }

    /** يبني الطلب. masked=true يخفي التوكن لعرضه على الشاشة. */
    buildRequest(method, params = {}, { masked = false, anonymous = false } = {}) {
      const headers = { 'Content-Type': 'application/json-rpc' };
      const body = { jsonrpc: '2.0', method, params, id: ++this.#id };
      if (!anonymous && !NO_AUTH.has(method.toLowerCase())) {
        if (!this.#token) throw new ZabbixError('state', L('لا يوجد اتصال: أدخل API Token في صفحة الاتصال.', 'Not connected: enter an API token on the connection page.'));
        const token = masked ? '********' : this.#token;
        if (this.authMode === 'header') headers.Authorization = 'Bearer ' + token; else body.auth = token;
      }
      return { url: this.url, headers, body };
    }

    async #post(headers, body, signal) {
      if (!this.url) throw new ZabbixError('state', L('لم يُحدَّد خادم Zabbix.', 'No Zabbix server configured.'));
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, this.timeout);
      const onAbort = () => controller.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        if (signal?.aborted) throw abortError();
        const response = await fetch(this.url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal,
          credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error' });
        if (!response.ok) {
          const hint = response.status === 412 ? L(' (الخادم رفض نوع المحتوى)', ' (content type rejected)') : response.status === 404 ? L(' (تحقق من مسار api_jsonrpc.php)', ' (check the api_jsonrpc.php path)') : '';
          throw new ZabbixError('http', `HTTP ${response.status} ${response.statusText}${hint}`, { status: response.status });
        }
        const text = await response.text();
        try { return JSON.parse(text); }
        catch (_) { throw new ZabbixError('protocol', L('الرد ليس JSON صالحاً. تأكد أن العنوان يشير إلى api_jsonrpc.php.', 'The response is not valid JSON. Make sure the URL points to api_jsonrpc.php.')); }
      } catch (error) {
        if (error instanceof ZabbixError) throw error;
        if (timedOut) throw new ZabbixError('timeout', L(`انتهت مهلة الطلب (${this.timeout / 1000} ثانية).`, `Request timed out (${this.timeout / 1000}s).`));
        if (signal?.aborted || error.name === 'AbortError') throw abortError();
        const mixed = location.protocol === 'https:' && this.url.startsWith('http:');
        throw new ZabbixError('network', mixed
          ? L('المتصفح يمنع الاتصال بخادم HTTP من صفحة HTTPS (Mixed Content). استخدم HTTPS للخادم.', 'The browser blocks HTTP requests from an HTTPS page (mixed content). Use HTTPS on the server.')
          : L('تعذّر الوصول إلى الخادم. الأسباب المحتملة: الخادم متوقف، العنوان خاطئ، شهادة TLS غير موثوقة، أو سياسة CORS تمنع مصدر هذه الصفحة.', 'Cannot reach the server. Possible causes: server down, wrong URL, untrusted TLS certificate, or CORS blocking this page origin.'));
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    }

    /** ينفذ الطلب ويعيد {request, response} الخام (للمستكشف). request يحوي التوكن مخفياً. */
    async exchange(method, params = {}, { signal } = {}) {
      const real = this.buildRequest(method, params);
      const shown = { url: real.url, headers: { ...real.headers }, body: { ...real.body } };
      if (shown.headers.Authorization) shown.headers.Authorization = 'Bearer ********';
      if (shown.body.auth) shown.body.auth = '********';
      const response = await this.#post(real.headers, real.body, signal);
      if (response.error) this.#report(classify(response.error, method));
      else this.onStatus?.(true);
      return { request: shown, response };
    }

    #report(error) {
      if (error.kind === 'auth') this.onAuthError?.(error);
      else if (['network', 'timeout', 'http', 'protocol'].includes(error.kind)) this.onStatus?.(false, error);
    }

    async #execute(method, params, signal) {
      try {
        const { headers, body } = this.buildRequest(method, params);
        const data = await this.#post(headers, body, signal);
        if (data.error) throw classify(data.error, method);
        if (!('result' in data)) throw new ZabbixError('protocol', L('رد JSON-RPC دون result.', 'JSON-RPC response without result.'), { method });
        this.onStatus?.(true);
        return data.result;
      } catch (error) {
        if (error instanceof ZabbixError) { error.method ??= method; this.#report(error); }
        throw error;
      }
    }

    /** الاستدعاء العام لأي Method. */
    call(method, params = {}, { signal } = {}) {
      if (!/^[a-z]+\.[A-Za-z]+$/.test(method)) return Promise.reject(new ZabbixError('state', L('اسم الدالة غير صالح.', 'Invalid method name.')));
      if (!/\.(get|getsli|version)$/i.test(method)) return this.#execute(method, params, signal);
      if (signal?.aborted) return Promise.reject(abortError());
      const key = method + JSON.stringify(params);
      let entry = this.#inflight.get(key);
      if (!entry) {
        const controller = new AbortController();
        entry = { controller, waiters: 0 };
        entry.promise = this.#execute(method, params, controller.signal).finally(() => { if (this.#inflight.get(key) === entry) this.#inflight.delete(key); });
        this.#inflight.set(key, entry);
      }
      entry.waiters++;
      if (!signal) return entry.promise;
      return new Promise((resolve, reject) => {
        const leave = () => {
          if (--entry.waiters <= 0) { entry.controller.abort(); this.#inflight.delete(key); }
          reject(abortError());
        };
        signal.addEventListener('abort', leave, { once: true });
        entry.promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave));
      });
    }

    /**
     * فحص آمن لتوفر الدوال: تُرسل دفعة واحدة دون أي مصادقة، فيرفضها الخادم قبل التنفيذ:
     * دالة غير موجودة → -32601 أو "Incorrect method"، ودالة موجودة → "Not authorised".
     * لا تُشمل الدوال التي لا تحتاج مصادقة.
     */
    async probeMethods(methods, { signal } = {}) {
      const list = methods.filter((m) => !NO_AUTH.has(m.toLowerCase()));
      const batch = list.map((method, id) => ({ jsonrpc: '2.0', method, params: {}, id }));
      const replies = await this.#post({ 'Content-Type': 'application/json-rpc' }, batch, signal);
      if (!Array.isArray(replies)) throw new ZabbixError('protocol', L('الخادم لم يقبل فحص الدوال على دفعة واحدة.', 'The server did not accept the batched method probe.'));
      const result = new Map();
      for (const reply of replies) {
        const method = list[reply.id];
        if (!method || !reply.error) continue;
        const e = classify(reply.error, method);
        if (e.kind === 'method') result.set(method, false);
        else if (e.kind === 'auth') result.set(method, true);
      }
      return result;
    }

    /** إصدار الخادم دون مصادقة. */
    getVersion(options) { return this.call('apiinfo.version', [], options); }
    /** يتحقق من التوكن ويعيد بيانات المستخدم (الدالة تُستدعى دون ترويسة مصادقة). */
    checkToken(options) {
      const isSession = this.#token && this.#token.length === 32;
      return this.#execute('user.checkAuthentication', isSession ? { sessionid: this.#token, extend: false } : { token: this.#token }, options?.signal);
    }
  }

  NOC.ZabbixClient = ZabbixClient;
  NOC.ZabbixError = ZabbixError;
  NOC.normalizeUrl = normalizeUrl;
  NOC.compareVersions = compareVersions;
  NOC.api = new ZabbixClient();
})(window.NOC);
