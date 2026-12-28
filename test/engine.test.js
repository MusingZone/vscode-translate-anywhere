'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const online = require('../src/online');
const providers = require('../src/providers');
const realBridge = require('../src/bridge');
const feedback = require('../src/feedback');
const { releaseNoticeFor } = require('../src/release-notices');

const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };

// Activates the real extension in a VM with mocked VS Code, bridge and network services.
async function activate(options = {}) {
  const root = path.join(__dirname, '..');
  const version = options.version || require('../package.json').version;
  const notice = releaseNoticeFor(version);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-engine-'));
  options.setup?.(folder);
  const explicitValues = new Set(Object.keys(options.values || { 'translation.engine': 'online', 'online.provider': 'google', 'online.sourceLanguage': 'auto' }));
  const h = {
    values: new Map(Object.entries(options.values || { 'translation.engine': 'online', 'online.provider': 'google', 'online.sourceLanguage': 'auto' })),
    stored: new Map(options.firstInstall ? [] : [
      ['welcomeShown', true],
      ...(notice ? [[`releaseNotice.${notice.version}`, options.releaseNoticeShown !== false]] : [])
    ]),
    secrets: new Map(),
    commands: new Map(), configListeners: [], focusListeners: [], textEditorListeners: [], contexts: new Map(),
    errors: [], warnings: [], infos: [], infoChoices: [], closed: 0,
    allow: false, info: options.info, calls: 0, aiCalls: 0, bridge: undefined, panelApi: undefined, bridgeFetches: [],
    dictionaryLoads: 0, dictionaryDisposals: 0,
    models: options.models, executedCommands: [], commandArguments: [], externalUrls: [], clipboard: '',
    quickPick: options.quickPick, githubSession: options.githubSession, githubAccounts: options.githubAccounts || [],
    authRequests: [], feedbackRequests: [],
    availableCommands: options.availableCommands || [
      'workbench.action.openIssueReporter',
      'workbench.action.duplicateWorkspaceInNewWindow'
    ], input: options.input,
    nextResponse: async url => new URL(url).hostname === 'translate.googleapis.com'
      ? new Response(JSON.stringify([[['translated', 'source']]]))
      : new Response(JSON.stringify({ responseStatus: 200, responseData: { translatedText: 'translated' } })),
    intervals: []
  };
  const disposable = () => ({ dispose() {} });
  h.context = {
    subscriptions: [],
    globalStorageUri: { fsPath: path.join(folder, 'state') },
    extensionUri: { fsPath: root },
    extension: { packageJSON: { ...require('../package.json'), ...(options.version ? { version: options.version } : {}) }, id: 'musingzone.vscode-translate-anywhere' },
    asAbsolutePath: file => path.join(root, file),
    globalState: {
      get: (key, fallback) => h.stored.has(key) ? h.stored.get(key) : fallback,
      update: async (key, value) => { if (value === undefined) h.stored.delete(key); else h.stored.set(key, value); },
      setKeysForSync: () => {}
    },
    secrets: {
      get: async key => h.secrets.get(key),
      store: async (key, value) => h.secrets.set(key, value),
      delete: async key => h.secrets.delete(key),
      onDidChange: disposable
    },
    languageModelAccessInformation: { onDidChange: disposable, canSendRequest: () => true }
  };
  const vscode = {
    env: {
      language: 'en', appRoot: folder, appHost: 'desktop', remoteName: undefined,
      openExternal: async uri => { h.externalUrls.push(uri.toString()); return true; },
      clipboard: { writeText: async text => { h.clipboard = text; } }
    },
    window: {
      state: { focused: options.focused !== false },
      tabGroups: options.tabGroups,
      createOutputChannel: () => ({ ...disposable(), appendLine() {}, show() {} }),
      registerWebviewViewProvider: (id, provider, options) => {
        h.webviewRegistration = { id, provider, options };
        return disposable();
      }, registerTreeDataProvider: disposable,
      onDidChangeActiveTextEditor: callback => { h.textEditorListeners.push(callback); return disposable(); },
      onDidChangeWindowState: callback => { h.focusListeners.push(callback); return disposable(); },
      showWarningMessage: async (message, _options, ...items) => {
        h.warnings.push(message);
        if (options.warningChoice) return options.warningChoice([_options, ...items]);
        return h.allow ? items[0] : undefined;
      },
      withProgress: async (_options, task) => task({ report() {} }),
      showInformationMessage: async (message, ...items) => {
        h.infos.push(message);
        h.infoChoices.push(items);
        return h.info ? h.info(items) : undefined;
      },
      showErrorMessage: async (message, ...items) => {
        h.errors.push(message);
        return typeof options.errorChoice === 'function' ? options.errorChoice(items) : options.errorChoice;
      },
      showInputBox: async () => h.input,
      showQuickPick: async items => h.quickPick ? h.quickPick(items) : items[0]
    },
    workspace: {
      workspaceFile: options.workspaceFile,
      workspaceFolders: options.workspaceFolders,
      getConfiguration: () => ({
        get: (key, fallback) => h.values.has(key) ? h.values.get(key) : fallback,
        inspect: key => explicitValues.has(key) ? { globalValue: h.values.get(key) } : {},
        update: async (key, value) => { h.values.set(key, value); explicitValues.add(key); }
      }),
      onDidChangeConfiguration: callback => { h.configListeners.push(callback); return disposable(); }
    },
    commands: {
      registerCommand: (id, handler) => { h.commands.set(id, handler); return disposable(); },
      getCommands: async () => h.availableCommands,
      executeCommand: async (id, ...args) => {
        if (id === 'setContext') {
          h.contexts.set(args[0], args[1]);
          return;
        }
        h.executedCommands.push(id);
        h.commandArguments.push(args);
        return h.commands.get(id)?.(...args);
      }
    },
    lm: {
      onDidChangeChatModels: disposable,
      selectChatModels: async (selector = {}) => {
        h.aiCalls++;
        if (h.models) return h.models.filter(model => !selector.id || model.id === selector.id);
        throw new Error('AI should not be called');
      }
    },
    authentication: {
      getAccounts: async provider => { h.authRequests.push({ provider, action: 'getAccounts' }); return h.githubAccounts; },
      getSession: async (provider, scopes, request) => {
        h.authRequests.push({ provider, scopes, request });
        return typeof h.githubSession === 'function'
          ? h.githubSession(provider, scopes, request)
          : h.githubSession;
      }
    },
    Uri: { parse: value => ({ toString: () => value }) },
    ConfigurationTarget: { Global: 1 },
    ProgressLocation: { Window: 10 }
  };
  h.vscode = vscode;
  const extensionFile = path.join(root, 'src', 'extension.js');
  const realRequire = createRequire(extensionFile);
  const createBridge = options.createBridge || (async bridgeOptions => {
    h.bridge = bridgeOptions;
    return { close() { h.closed++; }, closeIdleConnections() {} };
  });
  const mocks = {
    vscode,
    ...(options.speech ? { './speech': { createSpeechPlayer: () => options.speech } } : {}),
    './providers': {
      ...providers,
      translateWithProvider: args => providers.translateWithProvider({ ...args, fetchImpl: h.nextResponse })
    },
    './panel': { SettingsPanel: class {
      static viewType = 'translateAnywhere.panel';
      constructor(_context, api) {
        h.panelApi = api;
        this.view = options.sidebarVisible ? { visible: true } : undefined;
      }
      refresh() {}
      focus(target) { h.panelFocus = target; }
      prefillFeedback(prefill) { h.panelPrefill = prefill; }
    } },
    './bridge': {
      PORT: 0, compareVersions: realBridge.compareVersions,
      createBridge: bridgeOptions => createBridge(bridgeOptions, h)
    },
    ...(options.patcher ? { './patcher': { ...realRequire('./patcher'), ...options.patcher } } : {}),
    './dictionary': { Dictionary: { load: async (file, language, loadOptions) => {
      h.dictionaryLoads++;
      if (options.dictionaryLoad) return options.dictionaryLoad({ file, language, loadOptions, h });
      return { lookup: text => ({ found: true, translation: text }), dispose: () => { h.dictionaryDisposals++; } };
    } } },
    ...(options.dictionaryStore ? { './dictionary-store': { ...realRequire('./dictionary-store'), ...options.dictionaryStore } } : {}),
    './online': { ...online, OnlineTranslator: class extends online.OnlineTranslator {
      constructor() { super({ fetchImpl: async (url, init) => { h.calls++; return h.nextResponse(url, init); } }); }
    } }
  };
  const sandbox = {
    require: id => Object.hasOwn(mocks, id) ? mocks[id] : realRequire(id),
    module: { exports: {} }, __dirname: path.dirname(extensionFile), process,
    // Short waits (bridge handover) run promptly; long background timers never fire.
    setTimeout: (callback, delay) => { if (delay === 0) callback(); else if (delay <= 100) setImmediate(callback); return 1; },
    setInterval: (callback, delay) => {
      h.intervals.push({ callback, delay });
      return h.intervals.length;
    }, clearTimeout() {}, clearInterval() {},
    fetch: async (url, init) => {
      if (new URL(url).hostname === 'api.github.com') {
        h.feedbackRequests.push({ url: String(url), init });
        if (options.feedbackResponse) return options.feedbackResponse(new URL(url), init, h);
        return new Response(JSON.stringify({
          number: 42,
          html_url: 'https://github.com/MusingZone/vscode-translate-anywhere/issues/42'
        }), { status: 201 });
      }
      h.bridgeFetches.push(new URL(url).pathname);
      return options.bridgeFetch(url, init, h);
    },
    AbortSignal, AbortController, Response, console
  };
  h.changed = key => {
    for (const listener of h.configListeners) listener({
      affectsConfiguration: section => section === 'translateAnywhere' || section === `translateAnywhere.${key}` ||
        `translateAnywhere.${key}`.startsWith(`${section}.`)
    });
  };
  h.focus = focused => {
    vscode.window.state.focused = focused;
    for (const listener of h.focusListeners) listener({ focused });
  };
  h.dispose = () => {
    for (const item of h.context.subscriptions.reverse()) item?.dispose();
    fs.rmSync(folder, { recursive: true, force: true });
  };
  vm.runInNewContext(fs.readFileSync(extensionFile, 'utf8'), sandbox, { filename: extensionFile });
  try { await sandbox.module.exports.activate(h.context); }
  catch (error) { h.dispose(); throw error; }
  return h;
}

test('sidebar registration keeps its webview context while hidden', async () => {
  const h = await activate();
  try {
    assert.equal(h.webviewRegistration.id, 'translateAnywhere.panel');
    assert.equal(h.webviewRegistration.options.webviewOptions.retainContextWhenHidden, true);
  } finally { h.dispose(); }
});

test('speech defaults on and disabling it stops playback and blocks stale popup requests', async () => {
  const calls = [];
  const h = await activate({ speech: {
    speak(text) { calls.push(text); return { cancelled: false }; },
    stop() { calls.push('stop'); },
    dispose() { this.stop(); }
  } });
  try {
    const { bridge, panelApi } = h;
    assert.equal((await panelApi.state()).speechEnabled, true);
    assert.equal(bridge.getStatus().settings.speechEnabled, true);
    await bridge.speak('first');
    await assert.rejects(panelApi.update('speech.enabled', 'false'), /Invalid value/);
    await panelApi.update('speech.enabled', false);
    h.changed('speech.enabled');
    assert.equal((await panelApi.state()).speechEnabled, false);
    assert.equal(bridge.getStatus().settings.speechEnabled, false);
    assert.equal((await bridge.speak('blocked')).cancelled, true);
    await panelApi.update('speech.enabled', true);
    h.changed('speech.enabled');
    await bridge.speak('second');
    assert.deepEqual(calls, ['first', 'stop', 'second']);
  } finally { h.dispose(); }
});

test('extension routes the selected engine, gates each service, revokes and never silently falls back', async () => {
  const h = await activate();
  try {
    const { bridge, commands } = h;
    assert.ok(bridge);
    assert.equal(bridge.getStatus().settings.translationEngine, 'online');
    await assert.rejects(bridge.translate('Hello world.'), /permission/);
    assert.equal(h.calls, 0);
    await commands.get('translateAnywhere.authorizeOnline')();
    assert.equal(h.warnings.length, 0, 'the explicit sidebar action never opens a modal');
    const state = await h.panelApi.state();
    assert.equal(state.onlineAuthorized, true);
    assert.equal(h.aiCalls, 0, 'online sidebar does not load AI models');
    assert.match((await bridge.translate('Hello world.')).source, /Google/);
    assert.equal(h.calls, 1);
    await bridge.translate('Hello world.');
    assert.equal(h.calls, 1, 'cached requests still pass the consent gate');

    const asked = h.warnings.length;
    h.values.set('online.provider', 'mymemory');
    h.changed('online.provider');
    await flush();
    assert.equal(h.warnings.length, asked, 'choosing a service is calm and does not interrupt the user');
    await assert.rejects(bridge.translate('Hello world.'), /permission/, 'Google consent does not authorize MyMemory');
    await commands.get('translateAnywhere.authorizeOnline')();
    assert.match((await bridge.translate('Auto detected.')).source, /MyMemory/, 'MyMemory works with the default auto source');
    assert.equal(h.calls, 2);
    h.values.set('online.sourceLanguage', 'en');
    h.changed('online.sourceLanguage');
    assert.match((await bridge.translate('Hello world.', undefined, undefined, 'paragraph')).source, /MyMemory/);
    assert.equal(h.calls, 3);

    let started;
    const startedPromise = new Promise(resolve => { started = resolve; });
    h.nextResponse = async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      started();
    });
    const inFlight = bridge.translate('New paragraph.');
    const aborted = assert.rejects(inFlight, /cancelled/);
    await startedPromise;
    await commands.get('translateAnywhere.revokeOnline')();
    await aborted;
    await assert.rejects(bridge.translate('Hello world.'), /permission/, 'revocation blocks previously cached text');
    assert.equal((await h.panelApi.state()).onlineAuthorized, false);

    const prompts = h.warnings.length;
    h.values.set('translation.engine', 'offline');
    h.changed('translation.engine');
    await flush();
    assert.equal(h.warnings.length, prompts, 'leaving online mode never asks for online consent');
    const before = h.calls;
    await assert.rejects(bridge.translate('New paragraph.'), /Offline-only/);
    assert.equal(h.calls, before);
    assert.equal(h.aiCalls, 0);
    assert.equal(bridge.getStatus().settings.translationEngine, 'offline');
    h.values.set('translation.engine', 'ai');
    await assert.rejects(bridge.translate('AI sentence.'), /AI should not be called/);
    assert.equal(h.aiCalls, 1, 'AI mode still reaches the existing model resolver');
    assert.equal(h.calls, before, 'AI errors never fall back to online');
    await assert.rejects(h.panelApi.update('online.provider', 'invalid'), /Invalid value/);
    await assert.rejects(h.panelApi.update('translation.engine', 'invalid'), /Invalid value/);
    assert.deepEqual(h.errors, []);
  } finally { h.dispose(); }
});

test('online translation results carry provider-detected source language through cache hits', async () => {
  const h = await activate();
  try {
    h.nextResponse = async () => new Response(JSON.stringify([[['bonjour', 'bonjour']], null, 'fr']));
    await h.commands.get('translateAnywhere.authorizeOnline')();
    assert.equal((await h.bridge.translate('Bonjour')).sourceLanguage, 'fr');
    assert.equal((await h.bridge.translate('Bonjour')).sourceLanguage, 'fr');
    assert.equal(h.calls, 1);
  } finally { h.dispose(); }
});

test('AI Horde is a separate keyless online service with live model selection and no VS Code model access', async () => {
  let chatBody;
  const h = await activate({
    values: { 'translation.engine': 'online', 'online.provider': 'aihorde', 'online.modelId': 'Qwen/Qwen4-35B-A3B' }
  });
  try {
    h.nextResponse = async (url, init) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/v1/models') return new Response(JSON.stringify({
        data: [{ id: 'Qwen/Qwen4-35B-A3B', top_provider: { max_completion_tokens: 16384 } }]
      }));
      assert.equal(init.headers.Authorization, 'Bearer 0000000000', 'the documented public anonymous key is used, not a user secret');
      chatBody = JSON.parse(init.body);
      return new Response(JSON.stringify({
        model: 'Qwen/Qwen4-35B-A3B',
        choices: [{ message: { role: 'assistant', content: '社区 AI 翻译' } }]
      }));
    };
    await h.panelApi.refreshOnlineModels();
    const state = await h.panelApi.state();
    assert.deepEqual(state.onlineModels.map(model => model.id), ['Qwen/Qwen4-35B-A3B']);
    assert.equal(state.onlineModelId, 'Qwen/Qwen4-35B-A3B');
    assert.equal(h.aiCalls, 0, 'AI Horde does not call vscode.lm');
    await assert.rejects(h.bridge.translate('Hello world.'), /permission/);
    await h.commands.get('translateAnywhere.authorizeOnline')();
    assert.equal(h.warnings.length, 0, 'explicit inline authorization does not open a warning dialog');
    const result = await h.bridge.translate('Hello world.');
    assert.equal(result.translation, '社区 AI 翻译');
    assert.match(result.source, /AI Horde.*Qwen\/Qwen4-35B-A3B/);
    assert.equal(chatBody.model, 'Qwen/Qwen4-35B-A3B');
    assert.equal(chatBody.models, undefined);
    assert.equal(h.aiCalls, 0, 'personal AI remains untouched before and after the translation');
    await assert.rejects(h.panelApi.update('online.modelId', 'missing/model'), /Invalid value/);
  } finally { h.dispose(); }
});

test('MyMemory contact email stays in Secret Storage and is sent only with MyMemory requests', async () => {
  let requestedEmail;
  const h = await activate({
    values: { 'translation.engine': 'online', 'online.provider': 'mymemory', 'online.sourceLanguage': 'en' },
    input: 'reader@example.com'
  });
  try {
    await h.commands.get('translateAnywhere.setMyMemoryEmail')();
    assert.equal(h.secrets.get('translateAnywhere.online.mymemory.email'), 'reader@example.com');
    assert.equal((await h.panelApi.state()).hasMyMemoryEmail, true);
    h.nextResponse = async url => {
      requestedEmail = new URL(url).searchParams.get('de');
      return new Response(JSON.stringify({ responseStatus: 200, responseData: { translatedText: 'translated' } }));
    };
    await h.commands.get('translateAnywhere.authorizeOnline')();
    await h.bridge.translate('Hello world.');
    assert.equal(requestedEmail, 'reader@example.com');
    assert.equal(h.aiCalls, 0);
  } finally { h.dispose(); }
});

test('selecting online never opens a consent dialog, in either focused or unfocused windows', async () => {
  const h = await activate({ values: { 'translation.engine': 'ai' } });
  try {
    const before = h.warnings.length;
    h.vscode.window.state.focused = false;
    h.values.set('translation.engine', 'online');
    // Every window receives the settings change, but consent remains an explicit inline action.
    h.changed('translation.engine');
    await flush();
    assert.equal(h.warnings.length, before);
    h.vscode.window.state.focused = true;
    h.changed('translation.engine');
    await flush();
    assert.equal(h.warnings.length, before);
  } finally { h.dispose(); }
});

test('without any VS Code model, the user chooses Online in the sidebar without an extra prompt', async () => {
  const h = await activate({ values: { 'translation.engine': 'ai' }, models: [] });
  try {
    await assert.rejects(h.bridge.translate('Hello world.'), /No VS Code language model/);
    assert.equal(h.calls, 0, 'nothing is sent online while choosing');
    await flush();
    assert.equal(h.infos.length, 0, 'model discovery stays passive in the sidebar');
    assert.equal(h.values.get('translation.engine'), 'ai');
    await h.panelApi.update('translation.engine', 'online');
    assert.equal(h.stored.get('onlineConsent.v1.google'), undefined);
    assert.equal(h.warnings.length, 0, 'switching engines is non-modal');
    await assert.rejects(h.bridge.translate('Hello world.'), /permission/);
    await h.commands.get('translateAnywhere.authorizeOnline')();
    assert.match((await h.bridge.translate('Hello world.')).source, /Google/);
  } finally { h.dispose(); }
});

test('a missing default model keeps AI mode and sends nothing online without pestering', async () => {
  const h = await activate({ values: { 'translation.engine': 'ai' }, models: [] });
  try {
    await assert.rejects(h.bridge.translate('Hello world.'), /No VS Code language model/);
    await flush();
    assert.equal(h.infos.length, 0);
    assert.equal(h.values.get('translation.engine'), 'ai');
    assert.equal(h.calls, 0);
    assert.equal(h.warnings.length, 0);
  } finally { h.dispose(); }
});

test('a configured model missing from this extension host is reported without using another model', async () => {
  const other = { id: 'other', vendor: 'customendpoint', name: 'Other', family: 'other' };
  const h = await activate({ values: { 'translation.engine': 'ai', 'ai.modelId': 'gemma4-31b' }, models: [other] });
  try {
    await assert.rejects(h.bridge.translate('Hello world.'), /gemma4-31b.*not available to this extension in this VS Code window/);
    assert.equal(h.values.get('ai.modelId'), 'gemma4-31b');
    assert.equal(h.calls, 0);
  } finally { h.dispose(); }
});

const inUse = () => Object.assign(new Error('in use'), { code: 'EADDRINUSE' });

test('without a chosen model, AI translates with a borrowed light model, says so and never saves it', async () => {
  const model = (id, name) => ({
    id, name, vendor: 'copilot', family: id, sent: 0,
    async sendRequest() { this.sent++; return { text: (async function* () { yield `${name}: translated`; })() }; }
  });
  const opus = model('claude-opus-5.5', 'Claude Opus 5.5');
  const luna = model('gpt-6-luna', 'GPT-6 Luna');
  const h = await activate({ values: { 'translation.engine': 'ai' }, models: [opus, luna] });
  Object.assign(h.vscode, {
    CancellationTokenSource: class { constructor() { this.token = { isCancellationRequested: false }; } cancel() { this.token.isCancellationRequested = true; } dispose() {} },
    LanguageModelChatMessage: { User: content => ({ content }) },
    LanguageModelError: class extends Error {}
  });
  try {
    const result = await h.bridge.translate('Hello world.');
    assert.equal(result.translation, 'GPT-6 Luna: translated', 'a light model, never the first (expensive) one');
    assert.equal(opus.sent, 0);
    assert.match(result.source, /GPT-6 Luna.*temporary model, choose yours in the Translate Anywhere sidebar/);
    assert.equal(h.values.has('ai.modelId'), false, 'the borrowed model is not saved as the choice');
    await flush();
    assert.equal(h.infos.filter(message => /choose the AI model/.test(message)).length, 0, 'the inline source hint is enough; no extra prompt appears');
    assert.match((await h.bridge.translate('Hello world.')).source, /temporary model/, 'a cached result keeps the hint');

    h.values.set('ai.modelId', 'gpt-6-luna');
    const chosen = await h.bridge.translate('Hello world.');
    assert.doesNotMatch(chosen.source, /temporary/, 'once chosen, the same model gives a plain result');
    assert.equal(h.values.get('ai.modelId'), 'gpt-6-luna');
  } finally { h.dispose(); }
});

test('activation does not wait for integration prompts, so the sidebar can load', async () => {
  const { pathsFor } = require('../src/patcher');
  const crypto = require('node:crypto');
  const script = "\nconst searchParams = new URL(location.toString()).searchParams;\n" +
    "const disableServiceWorker = searchParams.has('disableServiceWorker');\n" +
    "\t\tif (!disableServiceWorker) {}\n" +
    "function toContentHtml(data) { const text = data.contents;\n" +
    "const newDocument = new DOMParser().parseFromString(text, 'text/html'); return text; }\n" +
    "const getActiveFrame = () => {};\nasync function update() {\n\t\t\t\t\tawait workerReady;\n\t\t\t\tconst newDocument = toContentHtml(data);\n\t\t\t\thookupOnLoadHandlers(newFrame);\n}\n";
  const hash = crypto.createHash('sha256').update(script).digest('base64');
  const files = {
    bundle: '/* Copyright (C) Microsoft Corporation */',
    html: `<meta content="default-src 'none'; connect-src 'self';">`,
    loader: '',
    webview: `<meta content="script-src 'sha256-${hash}' 'self'; frame-src 'self';"><script async type="module">${script}</script>`,
    product: '{}'
  };
  let appRoot;
  const pending = activate({
    values: { 'integration.enabled': true },
    setup: folder => {
      appRoot = folder;
      for (const [key, file] of Object.entries(pathsFor(folder))) {
        if (files[key] === undefined) continue;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, files[key]);
      }
    },
    info: () => new Promise(() => {}) // the user never answers the reload notification
  });
  const h = await Promise.race([pending, new Promise((_, reject) => setTimeout(() => reject(new Error('activate() blocked')), 3000))]);
  try {
    for (let i = 0; i < 100 && !h.infos.length; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.match(h.infos[0], /needs a fresh renderer/);
    assert.ok(fs.readFileSync(pathsFor(appRoot).bundle, 'utf8').includes('IMMERSIVE_TRANSLATE_BEGIN'));
  } finally { h.dispose(); }
});

test('the settings sidebar is contributed unconditionally, so it works before the UI integration is enabled', () => {
  const views = require('../package.json').contributes.views.translateAnywhere;
  assert.deepEqual(views.map(view => [view.id, view.when]), [['translateAnywhere.panel', undefined]]);
});

test('explicit enable never reloads an active Chat, and disable is immediately logical and reversible', async () => {
  const { pathsFor } = require('../src/patcher');
  const crypto = require('node:crypto');
  const script = "\nconst searchParams = new URL(location.toString()).searchParams;\n" +
    "const disableServiceWorker = searchParams.has('disableServiceWorker');\n" +
    "\t\tif (!disableServiceWorker) {}\n" +
    "function toContentHtml(data) { const text = data.contents;\n" +
    "const newDocument = new DOMParser().parseFromString(text, 'text/html'); return text; }\n" +
    "const getActiveFrame = () => {};\nasync function update() {\n\t\t\t\t\tawait workerReady;\n\t\t\t\tconst newDocument = toContentHtml(data);\n\t\t\t\thookupOnLoadHandlers(newFrame);\n}\n";
  const hash = crypto.createHash('sha256').update(script).digest('base64');
  const files = {
    bundle: '/* Copyright (C) Microsoft Corporation */',
    html: `<meta content="default-src 'none'; connect-src 'self';">`,
    loader: '',
    webview: `<meta content="script-src 'sha256-${hash}' 'self'; frame-src 'self';"><script async type="module">${script}</script>`,
    product: '{}'
  };
  const h = await activate({
    firstInstall: true,
    values: { 'integration.enabled': false, 'integration.autoRepair': false },
    setup: folder => {
      for (const [key, file] of Object.entries(pathsFor(folder))) {
        if (files[key] === undefined) continue;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, files[key]);
      }
    }
  });
  try {
    h.allow = true;
    await h.commands.get('translateAnywhere.enable')();
    assert.equal(h.values.get('integration.enabled'), true);
    assert.deepEqual(h.executedCommands, ['translateAnywhere.panel.focus'], 'first enable reveals the sidebar without reloading Chat/Agent');
    assert.match(h.infos[0], /needs a fresh renderer/);

    await h.commands.get('translateAnywhere.disable')();
    assert.equal(h.values.get('integration.enabled'), false);
    assert.deepEqual(h.executedCommands, ['translateAnywhere.panel.focus'], 'restore must not use a corrupting window reload');
    assert.match(h.infos.at(-1), /disabled now/);
    await h.commands.get('translateAnywhere.enable')();
    assert.deepEqual(h.executedCommands, ['translateAnywhere.panel.focus'], 'the sidebar introduction is shown only once');
  } finally { h.dispose(); }
});

test('activation makes reload the recommended first action and explains the Chat interruption risk', async () => {
  const { pathsFor } = require('../src/patcher');
  const crypto = require('node:crypto');
  const script = "\nconst searchParams = new URL(location.toString()).searchParams;\n" +
    "const disableServiceWorker = searchParams.has('disableServiceWorker');\n" +
    "\t\tif (!disableServiceWorker) {}\n" +
    "function toContentHtml(data) { const text = data.contents;\n" +
    "const newDocument = new DOMParser().parseFromString(text, 'text/html'); return text; }\n" +
    "const getActiveFrame = () => {};\nasync function update() {\n\t\t\t\t\tawait workerReady;\n\t\t\t\tconst newDocument = toContentHtml(data);\n\t\t\t\thookupOnLoadHandlers(newFrame);\n}\n";
  const hash = crypto.createHash('sha256').update(script).digest('base64');
  const files = {
    bundle: '/* Copyright (C) Microsoft Corporation */',
    html: `<meta content="default-src 'none'; connect-src 'self';">`,
    loader: '',
    webview: `<meta content="script-src 'sha256-${hash}' 'self'; frame-src 'self';"><script async type="module">${script}</script>`,
    product: '{}'
  };
  const h = await activate({
    values: { 'integration.enabled': false, 'integration.autoRepair': false },
    info: items => items[0],
    setup: folder => {
      for (const [key, file] of Object.entries(pathsFor(folder))) {
        if (files[key] === undefined) continue;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, files[key]);
      }
    }
  });
  try {
    h.allow = true;
    await h.commands.get('translateAnywhere.enable')();
    assert.deepEqual(h.executedCommands, ['workbench.action.reloadWindow']);
    assert.match(h.infos[0], /new window while Chat is busy/);
    assert.deepEqual(h.infoChoices[0].map(item => item.title), [
      'Reload now',
      'Use a new window',
      'Not now'
    ]);
    assert.ok(h.infoChoices[0].every(item => item.title.length <= 24), 'notification actions must not be ellipsized');
    assert.ok(h.infos[0].length <= 110, 'notification text must fit a compact VS Code toast');
    assert.equal(h.infoChoices[0][2].isCloseAffordance, true);
  } finally { h.dispose(); }
});

test('an update over an existing compatible patch stays active without a reload prompt', async () => {
  const h = await activate({
    values: { 'integration.enabled': true, 'integration.autoRepair': true },
    patcher: {
      applyPatch: () => ({ changed: true, hadPatch: true, mainChanged: false, browserUnsupported: false }),
      patchedAfter: () => false
    }
  });
  try {
    await flush();
    assert.equal(h.infos.length, 0, 'runtime-compatible updates do not interrupt the user');
    assert.deepEqual(h.executedCommands, []);
    assert.match((await h.panelApi.state()).integration.status, /Updated and active/);
  } finally { h.dispose(); }
});

test('dot hover threshold is exposed, clamped and reset with the other dot settings', async () => {
  const h = await activate();
  try {
    assert.equal((await h.panelApi.state()).dot.hoverThreshold, 3);
    await h.panelApi.update('dot.hoverThreshold', '12');
    assert.equal((await h.panelApi.state()).dot.hoverThreshold, 12);
    await h.panelApi.update('dot.hoverThreshold', '99');
    assert.equal((await h.panelApi.state()).dot.hoverThreshold, 12);
    await h.panelApi.update('dot.hoverThreshold', '0');
    assert.equal((await h.panelApi.state()).dot.hoverThreshold, 1);
    await h.panelApi.resetDot();
    assert.equal((await h.panelApi.state()).dot.hoverThreshold, 3);
  } finally { h.dispose(); }
});

test('upgrades summarize changes without making feedback the primary action; a visible sidebar avoids a duplicate toast', async () => {
  const upgraded = await activate({
    version: '1.1.0',
    values: { 'integration.enabled': true, 'integration.autoRepair': false },
    releaseNoticeShown: false
  });
  try {
    await flush();
    const index = upgraded.infos.findIndex(message => message.includes('1.1'));
    assert.notEqual(index, -1);
    assert.equal(upgraded.infos[index], releaseNoticeFor('1.1.0').toast.en);
    assert.deepEqual(upgraded.infoChoices[index].map(item => item.title), [
      'View in sidebar', 'Share feedback', "Don't show again"
    ]);
    assert.equal(upgraded.infoChoices[index][1].isCloseAffordance, undefined, 'feedback is secondary, not a close action');
    assert.equal(upgraded.infoChoices[index][2].isCloseAffordance, true);
    assert.equal(upgraded.stored.get('releaseNotice.1.1.0'), true);
    assert.equal((await upgraded.panelApi.state()).releaseLine, true);
    await upgraded.panelApi.dismissReleaseLine();
    assert.equal((await upgraded.panelApi.state()).releaseLine, false);
  } finally { upgraded.dispose(); }

  const fresh = await activate({ version: '1.1.0', values: { 'integration.enabled': false }, firstInstall: true });
  try {
    await flush();
    assert.equal(fresh.infos.length, 1, 'only the welcome is shown');
    assert.doesNotMatch(fresh.infos[0], /1\.1/);
    assert.equal(fresh.stored.get('releaseNotice.1.1.0'), true, 'a later activation is not mistaken for an upgrade');
    assert.equal((await fresh.panelApi.state()).releaseLine, false, 'new users do not get the sidebar line either');
    assert.equal(fresh.stored.get('releaseLine.1.1.0'), true);
  } finally { fresh.dispose(); }

  const visibleSidebar = await activate({
    version: '1.2.0',
    values: { 'integration.enabled': true, 'integration.autoRepair': false },
    releaseNoticeShown: false,
    sidebarVisible: true
  });
  try {
    await flush();
    assert.equal(visibleSidebar.infos.length, 0, 'the inline sidebar summary is enough');
    assert.equal(visibleSidebar.stored.get('releaseNotice.1.2.0'), true);
    assert.equal((await visibleSidebar.panelApi.state()).releaseLine, true);
  } finally { visibleSidebar.dispose(); }
});

test('patch releases stay quiet and leave milestone notes available for the next feature version', async () => {
  const patch = await activate({
    version: '1.1.1',
    values: { 'integration.enabled': true, 'integration.autoRepair': false },
    releaseNoticeShown: false
  });
  try {
    await flush();
    assert.equal(patch.infos.some(message => message.includes('Translate Anywhere 1.1')), false);
    assert.equal((await patch.panelApi.state()).releaseLine, false);
    assert.equal((await patch.panelApi.state()).releaseLineText, '');
    assert.equal(patch.stored.get('releaseNotice.1.1.1'), undefined);
  } finally { patch.dispose(); }
});

test('release notifications can be disabled without losing the quiet sidebar note', async () => {
  const quiet = await activate({
    version: '1.1.0',
    values: {
      'integration.enabled': true, 'integration.autoRepair': false,
      'notifications.releaseNotes': false
    },
    releaseNoticeShown: false
  });
  try {
    await flush();
    assert.equal(quiet.infos.some(message => message.includes('1.1')), false);
    assert.equal((await quiet.panelApi.state()).releaseLine, true);
    assert.equal(quiet.stored.get('releaseNotice.1.1.0'), false);
  } finally { quiet.dispose(); }

  const dismissed = await activate({
    version: '1.1.0',
    values: { 'integration.enabled': true, 'integration.autoRepair': false },
    releaseNoticeShown: false,
    info: items => items.at(-1)
  });
  try {
    await flush();
    assert.equal(dismissed.values.get('notifications.releaseNotes'), false);
    assert.equal(dismissed.stored.get('releaseNotice.1.1.0'), true);
  } finally { dismissed.dispose(); }
});

test('Chat can activate in a new window while the current window remains untouched', async () => {
  const { pathsFor } = require('../src/patcher');
  const crypto = require('node:crypto');
  const script = "\nconst searchParams = new URL(location.toString()).searchParams;\n" +
    "const disableServiceWorker = searchParams.has('disableServiceWorker');\n" +
    "\t\tif (!disableServiceWorker) {}\n" +
    "function toContentHtml(data) { const text = data.contents;\n" +
    "const newDocument = new DOMParser().parseFromString(text, 'text/html'); return text; }\n" +
    "const getActiveFrame = () => {};\nasync function update() {\n\t\t\t\t\tawait workerReady;\n\t\t\t\tconst newDocument = toContentHtml(data);\n\t\t\t\thookupOnLoadHandlers(newFrame);\n}\n";
  const hash = crypto.createHash('sha256').update(script).digest('base64');
  const files = {
    bundle: '/* Copyright (C) Microsoft Corporation */',
    html: `<meta content="default-src 'none'; connect-src 'self';">`,
    loader: '',
    webview: `<meta content="script-src 'sha256-${hash}' 'self'; frame-src 'self';"><script async type="module">${script}</script>`,
    product: '{}'
  };
  const h = await activate({
    values: { 'integration.enabled': false, 'integration.autoRepair': false },
    info: items => items.find(item => item.title === 'Use a new window'),
    setup: folder => {
      for (const [key, file] of Object.entries(pathsFor(folder))) {
        if (files[key] === undefined) continue;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, files[key]);
      }
    }
  });
  try {
    h.allow = true;
    await h.commands.get('translateAnywhere.enable')();
    assert.deepEqual(h.executedCommands, ['workbench.action.newWindow']);
    assert.ok(!h.executedCommands.includes('workbench.action.reloadWindow'));
  } finally { h.dispose(); }
});

test('the low-impact activation preserves an untitled multi-root workspace in the new window', async () => {
  const { pathsFor } = require('../src/patcher');
  const crypto = require('node:crypto');
  const script = "\nconst searchParams = new URL(location.toString()).searchParams;\n" +
    "const disableServiceWorker = searchParams.has('disableServiceWorker');\n" +
    "\t\tif (!disableServiceWorker) {}\n" +
    "function toContentHtml(data) { const text = data.contents;\n" +
    "const newDocument = new DOMParser().parseFromString(text, 'text/html'); return text; }\n" +
    "const getActiveFrame = () => {};\nasync function update() {\n\t\t\t\t\tawait workerReady;\n\t\t\t\tconst newDocument = toContentHtml(data);\n\t\t\t\thookupOnLoadHandlers(newFrame);\n}\n";
  const hash = crypto.createHash('sha256').update(script).digest('base64');
  const files = {
    bundle: '/* Copyright (C) Microsoft Corporation */',
    html: `<meta content="default-src 'none'; connect-src 'self';">`,
    loader: '',
    webview: `<meta content="script-src 'sha256-${hash}' 'self'; frame-src 'self';"><script async type="module">${script}</script>`,
    product: '{}'
  };
  const h = await activate({
    values: { 'integration.enabled': false, 'integration.autoRepair': false },
    workspaceFolders: [{ uri: 'file:///one' }, { uri: 'file:///two' }],
    info: items => items.find(item => item.title === 'Use a new window'),
    setup: folder => {
      for (const [key, file] of Object.entries(pathsFor(folder))) {
        if (files[key] === undefined) continue;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, files[key]);
      }
    }
  });
  try {
    h.allow = true;
    await h.commands.get('translateAnywhere.enable')();
    assert.deepEqual(h.executedCommands, ['workbench.action.duplicateWorkspaceInNewWindow']);
  } finally { h.dispose(); }
});

test('error feedback sanitizes details and maps stable codes to sidebar areas', () => {
  assert.equal(feedback.sanitizeErrorDetail(42), '');
  assert.equal(feedback.sanitizeErrorDetail('first line\nC:\\private\\secret.txt'), 'first line');
  const detail = feedback.sanitizeErrorDetail('fetch https://name:secret@example.test/a?token=query failed for a@example.test at C:\\Users\\Fang\\file.txt token=abcdefghijklmnopqrstuvwxyz123456');
  assert.match(detail, /https:\/\/example\.test/);
  assert.doesNotMatch(detail, /secret|token=query|a@example\.test|C:\\Users|abcdefghijklmnopqrstuvwxyz/);
  assert.ok(feedback.sanitizeErrorDetail('x'.repeat(500)).length <= 200);
  const mapped = {
    'lookup-failed': 'selection', 'ai-failed': 'selection', 'online-failed': 'selection', 'vocab-failed': 'selection',
    'integration-failed': 'sidebar', 'command-failed': 'sidebar', 'dictionary-download-failed': 'selection',
    'browser-unsupported': 'browser'
  };
  for (const [code, area] of Object.entries(mapped)) {
    const prefill = feedback.buildErrorPrefill({ code, detail: 'broken', lang: 'de' });
    assert.deepEqual({ kind: prefill.kind, area: prefill.area }, { kind: 'bug', area });
    assert.match(prefill.text, /^Fehler:/);
  }
  assert.equal(feedback.buildErrorPrefill({ code: 'lookup-failed', detail: '', area: 'paragraph', lang: 'zh' }).area, 'paragraph');
  assert.throws(() => feedback.buildErrorPrefill({ code: 'unknown' }), /Invalid error code/);
});

test('report issue accepts a validated prefill and records only its error code in diagnostics', async () => {
  const h = await activate({ values: { 'integration.enabled': false } });
  try {
    await h.commands.get('translateAnywhere.reportIssue')({
      code: 'lookup-failed', area: 'browser', detail: 'open C:\\Users\\Fang\\secret.txt failed', lang: 'ignored'
    });
    assert.equal(h.panelPrefill.kind, 'bug');
    assert.equal(h.panelPrefill.area, 'browser');
    assert.match(h.panelPrefill.text, /Error: lookup-failed/);
    assert.doesNotMatch(h.panelPrefill.text, /C:\\Users|secret\.txt/);
    const diagnostics = JSON.parse(await h.panelApi.feedbackInfo().then(info => info.diagnostics));
    assert.equal(diagnostics.lastErrorCode, 'lookup-failed');
    assert.equal(diagnostics.lastErrorDetail, undefined);
    h.panelPrefill = undefined;
    await h.commands.get('translateAnywhere.reportIssue')({ code: 'not-real', detail: 'ignored' });
    assert.equal(h.panelPrefill, undefined);
    assert.equal(h.panelFocus, 'feedbackText');
  } finally { h.dispose(); }
});

test('unexpected errors are kept in memory for a one-click sidebar report; cancellations are ignored', async () => {
  const h = await activate({ values: { 'integration.enabled': false } });
  try {
    for (let i = 0; i < 50 && !h.bridge; i++) await new Promise(resolve => setTimeout(resolve, 20));
    await flush();
    h.panelApi.dismissProblems();
    assert.equal((await h.panelApi.state()).problems, null);
    h.bridge.onError(new Error('Got a cancellation error'));
    h.bridge.onError(new Error('Rate limit exceeded'));
    h.bridge.onError(new TypeError('fetch failed'));
    assert.equal((await h.panelApi.state()).problems, null, 'cancellations, AI quota and network failures are not extension problems');
    h.bridge.onError(new TypeError('read C:\\Users\\Fang\\cache.json failed'));
    h.bridge.onError(new TypeError('read C:\\Users\\Fang\\cache.json failed'));
    const { problems } = await h.panelApi.state();
    assert.equal(problems.count, 1, 'repeats do not increase the distinct badge count');
    assert.equal(problems.total, 1);
    assert.equal(problems.latest.count, 2);
    assert.equal(problems.latest.code, 'extension-error');
    assert.doesNotMatch(problems.latest.detail, /Fang|cache\.json/);
    h.bridge.onError(new TypeError('second distinct extension failure'));
    const second = (await h.panelApi.state()).problems;
    assert.equal(second.count, 2);
    assert.equal(second.total, 2);
    h.panelApi.markProblemsSeen(second.unseenThrough);
    assert.equal((await h.panelApi.state()).problems.count, 0, 'locating the row marks the current batch seen');
    assert.equal((await h.panelApi.state()).problems.total, 2, 'seen problems remain available in Feedback');
    h.bridge.onError(new TypeError('third distinct extension failure'));
    assert.equal((await h.panelApi.state()).problems.count, 1, 'only a new distinct entry creates a new badge');
    await h.panelApi.reportProblem();
    assert.equal(h.panelPrefill.area, 'other');
    assert.match(h.panelPrefill.text, /Error: extension-error - TypeError: third distinct extension failure/);
    h.panelApi.dismissProblems();
    assert.equal((await h.panelApi.state()).problems, null);
  } finally { h.dispose(); }
});

test('webview service-worker failure uses one short non-actionable reminder', async () => {
  const h = await activate();
  try {
    for (let i = 0; i < 50 && !h.bridge; i++) await new Promise(resolve => setTimeout(resolve, 20));
    h.bridge.onWebviewProblem({ name: 'InvalidStateError' });
    await flush();
    assert.equal(h.warnings.length, 1);
    assert.equal(h.warnings[0], 'Webview unavailable. Fully quit all VS Code windows, then reopen.');
    assert.ok(h.warnings[0].length <= 80);
    assert.deepEqual(h.executedCommands, []);
    h.bridge.onWebviewProblem({ name: 'InvalidStateError' });
    await flush();
    assert.equal(h.warnings.length, 1, 'the same process state is not explained repeatedly');
  } finally { h.dispose(); }
});

test('problem badges respect the global setting while recording remains passive', async () => {
  const h = await activate({ values: { 'integration.enabled': false, 'feedback.problemBadge': false } });
  try {
    for (let i = 0; i < 50 && !h.bridge; i++) await new Promise(resolve => setTimeout(resolve, 20));
    h.bridge.onError(new TypeError('recorded while the badge is off'));
    let state = await h.panelApi.state();
    assert.equal(state.problemBadgeEnabled, false);
    assert.equal(state.problems.count, 0);
    assert.equal(state.problems.total, 1);
    await h.panelApi.setProblemBadge(true);
    state = await h.panelApi.state();
    assert.equal(state.problemBadgeEnabled, true);
    assert.equal(state.problems.count, 1, 'turning the badge on exposes the recorded unseen problem');
  } finally { h.dispose(); }
});

test('dictionary download failure offers Report Issue with a sanitized prefill', async () => {
  const h = await activate({
    values: { 'integration.enabled': false },
    dictionaryStore: { downloadDictionary: async () => { throw new Error('All mirrors failed: C:\\Users\\Fang\\dict.gz'); } },
    warningChoice: items => items.find(item => /Report Issue/.test(item))
  });
  try {
    await flush();
    h.panelApi.dismissProblems();
    await h.commands.get('translateAnywhere.downloadDictionary')();
    await flush();
    assert.ok(h.warnings.some(message => /could not download the offline dictionary/.test(message)));
    assert.equal(h.panelPrefill.area, 'selection');
    assert.match(h.panelPrefill.text, /Error: dictionary-download-failed/);
    assert.doesNotMatch(h.panelPrefill.text, /Fang|dict\.gz/);
    assert.equal((await h.panelApi.state()).problems.latest.code, 'dictionary-download-failed');
  } finally { h.dispose(); }
});

test('dictionary downloads report loading until each language is ready', async () => {
  const ready = new Set();
  const downloads = new Map();
  const h = await activate({
    dictionaryStore: {
      locateDictionary: ({ name = 'dictionary' }) => ready.has(name) ? { file: name, kind: 'downloaded' } : null,
      downloadDictionary: ({ name = 'dictionary' }) => new Promise(resolve => downloads.set(name, resolve))
    }
  });
  try {
    await flush();
    const english = await h.bridge.dictionary.lookup('user', 'en');
    const german = await h.bridge.dictionary.lookup('Häuser', 'de');
    assert.equal(english.unavailable, true);
    assert.equal(english.loading, true);
    assert.equal(german.unavailable, true);
    assert.equal(german.loading, true);
    for (const [name, resolve] of downloads) {
      ready.add(name);
      resolve({ file: name, url: 'https://example.test/dictionary' });
    }
    await flush();
    assert.equal((await h.bridge.dictionary.lookup('user', 'en')).found, true);
    assert.equal((await h.bridge.dictionary.lookup('Häuser', 'de')).found, true);
  } finally {
    for (const [name, resolve] of downloads) {
      ready.add(name);
      resolve({ file: name, url: 'https://example.test/dictionary' });
    }
    await flush();
    h.dispose();
  }
});

test('a lookup that starts an English dictionary download returns loading immediately', async () => {
  let downloaded = false;
  let finishDownload;
  const h = await activate({
    values: { 'dictionary.autoDownload': false },
    dictionaryStore: {
      locateDictionary: () => downloaded ? { file: 'dictionary', kind: 'downloaded' } : null,
      downloadDictionary: () => new Promise(resolve => { finishDownload = resolve; })
    }
  });
  try {
    await flush();
    assert.equal((await h.panelApi.state()).dictionary.status, 'missing');
    h.values.set('dictionary.autoDownload', true);
    let answered = false;
    const lookup = h.bridge.dictionary.lookup('user', 'en').then(result => { answered = true; return result; });
    await flush();
    assert.equal(answered, true, 'the first lookup must not wait for the download');
    const result = await lookup;
    assert.equal(result.unavailable, true);
    assert.equal(result.loading, true);
    downloaded = true;
    finishDownload({ file: 'dictionary', url: 'https://example.test/dictionary' });
    await flush();
    assert.equal((await h.bridge.dictionary.lookup('user', 'en')).found, true);
  } finally {
    downloaded = true;
    finishDownload?.({ file: 'dictionary', url: 'https://example.test/dictionary' });
    await flush();
    h.dispose();
  }
});

test('a failed dictionary worker is released and the next lookup can load a replacement', async () => {
  const workers = [];
  const h = await activate({
    dictionaryLoad: ({ language }) => {
      const worker = {
        language, disposed: false,
        lookup: text => ({ found: true, translation: `${language}:${text}` }),
        dispose() { this.disposed = true; }
      };
      workers.push(worker);
      return worker;
    }
  });
  try {
    await flush();
    await h.bridge.dictionary.lookup('Häuser', 'de');
    for (const language of ['en', 'de']) {
      const worker = workers.find(item => item.language === language && !item.disposed);
      assert.equal(typeof worker.onFailure, 'function');
      worker.onFailure(new Error(`${language} worker crashed`));
      assert.equal(worker.disposed, true);
      const state = await h.panelApi.state();
      assert.equal((language === 'en' ? state.dictionary : state.germanDictionary).status, 'error');
      const word = language === 'en' ? 'user' : 'Häuser';
      assert.equal((await h.bridge.dictionary.lookup(word, language)).translation, `${language}:${word}`);
      assert.equal(workers.filter(item => item.language === language).length, 2);
    }
  } finally { h.dispose(); }
});

test('feedback handoff is claimed only by a focused window and stale requests are discarded', async () => {
  const h = await activate({ focused: false, values: { 'integration.enabled': false } });
  try {
    const folder = h.context.globalStorageUri.fsPath;
    const written = feedback.writeFeedbackRequest(folder, {
      code: 'ai-failed', area: 'selection', detail: 'private C:\\Users\\Fang\\secret.txt'
    });
    assert.equal(feedback.claimFeedbackRequest(folder, { focused: false, now: written.at }), undefined);
    assert.equal(fs.existsSync(path.join(folder, feedback.FEEDBACK_REQUEST_FILE)), true);
    const claimed = feedback.claimFeedbackRequest(folder, { focused: true, now: written.at + 100 });
    assert.equal(claimed.code, 'ai-failed');
    assert.doesNotMatch(claimed.detail, /C:\\Users/);
    assert.equal(fs.existsSync(path.join(folder, feedback.FEEDBACK_REQUEST_FILE)), false);
    const staleAt = Date.now() - 16000;
    fs.writeFileSync(path.join(folder, feedback.FEEDBACK_REQUEST_FILE), JSON.stringify({
      id: 'stale', code: 'lookup-failed', area: 'selection', detail: 'old', at: staleAt
    }));
    assert.equal(feedback.claimFeedbackRequest(folder, { focused: true, now: staleAt + 16000 }), undefined);
    assert.equal(fs.existsSync(path.join(folder, feedback.FEEDBACK_REQUEST_FILE)), false);
  } finally { h.dispose(); }
});

test('feedback opens the sidebar card; open and copy send nothing, and diagnostics stay sanitized', async () => {
  const h = await activate({
    values: {
      'translation.engine': 'ai',
      'ai.provider': 'custom',
      'ai.modelId': 'private-model-id',
      'ai.baseUrl': 'https://private.example.invalid/v1',
      'integration.enabled': false
    }
  });
  try {
    h.vscode.env.remoteName = 'private-remote-host';
    await h.commands.get('translateAnywhere.reportIssue')();
    assert.ok(h.executedCommands.includes('translateAnywhere.panel.focus'));
    assert.equal(h.panelFocus, 'feedbackText');

    const info = await h.panelApi.feedbackInfo();
    assert.equal(info.account, '*', 'signed-in and not-yet-signed-in users both get the post option');
    assert.match(info.diagnostics, /"overall"/);
    assert.match(info.diagnostics, /"remote": "remote"/);
    const leaks = /private-model-id|private\.example|private-remote-host|bridge-token|appRoot/;
    assert.doesNotMatch(info.diagnostics, leaks);

    assert.deepEqual({ ...await h.panelApi.sendFeedback('open', 'bug', 'Release Notes lost its styles.') }, { ok: true, copied: false });
    const url = new URL(h.externalUrls[0]);
    assert.equal(url.origin + url.pathname, 'https://github.com/MusingZone/vscode-translate-anywhere/issues/new');
    assert.match(url.searchParams.get('title'), /^\[Bug\] Release Notes lost its styles/);
    assert.doesNotMatch(url.searchParams.get('body'), leaks);

    await h.panelApi.sendFeedback('copy', 'idea', 'Make feedback easier.');
    assert.match(h.clipboard, /^\[Idea\] Make feedback easier/);
    assert.equal(h.feedbackRequests.length, 0);
    assert.equal(h.authRequests.filter(request => request.action !== 'getAccounts').length, 0, 'no sign-in is requested');
    await assert.rejects(h.panelApi.sendFeedback('open', 'bug', 'x'.repeat(4001)), /Invalid/);
    await h.panelApi.sendFeedback('open', 'bug', '', 'browser');
    const clicksOnly = new URL(h.externalUrls[1]);
    assert.match(clicksOnly.searchParams.get('body'), /Area: Integrated browser \/ local HTML/);
    assert.match(clicksOnly.searchParams.get('body'), /Something is not working/);
    await assert.rejects(h.panelApi.sendFeedback('open', 'bug', '', 'private-path'), /Invalid feedback area/);
  } finally { h.dispose(); }
});

test('feedback too long for a prefilled link opens a short issue and leaves the full text on the clipboard', async () => {
  const h = await activate();
  try {
    const text = '中文反馈'.repeat(1000);
    assert.deepEqual({ ...await h.panelApi.sendFeedback('open', 'bug', text) }, { ok: true, copied: true });
    assert.ok(h.externalUrls[0].length < 7000);
    assert.match(new URL(h.externalUrls[0]).searchParams.get('body'), /clipboard/);
    assert.ok(h.clipboard.includes(text));
    assert.deepEqual({ ...await h.panelApi.sendFeedback('open', 'bug', 'Short.') }, { ok: true, copied: false });
  } finally { h.dispose(); }
});

test('posting with the VS Code GitHub account reuses the existing scope set and never stores the token', async () => {
  const h = await activate({
    githubAccounts: [{ id: '1', label: 'signed-in-user' }],
    githubSession: { accessToken: 'approved-token', account: { label: 'signed-in-user' } }
  });
  try {
    assert.equal((await h.panelApi.feedbackInfo()).account, 'signed-in-user');
    const result = await h.panelApi.sendFeedback('post', 'praise', 'The new feedback flow is easy.');
    assert.deepEqual({ ...result }, { ok: true, number: 42, url: 'https://github.com/MusingZone/vscode-translate-anywhere/issues/42' });
    const request = h.authRequests.find(item => item.scopes);
    assert.deepEqual([...request.scopes], ['read:user', 'repo', 'user:email', 'workflow']);
    assert.ok(request.request.createIfNone.detail, 'the consent prompt explains the one-time use');
    assert.equal(request.request.account.label, 'signed-in-user');
    assert.equal(h.feedbackRequests[0].init.headers.Authorization, 'Bearer approved-token');
    assert.ok(![...h.stored.values(), ...h.secrets.values()].some(value => JSON.stringify(value)?.includes('approved-token')));

    h.githubSession = () => { throw new Error('User did not consent'); };
    assert.deepEqual({ ...await h.panelApi.sendFeedback('post', 'bug', 'Declined.') }, { ok: false, cancelled: true });
    assert.equal(h.feedbackRequests.length, 1);
  } finally { h.dispose(); }
});

test('background patching waits for focus before showing the activation prompt', async () => {
  const { pathsFor } = require('../src/patcher');
  const crypto = require('node:crypto');
  const script = "\nconst searchParams = new URL(location.toString()).searchParams;\n" +
    "const disableServiceWorker = searchParams.has('disableServiceWorker');\n" +
    "\t\tif (!disableServiceWorker) {}\n" +
    "function toContentHtml(data) { const text = data.contents;\n" +
    "const newDocument = new DOMParser().parseFromString(text, 'text/html'); return text; }\n" +
    "const getActiveFrame = () => {};\nasync function update() {\n\t\t\t\t\tawait workerReady;\n\t\t\t\tconst newDocument = toContentHtml(data);\n\t\t\t\thookupOnLoadHandlers(newFrame);\n}\n";
  const hash = crypto.createHash('sha256').update(script).digest('base64');
  const files = {
    bundle: '/* Copyright (C) Microsoft Corporation */',
    html: `<meta content="default-src 'none'; connect-src 'self';">`,
    loader: '',
    webview: `<meta content="script-src 'sha256-${hash}' 'self'; frame-src 'self';"><script async type="module">${script}</script>`,
    product: '{}'
  };
  const h = await activate({
    values: { 'integration.enabled': true, 'integration.autoRepair': true },
    focused: false,
    setup: folder => {
      for (const [key, file] of Object.entries(pathsFor(folder))) {
        if (files[key] === undefined) continue;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, files[key]);
      }
    }
  });
  try {
    await flush();
    assert.equal(h.infos.length, 0, 'a background window must not steal focus or prompt over the active Chat');
    assert.deepEqual(h.executedCommands, []);
    assert.match((await h.panelApi.state()).integration.status, /Webviews ready after reopening/);
    h.focus(true);
    await flush();
    assert.equal(h.infos.length, 1, 'the deferred prompt is shown once the window becomes foreground');
    assert.match(h.infos[0], /needs a fresh renderer/);
    h.focus(false);
    h.focus(true);
    await flush();
    assert.equal(h.infos.length, 1, 'foreground churn must not duplicate the prompt');
  } finally { h.dispose(); }
});

const statusReply = (ownerVersion, extra = {}) => new Response(JSON.stringify({
  service: 'immersive-translate-vscode', version: ownerVersion, ...extra
}));

test('a newer window takes over the bridge from an owner that supports handover', async () => {
  let attempts = 0;
  const h = await activate({
    createBridge: async (options, h) => {
      if (attempts++ === 0) throw inUse();
      h.bridge = options;
      return { close() {}, closeIdleConnections() {} };
    },
    bridgeFetch: async url => new URL(url).pathname === '/status' ? statusReply('0.6.9')
      : new Response(JSON.stringify({ handover: true }))
  });
  try {
    // Startup runs after activate() returns; the handover retries listening on a 100 ms cadence.
    for (let i = 0; i < 50 && !h.bridge; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(h.bridgeFetches, ['/status', '/status', '/status', '/handover']);
    assert.ok(h.bridge, 'this window now owns the bridge');
    assert.equal((await h.panelApi.state()).staleBridge, '');
    assert.equal(h.warnings.length, 0);
  } finally { h.dispose(); }
});

test('an owner too old for handover gets one genuine package-version warning', async () => {
  const h = await activate({
    createBridge: async () => { throw inUse(); },
    bridgeFetch: async url => new URL(url).pathname === '/status' ? statusReply('0.6.5')
      : new Response(JSON.stringify({ error: 'Unknown route' }), { status: 404 })
  });
  try {
    await flush();
    assert.deepEqual(h.bridgeFetches, ['/status', '/status', '/status', '/handover']);
    assert.equal(h.bridge, undefined);
    assert.equal((await h.panelApi.state()).staleBridge, '0.6.5');
    assert.equal(h.warnings.length, 1);
    assert.match(h.warnings[0], /older version 0\.6\.5/);
    assert.equal((await h.panelApi.state()).problems, null, 'bridge negotiation is never an extension problem');
  } finally { h.dispose(); }
});

test('a same-version build mismatch requests timestamped handover and takes ownership only when accepted', async () => {
  let attempts = 0;
  let request;
  const h = await activate({
    createBridge: async (options, h) => {
      if (attempts++ === 0) throw inUse();
      h.bridge = options;
      return { close() {}, closeIdleConnections() {} };
    },
    bridgeFetch: async (url, init) => {
      if (new URL(url).pathname === '/status') return statusReply(require('../package.json').version, {
        uiHash: '1111111111111111', runtimeStartedAt: 1
      });
      request = JSON.parse(init.body);
      return new Response(JSON.stringify({ handover: true }));
    }
  });
  try {
    for (let i = 0; i < 50 && !h.bridge; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(h.bridgeFetches, ['/status', '/status', '/status', '/handover']);
    assert.ok(h.bridge);
    assert.equal(request.version, require('../package.json').version);
    assert.match(request.uiHash, /^[0-9a-f]{16}$/);
    assert.ok(Number.isSafeInteger(request.runtimeStartedAt) && request.runtimeStartedAt > 1);
    assert.equal(h.warnings.length, 0);
  } finally { h.dispose(); }
});

test('a newer window discovers and hands over from a responsive secondary owner port', async () => {
  let attempts = 0;
  const ports = [];
  const requests = [];
  const token = 'shared-window-token';
  const h = await activate({
    setup: folder => {
      const state = path.join(folder, 'state');
      fs.mkdirSync(state, { recursive: true });
      fs.writeFileSync(path.join(state, 'bridge-token'), token);
      fs.writeFileSync(path.join(state, 'bridge-owner.json'), JSON.stringify({
        port: 1, epoch: 5, instance: 'secondary-owner', at: 1
      }));
    },
    createBridge: async (options, h) => {
      ports.push(options.port);
      if (attempts++ === 0) throw inUse();
      h.bridge = options;
      return { close() {}, closeIdleConnections() {} };
    },
    bridgeFetch: async (url, init) => {
      const parsed = new URL(url);
      const port = Number(parsed.port);
      const nonce = parsed.searchParams.get('nonce');
      const supplied = init?.headers?.['X-Immersive-Token'];
      requests.push({ port, method: init?.method, pathname: parsed.pathname, nonce, supplied });
      if (port === 0) throw new TypeError('frozen primary owner');
      if (parsed.pathname === '/status' && nonce) {
        const valid = port === 1;
        return statusReply('0.6.9', {
          port, epoch: valid ? 5 : 99, instance: `owner-${port}`,
          proof: valid ? realBridge.proofFor(token, nonce, port, 5) : '0'.repeat(64)
        });
      }
      if (parsed.pathname === '/status') {
        return statusReply('0.6.9', { port: 1, epoch: 5, instance: 'owner-1' });
      }
      return new Response(JSON.stringify({ handover: true }));
    }
  });
  try {
    for (let i = 0; i < 50 && !h.bridge; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(ports, [0, 1], 'handover targets the owner port instead of the frozen primary');
    assert.equal(h.bridge.port, 1);
    assert.equal(requests.filter(request => request.nonce && request.supplied).length, 0,
      'unauthenticated alternate-port challenges never include the token');
    assert.equal(requests.filter(request => request.port === 2 && request.supplied).length, 0,
      'a wrong-proof listener never receives the token');
    assert.equal(requests.filter(request => request.port === 1 && request.supplied === token && request.pathname === '/status').length, 1);
    assert.equal(requests.filter(request => request.pathname === '/handover' && request.port === 1).length, 1);
  } finally { h.dispose(); }
});

test('a legacy same-version owner may refuse build handover without a warning or problem', async () => {
  const h = await activate({
    createBridge: async () => { throw inUse(); },
    bridgeFetch: async url => new URL(url).pathname === '/status'
      ? statusReply(require('../package.json').version, { uiHash: '1111111111111111' })
      : new Response(JSON.stringify({ handover: false }))
  });
  try {
    await flush();
    assert.deepEqual(h.bridgeFetches, ['/status', '/status', '/status', '/handover']);
    assert.equal(h.bridge, undefined);
    assert.equal((await h.panelApi.state()).staleBridge, '');
    assert.equal((await h.panelApi.state()).problems, null);
    assert.equal(h.warnings.length, 0);
  } finally { h.dispose(); }
});

test('a same-version legacy owner yields once to the non-focus-based bridge', async () => {
  let attempts = 0;
  const h = await activate({
    values: { 'integration.enabled': true, 'integration.autoRepair': false },
    createBridge: async (options, h) => {
      if (attempts++ === 0) throw inUse();
      h.bridge = options;
      return { close() {} };
    },
    bridgeFetch: async url => new URL(url).pathname === '/status'
      ? statusReply(require('../package.json').version, { focusHandover: true })
      : new Response(JSON.stringify({ handover: true }))
  });
  try {
    for (let i = 0; i < 50 && !h.bridge; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(h.bridgeFetches, ['/status', '/status', '/status', '/handover']);
    assert.ok(h.bridge);
    assert.equal(h.warnings.length, 0);
  } finally { h.dispose(); }
});

test('the owner always releases the port to a newer package version', async () => {
  const h = await activate();
  try {
    await flush();
    assert.ok(h.dictionaryLoads >= 1);
    assert.equal(h.bridge.onHandover('0.0.1'), false);
    assert.equal(h.bridge.onHandover(require('../package.json').version), false);
    assert.equal(h.bridge.onHandover('99.0.0'), true);
    await flush();
    assert.equal(h.closed, 1);
    assert.equal(h.dictionaryDisposals, 1, 'a former owner releases its dictionary worker before the new owner loads');
  } finally { h.dispose(); }
});

test('accepted handover stops speech and blocks new playback on the retiring owner', async () => {
  const calls = [];
  const h = await activate({ speech: {
    speak(text) { calls.push(text); return { cancelled: false }; },
    stop() { calls.push('stop'); },
    dispose() { this.stop(); }
  } });
  try {
    await flush();
    await h.bridge.speak('before');
    assert.equal(h.bridge.onHandover('99.0.0'), true);
    assert.deepEqual(calls, ['before', 'stop']);
    assert.equal((await h.bridge.speak('after')).cancelled, true);
    assert.deepEqual(calls, ['before', 'stop']);
    await flush();
    assert.equal(h.closed, 1);
  } finally { h.dispose(); }
});

test('a verified newer owner stops speech and blocks the window that steps down', async () => {
  const calls = [];
  let candidate;
  let token;
  const h = await activate({
    speech: {
      speak(text) { calls.push(text); return { cancelled: false }; },
      stop() { calls.push('stop'); },
      dispose() { this.stop(); }
    },
    bridgeFetch: async url => {
      const parsed = new URL(url);
      const nonce = parsed.searchParams.get('nonce');
      return new Response(JSON.stringify({
        service: 'immersive-translate-vscode', ...candidate,
        proof: realBridge.proofFor(token, nonce, candidate.port, candidate.epoch)
      }));
    }
  });
  try {
    await flush();
    const stateFolder = h.context.globalStorageUri.fsPath;
    const ownerFile = path.join(stateFolder, 'bridge-owner.json');
    const owner = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
    token = fs.readFileSync(path.join(stateFolder, 'bridge-token'), 'utf8');
    candidate = {
      port: 1, epoch: Number(owner.epoch) + 1,
      instance: 'newer-owner', at: Date.now()
    };
    fs.writeFileSync(ownerFile, JSON.stringify(candidate));
    await h.bridge.speak('before');
    const heartbeat = h.intervals.find(interval => interval.delay === 10000);
    assert.ok(heartbeat);
    await heartbeat.callback();
    await flush();
    assert.deepEqual(calls, ['before', 'stop']);
    assert.equal((await h.bridge.speak('after')).cancelled, true);
    assert.equal(h.bridge.shouldMove().port, 1);
    assert.deepEqual(calls, ['before', 'stop']);
    assert.equal(h.closed, 1);
  } finally { h.dispose(); }
});

test('the owner compares timestamp only for a different same-version build', async () => {
  const h = await activate();
  try {
    assert.equal(h.bridge.onHandover('0.0.1'), false);
    assert.equal(h.bridge.onHandover('0.0.1', true), false);
    const version = require('../package.json').version;
    const current = h.bridge.getStatus();
    assert.equal(h.bridge.onHandover(version), false);
    assert.equal(h.bridge.onHandover({ version, uiHash: current.uiHash, runtimeStartedAt: current.runtimeStartedAt + 1 }), false, 'same hash never yields');
    assert.equal(h.bridge.onHandover({ version, uiHash: '1111111111111111', runtimeStartedAt: current.runtimeStartedAt }), false, 'equal start time never yields');
    assert.equal(h.bridge.onHandover({ version, uiHash: '1111111111111111', runtimeStartedAt: current.runtimeStartedAt - 1 }), false, 'older build never yields');
    await flush();
    assert.equal(h.closed, 0);
    assert.equal(h.bridge.onHandover({ version, uiHash: '1111111111111111', runtimeStartedAt: current.runtimeStartedAt + 1 }), true, 'newer differing build yields');
    await flush();
    assert.equal(h.closed, 1);
    assert.equal(h.bridge.onHandover('99.0.1'), false, 'a window that no longer owns the port cannot hand it over');
  } finally { h.dispose(); }
});

test('one stable bridge translates from background windows without focus handover', async () => {
  const net = require('node:net');
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const token = 'isolated-test-token';
  const createBridge = async (options, h) => {
    const bridge = await realBridge.createBridge({ ...options, token, port });
    h.bridge = options;
    return bridge;
  };
  const bridgeFetch = (url, init) => fetch(`http://127.0.0.1:${port}${new URL(url).pathname}`, {
    ...init, headers: { ...init.headers, 'X-Immersive-Token': token }
  });
  const calls = [];
  const fakeModel = (vendor, id) => ({
    id, vendor, name: id, family: id,
    async sendRequest() {
      calls.push(`${vendor}/${id}`);
      return { text: (async function* () { yield 'translated'; })() };
    }
  });
  const models = [
    fakeModel('copilot', 'sample-copilot-model'),
    fakeModel('customendpoint', 'provider-a-model'),
    fakeModel('customendpoint', 'provider-b-model')
  ];
  const values = { 'integration.enabled': true, 'translation.engine': 'ai', 'ai.modelId': models[0].id };
  const setup = folder => {
    fs.mkdirSync(path.join(folder, 'state'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'state', 'bridge-token'), token);
  };
  const owner = await activate({
    values, models, focused: false, createBridge, bridgeFetch, setup
  });
  const peer = await activate({
    values, models: [], createBridge, bridgeFetch, setup
  });
  const post = (text = 'Hello world.') => fetch(`http://127.0.0.1:${port}/ai`, {
    method: 'POST', headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text })
  });
  Object.assign(owner.vscode, {
    CancellationTokenSource: class { constructor() { this.token = { isCancellationRequested: false }; } cancel() { this.token.isCancellationRequested = true; } dispose() {} },
    LanguageModelChatMessage: { User: content => ({ content }) },
    LanguageModelError: class extends Error {}
  });
  try {
    await flush();
    assert.ok(owner.bridge);
    assert.equal(peer.bridge, undefined, 'the same-generation peer reuses the stable owner');
    for (const model of models) {
      owner.values.set('ai.modelId', model.id);
      const response = await post();
      assert.equal(response.status, 200);
      assert.match(await response.text(), /translated/);
    }
    assert.deepEqual(calls, models.map(model => `${model.vendor}/${model.id}`));

    let release;
    const pending = new Promise(resolve => { release = resolve; });
    models[0].sendRequest = async () => ({ text: (async function* () { yield 'first'; await pending; yield 'last'; })() });
    owner.values.set('ai.modelId', models[0].id);
    const streaming = await post('A separate in-flight request.');
    const reader = streaming.body.getReader();
    const first = await reader.read();
    assert.match(new TextDecoder().decode(first.value), /first/);
    peer.focus(true);
    owner.focus(false);
    release();
    let rest = '';
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      rest += new TextDecoder().decode(chunk.value);
    }
    assert.match(rest, /last/, 'an in-flight stream survives focus moving to another window');
    models[0].sendRequest = async () => ({ text: (async function* () { yield 'background'; })() });
    const background = await post('A queued background paragraph.');
    assert.equal(background.status, 200);
    assert.match(await background.text(), /background/, 'queued work completes while the owner window is unfocused');
  } finally { peer.dispose(); owner.dispose(); }
});

test('untranslated echoes are retried with a stricter prompt, JSON envelopes unwrapped and failures never cached', async () => {
  const net = require('node:net');
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const token = 'echo-test-token';
  const createBridge = options => realBridge.createBridge({ ...options, token, port });
  const prompts = [];
  let replies = [];
  const model = {
    id: 'flash', vendor: 'customendpoint', name: 'flash', family: 'flash',
    async sendRequest(messages) {
      prompts.push(messages[0].content);
      const reply = replies.shift();
      return { text: (async function* () { yield reply; })() };
    }
  };
  const h = await activate({
    values: { 'integration.enabled': true, 'translation.engine': 'ai', 'ai.modelId': model.id }, models: [model],
    createBridge, setup: folder => {
      fs.mkdirSync(path.join(folder, 'state'), { recursive: true });
      fs.writeFileSync(path.join(folder, 'state', 'bridge-token'), token);
    }
  });
  Object.assign(h.vscode, {
    CancellationTokenSource: class { constructor() { this.token = { isCancellationRequested: false }; } cancel() { this.token.isCancellationRequested = true; } dispose() {} },
    LanguageModelChatMessage: { User: content => ({ content }) },
    LanguageModelError: class extends Error {}
  });
  const post = async (text, mode) => {
    const response = await fetch(`http://127.0.0.1:${port}/ai`, {
      method: 'POST', headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, mode })
    });
    return (await response.text()).trim().split('\n').map(line => JSON.parse(line));
  };
  const source = 'I added two rules to <g1>causal-evidence-gate</g1>, the global evidence-checking skill from the previous round:';
  try {
    await flush();
    replies = [source, '我向上一轮的全局证据检查技能<g1>因果证据门</g1>添加了两条规则：'];
    let lines = await post(source, 'markup');
    assert.equal(prompts.length, 2);
    assert.doesNotMatch(prompts[0], /a copy of it is a wrong answer/);
    assert.match(prompts[1], /a copy of it is a wrong answer/);
    assert.deepEqual(lines.map(line => Object.keys(line)[0]), ['delta', 'done'],
      'the first echo never reaches the stream; the second answer is the only visible delta');
    assert.match(lines.at(-1).translation, /^我向.*<g1>causal-evidence-gate<\/g1>/,
      'a code-like linked identifier is restored, not translated');

    replies = ['{"text":"<g1>日志</g1>中有一条新条目，#95。"}'];
    lines = await post('There is a new entry in the <g1>journal</g1>, #95.', 'markup');
    assert.equal(lines.at(-1).translation, '<g1>日志</g1>中有一条新条目，#95。');

    replies = ['Open settings.', '打开设置。'];
    lines = await post('Open settings.', 'paragraph');
    assert.equal(lines.at(-1).translation, '打开设置。', 'short paragraph echoes are retried too');

    replies = ['{"text":"truncated', '{"text":"你好，世界。"}'];
    lines = await post('Hello world.', 'markup');
    assert.deepEqual(lines.map(line => Object.keys(line)[0]), ['delta', 'done'],
      'malformed JSON is not streamed before the successful retry');
    assert.equal(lines.at(-1).translation, '你好，世界。');

    const stubborn = 'This whole sentence keeps coming back exactly as it was sent.';
    replies = [stubborn, stubborn];
    lines = await post(stubborn, 'paragraph');
    assert.match(lines.at(-1).error, /untranslated/);
    replies = ['这整句话终于被翻译了。'];
    lines = await post(stubborn, 'paragraph');
    assert.equal(lines.at(-1).translation, '这整句话终于被翻译了。', 'a rejected echo is not served from the cache');
  } finally { h.dispose(); }
});


test('Test connection and Authorize AI use the same translation budget for reasoning models', async () => {
  const h = await activate({ values: { 'translation.engine': 'ai', 'ai.provider': 'openai' } });
  try {
    await h.panelApi.setKey('openai', 'test-key');
    const requests = [];
    h.nextResponse = async (url, init) => {
      const body = JSON.parse(init.body);
      requests.push({ url, body });
      const enough = body.max_tokens > 24;
      const chunks = [
        { choices: [{ delta: { reasoning_content: 'thinking', content: null } }] },
        { choices: [{ delta: enough ? { content: '你好' } : {}, finish_reason: enough ? 'stop' : 'length' }] }
      ];
      return new Response(chunks.map(chunk => 'data: ' + JSON.stringify(chunk) + '\n\n').join(''),
        { headers: { 'content-type': 'text/event-stream' } });
    };
    const result = await h.panelApi.testProvider();
    assert.equal(result.ok, true, result.error);
    await h.commands.get('translateAnywhere.authorizeAI')();
    assert.equal(requests.length, 2);
    assert.equal(requests[0].body.max_tokens, 2048);
    assert.deepEqual(requests[0], requests[1]);
    assert.match(h.infos.at(-1), /你好/);
  } finally { h.dispose(); }
});

test('Test connection distinguishes truncated, empty and timed out responses from key errors', async () => {
  const h = await activate({ values: { 'translation.engine': 'ai', 'ai.provider': 'openai' } });
  try {
    await h.panelApi.setKey('openai', 'test-key');
    const check = async (respond, expected) => {
      h.nextResponse = respond;
      const result = await h.panelApi.testProvider();
      assert.equal(result.ok, false);
      assert.match(result.error, expected);
      assert.doesNotMatch(result.error, /test-key/);
    };
    const empty = reason => async () => Response.json({ choices: [{ message: { content: null }, finish_reason: reason }] });
    await check(empty('length'), /token limit/i);
    await check(empty('stop'), /no translation/i);
    await check(async () => { throw new DOMException('test-key', 'TimeoutError'); }, /timed out/i);
    await check(async () => new Response('test-key', { status: 401 }), /Key rejected/);
  } finally { h.dispose(); }
});

test('AI provider profiles restore model and URL while secrets expose only a masked hint', async () => {
  const h = await activate({ values: {
    'translation.engine': 'ai', 'ai.provider': 'openai', 'ai.apiModel': 'gpt-special', 'ai.baseUrl': 'https://proxy.example/v1'
  } });
  try {
    await h.panelApi.update('ai.provider', 'deepseek');
    assert.equal(h.values.get('ai.apiModel'), undefined);
    assert.equal(h.values.get('ai.baseUrl'), undefined);
    await h.panelApi.update('ai.apiModel', 'deepseek-reasoner');
    await h.panelApi.update('ai.baseUrl', 'https://deep.example/v1');
    await h.panelApi.update('ai.provider', 'openai');
    assert.equal(h.values.get('ai.apiModel'), 'gpt-special');
    assert.equal(h.values.get('ai.baseUrl'), 'https://proxy.example/v1');
    await h.panelApi.update('ai.provider', 'deepseek');
    assert.equal(h.values.get('ai.apiModel'), 'deepseek-reasoner');
    assert.equal(h.values.get('ai.baseUrl'), 'https://deep.example/v1');
    await h.panelApi.setKey('deepseek', 'top-secret-1234');
    const state = await h.panelApi.state();
    assert.equal(state.hasKey, true);
    assert.equal(state.keyHint, '\u2022\u2022\u2022\u20221234');
    assert.doesNotMatch(JSON.stringify(state), /top-secret/);
    await h.panelApi.clearKey('deepseek');
    assert.equal((await h.panelApi.state()).hasKey, false);
  } finally { h.dispose(); }
});
