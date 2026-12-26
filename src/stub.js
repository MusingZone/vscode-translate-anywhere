'use strict';
const STUB_VERSION = 'v1';

/* This function and all of its dependencies are serialized into VS Code renderer files. */
function installRuntimeStub(config, embeddedRuntime, swapRelay) {
  const root = globalThis;
  const key = '__translateAnywhereRuntimeStub';
  if (root[key]?.config?.token === config.token) return;
  root[key]?.dispose?.();
  const text = value => new TextEncoder().encode(value);
  const hex = bytes => [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('');
  const nonce = () => hex(crypto.getRandomValues(new Uint8Array(16)));
  const endpoints = [...new Set(config.endpoints || (config.endpoint ? [config.endpoint] : []))].map(value => value.replace(/\/$/, ''));
  let activeEndpoint = config.endpoint || endpoints[0];
  let activeConfig = { ...config };
  let current;
  let activeHash = config.embeddedHash || '';
  let disposed = false;
  let hotSwap = false;
  let runtimeError = '';
  let timer;
  let retryTimer;
  let retryDelay = 1000;
  const cleanup = [];
  const on = (target, type, listener, options) => {
    target.addEventListener(type, listener, options);
    cleanup.push(() => target.removeEventListener(type, listener, options));
  };
  async function signature(token, value) {
    const keyObject = await crypto.subtle.importKey('raw', text(token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return hex(await crypto.subtle.sign('HMAC', keyObject, text(value)));
  }
  async function verifiedStatus(endpoint, timeout = 2000) {
    const challenge = nonce();
    const url = `${endpoint}/status?nonce=${challenge}`;
    const response = await fetch(url, { headers: { Origin: 'vscode-file://vscode-app' }, signal: AbortSignal.timeout(timeout) });
    const data = await response.json();
    if (!response.ok || !data.proof || !Number.isSafeInteger(data.epoch)) throw new Error('Unverified bridge');
    const expected = await signature(config.token, `${challenge}${new URL(endpoint).port}${data.epoch}`);
    if (expected !== String(data.proof).toLowerCase()) throw new Error('Bridge proof rejected');
    return data;
  }
  async function discover() {
    const results = await Promise.all(endpoints.map(async endpoint => {
      try { return { endpoint, ...(await verifiedStatus(endpoint)) }; } catch { return undefined; }
    }));
    const best = results.filter(Boolean).sort((a, b) => b.epoch - a.epoch)[0];
    if (!best) throw new Error('No verified bridge available');
    activeEndpoint = best.endpoint;
    return best;
  }
  function host() {
    const disposeList = [];
    return {
      timers: 0,
      setInterval(fn, ms) { const id = setInterval(fn, ms); disposeList.push(() => clearInterval(id)); return id; },
      setTimeout(fn, ms) { const id = setTimeout(fn, ms); disposeList.push(() => clearTimeout(id)); return id; },
      on(target, type, listener, options) { on(target, type, listener, options); },
      dispose() { for (const item of disposeList.splice(0).reverse()) try { item(); } catch {} },
      active: () => !disposed && root[key] === api
    };
  }
  async function start(next, nextConfig = activeConfig) {
    const previous = current;
    try { previous?.dispose?.(); } catch {}
    const startHost = host();
    const startedConfig = { ...nextConfig, endpoint: activeEndpoint, endpoints };
    try {
      const result = await next.start?.(startedConfig, startHost);
      activeConfig = startedConfig;
      current = { module: next, config: startedConfig, dispose() { result?.dispose?.(); startHost.dispose(); } };
    } catch (error) {
      startHost.dispose();
      current = undefined;
      if (root.__immersiveTranslateInstalled) delete root.__immersiveTranslateInstalled;
      if (previous?.module) {
        try { await start(previous.module, previous.config); } catch {}
      }
      throw error;
    }
  }
  async function embedded() {
    return { start: async (runtimeConfig, runtimeHost) => embeddedRuntime(runtimeConfig, undefined, runtimeHost) };
  }
  async function reportRuntime() {
    try { await fetch(`${activeEndpoint}/runtime/status`, { method: 'POST', headers: { Origin: 'vscode-file://vscode-app', 'Content-Type': 'application/json', 'X-Immersive-Token': config.token }, body: JSON.stringify({ hotSwap, hash: activeHash }) }); } catch {}
  }
  async function fetchRuntime(meta) {
    const response = await fetch(`${activeEndpoint}/runtime`, {
      headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': config.token },
      signal: AbortSignal.timeout(5000)
    });
    const code = await response.text();
    const expected = await signature(config.token, code);
    const actual = response.headers.get('X-Runtime-Signature');
    if (!response.ok || !actual || actual.toLowerCase() !== expected) throw new Error('Runtime signature rejected');
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    try {
      const module = await import(url);
      const nextConfig = {
        ...activeConfig,
        ...(typeof meta.version === 'string' ? { version: meta.version } : {}),
        ...(typeof meta.runtimeHash === 'string' ? { runtimeHash: meta.runtimeHash } : { runtimeHash: meta.hash }),
        ...(typeof meta.uiHash === 'string' ? { uiHash: meta.uiHash } : {})
      };
      await start(module, nextConfig);
      swapRelay?.(module.runtime, activeConfig);
      activeHash = meta.hash;
      hotSwap = true;
      runtimeError = '';
      await reportRuntime();
    } finally { URL.revokeObjectURL(url); }
  }
  async function sync(force = false) {
    try {
      const metaStatus = await discover();
      const embeddedCurrent = !metaStatus.runtimeHash || metaStatus.runtimeHash === config.embeddedHash;
      if (embeddedCurrent && !force) return;
      const response = await fetch(`${activeEndpoint}/runtime/meta`, {
        headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': config.token },
        signal: AbortSignal.timeout(3000)
      });
      const meta = await response.json();
      if (!response.ok || !meta.hash || (meta.hash === activeHash && current)) { retryDelay = 1000; return; }
      await fetchRuntime(meta);
      retryDelay = 1000;
    } catch (error) {
      if (!current) { try { await start(await embedded()); } catch {} }
      console.warn('[Translate Anywhere] Runtime hot swap unavailable; the previous runtime remains active:', error?.message || error);
      hotSwap = false;
      runtimeError = error?.message || String(error);
      await reportRuntime();
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { void sync(); }, retryDelay);
      retryDelay = Math.min(10000, retryDelay * 2);
    }
  }
  let lastActivity = Date.now();
  const noteActivity = () => { lastActivity = Date.now(); };
  on(window, 'pointerdown', noteActivity, true);
  on(window, 'keydown', noteActivity, true);
  on(window, 'focus', () => { schedule(); });
  function schedule() {
    if (disposed) return;
    if (Date.now() - lastActivity < 2000 || document.querySelector('.imt-panel:not([hidden]),[role="menu"]')) {
      setTimeout(schedule, 500);
      return;
    }
    void sync();
  }
  timer = setInterval(schedule, 60000);
  const api = {
    get config() { return activeConfig; },
    get endpoint() { return activeEndpoint; },
    get hotSwap() { return hotSwap; },
    get error() { return runtimeError; },
    discover,
    sync,
    dispose() {
      disposed = true;
      clearInterval(timer);
      clearTimeout(retryTimer);
      current?.dispose?.();
      for (const item of cleanup.splice(0).reverse()) try { item(); } catch {}
      if (root[key] === api) delete root[key];
    }
  };
  root[key] = api;
  void start(awaitedEmbeddedPlaceholder());
  function awaitedEmbeddedPlaceholder() { return { start: async (runtimeConfig, runtimeHost) => embeddedRuntime(runtimeConfig, undefined, runtimeHost) }; }
  void sync();
  return api;
}

module.exports = { STUB_VERSION, installRuntimeStub };
