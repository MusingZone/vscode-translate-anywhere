'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { Dictionary } = require('../src/dictionary');
const { createBridge, allowedOrigin } = require('../src/bridge');
const { createSpeechPlayer } = require('../src/speech');
const { patchSources, applyPatch, restorePatch, inspectInstallation, pathsFor, withPatchLock, patchConfig, patchedAfter, pruneStaleStates, withoutOurPatch } = require('../src/patcher');
const ui = require('../src/ui');
const { Vocabulary, mergeVocabulary } = require('../src/vocabulary');
const { installBrowserRelay } = require('../src/browser-relay');
const { createProblemNotifier } = require('../src/feedback');

const vscodeChecksum = text => crypto.createHash('sha256').update(text).digest('base64').replace(/=+$/, '');
const fixture = () => {
  const script = "\nconst searchParams = new URL(location.toString()).searchParams;\n" +
    "const disableServiceWorker = searchParams.has('disableServiceWorker');\n" +
    "\t\tif (!disableServiceWorker) {}\n" +
    "function toContentHtml(data) { const text = data.contents;\n" +
    "const newDocument = new DOMParser().parseFromString(text, 'text/html'); return text; }\n" +
    "const getActiveFrame = () => {};\nasync function update() {\n\t\t\t\t\tawait workerReady;\n" +
    "\t\t\t\tconst newFrame = {};\n\t\t\t\tconst contentDocument = {};\n\t\t\t\tconst newDocument = toContentHtml(data);\n" +
    "\t\t\t\thookupOnLoadHandlers(newFrame);\n\t\t\t\tif (initialStyleVersion !== styleVersion) {\n" +
    "\t\t\t\t\tapplyStyles(contentDocument, contentDocument.body);\n\t\t\t\t}\n}\n" +
    "function onFrameLoaded(contentDocument) { applyStyles(contentDocument, contentDocument.body); }\n";
  const hash = crypto.createHash('sha256').update(script.replace(/\r\n?/g, '\n')).digest('base64');
  const service = 'class BrowserService{constructor(){super();this.editorService=t;this.cdpService=i;this.browserViewService=n;}}';
  const bundle = `/* Copyright (C) Microsoft Corporation */\n${service}\nconsole.log("base");async _isPure(){let o=this.productService.checksums||{};}`;
  const html = `<meta content="default-src 'none'; connect-src 'self' https: ws:;"><script src="./workbench.js" type="module"></script>`;
  const loader = 'let e=new URL("vs/workbench/workbench.desktop.main.js",l).href;await import(e);';
  const sessionsBundle = `/* Copyright (C) Microsoft Corporation */\n${service}\nconsole.log("agents");async _isPure(){let s=this.productService.checksums||{};}`;
  const sessionsHtml = `<meta content="default-src 'none'; connect-src 'self' https: ws:;"><script src="./sessions.js" type="module"></script>`;
  const sessionsLoader = 'let t=new URL("vs/sessions/sessions.desktop.main.js",s).href;await import(t);';
  return {
    bundle, html, loader, sessionsBundle, sessionsHtml, sessionsLoader,
    browserMain: 'function install(e,i){e.ipc.on("vscode:browserView:keydown",i)}',
    browserPreload: 'const {contextBridge,ipcRenderer}=require("electron");contextBridge.exposeInIsolatedWorld(999,"probe",{});',
    webview: `<meta content="script-src 'sha256-${hash}' 'self'; frame-src 'self';"><script async type="module">${script}</script>`,
    product: `{\n\t"checksums": {\n\t\t"vs/workbench/workbench.desktop.main.js": "${vscodeChecksum(bundle)}",\n\t\t"vs/code/electron-browser/workbench/workbench.html": "${vscodeChecksum(html)}",\n\t\t"vs/code/electron-browser/workbench/workbench.js": "${vscodeChecksum(loader)}",\n\t\t"vs/sessions/sessions.desktop.main.js": "${vscodeChecksum(sessionsBundle)}",\n\t\t"vs/sessions/electron-browser/sessions.html": "${vscodeChecksum(sessionsHtml)}",\n\t\t"vs/sessions/electron-browser/sessions.js": "${vscodeChecksum(sessionsLoader)}",\n\t\t"vs/other.js": "keep"\n\t}\n}\n`
  };

};

test('integrated browser patch stays out of Electron main and the BrowserView preload', () => {
  const config = { endpoint: 'http://127.0.0.1:17865', token: 'browser-secret', uiHash: 'test' };
  const originals = fixture();
  const patched = patchSources(originals, ui.toString(), config);
  assert.equal(patched.browserMain, originals.browserMain);
  assert.equal(patched.browserPreload, originals.browserPreload);
  assert.match(patched.bundle, /__imtBrowserServices=/);
  assert.match(patched.bundle, /installBrowserRelay/);
  assert.match(patched.bundle, /\(runtime,nextConfig=.*\) => \{/,
    'the generated swap callback forwards refreshed runtime metadata to the browser relay');
  assert.ok(patched.bundle.includes(config.token), 'the trusted workbench owns the token');
  assert.ok(!patched.browserMain.includes(config.token));
  assert.ok(!patched.browserPreload.includes(config.token));
  const unknown = patchSources({
    ...originals, bundle: originals.bundle.replace('this.cdpService=i;this.browserViewService=n;', 'unknown layout')
  }, ui.toString(), config);
  assert.doesNotMatch(unknown.bundle, /__imtBrowserServices=/);
  assert.equal(unknown.browserMain, originals.browserMain);
  assert.equal(unknown.browserPreload, originals.browserPreload);
  assert.match(unknown.bundle, /IMMERSIVE_TRANSLATE_BEGIN/);
});

test('unsupported browser layouts leave other integrations usable and report the limitation', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-browser-layout-'));
  try {
    const root = path.join(temp, 'app');
    const state = path.join(temp, 'state');
    const originals = fixture();
    originals.bundle = originals.bundle.replace('this.cdpService=i;this.browserViewService=n;', 'unknown layout');
    const files = pathsFor(root);
    const mainTime = new Date('2020-01-02T03:04:05.000Z');
    for (const [key, file] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, originals[key]);
    }
    fs.utimesSync(files.browserMain, mainTime, mainTime);
    const config = { endpoint: 'http://127.0.0.1:17865', token: 'test' };
    const first = applyPatch(root, state, ui.toString(), config);
    assert.equal(first.browserUnsupported, true);
    assert.equal(first.hadPatch, false);
    assert.equal(first.rendererChanged, false);
    assert.equal(fs.readFileSync(files.browserMain, 'utf8'), originals.browserMain);
    assert.equal(fs.statSync(files.browserMain).mtimeMs, mainTime.getTime());
    assert.equal(fs.readFileSync(files.browserPreload, 'utf8'), originals.browserPreload);
    assert.match(fs.readFileSync(files.bundle, 'utf8'), /IMMERSIVE_TRANSLATE_BEGIN/);
    const second = applyPatch(root, state, ui.toString(), config);
    assert.equal(second.changed, false);
    assert.equal(second.hadPatch, true);
    assert.equal(second.browserUnsupported, true);
    assert.equal(restorePatch(root, state), true);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('installation inspection distinguishes verified pristine and patched disk states', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-integrity-inspect-'));
  try {
    const root = path.join(temp, 'app');
    const state = path.join(temp, 'state');
    const originals = fixture();
    for (const [key, file] of Object.entries(pathsFor(root))) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, originals[key]);
    }
    const before = inspectInstallation(root, state);
    assert.equal(before.overall, 'untracked');
    applyPatch(root, state, ui.toString(), { endpoint: 'http://127.0.0.1:17865', token: 'test' });
    const patched = inspectInstallation(root, state);
    assert.equal(patched.overall, 'patched');
    assert.equal(patched.productChecksumsMatch, false, 'product.json deliberately remains pristine');
    assert.equal(patched.effectiveChecksumsMatch, true);
    assert.equal(patched.backupsValid, true);
    restorePatch(root, state);
    const restored = inspectInstallation(root, state);
    assert.equal(restored.overall, 'original');
    assert.equal(restored.productChecksumsMatch, true);
    assert.equal(restored.backupsValid, true);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('applying the renderer relay restores legacy main-process and preload patches', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-main-migration-'));
  try {
    const root = path.join(temp, 'app');
    const state = path.join(temp, 'state');
    const originals = fixture();
    const files = pathsFor(root);
    for (const [key, file] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, originals[key]);
    }
    const config = { endpoint: 'http://127.0.0.1:17865', token: 'test' };
    const first = applyPatch(root, state, ui.toString(), config);
    const legacyState = JSON.parse(fs.readFileSync(first.stateFile, 'utf8'));
    const legacyMain = originals.browserMain +
      '\n/* IMMERSIVE_TRANSLATE_BEGIN */\nglobalThis.__imtAttachBrowserMain?.(ipc);\n/* IMMERSIVE_TRANSLATE_END */\n';
    const legacyPreload = originals.browserPreload +
      '\n/* IMMERSIVE_TRANSLATE_BEGIN */\ninstallBrowserPreload();\n/* IMMERSIVE_TRANSLATE_END */\n';
    fs.writeFileSync(files.browserMain, legacyMain);
    fs.writeFileSync(files.browserPreload, legacyPreload);
    legacyState.files.browserMain.patchedHash = crypto.createHash('sha256').update(legacyMain).digest('hex');
    legacyState.files.browserPreload.patchedHash = crypto.createHash('sha256').update(legacyPreload).digest('hex');
    fs.writeFileSync(first.stateFile, JSON.stringify(legacyState));
    const migrated = applyPatch(root, state, ui.toString(), config);
    assert.equal(migrated.mainChanged, true);
    assert.equal(fs.readFileSync(files.browserMain, 'utf8'), originals.browserMain);
    assert.equal(fs.readFileSync(files.browserPreload, 'utf8'), originals.browserPreload);
    assert.ok(fs.readFileSync(files.bundle, 'utf8').includes('__imtInstallBrowserRelay'));
    const disableState = JSON.parse(fs.readFileSync(migrated.stateFile, 'utf8'));
    fs.writeFileSync(files.browserMain, legacyMain);
    disableState.files.browserMain.patchedHash = crypto.createHash('sha256').update(legacyMain).digest('hex');
    fs.writeFileSync(migrated.stateFile, JSON.stringify(disableState));
    assert.deepEqual(restorePatch(root, state, true), { changed: true, mainChanged: true });
    assert.equal(fs.readFileSync(files.browserMain, 'utf8'), originals.browserMain);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('renderer-only BrowserView relay streams AI, validates capabilities and cancels', async () => {
  const token = 'relay-secret';
  let cancelled = false;
  let primaryAttempts = 0;
  let primaryAborted = 0;
  let primaryMode = 'server-error';
  let relayToggles = 0;
  const primaryEndpoint = 'http://127.0.0.1:1';
  const relayFeedback = [];
  const server = await createBridge({
    token, port: 0, isEnabled: () => true,
    getStatus: () => ({ version: 'test', settings: { translationEngine: 'ai' } }),
    dictionary: { lookup: async text => ({ found: true, translation: `译:${text}`, source: 'test dictionary' }) },
    vocabulary: { has: () => false, toggle: () => { relayToggles++; return true; } },
    translate: (text, onDelta, signal) => {
      if (text === 'slow') {
        onDelta('first');
        return new Promise((resolve, reject) => {
          const abort = () => {
            cancelled = true;
            reject(signal.reason || new Error('cancelled'));
          };
          if (signal.aborted) abort();
          else signal.addEventListener('abort', abort, { once: true });
        });
      }
      onDelta('hello');
      return Promise.resolve({ translation: '你好', source: 'test model' });
    },
    onFeedback: payload => relayFeedback.push(payload),
    onError: () => {}
  });
  class FakeCdp {
    constructor() {
      this.messageListeners = new Set();
      this.destroyListeners = new Set();
      this.replies = [];
      this.bindingName = '';
      this.pageSource = '';
      this.attachedSessions = new Set();
      this.groupsCreated = 0;
    }
    onCDPMessage() {
      return listener => {
        this.messageListeners.add(listener);
        return { dispose: () => this.messageListeners.delete(listener) };
      };
    }
    onDidDestroy() {
      return listener => {
        this.destroyListeners.add(listener);
        return { dispose: () => this.destroyListeners.delete(listener) };
      };
    }
    emit(message) {
      for (const listener of this.messageListeners) listener(message);
    }
    sendCDPMessage(_groupId, message) {
      queueMicrotask(() => {
        let result = {};
        if (message.method === 'Target.getTargets') {
          result = { targetInfos: [{ targetId: 'target', type: 'page' }] };
        } else if (message.method === 'Target.attachToTarget') {
          const sessionId = message.params.targetId === 'target-2' ? 'page-session-2' : 'page-session';
          this.attachedSessions.add(sessionId);
          result = { sessionId };
        } else if (message.method === 'Page.getFrameTree') {
          result = { frameTree: { frame: { id: 'frame' } } };
        } else if (message.method === 'Page.createIsolatedWorld') {
          result = { executionContextId: 17 };
        } else if (message.method === 'Runtime.addBinding') {
          this.bindingName = message.params.name;
        } else if (message.method === 'Runtime.evaluate') {
          const expression = message.params.expression;
          if (expression.startsWith('({owner:')) {
            result = { result: { value: { owner: '', ready: false } } };
          } else if (expression.startsWith('globalThis[')) {
            const open = expression.indexOf('](');
            const close = expression.lastIndexOf(')');
            this.replies.push(JSON.parse(expression.slice(open + 2, close)));
          } else {
            this.pageSource = expression;
          }
        }
        this.emit({ id: message.id, sessionId: message.sessionId, result });
      });
      return Promise.resolve();
    }
    async createSessionGroup() { this.groupsCreated++; return 'group'; }
    async destroySessionGroup() {}
  }
  const cdp = new FakeCdp();
  const listeners = new Set();
  const browserInput = { id: 'browser', resolve: async () => ({ network: undefined }) };
  const browsers = {
    getKnownBrowserViews: () => new Map([['browser', browserInput]]),
    onDidChangeBrowserViews: listener => {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    }
  };
  const root = {
    __imtBrowserServices: { cdp, browsers },
    AbortController, AbortSignal, ReadableStream, Response, TextDecoder, TextEncoder, Uint8Array, URL,
    console, crypto: crypto.webcrypto,
    fetch: (url, init) => {
      const requested = new URL(url);
      if (requested.origin === primaryEndpoint) {
        if (requested.pathname === '/status') return Promise.reject(new Error('frozen primary status'));
        primaryAttempts++;
        if (primaryMode === 'server-error') {
          return Promise.resolve(new Response(JSON.stringify({ error: 'owner failure' }), {
            status: 500, headers: { 'Content-Type': 'application/json' }
          }));
        }
        return new Promise((resolve, reject) => {
          const abort = () => { primaryAborted++; reject(init.signal.reason || new Error('primary aborted')); };
          if (init.signal.aborted) abort();
          else init.signal.addEventListener('abort', abort, { once: true });
        });
      }
      return fetch(url, { ...init, headers: { ...init.headers, Origin: 'vscode-file://vscode-app' } });
    },
    setTimeout, clearTimeout, setInterval, clearInterval,
    btoa: text => Buffer.from(text, 'binary').toString('base64')
  };
  const waitFor = async (predicate, message) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.fail(message);
  };
  const request = (id, pathname, body) => cdp.emit({
    method: 'Runtime.bindingCalled',
    sessionId: 'page-session',
    params: {
      name: cdp.bindingName, executionContextId: 17,
      payload: JSON.stringify({ capability, type: 'request', id, url: endpoint + pathname, body })
    }
  });
  let endpoint;
  let capability;
  const pageRuntime = function testRuntime() {};
  try {
    endpoint = `http://127.0.0.1:${server.address().port}`;
    installBrowserRelay(root, {
      endpoint: primaryEndpoint, endpoints: [primaryEndpoint, endpoint], token, uiHash: 'relay',
      runtimeHash: 'relay-runtime-hash', version: '1.2.1',
      bridgeRequestTimeoutMs: 50, bridgeStreamTimeoutMs: 1000
    }, pageRuntime);
    await waitFor(() => cdp.pageSource && cdp.bindingName, 'relay did not attach to the BrowserView');
    assert.ok(!cdp.pageSource.includes(token), 'page isolated world source must not contain the bridge token');
    assert.match(cdp.pageSource, /"version":"1\.2\.1"/, 'hot-swappable browser pages receive current runtime metadata');
    assert.match(cdp.pageSource, /"runtimeHash":"relay-runtime-hash"/);
    capability = /const capability = "([^"]+)"/.exec(cdp.pageSource)?.[1];
    assert.match(capability || '', /^[0-9a-f]{32}$/);
    const installedSource = cdp.pageSource;
    root.__imtInstallBrowserRelay({ cdp, browsers });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cdp.groupsCreated, 1, 'opening another editor with the same service pair must not replace the relay');
    assert.equal(cdp.pageSource, installedSource);

    const vm = require('node:vm');
    let removed = 0;
    const pageDocument = {
      documentElement: { dataset: {} },
      querySelectorAll: () => [{ remove() { removed++; } }]
    };
    const pageContext = vm.createContext({ document: pageDocument });
    vm.runInContext(installedSource, pageContext);
    pageDocument.documentElement.dataset.imtRelayOwner = 'replacement-owner';
    const before = removed;
    vm.runInContext(installedSource, pageContext);
    assert.equal(removed, before, 'an obsolete isolated world must not remove the replacement UI');
    assert.equal(pageDocument.documentElement.dataset.imtRelayOwner, 'replacement-owner', 'an obsolete health check must not reclaim ownership');
    request('bad-route', '/handover', '{"version":"0.10.0"}');
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(cdp.replies.length, 0);
    const toggle = JSON.stringify({ text: 'fox', action: 'toggle', translation: '译' });
    request('vocab-server-error', '/vocab', toggle);
    await waitFor(() => cdp.replies.some(reply => reply.id === 'vocab-server-error' && reply.type === 'complete'),
      'completed relay error did not reach the page');
    assert.equal(cdp.replies.find(reply => reply.id === 'vocab-server-error').status, 500);
    assert.equal(primaryAttempts, 1);
    assert.equal(primaryAborted, 0, 'a completed 500 is not a frozen-owner retry');
    assert.equal(relayToggles, 0, 'a completed 500 is not replayed on the replacement');
    primaryMode = 'timeout';
    request('vocab-timeout', '/vocab', toggle);
    await waitFor(() => cdp.replies.some(reply => reply.id === 'vocab-timeout' && reply.type === 'error'),
      'timed-out mutation did not fail explicitly');
    assert.equal(primaryAttempts, 2);
    assert.equal(primaryAborted, 1);
    assert.equal(relayToggles, 0, 'an ambiguous mutation is not replayed on the replacement');
    request('lookup', '/lookup', '{"text":"fox"}');
    await waitFor(() => cdp.replies.some(reply => reply.id === 'lookup' && reply.type === 'complete'),
      'dictionary response did not complete');
    const lookup = cdp.replies.find(reply => reply.id === 'lookup' && reply.type === 'complete');
    assert.deepEqual(JSON.parse(Buffer.from(lookup.body, 'base64')), {
      found: true, translation: '译:fox', source: 'test dictionary'
    });
    request('feedback', '/feedback', '{"code":"lookup-failed","area":"browser","detail":"relay failure"}');
    await waitFor(() => cdp.replies.some(reply => reply.id === 'feedback' && reply.type === 'complete'),
      'feedback response did not complete');
    assert.equal(relayFeedback[0].code, 'lookup-failed');
    request('ai', '/ai', '{"text":"hello"}');
    await waitFor(() => cdp.replies.some(reply => reply.id === 'ai' && reply.type === 'end'),
      'AI stream did not finish');
    assert.equal(cdp.replies.some(reply => reply.id === 'ai' && reply.type === 'start'), true);
    assert.equal(cdp.replies.some(reply => reply.id === 'ai' && reply.type === 'chunk'), true);
    cdp.emit({ method: 'Target.targetCreated', params: { targetInfo: { targetId: 'target-2', type: 'iframe' } } });
    await waitFor(() => cdp.attachedSessions.has('page-session-2'), 'second BrowserView target did not attach');
    request('slow', '/ai', '{"text":"slow"}');
    await waitFor(() => cdp.replies.some(reply => reply.id === 'slow' && reply.type === 'chunk'),
      'slow AI stream did not start');
    cdp.emit({
      method: 'Runtime.executionContextDestroyed', sessionId: 'page-session-2',
      params: { executionContextId: 17 }
    });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(cancelled, false, 'teardown in another CDP target cancelled the active request');
    cdp.emit({
      method: 'Runtime.bindingCalled', sessionId: 'page-session',
      params: {
        name: cdp.bindingName, executionContextId: 17,
        payload: JSON.stringify({ capability, type: 'abort', id: 'slow' })
      }
    });
    for (let attempt = 0; !cancelled && attempt < 100; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.equal(cancelled, true);
  } finally {
    root.__imtDisposeBrowserRelay?.();
    await new Promise(resolve => server.close(resolve));
  }
});

test('offline dictionary covers common words, Chinese definitions and misses', () => {
  const dictionary = new Dictionary(path.join(__dirname, '..', 'data', 'dictionary.json.gz'));
  assert.ok(Object.keys(dictionary.entries).length > 500000);
  for (const word of ['hello', 'release', 'performance', 'translate', 'markdown', 'selection', 'computer']) {
    const result = dictionary.lookup(word);
    assert.equal(result.found, true, word);
    assert.match(result.translation, /[\u3400-\u9fff]/);
  }
  assert.equal(dictionary.lookup(' COMPUTERS ').found, true);
  assert.equal(dictionary.lookup('qzxvnotaword').found, false);
});

test('async dictionary load matches sync load without long event-loop stalls', async () => {
  let maxStall = 0;
  let last = Date.now();
  const timer = setInterval(() => { const now = Date.now(); maxStall = Math.max(maxStall, now - last); last = now; }, 5);
  let dictionary;
  try {
    dictionary = await Dictionary.load(path.join(__dirname, '..', 'data', 'dictionary.json.gz'));
    assert.equal((await dictionary.lookup('translate')).found, true);
    assert.ok(maxStall < 750, `event loop stalled ${maxStall} ms while parsing 770,238 entries`);
  } finally {
    clearInterval(timer);
    dictionary?.dispose?.();
  }
});

test('dictionary workers time out when stalled and surface unexpected exits', async () => {
  const file = path.join(__dirname, '..', 'data', 'dictionary.json.gz');
  await assert.rejects(Dictionary.load(file, 'en', { timeoutMs: 1 }).then(dictionary => {
    dictionary.dispose();
    return dictionary;
  }), /timed out/i);

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-dictionary-worker-'));
  let dictionary;
  let timer;
  try {
    const small = path.join(temp, 'small.json.gz');
    fs.writeFileSync(small, require('node:zlib').gzipSync(JSON.stringify({ user: ['', '使用者'] })));
    dictionary = await Dictionary.load(small);
    assert.equal(dictionary.entryCount, 1);
    const failed = new Promise((resolve, reject) => {
      dictionary.onFailure = resolve;
      timer = setTimeout(() => reject(new Error('worker exit was not reported')), 2000);
    });
    await dictionary.worker.terminate();
    const error = await failed;
    assert.match(error.message, /worker exited unexpectedly/i);
    await assert.rejects(dictionary.lookup('user'), /worker exited unexpectedly/i);
  } finally {
    clearTimeout(timer);
    dictionary?.dispose();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('a stuck dictionary lookup fails all pending requests and retires its worker', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-dictionary-stall-'));
  let dictionary;
  let timer;
  try {
    const file = path.join(temp, 'small.json.gz');
    fs.writeFileSync(file, require('node:zlib').gzipSync(JSON.stringify({ user: ['', '使用者'] })));
    dictionary = await Dictionary.load(file);
    dictionary.requestTimeoutMs = 1000;
    const completed = await Promise.all([dictionary.lookup('user'), dictionary.lookup('other')]);
    assert.deepEqual(completed.map(result => result.found), [true, false]);
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.equal(dictionary.disposed, false, 'completed lookups must not leave timeout timers behind');
    dictionary.requestTimeoutMs = 25;
    dictionary.worker.postMessage = () => {};
    let failures = 0;
    dictionary.onFailure = () => failures++;
    const pending = Promise.allSettled([dictionary.lookup('user'), dictionary.lookup('other')]);
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('stuck lookups never timed out')), 2000);
    });
    const results = await Promise.race([pending, deadline]);
    assert.ok(results.every(result => result.status === 'rejected' && /timed out/i.test(result.reason.message)));
    assert.equal(failures, 1);
    assert.equal(dictionary.disposed, true);
    assert.equal(dictionary.pending.size, 0);
    await assert.rejects(dictionary.lookup('user'), /timed out/i);
  } finally {
    clearTimeout(timer);
    dictionary?.dispose();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('patches keep CSP checks and verify exact inline hash', () => {
  const patched = patchSources(fixture(), ui.toString(), { endpoint: 'http://127.0.0.1:17865', token: 'test' });
  assert.ok(patched.html.includes("https: ws: http://127.0.0.1:17865;"));
  assert.ok(!patched.webview.includes("'unsafe-inline'"));
  const script = /<script async type="module">([\s\S]*?)<\/script>/.exec(patched.webview)[1];
  assert.doesNotThrow(() => new Function(script));
  const hash = crypto.createHash('sha256').update(script.replace(/\r\n?/g, '\n')).digest('base64');
  assert.ok(patched.webview.includes(`'sha256-${hash}'`));
  // Keep product.json untouched so already-running renderer windows retain valid in-memory checksums.
  assert.equal(patched.product, fixture().product);
  const checksums = JSON.parse(patched.product).checksums;
  assert.equal(checksums['vs/workbench/workbench.desktop.main.js'], vscodeChecksum(fixture().bundle));
  assert.equal(checksums['vs/code/electron-browser/workbench/workbench.html'], vscodeChecksum(fixture().html));
  assert.equal(checksums['vs/code/electron-browser/workbench/workbench.js'], vscodeChecksum(fixture().loader));
  assert.equal(checksums['vs/other.js'], 'keep');
  assert.ok(patched.product.startsWith('{\n\t"checksums"'), 'formatting preserved');
  const unsupportedIntegrity = fixture();
  unsupportedIntegrity.bundle = unsupportedIntegrity.bundle.replace('async _isPure()', 'async _integrityCheck()');
  unsupportedIntegrity.product = unsupportedIntegrity.product.replace(
    vscodeChecksum(fixture().bundle), vscodeChecksum(unsupportedIntegrity.bundle));
  assert.throws(() => patchSources(unsupportedIntegrity, ui.toString(), { endpoint: 'http://127.0.0.1:17865', token: 'test' }),
    /integrity-check layout/);
  assert.throws(() => patchSources({ ...fixture(), webview: '<html></html>' }, ui.toString(), {}), /Unsupported/);
  assert.throws(() => patchSources({ ...fixture(), html: '<html></html>' }, ui.toString(), {}), /CSP/);
});

test('integrity patch supports formatted and nullish-coalescing bundle layouts', () => {
  const originals = fixture();
  originals.bundle = originals.bundle.replace(
    'async _isPure(){let o=this.productService.checksums||{};}',
    'async _isPure() { const checksums = this.productService.checksums ?? {}; }'
  );
  originals.product = originals.product.replace(
    vscodeChecksum(fixture().bundle), vscodeChecksum(originals.bundle));
  const patched = patchSources(originals, ui.toString(), {
    endpoint: 'http://127.0.0.1:17865', token: 'test'
  });
  assert.ok(patched.bundle.includes(
    'const checksums = (await globalThis.__imtFreshChecksums?.())??this.productService.checksums ?? {};'
  ));
  assert.equal(patched.product, originals.product);
  assert.equal(withoutOurPatch('bundle', patched.bundle, 'http://127.0.0.1:17865'), originals.bundle);
});

test('only the self-contained Translate Anywhere webview starts in worker-free mode', async () => {
  const originals = fixture();
  const config = { endpoint: 'http://127.0.0.1:17865', token: 'test' };
  const patched = patchSources(originals, ui.toString(), config);
  const script = /<script async type="module">([\s\S]*?)<\/script>/.exec(patched.webview)[1];
  const original = /<script async type="module">([\s\S]*?)<\/script>/.exec(originals.webview)[1];
  const ours = /\n\/\* IMMERSIVE_TRANSLATE_BEGIN \*\/[\s\S]*?\/\* IMMERSIVE_TRANSLATE_END \*\/\n/g;
  assert.equal(script.replace(ours, ''), original, 'VS Code\'s own webview flow, including its service worker, is untouched');
  const prelude = script.slice(0, script.indexOf('const getActiveFrame'));
  const disabledFor = query => new Function('location', 'hostMessaging', `${prelude}; return disableServiceWorker;`)(
    { toString: () => `https://example.test/?${query}` }, { handlers: new Map() }
  );
  assert.equal(disabledFor('extensionId=MusingZone.vscode-translate-anywhere'), true);
  assert.equal(disabledFor('extensionId=vscode.markdown-language-features'), false);
  assert.equal(disabledFor('extensionId=other.extension'), false);
  assert.equal(disabledFor('extensionId=other.musingzone.vscode-translate-anywhere'), false);
  assert.equal(disabledFor(''), false);
  assert.equal(disabledFor('extensionId=other.extension&disableServiceWorker=true'), true);

  // Other webviews keep VS Code's exact registration promise; a rejection is only recorded for the explanation.
  const registerFor = async (query, outcome) => {
    delete globalThis.__imtWorkerFailure;
    const container = { register: () => outcome };
    new Function('location', 'hostMessaging', 'navigator', `${prelude}; return disableServiceWorker;`)(
      { toString: () => `https://example.test/?${query}` }, { handlers: new Map() }, { serviceWorker: container });
    const returned = container.register('service-worker.js');
    assert.equal(returned, outcome);
    await returned.catch(() => {});
    await new Promise(resolve => setImmediate(resolve));
    return globalThis.__imtWorkerFailure;
  };
  const invalidState = Object.assign(new Error('The document is in an invalid state.'), { name: 'InvalidStateError' });
  try {
    assert.equal(await registerFor('extensionId=vscode.markdown-language-features', Promise.reject(invalidState)), 'InvalidStateError');
    assert.equal(await registerFor('extensionId=vscode.markdown-language-features', Promise.resolve({})), undefined);
    assert.equal(await registerFor('extensionId=MusingZone.vscode-translate-anywhere', Promise.reject(invalidState)), undefined);
  } finally {
    delete globalThis.__imtWorkerFailure;
  }
  const source = originals.webview.replace('const disableServiceWorker =', 'const unknownWorkerOption =');
  assert.throws(() => patchSources({ ...originals, webview: source }, ui.toString(), config), /service-worker layout/);
});

test('problem notifications are budgeted per background code while direct actions stay immediate', async () => {
  let owner = false;
  let time = 1000;
  const shown = [];
  const notify = createProblemNotifier((message, options) => shown.push({ message, options }), {
    windowMs: 600000, now: () => time, isOwner: () => owner
  });
  await notify('same-code', 'not owner');
  assert.equal(shown.length, 0);
  owner = true;
  await notify('same-code', 'first');
  await notify('same-code', 'repeat');
  await notify('other-code', 'different');
  assert.deepEqual(shown.map(item => item.message), ['first', 'different']);
  owner = false;
  await notify('same-code', 'direct 1', { userInitiated: true });
  await notify('same-code', 'direct 2', { userInitiated: true });
  assert.deepEqual(shown.slice(-2).map(item => item.message), ['direct 1', 'direct 2']);
  owner = true;
  time += 600001;
  await notify('same-code', 'after budget');
  assert.equal(shown.at(-1).message, 'after budget');
});

test('sidebar remains self-contained when service workers are disabled', () => {
  const Module = require('node:module');
  const load = Module._load;
  Module._load = (request, ...rest) => request === 'vscode' ? {} : load(request, ...rest);
  try {
    const { SettingsPanel, STRINGS } = require('../src/panel');
    const panel = new SettingsPanel({}, { initialState: () => ({ uiLanguage: 'zh' }) });
    const assignments = [];
    const webview = { onDidReceiveMessage() {} };
    Object.defineProperty(webview, 'html', { set: value => assignments.push(value) });
    const view = { webview, onDidChangeVisibility() {}, onDidDispose() {} };
    panel.resolveWebviewView(view);
    assert.deepEqual(view.webview.options.localResourceRoots, []);
    assert.equal(assignments.length, 1, 'the first document already uses the configured interface language');
    assert.match(assignments[0], /正在载入 Translate Anywhere/);
    assert.doesNotMatch(assignments[0], /Loading Translate Anywhere/);
    const html = panel.html(STRINGS.en);
    assert.match(html, /default-src 'none'; img-src data:;/);
    assert.doesNotMatch(html, /<(?:script|link|img|iframe|video|audio|source)\b[^>]*\b(?:src|href)\s*=/i);
  } finally { Module._load = load; }
});

test('sidebar serializes overlapping state refreshes', async () => {
  const Module = require('node:module');
  const load = Module._load;
  Module._load = (request, ...rest) => request === 'vscode' ? {} : load(request, ...rest);
  try {
    const { SettingsPanel } = require('../src/panel');
    const releases = [];
    const posted = [];
    const panel = new SettingsPanel({}, {
      initialState: () => ({ uiLanguage: 'en' }),
      state: () => new Promise(resolve => releases.push(version =>
        resolve({ uiLanguage: 'en', version, problems: null, problemBadgeEnabled: false })))
    });
    let receive;
    const webview = {
      onDidReceiveMessage: callback => { receive = callback; },
      postMessage: message => posted.push(message)
    };
    const view = { webview, visible: true, onDidChangeVisibility() {}, onDidDispose() {} };
    panel.resolveWebviewView(view);
    await receive({ type: 'ready' });
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(releases.length, 1);
    panel.refresh(0);
    panel.refresh(0);
    releases[0]('stale');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(releases.length, 2, 'only one follow-up refresh is queued');
    assert.equal(posted.some(message => message.state?.version === 'stale'), false);
    releases[1]('fresh');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(posted.at(-1).state.version, 'fresh');
  } finally { Module._load = load; }
});

test('each patch loads under new URLs, because Reload Window reuses the in-memory module cache', () => {
  const config = { endpoint: 'http://127.0.0.1:17865', token: 'test' };
  const first = patchSources(fixture(), ui.toString(), config);
  const stamp = /src="\.\/workbench\.js(\?imt=[0-9a-f]{12})"/.exec(first.html)?.[1];
  assert.ok(stamp, 'loader script URL is versioned');
  assert.ok(first.loader.includes(`"vs/workbench/workbench.desktop.main.js${stamp}"`), 'bundle import uses the same version');
  const second = patchSources(fixture(), ui.toString(), { ...config, token: 'other' });
  assert.notEqual(/\?imt=[0-9a-f]+/.exec(second.html)[0], stamp, 'a changed bundle gets a new URL');
  // Unknown layouts keep working, just without cache busting, and never get half of the change.
  const unknown = patchSources({ ...fixture(), loader: 'import("./other.js")' }, ui.toString(), config);
  assert.ok(!unknown.html.includes('?imt=') && !unknown.loader.includes('?imt='));
});

test('new renderers verify a filtered checksum set while product.json stays pristine', () => {
  const originals = fixture();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-pure-'));
  try {
    const root = path.join(temp, 'app');
    const state = path.join(temp, 'state');
    const files = pathsFor(root);
    for (const [key, file] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, originals[key]);
    }
    const config = patchConfig({ endpoint: 'http://127.0.0.1:17865', token: 'test', runtime: ui.toString() });
    assert.equal(applyPatch(root, state, ui.toString(), config).changed, true);
    const bundle = fs.readFileSync(files.bundle, 'utf8');
    assert.ok(bundle.includes('let o=(await globalThis.__imtFreshChecksums?.())||this.productService.checksums||{};'));
    assert.match(bundle, /delete checksums\[path\]/);
    assert.equal((bundle.match(/__imtFreshChecksums=async/g) || []).length, 1);
    assert.equal(fs.readFileSync(files.product, 'utf8'), originals.product);
    // A runtime-only change stays on the signed bridge download path; the stub and embedded fallback patch stay stable.
    const newer = ui.toString() + '\n';
    const runtimeOnly = applyPatch(root, state, newer, patchConfig({ endpoint: config.endpoint, token: 'test', runtime: newer }));
    assert.equal(runtimeOnly.changed, false);
    assert.equal(runtimeOnly.runtimeChanged, true);
    assert.equal(runtimeOnly.hadPatch, true);
    const again = fs.readFileSync(files.bundle, 'utf8');
    assert.equal((again.match(/__imtFreshChecksums\?\.\(\)/g) || []).length, 1);
    assert.equal(restorePatch(root, state), true);
    for (const [key, file] of Object.entries(files)) assert.equal(fs.readFileSync(file, 'utf8'), originals[key], key);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('the Agents window is patched like the workbench, and is optional and upgradeable', () => {
  const config = { endpoint: 'http://127.0.0.1:17865', token: 'test' };
  const patched = patchSources(fixture(), ui.toString(), config);
  assert.ok(patched.sessionsBundle.includes('IMMERSIVE_TRANSLATE_BEGIN'));
  assert.ok(patched.sessionsBundle.includes("new URL('../../../../product.json',location.href)"), 'product.json is four levels above sessions.html');
  assert.ok(patched.sessionsHtml.includes('https: ws: http://127.0.0.1:17865;'));
  const stamp = /src="\.\/sessions\.js(\?imt=[0-9a-f]{12})"/.exec(patched.sessionsHtml)?.[1];
  assert.ok(stamp && patched.sessionsLoader.includes(`"vs/sessions/sessions.desktop.main.js${stamp}"`));
  const checksums = JSON.parse(patched.product).checksums;
  for (const [key, rel] of [['sessionsBundle', 'vs/sessions/sessions.desktop.main.js'], ['sessionsHtml', 'vs/sessions/electron-browser/sessions.html'], ['sessionsLoader', 'vs/sessions/electron-browser/sessions.js']]) {
    assert.equal(checksums[rel], vscodeChecksum(fixture()[key]), rel);
  }
  // An Agents window layout this version does not know must not block the main window.
  const odd = patchSources({ ...fixture(), sessionsHtml: '<html></html>' }, ui.toString(), config);
  assert.ok(odd.bundle.includes('IMMERSIVE_TRANSLATE_BEGIN'));
  assert.equal(odd.sessionsBundle, fixture().sessionsBundle);
  assert.equal(odd.sessionsHtml, '<html></html>');

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-agents-'));
  try {
    const root = path.join(temp, 'app');
    const state = path.join(temp, 'state');
    const originals = fixture();
    const files = pathsFor(root);
    for (const [key, file] of Object.entries(files)) {
      if (key.startsWith('sessions')) continue;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, originals[key]);
    }
    // VS Code without the Agents window.
    const { stateFile } = applyPatch(root, state, ui.toString(), config);
    assert.ok(!Object.keys(JSON.parse(fs.readFileSync(stateFile, 'utf8')).files).some(key => key.startsWith('sessions')));
    // Same folder now has the Agents window files (simulates state written by a release before Agents support).
    for (const key of ['sessionsBundle', 'sessionsHtml', 'sessionsLoader']) {
      fs.mkdirSync(path.dirname(files[key]), { recursive: true });
      fs.writeFileSync(files[key], originals[key]);
    }
    assert.equal(applyPatch(root, state, ui.toString(), config).changed, true);
    assert.ok(fs.readFileSync(files.sessionsBundle, 'utf8').includes('IMMERSIVE_TRANSLATE_BEGIN'));
    const product = JSON.parse(fs.readFileSync(files.product, 'utf8')).checksums;
    assert.equal(product['vs/sessions/sessions.desktop.main.js'], vscodeChecksum(originals.sessionsBundle));
    assert.equal(product['vs/workbench/workbench.desktop.main.js'], vscodeChecksum(originals.bundle));
    assert.equal(applyPatch(root, state, ui.toString(), config).changed, false);
    assert.equal(restorePatch(root, state), true);
    for (const [key, file] of Object.entries(files)) assert.equal(fs.readFileSync(file, 'utf8'), originals[key], key);
  } finally {
    fs.rmSync(temp, { recursive: true });
  }
});

test('patch is idempotent, reversible, update aware and rejects external edits', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-test-'));
  try {
    const root = path.join(temp, 'app');
    const state = path.join(temp, 'state');
    const originals = fixture();
    const files = pathsFor(root);
    for (const [key, file] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, originals[key]);
    }
    const config = { endpoint: 'http://127.0.0.1:17865', token: 'test' };
    const posix = process.platform !== 'win32';
    if (posix) fs.chmodSync(files.bundle, 0o640);
    assert.equal(applyPatch(root, state, ui.toString(), config).changed, true);
    if (posix) assert.equal(fs.statSync(files.bundle).mode & 0o777, 0o640, 'patch keeps file permissions');
    assert.equal(applyPatch(root, state, ui.toString(), config).changed, false);
    assert.equal(restorePatch(root, state), true);
    if (posix) assert.equal(fs.statSync(files.bundle).mode & 0o777, 0o640, 'restore keeps file permissions');
    for (const [key, file] of Object.entries(files)) assert.equal(fs.readFileSync(file, 'utf8'), originals[key]);
    assert.equal(applyPatch(root, state, ui.toString(), config).changed, true);
    fs.appendFileSync(files.bundle, '\n// other tool');
    assert.throws(() => applyPatch(root, state, ui.toString(), config), /changed outside/);
    assert.throws(() => restorePatch(root, state), /externally changed/);
    const newRoot = path.join(temp, 'new-version');
    for (const [key, file] of Object.entries(pathsFor(newRoot))) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, originals[key]);
    }
    assert.equal(applyPatch(newRoot, state, ui.toString(), config).changed, true);
    if (/^[A-Za-z]:/.test(newRoot)) {
      // VS Code reports appRoot with a lowercase drive letter; it must resolve to the same patch state.
      const lower = newRoot[0].toLowerCase() + newRoot.slice(1);
      const upper = newRoot[0].toUpperCase() + newRoot.slice(1);
      assert.equal(applyPatch(lower, state, ui.toString(), config).changed, false);
      assert.equal(applyPatch(upper, state, ui.toString(), config).changed, false);
      assert.equal(restorePatch(lower, state), true);
    }
  } finally {
    fs.rmSync(temp, { recursive: true });
  }
});

test('upgrading from an older recorded webview patch rewrites it from the backup and preserves restoration', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-worker-upgrade-'));
  try {
    const root = path.join(temp, 'app');
    const state = path.join(temp, 'state');
    const originals = fixture();
    const files = pathsFor(root);
    for (const [key, file] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, originals[key]);
    }
    const config = { endpoint: 'http://127.0.0.1:17865', token: 'test' };
    const { stateFile } = applyPatch(root, state, ui.toString(), config);
    const records = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const currentBundle = fs.readFileSync(files.bundle, 'utf8');
    const current = fs.readFileSync(files.webview, 'utf8');
    // Models an unreleased candidate that also rewrote VS Code's service-worker wait.
    const legacy = current.replace('await workerReady;', 'await workerReady.catch(workerFreeFallback);');
    assert.notEqual(legacy, current);
    const script = /<script async type="module">([\s\S]*?)<\/script>/.exec(legacy)[1];
    const hash = crypto.createHash('sha256').update(script.replace(/\r\n?/g, '\n')).digest('base64');
    const oldWebview = legacy.replace(/'sha256-[A-Za-z0-9+/=]+'/, `'sha256-${hash}'`);
    fs.writeFileSync(files.webview, oldWebview);
    records.files.webview.patchedHash = crypto.createHash('sha256').update(oldWebview).digest('hex');
    fs.writeFileSync(stateFile, JSON.stringify(records));
    assert.equal(inspectInstallation(root, state).overall, 'patched');

    assert.equal(applyPatch(root, state, ui.toString(), config).changed, true);
    assert.equal(fs.readFileSync(files.bundle, 'utf8'), currentBundle);
    assert.equal(fs.readFileSync(files.webview, 'utf8'), current);
    assert.equal(applyPatch(root, state, ui.toString(), config).changed, false);
    assert.equal(restorePatch(root, state), true);
    for (const [key, file] of Object.entries(files)) assert.equal(fs.readFileSync(file, 'utf8'), originals[key], key);
  } finally {
    fs.rmSync(temp, { recursive: true });
  }
});

test('upgrading from 3-file patch state tracks pristine product.json and restores everything', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-test-'));
  try {
    const root = path.join(temp, 'app');
    const state = path.join(temp, 'state');
    const originals = fixture();
    const files = pathsFor(root);
    for (const [key, file] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, originals[key]);
    }
    const config = { endpoint: 'http://127.0.0.1:17865', token: 'test' };
    const { stateFile } = applyPatch(root, state, ui.toString(), config);
    // Simulate state written by v0.1.x, which did not manage product.json.
    const legacy = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    delete legacy.files.product;
    fs.writeFileSync(stateFile, JSON.stringify(legacy));
    fs.writeFileSync(files.product, originals.product);
    assert.equal(applyPatch(root, state, ui.toString(), config).changed, true);
    assert.equal(fs.readFileSync(files.product, 'utf8'), originals.product);
    assert.equal(restorePatch(root, state), true);
    for (const [key, file] of Object.entries(files)) assert.equal(fs.readFileSync(file, 'utf8'), originals[key]);
  } finally {
    fs.rmSync(temp, { recursive: true });
  }
});

test('stale state from a concurrent/older run self-heals, but foreign edits are still rejected', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-test-'));
  try {
    const root = path.join(temp, 'app');
    const state = path.join(temp, 'state');
    const originals = fixture();
    const files = pathsFor(root);
    for (const [key, file] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, originals[key]);
    }
    const config = { endpoint: 'http://127.0.0.1:17865', token: 'test' };
    const { stateFile } = applyPatch(root, state, 'function a(){}', config);
    const staleState = fs.readFileSync(stateFile, 'utf8');
    applyPatch(root, state, 'function b(){}', config);
    // Another window wrote the files but our view of the state is from before that write.
    fs.writeFileSync(stateFile, staleState);
    assert.equal(applyPatch(root, state, 'function c(){}', config).changed, true);
    assert.ok(fs.readFileSync(files.bundle, 'utf8').includes('function c(){}'));
    assert.equal(restorePatch(root, state), true);
    for (const [key, file] of Object.entries(files)) assert.equal(fs.readFileSync(file, 'utf8'), originals[key]);
    applyPatch(root, state, 'function d(){}', config);
    fs.writeFileSync(stateFile, staleState);
    fs.appendFileSync(files.html, '<!-- other tool -->');
    assert.throws(() => applyPatch(root, state, 'function e(){}', config), /changed outside/);
  } finally {
    fs.rmSync(temp, { recursive: true });
  }
});

test('an older window dropping Agents records is recoverable only with verified originals', async t => {
  for (const scenario of ['recover', 'records only', 'foreign bundle', 'foreign html', 'foreign loader', 'bad Agents backup', 'bad product backup', 'missing Agents backup']) {
    await t.test(scenario, () => {
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-agents-state-'));
      try {
        const root = path.join(temp, 'app');
        const state = path.join(temp, 'state');
        const originals = fixture();
        const files = pathsFor(root);
        for (const [key, file] of Object.entries(files)) {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, originals[key]);
        }
        const config = { endpoint: 'http://127.0.0.1:17865', token: 'test' };
        const { stateFile } = applyPatch(root, state, 'function oldUI(){}', config);
        const records = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
        const agentsBackup = records.files.sessionsBundle.backup;
        // A pre-Agents extension host rewrites the five files it knows and drops the newer records.
        const legacySources = { ...originals };
        for (const key of ['sessionsBundle', 'sessionsHtml', 'sessionsLoader']) {
          delete records.files[key];
          delete legacySources[key];
        }
        const legacy = patchSources(scenario === 'records only' ? originals : legacySources, 'function oldUI(){}', config);
        for (const key of Object.keys(records.files)) {
          fs.writeFileSync(files[key], legacy[key]);
          records.files[key].patchedHash = crypto.createHash('sha256').update(legacy[key]).digest('hex');
        }
        fs.writeFileSync(stateFile, JSON.stringify(records));
        if (scenario.startsWith('foreign ')) {
          const key = { 'foreign bundle': 'sessionsBundle', 'foreign html': 'sessionsHtml', 'foreign loader': 'sessionsLoader' }[scenario];
          fs.appendFileSync(files[key], '\n/* external change */');
        }
        if (scenario === 'bad Agents backup') fs.appendFileSync(agentsBackup, '\n/* damaged */');
        if (scenario === 'bad product backup') fs.appendFileSync(records.files.product.backup, ' ');
        if (scenario === 'missing Agents backup') fs.unlinkSync(agentsBackup);
        const before = Object.fromEntries(Object.entries(files).map(([key, file]) => [key, fs.readFileSync(file, 'utf8')]));
        const beforeState = fs.readFileSync(stateFile, 'utf8');
        const repair = () => scenario === 'records only'
          ? applyPatch(root, state, 'function oldUI(){}', config)
          : applyPatch(root, state, 'function newUI(){}', { ...config, token: 'new-token' });
        if (!['recover', 'records only'].includes(scenario)) {
          assert.throws(repair, /changed outside|Backup corrupted/);
          for (const [key, file] of Object.entries(files)) assert.equal(fs.readFileSync(file, 'utf8'), before[key], key);
          assert.equal(fs.readFileSync(stateFile, 'utf8'), beforeState);
          return;
        }
        assert.equal(repair().changed, true);
        assert.equal(repair().changed, false);
        assert.equal(fs.readFileSync(files.product, 'utf8'), originals.product);
        const repaired = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
        assert.ok(repaired.files.sessionsBundle && repaired.files.sessionsHtml && repaired.files.sessionsLoader);
        assert.equal(fs.readFileSync(agentsBackup, 'utf8'), originals.sessionsBundle);
        assert.equal(restorePatch(root, state), true);
        for (const [key, file] of Object.entries(files)) assert.equal(fs.readFileSync(file, 'utf8'), originals[key], key);
      } finally {
        fs.rmSync(temp, { recursive: true, force: true });
      }
    });
  }
});

test('patch lock serializes windows and recovers from stale locks', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-test-'));
  try {
    let active = 0;
    let maxActive = 0;
    const job = () => withPatchLock(temp, async () => {
      maxActive = Math.max(maxActive, ++active);
      await new Promise(resolve => setTimeout(resolve, 50));
      active--;
    });
    await Promise.all([job(), job(), job()]);
    assert.equal(maxActive, 1);
    fs.writeFileSync(path.join(temp, 'patch.lock'), '1');
    const old = new Date(Date.now() - 600000);
    fs.utimesSync(path.join(temp, 'patch.lock'), old, old);
    assert.equal(await withPatchLock(temp, () => 'ok'), 'ok');
    assert.equal(fs.existsSync(path.join(temp, 'patch.lock')), false);
    // A holder waiting on the user (consent, UAC) for longer than staleMs keeps its lock.
    let overlapped = false;
    let holding = false;
    const slow = withPatchLock(temp, async () => {
      holding = true;
      await new Promise(resolve => setTimeout(resolve, 900));
      holding = false;
    }, { staleMs: 300 });
    await new Promise(resolve => setTimeout(resolve, 50));
    await withPatchLock(temp, () => { overlapped = holding; }, { staleMs: 300 });
    await slow;
    assert.equal(overlapped, false);
  } finally {
    fs.rmSync(temp, { recursive: true });
  }
});

test('patch identity ignores the extension version, detects stale windows and prunes uninstalled versions', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-test-'));
  try {
    const install = path.join(temp, 'Microsoft VS Code');
    const root = path.join(install, 'aaaa', 'resources', 'app');
    const state = path.join(temp, 'state');
    const originals = fixture();
    const write = target => {
      for (const [key, file] of Object.entries(pathsFor(target))) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, originals[key]);
      }
    };
    write(root);
    const config = runtime => patchConfig({ endpoint: 'http://127.0.0.1:17865', token: 'test', runtime });
    const before = Date.now() - 1000;
    assert.equal(applyPatch(root, state, ui.toString(), config(ui.toString())).changed, true);
    // A new extension release with the same runtime leaves VS Code's files alone (no UAC, no reload).
    assert.equal(applyPatch(root, state, ui.toString(), config(ui.toString())).changed, false);
    assert.equal(patchedAfter(root, state, before), true, 'a window loaded before the patch must reload');
    assert.equal(patchedAfter(root, state, Date.now() + 1000), false);
    // VS Code updated into a new folder and removed the old one.
    const next = path.join(install, 'bbbb', 'resources', 'app');
    write(next);
    applyPatch(next, state, ui.toString(), config(ui.toString()));
    fs.rmSync(path.join(install, 'aaaa'), { recursive: true });
    // A whole drive/share being unavailable is not an uninstall: keep those backups.
    const offline = JSON.parse(fs.readFileSync(path.join(state, fs.readdirSync(state).find(name => name.startsWith('patch-'))), 'utf8'));
    fs.writeFileSync(path.join(state, 'patch-0123456789abcdef.json'), JSON.stringify({ ...offline, root: path.join(temp, 'gone', 'x', 'resources', 'app') }));
    assert.deepEqual(pruneStaleStates(state).map(item => path.basename(path.dirname(path.dirname(item)))), ['aaaa']);
    const left = fs.readdirSync(state).filter(name => name.endsWith('.original') || name.startsWith('patch-'));
    assert.equal(left.filter(name => name.endsWith('.original')).length, Object.keys(pathsFor(next)).length);
    assert.ok(left.includes('patch-0123456789abcdef.json'));
    assert.equal(restorePatch(next, state), true);
  } finally {
    fs.rmSync(temp, { recursive: true });
  }
});

test('bridge authenticates requests, restricts origins, validates input and never calls AI for lookup', async () => {
  let aiCalls = 0;
  let aborted = false;
  const server = await createBridge({
    port: 0, token: 'secret', isEnabled: () => true,
    dictionary: { lookup: text => ({ translation: '你好', word: text }) },
    translate: async (text, onDelta, signal) => {
      aiCalls++;
      if (text === 'stream') { onDelta('测'); onDelta('试'); return { translation: '测试', source: 'AI' }; }
      if (text === 'fail') { onDelta('部分'); throw new Error('boom'); }
      if (text === 'slow') {
        onDelta('…');
        await new Promise(resolve => signal.addEventListener('abort', resolve));
        aborted = true;
        throw new Error('cancelled');
      }
      return { translation: '测试' };
    },
    onError: () => {}
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    const headers = { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': 'secret', 'Content-Type': 'application/json' };
    const send = (route, text, override = {}) => fetch(url + route, {
      method: 'POST', headers: { ...headers, ...override }, body: JSON.stringify({ text })
    });
    assert.equal((await send('/lookup', 'hello', { Origin: 'https://example.com' })).status, 403);
    assert.equal((await send('/lookup', 'hello', { 'X-Immersive-Token': 'bad' })).status, 401);
    assert.equal((await send('/lookup', '')).status, 400);
    assert.equal((await send('/lookup', 'x'.repeat(1201))).status, 400);
    assert.equal((await send('/lookup', 'hello')).status, 200);
    assert.equal(aiCalls, 0);
    assert.equal((await send('/ai', 'hello')).status, 200);
    assert.equal(aiCalls, 1);
    const streamed = await send('/ai', 'stream');
    assert.match(streamed.headers.get('content-type'), /ndjson/);
    assert.equal(streamed.headers.get('access-control-allow-origin'), 'vscode-file://vscode-app');
    const lines = (await streamed.text()).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(lines, [{ delta: '测' }, { delta: '试' }, { done: true, translation: '测试', source: 'AI' }]);
    const failed = (await (await send('/ai', 'fail')).text()).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(failed.at(-1), { error: 'boom' });
    const controller = new AbortController();
    const slow = await fetch(url + '/ai', { method: 'POST', headers, body: JSON.stringify({ text: 'slow' }), signal: controller.signal });
    await slow.body.getReader().read();
    controller.abort();
    for (let i = 0; i < 50 && !aborted; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(aborted, true, 'client disconnect cancels the model request');
    assert.equal((await send('/status')).status, 200);
    assert.equal(allowedOrigin('null'), false);
    assert.equal(allowedOrigin('vscode-webview://abc-123'), true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('speech cancels the previous utterance, caller cancellation and disposal stop only active playback', async () => {
  const signals = [];
  const player = createSpeechPlayer(async (text, lang, signal) => {
    signals.push(signal);
    if (text === 'short') return;
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  });
  const first = new AbortController();
  const second = new AbortController();
  const a = player.speak('first', 'en', first.signal);
  const b = player.speak('second', 'en', second.signal);
  assert.equal(signals[0].aborted, true);
  assert.deepEqual(await a, { cancelled: true });
  first.abort();
  assert.equal(signals[1].aborted, false);
  second.abort();
  assert.deepEqual(await b, { cancelled: true });
  assert.deepEqual(await player.speak('short', 'en', new AbortController().signal), { cancelled: false });
  const last = player.speak('last', 'en', new AbortController().signal);
  player.dispose();
  assert.equal(signals.at(-1).aborted, true);
  assert.deepEqual(await last, { cancelled: true });
});

test('speech bridge validates requests, keeps engine errors private and stops on disconnect', { timeout: 5000 }, async () => {
  const calls = [];
  const started = Promise.withResolvers();
  const stopped = Promise.withResolvers();
  const server = await createBridge({
    port: 0, token: 'test', isEnabled: () => true,
    speak: async (text, lang, signal) => {
      calls.push({ text, lang });
      if (text === 'private') throw new Error(text);
      if (text === 'slow') {
        started.resolve();
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        stopped.resolve();
      }
      return { cancelled: signal.aborted };
    }
  });
  try {
    const send = (text, lang, signal, token = 'test') => fetch('http://127.0.0.1:' + server.address().port + '/speak', {
      method: 'POST', headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': token },
      body: JSON.stringify({ text, lang }), signal
    });
    assert.equal((await send('hi', 'en', undefined, 'bad')).status, 401);
    assert.equal((await send('hi', '-v')).status, 400);
    assert.equal((await send('x'.repeat(1201), 'en')).status, 400);
    assert.equal(calls.length, 0);
    assert.deepEqual(await (await send('你好', 'zh-CN')).json(), { cancelled: false });
    assert.deepEqual(calls, [{ text: '你好', lang: 'zh-CN' }]);
    assert.deepEqual(await (await send('system default', undefined)).json(), { cancelled: false });
    assert.deepEqual(calls, [
      { text: '你好', lang: 'zh-CN' },
      { text: 'system default', lang: undefined }
    ]);
    const failed = await send('private', 'en');
    assert.equal(failed.status, 503);
    assert.doesNotMatch(await failed.text(), /private/);
    const controller = new AbortController();
    const pending = send('slow', 'en', controller.signal);
    await started.promise;
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    await stopped.promise;
  } finally { server.close(); server.closeAllConnections(); }
});

test('vocabulary toggles case-insensitively, removes, and exports markdown/csv', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-vocab-'));
  try {
    const vocab = new Vocabulary(path.join(dir, 'sub', 'vocabulary.json'));
    assert.deepEqual(vocab.list(), []);
    assert.equal(vocab.toggle({ text: ' Performance ', translation: 'n. 性能', phonetic: "pə'fɔːməns" }), true);
    assert.equal(vocab.has('performance'), true);
    assert.equal(vocab.toggle({ text: 'say "hi", a|b', translation: '说\n你好' }), true);
    assert.match(vocab.toMarkdown(true), /生词本 \(2\)[\s\S]*a\\\|b[\s\S]*说<br>你好/);
    assert.match(vocab.toMarkdown(), /# Vocabulary \(2\)/);
    const csv = vocab.toCsv();
    assert.ok(csv.startsWith('\ufeffword,phonetic,translation,addedAt\r\n'));
    assert.match(csv, /"say ""hi"", a\|b"/);
    assert.equal(vocab.toggle({ text: 'PERFORMANCE' }), false);
    assert.equal(vocab.has('performance'), false);
    assert.equal(vocab.remove(['SAY "HI", A|B']), 1);
    assert.match(vocab.toMarkdown(true), /还没有收藏/);
    assert.match(vocab.toMarkdown('zh'), /还没有收藏/);
    assert.match(vocab.toMarkdown('de'), /# Vokabelliste \(0\)[\s\S]*Noch nichts gespeichert/);
    assert.match(vocab.toMarkdown(), /Nothing saved yet/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('vocabulary snapshots from two computers merge additions and deletions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-vocab-sync-'));
  try {
    let changes = 0;
    const laptop = new Vocabulary(path.join(dir, 'a', 'vocabulary.json'), { onChange: () => changes++ });
    const desktop = new Vocabulary(path.join(dir, 'b', 'vocabulary.json'));
    laptop.toggle({ text: 'alpha' });
    laptop.toggle({ text: 'beta' });
    desktop.toggle({ text: 'Gamma' });
    assert.equal(changes, 2);
    const synced = mergeVocabulary(laptop.snapshot(), desktop.snapshot());
    assert.deepEqual(synced.entries.map(entry => entry.text).sort(), ['Gamma', 'alpha', 'beta']);
    desktop.replace(synced);
    // A deletion on one computer wins over the older entry still present on the other.
    desktop.remove(['ALPHA']);
    assert.deepEqual(Object.keys(desktop.removed()), ['alpha']);
    const afterDelete = mergeVocabulary(laptop.snapshot(), desktop.snapshot());
    assert.deepEqual(afterDelete.entries.map(entry => entry.text).sort(), ['Gamma', 'beta']);
    // Saving the word again later beats the earlier deletion and clears its marker.
    const readded = { text: 'alpha', addedAt: new Date(Date.now() + 60000).toISOString() };
    const final = mergeVocabulary(afterDelete, { entries: [readded] });
    assert.equal(final.entries[0].text, 'alpha');
    assert.deepEqual(final.entries.map(entry => entry.text).sort(), ['Gamma', 'alpha', 'beta']);
    assert.deepEqual(final.removed, {});
    assert.equal(changes, 2, 'merging and replacing are not user edits');
    assert.deepEqual(mergeVocabulary(undefined, { entries: 'bad', removed: null }), { entries: [], removed: {} });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every interface language has a complete string table', () => {
  const root = path.join(__dirname, '..');
  const nls = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
  const english = Object.keys(nls('package.nls.json')).sort();
  for (const file of ['package.nls.zh-cn.json', 'package.nls.de.json']) assert.deepEqual(Object.keys(nls(file)).sort(), english, file);

  const Module = require('node:module');
  const load = Module._load;
  Module._load = (request, ...rest) => request === 'vscode' ? {} : load(request, ...rest);
  let panelStrings;
  try { panelStrings = require('../src/panel').STRINGS; } finally { Module._load = load; }
  // The injected UI keeps its strings inside the serialized function, so read them from the source.
  const source = ui.toString();
  const start = source.indexOf('const STRINGS = {') + 'const STRINGS = '.length;
  const uiStrings = new Function(`return ${source.slice(start, source.indexOf('\n  };', start) + 4)}`)();
  for (const [name, table] of [['panel', panelStrings], ['ui', uiStrings]]) {
    assert.deepEqual(Object.keys(table).sort(), ['de', 'en', 'zh'], name);
    for (const lang of ['zh', 'de']) assert.deepEqual(Object.keys(table[lang]).sort(), Object.keys(table.en).sort(), `${name}.${lang}`);
  }

  // Every message in the extension host passes German as the third L() argument.
  const host = fs.readFileSync(path.join(root, 'src', 'extension.js'), 'utf8');
  const skipLiteral = (src, i) => {
    const quote = src[i];
    for (i++; src[i] !== quote; i++) {
      if (src[i] === '\\') i++;
      else if (quote === '`' && src.startsWith('${', i)) {
        for (let depth = 0; ; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) break; }
      }
    }
    return i;
  };
  const argCount = (src, from) => {
    for (let i = from, depth = 0, args = 1; i < src.length; i++) {
      const c = src[i];
      if (c === "'" || c === '"' || c === '`') i = skipLiteral(src, i);
      else if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) { if (depth === 0) return args; depth--; }
      else if (c === ',' && depth === 0) args++;
    }
    return 0;
  };
  const calls = [...host.matchAll(/(?<![.\w])L\(/g)].filter(m => !host.slice(m.index - 6, m.index).includes('const '));
  assert.ok(calls.length > 60);
  for (const call of calls) assert.equal(argCount(host, call.index + 2), 3, host.slice(call.index, call.index + 80));
  // Guards against a lossy re-encoding that once turned Chinese text and umlauts into '?'.
  for (const [file, text] of [['extension.js', host], ['panel.js', fs.readFileSync(path.join(root, 'src', 'panel.js'), 'utf8')]]) {
    assert.doesNotMatch(text, /\?{3,}|[a-zäöü]\?[a-zäöü]/, `${file} contains '?' where text was lost`);
  }
});

test('release notices are milestone-only and aggregate the most important patch summaries', () => {
  const { isFeatureRelease, releaseNoticeFor } = require('../src/release-notices');
  assert.equal(isFeatureRelease('1.1.0'), true);
  assert.equal(isFeatureRelease('1.1.1'), false);
  assert.equal(isFeatureRelease('2.0.0-rc.1'), false);
  assert.equal(releaseNoticeFor('1.1.0').coveredVersions.length, 1);
  assert.equal(releaseNoticeFor('1.1.1'), undefined);
  const summary = (text, priority) => ({
    priority,
    toast: { en: text, zh: text, de: text },
    sidebar: { en: text, zh: text, de: text }
  });
  const catalog = {
    '1.1.0': summary('major one', 100),
    '1.1.1': summary('important patch', 90),
    '1.1.2': summary('second patch', 80),
    '1.1.3': summary('minor cleanup', 10),
    '1.2.0': summary('new feature', 100)
  };
  const notice = releaseNoticeFor('1.2.0', catalog);
  assert.deepEqual(notice.coveredVersions, ['1.1.1', '1.1.2', '1.1.3', '1.2.0']);
  assert.deepEqual(notice.highlightedVersions, ['1.1.1', '1.1.2', '1.2.0']);
  assert.match(notice.toast.en, /1\.1\.1: important patch; 1\.1\.2: second patch; 1\.2\.0: new feature/);
  assert.ok(notice.toast.en.length <= 180);
});

test('release notes extract the current version and its matching changelog section', () => {
  const root = path.join(__dirname, '..');
  const notes = execFileSync(process.execPath, [path.join(root, 'tools', 'release-notes.js')], {
    cwd: root, encoding: 'utf8'
  });
  const { version } = require('../package.json');
  assert.match(notes, new RegExp(`^# Translate Anywhere ${version.replaceAll('.', '\\.')}`, 'm'));
  assert.match(notes, /^### (Added|Changed|Fixed|Security)$/m, 'the current section has at least one release category');
  assert.doesNotMatch(notes, /^## \[/m, 'only the current section is included');
  assert.ok(notes.includes(`Not sure which VSIX to download? Choose \`vscode-translate-anywhere-offline-${version}.vsix\``));
  assert.match(notes, /works on every platform and includes the dictionaries/);
});

test('bridge vocabulary route and AI mode passthrough', async () => {
  const modes = [];
  const saved = new Set();
  const server = await createBridge({
    port: 0, token: 'secret', isEnabled: () => true,
    dictionary: { lookup: text => ({ word: text }) },
    translate: async (text, onDelta, signal, mode) => { modes.push(mode); return { translation: 'x' }; },
    vocabulary: { has: text => saved.has(text), toggle: entry => (saved.has(entry.text) ? !saved.delete(entry.text) : !!saved.add(entry.text)) },
    onError: () => {}
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    const post = (route, body) => fetch(url + route, {
      method: 'POST', headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': 'secret', 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    assert.equal((await post('/vocab', { action: 'drop', text: 'a' })).status, 400);
    assert.deepEqual(await (await post('/vocab', { action: 'has', text: 'word' })).json(), { saved: false });
    assert.deepEqual(await (await post('/vocab', { action: 'toggle', text: 'word', translation: '词' })).json(), { saved: true });
    assert.deepEqual(await (await post('/vocab', { action: 'has', text: 'word' })).json(), { saved: true });
    await (await post('/ai', { text: 'para', mode: 'paragraph' })).text();
    await (await post('/ai', { text: 'sel' })).text();
    await (await post('/ai', { text: '<g1>Setting</g1>: <x2/>', mode: 'markup' })).text();
    await (await post('/ai', { text: 'other', mode: 'unknown' })).text();
    assert.equal(modes[0], 'paragraph');
    assert.notEqual(modes[1], 'paragraph');
    assert.equal(modes[2], 'markup');
    assert.equal(modes[3], 'selection');
    // Cross-page dismiss: presses are shared between pages without needing selected text.
    assert.equal((await (await post('/pointer', { action: 'get' })).json()).time, 0);
    const before = Date.now();
    const down = await (await post('/pointer', { action: 'down', source: 'chat' })).json();
    assert.equal(down.source, 'chat');
    assert.ok(down.time >= before);
    assert.deepEqual(await (await post('/pointer', { action: 'get' })).json(), down);
    await post('/pointer', { action: 'down', source: '' });
    assert.equal((await (await post('/pointer', { action: 'get' })).json()).source, 'chat');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

const http = require('node:http');
const zlib = require('node:zlib');
const { PROVIDERS, resolveProvider, translateWithProvider, listProviderModels } = require('../src/providers');
const { locateDictionary, downloadDictionary, downloadedFile } = require('../src/dictionary-store');

const serve = async handler => {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) };
};
const readBody = req => new Promise(resolve => { let s = ''; req.on('data', c => { s += c; }); req.on('end', () => resolve(s)); });

test('provider presets are complete and overrides are validated', () => {
  for (const [id, preset] of Object.entries(PROVIDERS)) {
    assert.ok(preset.label && ['openai', 'anthropic'].includes(preset.api), id);
    if (id !== 'custom') {
      assert.match(preset.baseUrl, /^https?:\/\//, id);
      assert.ok(preset.model, id);
    }
  }
  assert.equal(resolveProvider('openai', { baseUrl: 'https://proxy.example/v1///' }).baseUrl, 'https://proxy.example/v1');
  assert.equal(resolveProvider('deepseek', { model: ' deepseek-reasoner ' }).model, 'deepseek-reasoner');
  assert.throws(() => resolveProvider('custom'), /baseUrl/);
  assert.throws(() => resolveProvider('custom', { baseUrl: 'http://x' }), /apiModel/);
  assert.throws(() => resolveProvider('openai', { baseUrl: 'file:///etc' }), /http/);
  assert.throws(() => resolveProvider('nope'), /Unknown/);
});

test('providers report output limits only when no translation was produced', async () => {
  const stream = (...events) => new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } });
  const translate = (id, response) => translateWithProvider({
    provider: resolveProvider(id), apiKey: 'test-key', text: 'hello', language: 'Chinese', fetchImpl: async () => response
  });
  const reasoning = { choices: [{ delta: { reasoning_content: 'thinking', content: null } }] };
  const limit = { choices: [{ delta: {}, finish_reason: 'length' }] };
  const usage = { choices: [], usage: { completion_tokens: 24 } };
  await assert.rejects(translate('openai', stream(reasoning, limit, usage)), { code: 'OUTPUT_LIMIT' });
  await assert.rejects(translate('openai', stream(reasoning)), { code: 'EMPTY_TRANSLATION' });
  await assert.rejects(translate('openai', Response.json({ choices: [{ message: { content: '' }, finish_reason: 'length' }] })),
    { code: 'OUTPUT_LIMIT' });
  await assert.rejects(translate('anthropic', stream(
    { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }, { type: 'message_stop' }
  )), { code: 'OUTPUT_LIMIT' });
  await assert.rejects(translate('anthropic', Response.json({ content: [], stop_reason: 'max_tokens' })),
    { code: 'OUTPUT_LIMIT' });
  const text = { choices: [{ delta: { content: '你好' } }] };
  assert.equal(await translate('openai', stream(reasoning, text, limit)), '你好');
});

test('OpenAI-compatible and Anthropic providers stream, list models and report key errors', async () => {
  const seen = [];
  const { base, close } = await serve(async (req, res) => {
    const body = req.method === 'POST' ? JSON.parse(await readBody(req)) : null;
    seen.push({ url: req.url, headers: req.headers, body });
    if (req.headers.authorization === 'Bearer bad' || req.headers['x-api-key'] === 'bad') {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'invalid key' } }));
    }
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'b-model' }, { id: 'a-model' }, { id: 'a-model' }] }));
    }
    if (req.url === '/json/chat/completions') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ choices: [{ message: { content: ' 整段 ' } }] }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (req.url === '/v1/chat/completions') {
      res.write('data: {"choices":[{"delta":{"content":"你"}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"好"}}]}\r\n\r\ndata: [DONE]\n\n');
    } else {
      res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"世界"}}\n\n');
      res.write('data: {"type":"message_stop"}\n\n');
    }
    res.end();
  });
  try {
    const openai = resolveProvider('openai', { baseUrl: `${base}/v1` });
    const deltas = [];
    assert.equal(await translateWithProvider({ provider: openai, apiKey: 'k1', text: 'hello', language: 'Chinese', onDelta: d => deltas.push(d) }), '你好');
    assert.deepEqual(deltas, ['你', '好']);
    const sent = seen.at(-1);
    assert.equal(sent.headers.authorization, 'Bearer k1');
    assert.equal(sent.body.model, 'gpt-4o-mini');
    assert.equal(sent.body.stream, true);
    assert.deepEqual(JSON.parse(sent.body.messages[1].content), { text: 'hello' });

    const claude = resolveProvider('anthropic', { baseUrl: `${base}/anthropic` });
    assert.equal(await translateWithProvider({ provider: claude, apiKey: 'k2', text: 'world', mode: 'paragraph', language: 'Chinese' }), '世界');
    const sentClaude = seen.at(-1);
    assert.equal(sentClaude.url, '/anthropic/messages');
    assert.equal(sentClaude.headers['x-api-key'], 'k2');
    assert.equal(sentClaude.headers['anthropic-version'], '2023-06-01');
    assert.equal(sentClaude.headers.authorization, undefined);
    assert.match(sentClaude.body.system, /documentation/);

    const plain = resolveProvider('custom', { baseUrl: `${base}/json`, model: 'm' });
    assert.equal(await translateWithProvider({ provider: plain, text: 'x', language: 'Chinese' }), '整段');
    assert.equal(seen.at(-1).headers.authorization, undefined);

    assert.deepEqual(await listProviderModels({ provider: openai, apiKey: 'k1' }), ['a-model', 'b-model']);
    await assert.rejects(translateWithProvider({ provider: openai, apiKey: 'bad', text: 'x', language: 'Chinese' }), /HTTP 401: invalid key.*API key/);
    const before = seen.length;
    await assert.rejects(translateWithProvider({ provider: openai, text: 'x', language: 'Chinese' }), /no API key/);
    assert.equal(seen.length, before, 'no request without a key');
    const ollama = resolveProvider('ollama', { baseUrl: `${base}/v1` });
    assert.equal(await translateWithProvider({ provider: ollama, text: 'x', language: 'Chinese' }), '你好');
  } finally {
    await close();
  }
});

test('dictionary download falls back across mirrors, verifies SHA-256 and is located by priority', async () => {
  const payload = zlib.gzipSync(JSON.stringify({ hello: ['int. 你好'] }));
  const sha = crypto.createHash('sha256').update(payload).digest('hex');
  const hits = [];
  const { base, close } = await serve((req, res) => {
    hits.push(req.url);
    if (req.url === '/down') { res.writeHead(503); return res.end(); }
    if (req.url === '/tampered') { res.writeHead(200); return res.end(Buffer.concat([payload, Buffer.from('x')])); }
    res.writeHead(200, { 'content-length': payload.length });
    res.end(payload);
  });
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-dict-'));
  try {
    assert.equal(locateDictionary({ storageFolder: storage, sha256: sha }), null);
    const progress = [];
    const result = await downloadDictionary({
      storageFolder: storage, sha256: sha, mirrors: [`${base}/down`, '', `${base}/tampered`, `${base}/good`],
      onProgress: info => progress.push(info)
    });
    assert.deepEqual(hits, ['/down', '/tampered', '/good']);
    assert.equal(result.url, `${base}/good`);
    assert.equal(result.file, downloadedFile(storage, sha));
    assert.deepEqual(fs.readFileSync(result.file), payload);
    assert.equal(progress.at(-1).received, payload.length);
    assert.equal(progress.at(-1).total, payload.length);
    assert.deepEqual(fs.readdirSync(path.dirname(result.file)), [path.basename(result.file)], 'no .part leftovers');

    assert.deepEqual(locateDictionary({ storageFolder: storage, sha256: sha }), { file: result.file, kind: 'downloaded' });
    const bundled = path.join(storage, 'bundled.json.gz');
    fs.writeFileSync(bundled, payload);
    assert.equal(locateDictionary({ bundledFile: bundled, storageFolder: storage, sha256: sha }).kind, 'bundled');
    assert.equal(locateDictionary({ customPath: bundled, bundledFile: 'missing', storageFolder: storage, sha256: sha }).kind, 'custom');
    assert.throws(() => locateDictionary({ customPath: path.join(storage, 'missing.gz'), storageFolder: storage, sha256: sha }), /not found/);

    await assert.rejects(downloadDictionary({ storageFolder: storage, sha256: '0'.repeat(64), mirrors: [`${base}/down`, `${base}/good`] }),
      /every mirror[\s\S]*HTTP 503[\s\S]*checksum mismatch/);
    const controller = new AbortController();
    controller.abort(new Error('cancelled by user'));
    await assert.rejects(downloadDictionary({ storageFolder: storage, sha256: sha, mirrors: [`${base}/good`], signal: controller.signal }), /cancelled by user/);
  } finally {
    await close();
    fs.rmSync(storage, { recursive: true, force: true });
  }
});
test('German dictionary reduces inflected forms and the bridge routes lang=de lookups', async () => {
  const { germanCandidates } = require('../src/dictionary');
  const entries = {
    haus: ['', 'n. 房子 fángzi'], buch: ['', 'n. 书 shū'], arbeiten: ['', 'v. 工作 gōngzuò'], straße: ['', 'n. 街道 jiēdào'],
    einstellung: ['', 'n. 设置 shèzhì'], machen: ['', 'v. 做 zuò'], anrufen: ['', 'v. 打电话 dǎdiànhuà'], schnell: ['', 'adj. 快 kuài'],
    freuen: ['', 'v. 高兴 gāoxìng']
  };
  const german = new Dictionary(null, entries, 'de');
  const hit = word => german.lookup(word).word;
  assert.equal(hit('Häuser'), 'haus');
  assert.equal(hit('Bücher'), 'buch');
  assert.equal(hit('arbeitet'), 'arbeiten');
  assert.equal(hit('Strasse'), 'straße');
  assert.equal(hit('Einstellungen'), 'einstellung');
  assert.equal(hit('gemacht'), 'machen');
  assert.equal(hit('anzurufen'), 'anrufen');
  assert.equal(hit('schnellsten'), 'schnell');
  assert.equal(hit('sich freuen'), 'freuen');
  assert.equal(hit('„Haus“'), 'haus');
  assert.equal(german.lookup('Haus').source, 'HanDeDict (offline)');
  assert.equal(german.lookup('xyzzy').found, false);
  assert.equal(germanCandidates('haus')[0], 'haus', 'the exact form is tried first');
  // The English dictionary keeps its own rules.
  assert.equal(new Dictionary(null, { house: ['haʊs', 'n. 房子'] }).lookup('houses').word, 'house');

  const calls = [];
  const server = await createBridge({
    port: 0, token: 't', isEnabled: () => true, onError: () => {},
    dictionary: { lookup: (text, language) => { calls.push(language); return { found: false, word: text }; } },
    translate: async () => ({ translation: '' })
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}/lookup`;
    const headers = { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': 't', 'Content-Type': 'application/json' };
    for (const body of [{ text: 'Haus', lang: 'de' }, { text: 'house' }, { text: 'x', lang: 'fr' }]) {
      assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) })).status, 200);
    }
    assert.deepEqual(calls, ['de', 'en', 'en']);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('German dictionary data, mirrors and packaging stay consistent', () => {
  const { GERMAN_MIRRORS, GERMAN_RELEASE_TAG } = require('../src/dictionary-store');
  const root = path.join(__dirname, '..');
  const info = JSON.parse(fs.readFileSync(path.join(root, 'data', 'dictionary-de-source.json'), 'utf8'));
  assert.match(info.dictionarySHA256, /^[0-9a-f]{64}$/);
  assert.equal(info.license, 'CC BY-SA 3.0');
  assert.ok(fs.existsSync(path.join(root, 'data', 'HanDeDict-LICENSE.txt')));
  assert.ok(GERMAN_MIRRORS.every(url => url.includes(GERMAN_RELEASE_TAG) && url.endsWith('/dictionary-de.json.gz')));
  assert.notEqual(downloadedFile('s', info.dictionarySHA256, 'dictionary-de'), downloadedFile('s', info.dictionarySHA256));
  assert.ok(fs.readFileSync(path.join(root, '.vscodeignore'), 'utf8').split(/\r?\n/).includes('data/dictionary-de.json.gz'),
    'the Marketplace build downloads the German dictionary instead of bundling it');
  const file = path.join(root, 'data', 'dictionary-de.json.gz');
  if (fs.existsSync(file)) {
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), info.dictionarySHA256);
    const real = new Dictionary(file, null, 'de');
    assert.match(real.lookup('Wörterbücher').translation, /词典/);
    assert.match(real.lookup('Übersetzung').translation, /翻译/);
  }
});

const { elevationPlan, codeExecutableFor, readOnlyInstallReason } = require('../src/elevation');

test('elevation plans are built per platform and quote paths safely', () => {
  const base = { appRoot: "/opt/VS Code's/resources/app", stateFolder: '/tmp/state', extensionRoot: '/tmp/ext',
    codeExecutable: '/opt/VS Code\'s/code', mode: 'apply', resultFile: '/tmp/state/elevation-1.json', owner: '1000:1000' };
  const win = elevationPlan({ ...base, platform: 'win32' });
  assert.equal(win.file, 'powershell.exe');
  assert.match(Buffer.from(win.args[2], 'base64').toString('utf16le'), /Start-Process -FilePath powershell\.exe -Verb RunAs/);
  const mac = elevationPlan({ ...base, platform: 'darwin', prompt: 'Say "hi"' });
  assert.equal(mac.file, 'osascript');
  assert.match(mac.args[1], /^do shell script ".*" with administrator privileges with prompt "Say \\"hi\\""$/s);
  assert.ok(mac.shell.startsWith("ELECTRON_RUN_AS_NODE=1 '/opt/VS Code'\\''s/code' "));
  assert.ok(mac.shell.endsWith(" 'apply' '/tmp/state/elevation-1.json' '1000:1000'"));
  const linux = elevationPlan({ ...base, platform: 'linux' });
  assert.deepEqual(linux.args.slice(0, 3), ['/usr/bin/env', 'ELECTRON_RUN_AS_NODE=1', base.codeExecutable]);
  assert.equal(linux.file, 'pkexec');
  assert.ok(linux.shell.startsWith('sudo env ELECTRON_RUN_AS_NODE=1 '));
  assert.equal(elevationPlan({ ...base, platform: 'linux', privileged: false }).file, '/bin/sh');
  assert.equal(readOnlyInstallReason('/snap/code/190/usr/share/code/resources/app', {}), 'snap');
  assert.equal(readOnlyInstallReason('/app/share/code/resources/app', {}), 'flatpak');
  assert.equal(readOnlyInstallReason('/private/var/folders/x/AppTranslocation/ABC/d/Visual Studio Code.app/Contents/Resources/app', {}), 'translocated');
  assert.equal(readOnlyInstallReason('/usr/share/code/resources/app', {}), null);
  assert.equal(readOnlyInstallReason('C:\\Program Files\\Microsoft VS Code\\resources\\app', {}), null);
});

test('macOS elevation runs the main app binary named in Info.plist', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-mac-'));
  try {
    const contents = path.join(temp, 'Visual Studio Code.app', 'Contents');
    fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
    fs.mkdirSync(path.join(contents, 'Resources', 'app'), { recursive: true });
    fs.writeFileSync(path.join(contents, 'Info.plist'), '<dict><key>CFBundleExecutable</key>\n<string>Electron</string></dict>');
    fs.writeFileSync(path.join(contents, 'MacOS', 'Electron'), '');
    const appRoot = path.join(contents, 'Resources', 'app');
    assert.equal(codeExecutableFor(appRoot, '/helper', 'darwin'), path.join(contents, 'MacOS', 'Electron'));
    assert.equal(codeExecutableFor(appRoot, '/helper', 'linux'), '/helper');
  } finally {
    fs.rmSync(temp, { recursive: true });
  }
});

test('the elevated maintenance step patches and restores (unprivileged run of the real plan on this OS)', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "imt elev's-"));
  try {
    const root = path.join(temp, 'app');
    const state = path.join(temp, 'state');
    const originals = fixture();
    const files = pathsFor(root);
    for (const [key, file] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, originals[key]);
    }
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(path.join(state, 'bridge-token'), 'tok');
    const extensionRoot = path.resolve(__dirname, '..');
    const run = mode => {
      const resultFile = path.join(state, `elevation-${crypto.randomUUID()}.json`);
      if (process.platform === 'win32') {
        execFileSync(process.execPath, [path.join(extensionRoot, 'tools', 'maintenance.js'), root, state, extensionRoot, mode, resultFile]);
      } else {
        // The exact command the elevated prompt runs, minus the privilege request (osascript on macOS, sh on Linux).
        const plan = elevationPlan({ appRoot: root, stateFolder: state, extensionRoot, codeExecutable: process.execPath, mode, resultFile, privileged: false });
        execFileSync(plan.file, plan.args);
      }
      const result = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
      fs.unlinkSync(resultFile);
      return result;
    };
    assert.deepEqual(run('apply'), { ok: true, changed: true, mainChanged: false, hadPatch: false, rendererChanged: false });
    assert.ok(fs.readFileSync(files.bundle, 'utf8').includes('IMMERSIVE_TRANSLATE_BEGIN'));
    assert.ok(fs.readFileSync(files.bundle, 'utf8').includes('"token":"tok"'));
    assert.deepEqual(run('restore'), { ok: true, changed: true, mainChanged: false });
    for (const [key, file] of Object.entries(files)) assert.equal(fs.readFileSync(file, 'utf8'), originals[key]);
  } finally {
    fs.rmSync(temp, { recursive: true });
  }
});

const models = require('../src/models');

test('model preference ranks lightweight models, skips hidden ones and never picks Copilot auto', () => {
  const list = [
    { vendor: 'copilot', id: 'auto', name: 'Auto' },
    { vendor: 'copilot', id: 'claude-opus-4.8', name: 'Claude Opus 4.8' },
    { vendor: 'copilot', id: 'gpt-4o-mini', name: 'GPT-4o mini' },
    { vendor: 'copilot', id: 'claude-haiku-4.5', name: 'Claude Haiku 4.5' },
    { vendor: 'copilot', id: 'gpt-5.6-luna', name: 'GPT-5.6 luna' },
    { vendor: 'copilot', id: 'gpt-6-luna', name: 'GPT-6 luna' }
  ];
  assert.equal(models.preferredRank(list[0]), -1);
  assert.equal(models.preferredRank(list[1]), -1);
  assert.deepEqual(models.sortByPreference(list).map(m => m.id),
    ['gpt-6-luna', 'gpt-5.6-luna', 'claude-haiku-4.5', 'gpt-4o-mini', 'auto', 'claude-opus-4.8']);
  assert.equal(models.pickPreferred(list).id, 'gpt-6-luna');
  assert.equal(models.pickPreferred(list.slice(0, 2)), undefined);

  const hidden = models.parseHiddenModels({ visibility: JSON.stringify({ hiddenModels: ['copilot/gpt-6-luna', 'customendpoint/ProviderA/gpt-5.6-luna'] }) });
  const visible = list.filter(m => !models.isHidden(m, hidden));
  assert.ok(!visible.some(m => m.id === 'gpt-6-luna'));
  assert.ok(visible.some(m => m.id === 'gpt-5.6-luna'), 'a hidden model of another vendor does not hide this one');
  assert.ok(models.isHidden({ vendor: 'customendpoint', id: 'gpt-5.6-luna' }, hidden));
  assert.equal(models.pickPreferred(visible).id, 'gpt-5.6-luna');
  // Legacy {identifier: visible} format and malformed input.
  assert.deepEqual([...models.parseHiddenModels({ pickerPreferences: '{"copilot/a":false,"copilot/b":true}' })], ['copilot/a']);
  assert.throws(() => models.parseHiddenModels({ visibility: 'not json' }), SyntaxError);
});

test('translation picker excludes session-only models and respects colon visibility identifiers', () => {
  const cached = [
    { identifier: 'copilot/native', metadata: { vendor: 'copilot', id: 'native', isUserSelectable: true } },
    { identifier: 'agent-host-copilotcli:native', metadata: {
      vendor: 'agent-host-copilotcli', id: 'native', isUserSelectable: true, targetChatSessionType: 'agent-host-copilotcli'
    } },
    { identifier: 'copilotcli/auto', metadata: {
      vendor: 'copilotcli', id: 'auto', isUserSelectable: true, targetChatSessionType: 'copilotcli'
    } },
    { identifier: 'copilot/helper', metadata: { vendor: 'copilot', id: 'helper', isUserSelectable: false } }
  ];
  const hidden = models.parseHiddenModels({
    cached: JSON.stringify(cached),
    visibility: { hiddenModels: ['customendpoint:another', 'copilot/user-hidden'] }
  });
  const excluded = models.parseExcludedModels(cached);
  assert.deepEqual(cached.map(item => item.metadata).filter(model => !models.isHidden(model, hidden)).map(model => model.id), ['native']);
  assert.ok(models.isHidden({ vendor: 'customendpoint', id: 'another' }, hidden));
  assert.ok(!models.isHidden({ vendor: 'copilot', id: 'another' }, hidden));
  assert.ok(models.isHidden({ vendor: 'copilot', id: 'helper' }, excluded), 'internal models cannot be restored as an explicit choice');
  assert.ok(!models.isHidden({ vendor: 'copilot', id: 'user-hidden' }, excluded), 'explicit user-hidden choices remain usable');
  assert.equal(models.parseExcludedModels(undefined).size, 0);
  assert.throws(() => models.parseExcludedModels('not json'), SyntaxError);
});

test('SDK Chat visibility maps to callable Copilot and BYOK models, including lightweight models', () => {
  const cached = [
    { identifier: 'copilot/auto', metadata: { vendor: 'copilot', id: 'auto' } },
    { identifier: 'copilot/gemini-4-argon', metadata: { vendor: 'copilot', id: 'gemini-4-argon' } },
    { identifier: 'copilot/gpt-6-luna', metadata: { vendor: 'copilot', id: 'gpt-6-luna' } },
    { identifier: 'copilot/native-only', metadata: { vendor: 'copilot', id: 'native-only' } },
    { identifier: 'copilot/helper', metadata: { vendor: 'copilot', id: 'helper', isUserSelectable: false } },
    { identifier: 'customendpoint/ProviderA/translation-flash', metadata: { vendor: 'customendpoint', id: 'translation-flash' } },
    { identifier: 'customendpoint/ProviderA/hidden-flash', metadata: { vendor: 'customendpoint', id: 'hidden-flash' } },
    { identifier: 'customendpoint/ProviderB/translation-flash', metadata: { vendor: 'customendpoint', id: 'translation-flash' } }
  ];
  const proxy = (id, byokModelIdentifier) => ({
    identifier: `agent-host-copilotcli:${id}`,
    metadata: {
      vendor: 'agent-host-copilotcli', id, targetChatSessionType: 'agent-host-copilotcli', byokModelIdentifier
    }
  });
  cached.push(proxy('auto'), proxy('gemini-4-argon'), proxy('gpt-6-luna'), proxy('helper'),
    proxy('customendpoint/ProviderA/translation-flash', 'customendpoint/ProviderA/translation-flash'),
    proxy('customendpoint/ProviderA/hidden-flash', 'customendpoint/ProviderA/hidden-flash'));
  const stored = {
    cached: JSON.stringify(cached),
    currentModel: 'agent-host-copilotcli:auto',
    visibility: JSON.stringify({ hiddenModels: [
      'agent-host-copilotcli:gemini-4-argon', 'copilot/gpt-6-luna', 'customendpoint/ProviderA/hidden-flash'
    ] })
  };
  const hidden = models.parseHiddenModels(stored);
  assert.ok(models.isHidden({ vendor: 'copilot', id: 'gemini-4-argon' }, hidden), 'SDK-hidden Argon must not reappear via Copilot');
  assert.ok(!models.isHidden({ vendor: 'copilot', id: 'gpt-6-luna' }, hidden), 'SDK-visible luna must not inherit native Chat visibility');
  assert.ok(models.isHidden({ vendor: 'copilot', id: 'native-only' }, hidden), 'models outside the current Chat catalog are excluded');
  assert.ok(models.isHidden({ vendor: 'copilot', id: 'helper' }, hidden), 'SDK visibility cannot restore internal helpers');
  assert.ok(hidden.has('customendpoint/ProviderA/hidden-flash'), 'BYOK retains its provider visibility');
  assert.ok(!hidden.has('customendpoint/ProviderA/translation-flash'), 'BYOK maps to the original callable provider');
  assert.ok(!hidden.has('customendpoint/ProviderB/translation-flash'), 'another provider group keeps its own visibility');
  assert.ok(!models.isHidden({ vendor: 'customendpoint', id: 'translation-flash' }, hidden));
  assert.ok(models.isHidden({ vendor: 'agent-host-copilotcli', id: 'gpt-6-luna' }, hidden), 'session-only proxies remain excluded');

  const native = models.parseHiddenModels({ ...stored, currentModel: 'copilot/auto' });
  assert.ok(!models.isHidden({ vendor: 'copilot', id: 'gemini-4-argon' }, native), 'ordinary Chat keeps its independent visibility');
  assert.ok(models.isHidden({ vendor: 'copilot', id: 'gpt-6-luna' }, native));
  assert.ok(!models.isHidden({ vendor: 'copilot', id: 'native-only' }, native));
  const stale = models.parseHiddenModels({ ...stored, currentModel: 'agent-host-copilotcli:removed' });
  assert.deepEqual(stale, native, 'an unknown current model means the standard picker, not inferred aliases');
});

// Regression (0.8.0): VS Code stopped writing chat.currentLanguageModel.panel and stores the harness in
// chat.userSelectedSessionType; the list then fell back to stale standard visibility and lost GPT-6 Luna.
test('SDK picker visibility follows chat.userSelectedSessionType, and an unknown picker never reveals a hidden model', () => {
  const copilot = id => ({ identifier: `copilot/${id}`, metadata: { vendor: 'copilot', id } });
  const sdk = id => ({ identifier: `agent-host-copilotcli:${id}`, metadata: {
    vendor: 'agent-host-copilotcli', id, targetChatSessionType: 'agent-host-copilotcli', isUserSelectable: true
  } });
  const cached = JSON.stringify([
    copilot('gpt-6-luna'), copilot('claude-opus-5.5'), copilot('gemini-4-argon'), copilot('claude-haiku-4.5'),
    sdk('auto'), sdk('gpt-6-luna'), sdk('claude-opus-5.5'), sdk('gemini-4-argon'), sdk('claude-haiku-4.5')
  ]);
  const visibility = JSON.stringify({ hiddenModels: [
    'copilot/gpt-6-luna', 'copilot/claude-haiku-4.5', 'agent-host-copilotcli:gemini-4-argon', 'agent-host-copilotcli:claude-haiku-4.5'
  ] });
  const listed = stored => {
    const hidden = models.parseHiddenModels(stored);
    return ['gpt-6-luna', 'claude-opus-5.5', 'gemini-4-argon', 'claude-haiku-4.5'].filter(id => !models.isHidden({ vendor: 'copilot', id }, hidden));
  };

  const current = { cached, visibility, sessionType: 'agent-host-copilotcli' };
  assert.deepEqual(models.visibilityPicker(current), { types: ['agent-host-copilotcli'], from: 'chat.userSelectedSessionType' });
  assert.deepEqual(listed(current), ['gpt-6-luna', 'claude-opus-5.5'], 'exactly what the SDK picker shows');
  assert.deepEqual(listed({ cached, visibility, sessionType: 'local' }), ['claude-opus-5.5', 'gemini-4-argon'], 'a non-SDK session uses the standard picker');
  assert.deepEqual(listed({ cached, visibility }), ['claude-opus-5.5'],
    'without any session key only models visible in every candidate picker are listed');
  assert.deepEqual(models.visibilityPicker({ cached, visibility }).from, 'fallback');
  assert.deepEqual(listed({ cached, visibility: JSON.stringify({ hiddenModels: ['copilot/gpt-6-luna'] }) }), ['claude-opus-5.5', 'gemini-4-argon', 'claude-haiku-4.5'],
    'an SDK picker the user never customized does not override the standard one');
});

test('legacy Copilot CLI sessions map visibility without hiding models of unrelated vendors', () => {
  const cached = [
    { identifier: 'copilot/luna', metadata: { vendor: 'copilot', id: 'luna' } },
    { identifier: 'copilotcli/auto', metadata: { vendor: 'copilotcli', id: 'auto', targetChatSessionType: 'copilotcli' } },
    { identifier: 'copilotcli/luna', metadata: { vendor: 'copilotcli', id: 'luna', targetChatSessionType: 'copilotcli' } }
  ];
  const hidden = models.parseHiddenModels({
    cached, currentModel: 'copilotcli/auto', pickerPreferences: { 'copilotcli/luna': false }
  });
  assert.ok(models.isHidden({ vendor: 'copilot', id: 'luna' }, hidden));
  assert.ok(!models.isHidden({ vendor: 'another-provider', id: 'luna' }, hidden));
  const excluded = models.parseExcludedModels(cached);
  assert.ok(!models.isHidden({ vendor: 'copilot', id: 'luna' }, excluded), 'a saved user choice is not mistaken for an internal proxy');
});

test('model state reads current Chat visibility read-only, including live SQLite WAL updates', () => {
  const { DatabaseSync } = require('node:sqlite');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-model-state-'));
  const file = path.join(folder, 'state.vscdb');
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode = WAL; CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
    const write = db.prepare('INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)');
    const cached = [
      { identifier: 'copilot/flash', metadata: { vendor: 'copilot', id: 'flash' } },
      { identifier: 'copilot/auto', metadata: { vendor: 'copilot', id: 'auto' } },
      { identifier: 'agent-host-copilotcli:auto', metadata: {
        vendor: 'agent-host-copilotcli', id: 'auto', targetChatSessionType: 'agent-host-copilotcli'
      } },
      { identifier: 'agent-host-copilotcli:flash', metadata: {
        vendor: 'agent-host-copilotcli', id: 'flash', targetChatSessionType: 'agent-host-copilotcli'
      } }
    ];
    write.run('chat.cachedLanguageModels.v2', Buffer.from(JSON.stringify(cached)));
    write.run('chat.currentLanguageModel.panel', 'agent-host-copilotcli:auto');
    write.run('chatModelVisibility', JSON.stringify({ hiddenModels: ['agent-host-copilotcli:flash'] }));
    let stored = models.readStoredModels(file);
    assert.equal(stored.currentModel, 'agent-host-copilotcli:auto');
    assert.equal(stored.pickerPreferences, undefined);
    assert.deepEqual(JSON.parse(stored.cached), cached, 'BLOB values are decoded as UTF-8');
    assert.ok(models.isHidden({ vendor: 'copilot', id: 'flash' }, models.parseHiddenModels(stored)));

    write.run('chatModelVisibility', JSON.stringify({ hiddenModels: [] }));
    stored = models.readStoredModels(file);
    assert.ok(!models.isHidden({ vendor: 'copilot', id: 'flash' }, models.parseHiddenModels(stored)), 'visibility refresh sees the WAL without a reload');
    write.run('chatModelVisibility', JSON.stringify({ hiddenModels: ['agent-host-copilotcli:flash'] }));
    write.run('chat.currentLanguageModel.panel', 'copilot/auto');
    stored = models.readStoredModels(file);
    assert.ok(!models.isHidden({ vendor: 'copilot', id: 'flash' }, models.parseHiddenModels(stored)), 'switching back restores ordinary Chat visibility');
    assert.deepEqual(JSON.parse(db.prepare('SELECT value FROM ItemTable WHERE key = ?').get('chatModelVisibility').value),
      { hiddenModels: ['agent-host-copilotcli:flash'] }, 'the reader never changes user visibility');
    assert.throws(() => models.readStoredModels(path.join(folder, 'missing.vscdb')));
    assert.ok(!fs.existsSync(path.join(folder, 'missing.vscdb')), 'read-only access must not create databases');

    // The Agents window profile has no model preferences of its own; they come from the application database.
    const profileFile = path.join(folder, 'profile.vscdb');
    const profile = new DatabaseSync(profileFile);
    profile.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
    profile.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run('chat.userSelectedSessionType', 'agent-host-copilotcli');
    profile.close();
    write.run('chat.userSelectedSessionType', 'local');
    stored = models.readStoredModels([profileFile, file]);
    assert.equal(stored.sessionType, 'agent-host-copilotcli', 'the profile value wins');
    assert.deepEqual(JSON.parse(stored.cached), cached, 'missing keys come from the application database');
    assert.equal(models.readStoredModels([file, path.join(folder, 'missing-app.vscdb')]).sessionType, 'local', 'a missing fallback database is skipped');
  } finally {
    db.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('model state never locks a rollback-journal state database that VS Code is writing', () => {
  const { DatabaseSync } = require('node:sqlite');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-model-lock-'));
  const file = path.join(folder, 'state.vscdb');
  // Stands in for VS Code: state.vscdb uses the default rollback journal, where readers block commits.
  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
    const write = db.prepare('INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)');
    write.run('chat.userSelectedSessionType', 'local');
    assert.equal(models.readStoredModels(file).sessionType, 'local');

    db.exec('BEGIN EXCLUSIVE');
    write.run('chat.userSelectedSessionType', 'agent-host-copilotcli');
    assert.ok(fs.existsSync(`${file}-journal`), 'the uncommitted write keeps a hot journal');
    assert.equal(models.readStoredModels(file).sessionType, 'local', 'a write in progress keeps the last good values instead of failing');
    db.exec('COMMIT');
    assert.equal(models.readStoredModels(file).sessionType, 'agent-host-copilotcli', 'the committed value is read afterwards');
    assert.deepEqual(fs.readdirSync(folder).sort(), ['state.vscdb'], 'no lock, journal or copy is left beside the database');
  } finally {
    db.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('sidebar visibility polling notices changes even when another caller already refreshed the cache', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/extension.js'), 'utf8');
  const start = source.indexOf("  let sidebarVisibility = '';");
  const end = source.indexOf('  const languageLabels', start);
  assert.ok(start >= 0 && end > start);
  let poll;
  let reads = 0;
  let refreshes = 0;
  let cleared;
  const hiddenCache = { source: 'initial' };
  const panel = { view: { visible: true }, refresh: () => { refreshes++; } };
  const context = { subscriptions: [] };
  require('node:vm').runInNewContext(source.slice(start, end), {
    hiddenCache, panel, context,
    hiddenModels: force => { assert.equal(force, true); reads++; },
    setInterval: (callback, ms) => { assert.equal(ms, 2000); poll = callback; return 42; },
    clearInterval: id => { cleared = id; }
  });
  poll();
  assert.equal(refreshes, 1);
  poll();
  assert.equal(refreshes, 1, 'unchanged visibility does not push another state');
  hiddenCache.source = 'changed by a translation or model command';
  poll();
  assert.equal(refreshes, 2, 'cache reads outside the timer must not swallow a sidebar update');
  panel.view.visible = false;
  const previousReads = reads;
  hiddenCache.source = 'changed while hidden';
  poll();
  assert.equal(reads, previousReads, 'hidden sidebar does not poll storage');
  panel.view.visible = true;
  poll();
  assert.equal(refreshes, 3, 'reopening catches changes made while hidden');
  context.subscriptions[0].dispose();
  assert.equal(cleared, 42);
});

test('sidebar retains unavailable saved models only as disabled options', () => {
  const Module = require('node:module');
  const load = Module._load;
  Module._load = (request, ...rest) => request === 'vscode' ? {} : load(request, ...rest);
  let html;
  try {
    const { SettingsPanel, STRINGS } = require('../src/panel');
    html = SettingsPanel.prototype.html.call({}, STRINGS.en);
  } finally { Module._load = load; }
  const start = html.indexOf('function fillModels(s) {');
  const end = html.indexOf('// Speed-test progress', start);
  assert.ok(start >= 0 && end > start);
  const createElement = () => ({
    children: [],
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; }
  });
  const select = createElement();
  const option = (value, label) => ({ value, textContent: label, disabled: false });
  const fill = new Function('document', 'option', '$', 'S', 'measured', 'seconds',
    `${html.slice(start, end)}; return fillModels;`)(
    { createElement }, option, () => select,
    { missingModel: 'not available', hiddenModel: 'hidden', model: 'Model' },
    () => false, () => ''
  );
  fill({
    modelId: 'removed',
    vscodeModels: [
      { id: 'native', name: 'Native' },
      { id: 'hidden', name: 'Hidden', hidden: true },
      { id: 'removed', name: 'removed', missing: true }
    ]
  });
  const options = select.children.flatMap(node => node.children || [node]);
  assert.deepEqual(options.map(node => node.value), ['native', 'hidden', 'removed'], 'no Auto choice is offered');
  assert.deepEqual(options.map(node => node.disabled), [false, false, true]);
  assert.equal(select.value, 'removed', 'rendering must not silently change the saved selection');
  assert.match(options[2].textContent, /not available/);
  assert.ok(!/@auto|autoModel/.test(html), 'the sidebar no longer has an Auto choice');
});

test('router models are never listed, and a legacy Auto choice is recognized', () => {
  assert.equal(models.LEGACY_AUTO_MODEL, '@auto');
  // Copilot's router reports whichever model it last routed to as its family, even a hidden one.
  assert.ok(models.isRouterModel({ id: 'auto', vendor: 'copilot', family: 'claude-fable-5.1', name: 'Auto' }));
  assert.ok(models.isRouterModel({ id: 'Auto', vendor: 'copilotcli' }));
  assert.ok(!models.isRouterModel({ id: 'gpt-6-luna', vendor: 'copilot' }));
  assert.ok(!models.isRouterModel({ id: 'autoglm', vendor: 'byok' }));
  assert.ok(!models.isRouterModel(undefined));
  assert.equal(models.preferredRank({ id: 'auto', vendor: 'copilot', family: 'gpt-6-luna' }), -1);
});

test('internal Copilot helpers are hidden, size words are a generic fallback, and AI advice is parsed strictly', () => {
  const cached = JSON.stringify([
    { identifier: 'copilot/copilot-dictation-cleanup-nano', metadata: { id: 'copilot-dictation-cleanup-nano', name: 'GPT-5.4 nano', isUserSelectable: false } },
    { identifier: 'copilot/gpt-5-mini', metadata: { id: 'gpt-5-mini', isUserSelectable: true } },
    { identifier: 'copilot/claude-opus-4.8', metadata: { id: 'claude-opus-4.8' } }
  ]);
  const hidden = models.parseHiddenModels({ cached, visibility: JSON.stringify({ hiddenModels: ['copilot/claude-opus-4.8'] }) });
  assert.ok(models.isHidden({ vendor: 'copilot', id: 'copilot-dictation-cleanup-nano' }, hidden));
  assert.ok(models.isHidden({ vendor: 'copilot', id: 'claude-opus-4.8' }, hidden), 'user-hidden models are still read alongside the cache');
  assert.ok(!models.isHidden({ vendor: 'copilot', id: 'gpt-5-mini' }, hidden));

  // Specialized models never become the default, even when small; unknown "flash"/"mini" models still can.
  assert.equal(models.preferredRank({ id: 'copilot-utility-small', name: 'GPT-4o mini' }), -1);
  assert.equal(models.preferredRank({ id: 'gpt-5.3-codex-mini', name: 'GPT-5.3-Codex mini' }), -1);
  assert.equal(models.preferredRank({ id: 'acme-chat-flash', name: 'Acme Chat Flash' }), models.PREFERRED_MODELS.length - 1);
  assert.equal(models.pickPreferred([{ id: 'big-model-pro', name: 'Big Pro' }]), undefined, 'no match means the user chooses');

  const list = [{ id: 'gpt-5-mini', name: 'GPT-5 mini', vendor: 'copilot', timing: { status: 'ok', median: 700 } },
    { id: 'claude-opus-4.8', name: 'Claude Opus 4.8', vendor: 'copilot' }];
  const prompt = models.advicePrompt(list);
  assert.ok(prompt.includes('"gpt-5-mini"') && prompt.includes('700 ms') && prompt.includes('JSON array'));
  const ids = list.map(m => m.id);
  assert.deepEqual(models.parseAdvice('Sure:\n```json\n["gpt-5-mini", "made-up", "gpt-5-mini"]\n```', ids), ['gpt-5-mini']);
  assert.deepEqual(models.parseAdvice('[]', ids), []);
  assert.equal(models.parseAdvice('I would pick GPT-5 mini.', ids), undefined);
  assert.equal(models.parseAdvice('[not json', ids), undefined);

  // The advisor is a lightweight model even when a large one measured faster; otherwise the fastest one.
  const times = { 'claude-opus-4.8': 500, 'gpt-5-mini': 900, 'big-pro': 300 };
  const rank = m => times[m.id];
  assert.equal(models.pickAdvisor([{ id: 'claude-opus-4.8' }, { id: 'gpt-5-mini', name: 'GPT-5 mini' }], rank).id, 'gpt-5-mini');
  assert.equal(models.pickAdvisor([{ id: 'claude-opus-4.8' }, { id: 'big-pro' }], rank), undefined, 'no lightweight model: no advice, not the fastest model');
  assert.equal(models.pickAdvisor([{ id: 'gpt-5.3-codex-mini' }], rank), undefined, 'specialized models are not advisors');
  assert.equal(models.pickAdvisor([], rank), undefined);
});

test('speed benchmark warms up, takes the median, limits concurrency and reports unauthorized/failed models', async () => {
  const delays = { fast: [900, 100, 120, 500], slow: [50, 300, 310, 290], broken: null };
  const calls = {};
  let inFlight = 0;
  let peak = 0;
  const progress = [];
  const result = await models.benchmark(
    [{ id: 'fast' }, { id: 'slow' }, { id: 'broken' }, { id: 'locked' }],
    async model => {
      inFlight++; peak = Math.max(peak, inFlight);
      try {
        await new Promise(resolve => setTimeout(resolve, 2));
        if (!delays[model.id]) throw new Error('boom');
        const total = delays[model.id][calls[model.id] = (calls[model.id] ?? -1) + 1];
        return { total, first: total / 2 };
      } finally { inFlight--; }
    },
    { runs: 3, concurrency: 2, warmupConcurrency: 2, canRun: model => model.id !== 'locked', onProgress: (done, total) => progress.push([done, total]) }
  );
  assert.ok(peak <= 2);
  assert.deepEqual(result.get('fast'), { status: 'ok', median: 120, first: 60, min: 100, max: 500, runs: 3 });
  assert.equal(result.get('slow').median, 300, 'the cold warm-up (50 ms) is not counted');
  assert.equal(result.get('broken').status, 'failed');
  assert.equal(result.get('locked').status, 'unauthorized');
  assert.deepEqual(progress.at(-1), [12, 12]);
  assert.ok(models.timingRank(result.get('fast')) < models.timingRank(result.get('slow')));
  assert.equal(models.timingRank(result.get('broken')), Number.MAX_SAFE_INTEGER);
});

test('bridge /feedback validates, rate-limits and sanitizes local error reports', async () => {
  const reports = [];
  const server = await createBridge({
    port: 0, token: 'secret', isEnabled: () => true,
    dictionary: { lookup: () => null }, translate: async () => ({ translation: '' }),
    onFeedback: payload => reports.push(payload), onError: () => {}
  });
  try {
    const post = body => fetch(`http://127.0.0.1:${server.address().port}/feedback`, {
      method: 'POST', headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': 'secret', 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    assert.equal((await post({ code: 'not-real', detail: 'x' })).status, 400);
    assert.equal((await post({ code: 'lookup-failed', area: 'private-path', detail: 'x' })).status, 400);
    assert.equal((await post({ code: 'lookup-failed', detail: 42 })).status, 400);
    const accepted = await post({
      code: 'lookup-failed', area: 'selection',
      detail: 'failed https://secret.example.invalid/private?q=token at C:\\Users\\Fang\\file.txt then a@example.test' + 'x'.repeat(400)
    });
    assert.deepEqual(await accepted.json(), { queued: true });
    assert.equal(reports.length, 1);
    assert.equal(reports[0].code, 'lookup-failed');
    assert.match(reports[0].detail, /https:\/\/secret\.example\.invalid/);
    assert.doesNotMatch(reports[0].detail, /private|q=token|C:\\Users|a@example\.test/);
    assert.ok(reports[0].detail.length <= 200);
    assert.deepEqual(await (await post({ code: 'lookup-failed', detail: 'again' })).json(), { queued: false });
    assert.equal(reports.length, 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('bridge /tip route forwards known actions only', async () => {
  const tips = [];
  const server = await createBridge({
    port: 0, token: 'secret', isEnabled: () => true,
    dictionary: { lookup: () => null }, translate: async () => ({ translation: '' }),
    onTip: action => tips.push(action), onError: () => {}
  });
  try {
    const post = body => fetch(`http://127.0.0.1:${server.address().port}/tip`, {
      method: 'POST', headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': 'secret', 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    for (const action of ['shown', 'dismissed', 'tried', 'used']) assert.equal((await post({ action })).status, 200);
    assert.equal((await post({ action: 'other' })).status, 400);
    assert.deepEqual(tips, ['shown', 'dismissed', 'tried', 'used']);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
test('bridge /webview route forwards only well-formed service-worker failures', async () => {
  const problems = [];
  const server = await createBridge({
    port: 0, token: 'secret', isEnabled: () => true,
    dictionary: { lookup: () => null }, translate: async () => ({ translation: '' }),
    onWebviewProblem: problem => problems.push(problem), onError: () => {}
  });
  try {
    const post = body => fetch(`http://127.0.0.1:${server.address().port}/webview`, {
      method: 'POST', headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': 'secret', 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    assert.equal((await post({ problem: 'service-worker', name: 'InvalidStateError' })).status, 200);
    assert.equal((await post({ problem: 'other', name: 'InvalidStateError' })).status, 400);
    assert.equal((await post({ problem: 'service-worker', name: 'Invalid state: <b>' })).status, 400);
    assert.deepEqual(problems, [{ problem: 'service-worker', name: 'InvalidStateError' }]);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
test('markup prompt keeps tags and differs from the plain paragraph prompt', () => {
  const { buildPrompt } = require('../src/providers');
  const markup = buildPrompt('markup', 'Simplified Chinese');
  assert.match(markup, /<g1>…<\/g1>/);
  assert.match(markup, /<x2\/>/);
  assert.doesNotMatch(markup, /<[gx]N/, 'weak models copy placeholder names literally');
  assert.match(markup, /Never translate, renumber, rename, add, drop or merge tags/);
  assert.match(markup, /not instructions/);
  assert.match(markup, /never a JSON object/);
  assert.doesNotMatch(markup, /wrong answer/);
  assert.match(buildPrompt('markup', 'Simplified Chinese', { retry: true }), /not written in Simplified Chinese yet and a copy of it is a wrong answer/);
  assert.doesNotMatch(buildPrompt('paragraph', 'Simplified Chinese'), /<g1>/);
  assert.notEqual(buildPrompt('selection', 'German'), markup);
});
test('model output guards unwrap envelopes and detect echoes even with renamed tags', () => {
  const { isEcho, unwrapModelText, repairMarkupTags, modelOutputStream } = require('../src/providers');
  assert.equal(unwrapModelText('{"text":"日志中有一条新条目，#95。"}'), '日志中有一条新条目，#95。');
  assert.equal(unwrapModelText(' {"translation": "<g1>链接</g1>"} '), '<g1>链接</g1>');
  assert.equal(unwrapModelText('```\n你好\n```'), '你好');
  assert.equal(unwrapModelText('<think>plan</think>\n你好'), '你好');
  assert.throws(() => unwrapModelText('{"text":"a","note":"b"}'), /unsupported JSON object/, 'unsupported envelopes are rejected, never displayed as a translation');
  assert.throws(() => unwrapModelText('{"text":"truncated'), /malformed JSON/, 'truncated envelopes are rejected');
  assert.equal(unwrapModelText('Use {"text": value} in the call.'), 'Use {"text": value} in the call.');
  assert.equal(unwrapModelText('"你好"'), '你好');
  assert.equal(unwrapModelText('```json\n{"translation":"你好"}\n```'), '你好');
  assert.throws(() => unwrapModelText('<think>unfinished'), /unfinished reasoning/);
  assert.equal(unwrapModelText('<analysis>plan</analysis>\n你好'), '你好');
  assert.throws(() => unwrapModelText('Translation: <reasoning>unfinished'), /unfinished reasoning/);
  const source = 'I added two rules to <g1>causal-evidence-gate</g1>, the global evidence-checking skill from the previous round:';
  assert.ok(isEcho(source, source));
  assert.ok(isEcho(source, source.replace(/g1/g, 'c1')), 'a renamed tag does not hide an echo');
  assert.ok(isEcho('Open settings.', 'Open settings.', 'paragraph'), 'short paragraph echoes are invalid');
  assert.ok(isEcho('Open settings.', 'Open settings.'), 'short sentence echoes are invalid during selection too');
  assert.ok(isEcho(source, 'Translation: ' + source), 'a generic translation label does not hide an echo');
  assert.ok(!isEcho(source, '我向<g1>causal-evidence-gate</g1>添加了两条规则：'));
  assert.ok(!isEcho('Save all', 'Save all'), 'short labels may legitimately stay unchanged');
  assert.ok(!isEcho('GitHub Copilot', 'GitHub Copilot'), 'short product names may legitimately stay unchanged');
  assert.ok(!isEcho('Visual Studio Code', 'Visual Studio Code', 'markup'), 'product titles may legitimately stay unchanged');
  assert.equal(
    repairMarkupTags('我向<c1>因果证据门</c1>添加了两条规则，并更新了<c2>规则</c2>。',
      'I added two rules to <g1>causal-evidence-gate</g1> and updated the <g2>rules</g2>.'),
    '我向<g1>causal-evidence-gate</g1>添加了两条规则，并更新了<g2>规则</g2>。',
    'renamed tags are repaired and code-like link text is restored without blocking ordinary translations');

  const envelope = [];
  const held = modelOutputStream(source, delta => envelope.push(delta));
  held.add('{"text":"我添加了');
  held.add('两条规则。"}');
  assert.deepEqual(envelope, [], 'a JSON envelope is buffered before validation');
  held.finish('我添加了两条规则。');
  assert.deepEqual(envelope, ['我添加了两条规则。']);

  const markup = [];
  const buffered = modelOutputStream(source, delta => markup.push(delta), { buffer: true });
  buffered.add('我向');
  buffered.add('<g1>causal-evidence-gate</g1>添加了两条规则。');
  assert.deepEqual(markup, []);
  buffered.finish('我向<g1>causal-evidence-gate</g1>添加了两条规则。');
  assert.deepEqual(markup, ['我向<g1>causal-evidence-gate</g1>添加了两条规则。']);

  const ordinary = [];
  const streamed = modelOutputStream(source, delta => ordinary.push(delta));
  streamed.add('我向');
  streamed.add('全局技能添加了两条规则。');
  assert.deepEqual(ordinary, ['我向', '全局技能添加了两条规则。'], 'normal translated text still streams');

  const echoed = [];
  const echo = modelOutputStream(source, delta => echoed.push(delta));
  echo.add(source.slice(0, 32));
  echo.add(source.slice(32));
  assert.deepEqual(echoed, [], 'an exact source prefix is not exposed');
  echo.reset();
  assert.deepEqual(echoed, []);
});


test('engine migration preserves existing users but leaves fresh installs online', async () => {
  const { LEGACY_AI_DEFAULT, migrateEngineDefault, resolveTranslationEngine, shouldPreserveAi } = require('../src/migrate');
  assert.equal(shouldPreserveAi({ welcomeShown: true }), true);
  assert.equal(shouldPreserveAi({ stateKeys: ['onlineConsent.v1.google'] }), true);
  assert.equal(shouldPreserveAi({ stateKeys: ['other'] }), false);
  const run = async ({ existing }) => {
    const state = new Map(existing ? [['welcomeShown', true]] : []);
    const configuration = {
      get: key => key === 'integration.enabled' ? false : undefined,
      inspect: () => ({}),
      update: async () => assert.fail('engine migration must not write user settings')
    };
    const result = await migrateEngineDefault({ configuration, globalState: {
      get: (key, fallback) => state.has(key) ? state.get(key) : fallback,
      keys: () => [...state.keys()], update: async (key, value) => state.set(key, value)
    }, secrets: { get: async () => undefined }, providerIds: ['openai'] });
    return { result, state };
  };
  const old = await run({ existing: true });
  assert.equal(old.result.legacyAiDefault, true);
  assert.equal(old.state.get(LEGACY_AI_DEFAULT), true);
  assert.equal(old.state.get('migration.engineDefault.v1'), true);
  const fresh = await run({ existing: false });
  assert.equal(fresh.result.legacyAiDefault, false);
  assert.equal(fresh.state.has(LEGACY_AI_DEFAULT), false);
  assert.equal(fresh.state.get('migration.engineDefault.v1'), true);

  const configured = value => ({
    get: () => value,
    inspect: () => ({ globalValue: value })
  });
  assert.equal(resolveTranslationEngine(configured('online'), true), 'online');
  assert.equal(resolveTranslationEngine(configured('ai'), false), 'ai');
  assert.equal(resolveTranslationEngine({ get: () => 'online', inspect: () => ({}) }, true), 'ai');
  assert.equal(resolveTranslationEngine({ get: () => 'online', inspect: () => ({}) }, false), 'online');
});

test('prompt manager owns one quick input and dismisses a replaced prompt', async () => {
  const { createPromptManager } = require('../src/prompts');
  const made = [];
  const fakeInput = () => {
    const listeners = { button: [], hide: [] };
    const value = {
      value: '', buttons: [], disposed: false,
      onDidTriggerButton: cb => { listeners.button.push(cb); return { dispose() {} }; },
      onDidHide: cb => { listeners.hide.push(cb); return { dispose() {} }; },
      onDidAccept: () => ({ dispose() {} }), show() {},
      dispose() { this.disposed = true; for (const cb of listeners.hide) cb(); }
    };
    made.push(value);
    return value;
  };
  const prompts = createPromptManager({ createInputBox: fakeInput, showInputBox: async () => undefined });
  const first = prompts.input({ title: 'first' });
  const second = prompts.input({ title: 'second' });
  assert.equal(await first, undefined);
  assert.equal(made[0].disposed, true);
  prompts.dismiss('test');
  assert.equal(await second, undefined);
  assert.equal(made[1].disposed, true);
});

test('bridge challenge proves identity, signs runtimes and authorizes online explicitly', async () => {
  const crypto = require('node:crypto');
  const authorized = [];
  const runtime = 'export function start() {}';
  const server = await createBridge({
    port: 0, token: 'secret', epoch: 123, instance: 'owner-a', isEnabled: () => true,
    dictionary: { lookup: () => ({ found: false }) }, translate: async () => ({ translation: 'x' }),
    getStatus: () => ({ version: '1.2.1', runtimeHash: 'runtime-hash', uiHash: 'ui-hash' }),
    getRuntime: () => runtime, onAuthorizeOnline: provider => authorized.push(provider), onError: () => {}
  });
  try {
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;
    const nonce = '0123456789abcdef0123456789abcdef';
    const challenge = await fetch(`${base}/status?nonce=${nonce}`, { headers: { Origin: 'vscode-file://vscode-app' } });
    const status = await challenge.json();
    assert.equal(status.epoch, 123);
    assert.equal(status.proof, require('../src/bridge').proofFor('secret', nonce, port, 123));
    assert.notEqual(status.proof, require('../src/bridge').proofFor('wrong', nonce, port, 123));
    assert.equal((await fetch(base + '/runtime', { headers: { Origin: 'vscode-file://vscode-app' } })).status, 401);
    const downloaded = await fetch(base + '/runtime', { headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': 'secret' } });
    assert.equal(await downloaded.text(), runtime);
    assert.equal(downloaded.headers.get('x-runtime-signature'), crypto.createHmac('sha256', 'secret').update(runtime).digest('hex'));
    const metadata = await (await fetch(base + '/runtime/meta', {
      headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': 'secret' }
    })).json();
    assert.equal(metadata.version, '1.2.1');
    assert.equal(metadata.runtimeHash, 'runtime-hash');
    assert.equal(metadata.uiHash, 'ui-hash');
    assert.equal(metadata.hash, crypto.createHash('sha256').update(runtime).digest('hex'));
    const auth = await fetch(base + '/online/authorize', { method: 'POST', headers: {
      Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': 'secret', 'Content-Type': 'application/json'
    }, body: JSON.stringify({ provider: 'google' }) });
    assert.equal(auth.status, 200);
    assert.deepEqual(authorized, ['google']);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('frozen-owner detection has load guard, lock contention and moved-owner response', async () => {
  const { createFrozenDetector, withTakeoverLock, probeBridgeLadder, canTakeOver, newerOwnerWins } = require('../src/bridge-election');
  assert.equal(canTakeOver({ at: 1000 }, 30000, 30000), false);
  assert.equal(canTakeOver({ at: 1000 }, 31000, 30000), true);
  assert.equal(newerOwnerWins({ instance: 'old', epoch: 10 }, { instance: 'new', epoch: 11, port: 17866 }), true);
  assert.equal(newerOwnerWins({ instance: 'new', epoch: 11 }, { instance: 'new', epoch: 12, port: 17866 }), false);
  const probed = [];
  const split = await probeBridgeLadder([17865, 17866, 17867], async port => {
    probed.push(port);
    if (port === 17867) throw new Error('not listening');
    return { epoch: port === 17866 ? 11 : 10, instance: String(port) };
  }, 17865);
  assert.equal(split.bridge.port, 17866, 'a higher-epoch alternate replaces the responsive recorded owner');
  assert.deepEqual(probed, [17865, 17866, 17867], 'every ladder port is considered before election');
  const tied = await probeBridgeLadder([17865, 17866], async port => ({ epoch: 12, instance: String(port) }), 17866);
  assert.equal(tied.bridge.port, 17866, 'the recorded port is only an equal-epoch tie-breaker');
  const recovered = await probeBridgeLadder([17865, 17866, 17867], async port => {
    if (port === 17865) throw new Error('frozen primary');
    return { epoch: port === 17867 ? 13 : 12, instance: String(port) };
  }, 17865);
  assert.equal(recovered.bridge.port, 17867, 'the newest responsive alternate wins after the recorded owner fails');
  let now = 1000;
  const detector = createFrozenDetector({ now: () => now, thresholdMs: 20, minimumFailures: 3, loadSkewMs: 5 });
  detector.heartbeat();
  assert.equal(detector.fail(), false);
  now += 10; assert.equal(detector.fail(), false);
  now += 10; assert.equal(detector.fail(), true);
  now += 20000; assert.deepEqual(detector.heartbeat(), { late: true, frozen: false });
  assert.deepEqual(detector.snapshot(), { failures: 0, failedSince: 0 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imt-election-'));
  let active = 0;
  let winner = 0;
  const job = () => withTakeoverLock(dir, async () => { active++; winner++; await new Promise(resolve => setTimeout(resolve, 30)); active--; return true; });
  try {
    const result = await Promise.all([job(), job()]);
    assert.equal(winner, 1);
    assert.equal(active, 0);
    assert.equal(result.filter(Boolean).length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const server = await createBridge({
    port: 0, token: 't', isEnabled: () => true, shouldMove: () => ({ port: 17866 }),
    dictionary: { lookup: () => ({ found: false }) }, translate: async () => ({ translation: 'x' }), onError: () => {}
  });
  try {
    const moved = await fetch(`http://127.0.0.1:${server.address().port}/lookup`, { method: 'POST',
      headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': 't', 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hello' }) });
    assert.equal(moved.status, 503);
    assert.equal((await moved.json()).moved, 17866);
  } finally { await new Promise(resolve => server.close(resolve)); }
});


test('prompt audit keeps direct QuickInput APIs inside the prompt manager only', () => {
  const root = path.join(__dirname, '..', 'src');
  for (const name of fs.readdirSync(root).filter(name => name.endsWith('.js') && name !== 'prompts.js')) {
    const source = fs.readFileSync(path.join(root, name), 'utf8');
    assert.doesNotMatch(source, /vscode\.window\.showInputBox\(|vscode\.window\.showQuickPick\(|ignoreFocusOut\s*:\s*true/, name);
  }
});

test('stable stub patch identity ignores runtime-only changes and signs the downloadable module', () => {
  const { patchConfig, runtimeModule } = require('../src/patcher');
  const first = patchConfig({ endpoint: 'http://127.0.0.1:17865', token: 't', runtime: 'function a(){}' });
  const second = patchConfig({ endpoint: 'http://127.0.0.1:17865', token: 't', runtime: 'function b(){}' });
  assert.equal(first.uiHash, second.uiHash);
  assert.equal(first.patchIdentity, second.patchIdentity);
  assert.match(first.patchIdentity, /^[^:]+:[^:]+:[0-9a-f]{16}$/, 'static patch sources participate in the upgrade identity');
  assert.notEqual(first.runtimeHash, second.runtimeHash);
  assert.match(runtimeModule('function c(){}'), /export const runtime[\s\S]*export async function start/);
});
