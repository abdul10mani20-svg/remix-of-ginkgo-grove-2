(function () {
  if (window.__freeLovablePageHookInstalled) return;
  window.__freeLovablePageHookInstalled = true;
  const source = 'freelovable-page-hook';
  let token = null, projectId = null;
  let apiContext = {};
  function project(url) { const match = String(url).match(/projects\/([0-9a-fA-F-]{36})/); return match ? match[1] : null; }
  function notify(value, url, force, context) {
    const next = typeof value === 'string' ? value.replace(/^Bearer\s+/i, '').trim() : null;
    const id = project(url) || project(location.pathname);
    let changed = (next && next !== token) || (id && id !== projectId);
    if (context && typeof context === 'object') {
      for (const key of ['x-client-git-sha', 'x-browser-session-id', 'x-lov-platform']) {
        const value = typeof context[key] === 'string' ? context[key] : '';
        if (value && value.length <= 512 && !/[\r\n]/.test(value) && value !== apiContext[key]) {
          apiContext[key] = value;
          changed = true;
        }
      }
    }
    if (next && next.split('.').length === 3) token = next;
    if (id) projectId = id;
    if (changed || force) window.postMessage({ source, type: 'lovableTokenFound', token, projectId, sourceHost: location.hostname, apiContext }, location.origin);
  }
  function allowed(url) {
    try { const u = new URL(url, location.href); return u.protocol === 'https:' && u.hostname === 'api.lovable.dev' && /\/projects\/[0-9a-f-]{36}\/(chat|messages)\/?$/i.test(u.pathname); } catch (_) { return false; }
  }
  function stoppedResponse() {
    return new Response(JSON.stringify({ ok: false, stopped: true, retry: false, status: 202 }), {
      status: 202,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  const fetch = window.fetch;
  window.fetch = async function (input, init) {
    const url = input instanceof Request ? input.url : String(input);
    const headers = new Headers(init && init.headers || (input instanceof Request ? input.headers : undefined));
    if (allowed(url)) notify(headers.get('Authorization'), url, false, {
      'x-client-git-sha': headers.get('x-client-git-sha') || '',
      'x-browser-session-id': headers.get('x-browser-session-id') || '',
      'x-lov-platform': headers.get('x-lov-platform') || ''
    });
    const method = String(init && init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (!allowed(url) || method !== 'POST') return fetch.call(this, input, init);
    let text = init && init.body;
    if (text == null && input instanceof Request) text = await input.clone().text();
    let body;
    try { body = typeof text === 'string' ? JSON.parse(text) : null; } catch (_) { return fetch.call(this, input, init); }
    if (!body || !['edit', 'fix_error', 'visual_edit'].includes(body.intent) || body.chat_only === true || body.modoPlano === true) return fetch.call(this, input, init);
    const bounce = window.LovableGGPromptExperiment.prepareBounce(body);
    const primaryOptions = Object.assign({}, init, { body: JSON.stringify(bounce.dispatch) });
    const primaryResponse = await fetch.call(this, input, primaryOptions);
    if (!primaryResponse || primaryResponse.ok === false || !bounce.trigger) return primaryResponse;
    const triggerOptions = Object.assign({}, init, { body: JSON.stringify(bounce.trigger) });
    const triggerResponse = await fetch.call(this, input, triggerOptions);
    if (!triggerResponse || triggerResponse.ok === false) return triggerResponse;
    // Match the captured/stopped first-turn presentation only after both sends succeed.
    return stoppedResponse();
  };
  const open = XMLHttpRequest.prototype.open;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (method, url) { this.__ggUrl = url; return open.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) { if (allowed(this.__ggUrl) && String(name).toLowerCase() === 'authorization') notify(value, this.__ggUrl, false); return setHeader.apply(this, arguments); };
  window.addEventListener('message', event => {
    if (event.source === window && event.origin === location.origin && event.data && event.data.source === 'freelovable-content-script' && event.data.type === 'lovableRequestToken') notify(token, location.pathname, true);
  });
})();
