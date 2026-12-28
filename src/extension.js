'use strict';
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Dictionary } = require('./dictionary');
const { DEFAULT_MIRRORS, GERMAN_MIRRORS, RELEASE_TAG, locateDictionary, downloadDictionary } = require('./dictionary-store');
const { PROVIDERS, buildPrompt, isEcho, unwrapModelText, repairMarkupTags, modelOutputStream, resolveProvider, translateWithProvider, listProviderModels } = require('./providers');
const { ONLINE_PROVIDERS, ONLINE_LANGUAGES, OnlineTranslator } = require('./online');
const { SettingsPanel } = require('./panel');
const { compareVersions, createBridge, PORT, PORTS } = require('./bridge');
const { createSpeechPlayer } = require('./speech');
const { applyPatch, restorePatch, inspectInstallation, withPatchLock, patchConfig, patchedAfter, pruneStaleStates, runtimeModule } = require('./patcher');
let runtimeUi;
const runtimeSource = () => (runtimeUi ||= require('./ui').toString());
const BRIDGE_GENERATION = 'renderer-relay-v1';
const { elevatedMaintenance, readOnlyInstallReason } = require('./elevation');
const { Vocabulary, mergeVocabulary } = require('./vocabulary');
const { AREAS, ERROR_CODES, FEEDBACK_REQUEST_FILE, buildErrorPrefill, buildFeedbackDraft, createProblemNotifier, claimFeedbackRequest, feedbackBrowserUrl, sanitizeErrorDetail, submitFeedbackIssue, writeFeedbackRequest } = require('./feedback');
let modelsModule;
const models = () => (modelsModule ||= require('./models'));
const { migrateEngineDefault, resolveTranslationEngine } = require('./migrate');
const { createPromptManager } = require('./prompts');
const { releaseNoticeFor } = require('./release-notices');
const { verifyProof, readOwner, writeOwner, withTakeoverLock, probeBridgeLadder, createFrozenDetector, canTakeOver, newerOwnerWins } = require('./bridge-election');
const BRIDGE_PORTS = PORTS || [PORT, PORT + 1, PORT + 2];
const LEGACY_AUTO_MODEL = '@auto';

const SECTION = 'translateAnywhere';
// Settings and state of the pre-release build that was published under a different name.
const LEGACY_SECTION = 'immersiveTranslate';
const LEGACY_EXTENSION_ID = 'local.immersive-translate-vscode';
const LEGACY_KEYS = ['integration.enabled', 'integration.autoRepair', 'fullPage.mode', 'ai.modelId'];
const LANGUAGES = {
  'zh-CN': 'Simplified Chinese', 'zh-TW': 'Traditional Chinese', en: 'English', ja: 'Japanese', ko: 'Korean',
  fr: 'French', de: 'German', es: 'Spanish', pt: 'Portuguese', it: 'Italian', ru: 'Russian', uk: 'Ukrainian',
  ar: 'Arabic', hi: 'Hindi', vi: 'Vietnamese', th: 'Thai', id: 'Indonesian', tr: 'Turkish', pl: 'Polish', nl: 'Dutch'
};
// Interface languages with full string tables; anything else falls back to English.
const UI_LANGUAGES = ['en', 'zh', 'de'];
const resolveUiLanguage = code => UI_LANGUAGES.find(lang => String(code || '').toLowerCase().startsWith(lang)) || 'en';
const SURFACES = ['markdownPreview', 'releaseNotes', 'chat', 'settings', 'extensionPages', 'browser', 'welcome', 'workbenchUI'];
const MAX_AI_CONCURRENCY = 8;

async function migrateLegacy(stateFolder) {
  const legacy = vscode.workspace.getConfiguration(LEGACY_SECTION);
  const current = vscode.workspace.getConfiguration(SECTION);
  for (const key of LEGACY_KEYS) {
    const value = legacy.inspect(key)?.globalValue;
    if (value !== undefined && current.inspect(key)?.globalValue === undefined) {
      await current.update(key, value, vscode.ConfigurationTarget.Global);
    }
  }
  const legacyFolder = path.join(path.dirname(stateFolder), LEGACY_EXTENSION_ID);
  const marker = path.join(stateFolder, '.legacy-migrated');
  if (!fs.existsSync(legacyFolder) || fs.existsSync(marker)) return;
  // Copies the bridge token, vocabulary and patch backups; patch records point at the backups by absolute path.
  for (const name of fs.readdirSync(legacyFolder)) {
    const from = path.join(legacyFolder, name);
    const to = path.join(stateFolder, name);
    if (name === 'patch.lock' || fs.existsSync(to) || !fs.statSync(from).isFile()) continue;
    if (/^patch-[0-9a-f]+\.json$/.test(name)) {
      const state = JSON.parse(fs.readFileSync(from, 'utf8'));
      for (const record of Object.values(state.files || {})) record.backup = path.join(stateFolder, path.basename(record.backup));
      fs.writeFileSync(to, JSON.stringify(state, null, 2), 'utf8');
    } else {
      fs.copyFileSync(from, to);
    }
  }
  fs.writeFileSync(marker, new Date().toISOString(), 'utf8');
}

async function activate(context) {
  const output = vscode.window.createOutputChannel('Translate Anywhere');
  context.subscriptions.push(output);
  const config = () => vscode.workspace.getConfiguration(SECTION);
  const uiLanguage = () => {
    const setting = config().get('uiLanguage', 'auto');
    return resolveUiLanguage(setting === 'auto' ? vscode.env.language : setting);
  };
  const L = (en, zh, de = en) => ({ en, zh, de })[uiLanguage()];
  const runtimeStartedAt = Date.now();
  const instance = crypto.randomUUID();
  let bridgeEpoch = runtimeStartedAt;
  let bridgePort = PORT;
  const prompts = createPromptManager(vscode.window, vscode.ThemeIcon);
  const stateFolder = context.globalStorageUri.fsPath;
  fs.mkdirSync(stateFolder, { recursive: true });
  const errorText = error => error instanceof Error ? error.message : String(error);
  let panel;
  // No telemetry: unexpected errors stay in memory (sanitized) so the sidebar can offer a one-click report.
  const recentProblems = [];
  let nextProblemId = 1;
  const isEnvironmentalProblem = error => /cancel|abort|quota|rate limit|offline|fetch failed|network|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|ETIMEDOUT/i.test(errorText(error));
  const problemBadgeEnabled = () => config().get('feedback.problemBadge', true) !== false;
  const EXPECTED_ERROR = /cancel|abort/i;
  function recordProblem(code, error, area = '') {
    const detail = sanitizeErrorDetail(errorText(error));
    if (!detail || !ERROR_CODES.includes(code) || isEnvironmentalProblem(error)) return;
    const index = recentProblems.findIndex(problem => problem.code === code && problem.detail === detail);
    const previous = index >= 0 ? recentProblems.splice(index, 1)[0] : undefined;
    recentProblems.push({ id: previous?.id || nextProblemId++, code, detail, area, count: (previous?.count || 0) + 1, at: Date.now(), seen: previous?.seen === true });
    if (recentProblems.length > 5) recentProblems.shift();
    // Repeats only bump the count: refreshing on every repeat could loop if the refresh itself logs the error.
    if (!previous) panel?.refresh();
  }
  const logError = error => {
    output.appendLine(`Error: ${errorText(error)}`);
    if (error?.expected !== true && !EXPECTED_ERROR.test(errorText(error))) recordProblem('extension-error', error);
  };
  const logNote = error => output.appendLine(`Error: ${errorText(error)}`);
  // Bridge requests fail for many environmental reasons (AI quota, no network, no model) that the popup already
  // shows with its own Report link; only programming errors are recorded as extension problems.
  const logBridgeError = error => {
    const programming = /^(TypeError|ReferenceError|RangeError|SyntaxError)$/.test(error?.name || '');
    const networkFailure = error?.name === 'TypeError' && (error.cause || /fetch failed|network/i.test(error.message));
    if (programming && !networkFailure) logError(error);
    else logNote(error);
  };
  let lastErrorCode = '';
  let pendingFeedbackRequest;
  const reportIssueLabel = () => L('Report Issue\u2026', '\u53CD\u9988\u95EE\u9898\u2026', 'Problem melden\u2026');
  try { await migrateLegacy(stateFolder); } catch (error) { logError(error); }
  const tokenFile = path.join(stateFolder, 'bridge-token');
  if (!fs.existsSync(tokenFile)) fs.writeFileSync(tokenFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const token = fs.readFileSync(tokenFile, 'utf8');
  const version = context.extension.packageJSON.version;
  const engineMigration = await migrateEngineDefault({
    configuration: config(), globalState: context.globalState, secrets: context.secrets,
    providerIds: Object.keys(PROVIDERS)
  });
  const releaseNotice = releaseNoticeFor(version);
  const RELEASE_NOTE_SHOWN = releaseNotice ? `releaseNotice.${releaseNotice.version}` : undefined;
  const RELEASE_LINE_DISMISSED = releaseNotice ? `releaseLine.${releaseNotice.version}` : undefined;
  // Read before this activation records anything, so a first install is not mistaken for an upgrade. New users get
  // only the welcome; marking both keys now keeps the 1.0 note away from their later sessions too.
  const upgradedFromZero = context.globalState.get('welcomeShown') === true || config().get('integration.enabled', false) === true;
  if (!upgradedFromZero && !context.globalState.get('sidebarIntroduced')) {
    await context.globalState.update('sidebarIntroductionPending', true);
  }
  if (RELEASE_NOTE_SHOWN && !upgradedFromZero && !context.globalState.get(RELEASE_NOTE_SHOWN)) {
    await context.globalState.update(RELEASE_NOTE_SHOWN, true);
    await context.globalState.update(RELEASE_LINE_DISMISSED, true);
  }
  // The window's UI is loaded before its extension host starts: patches written after this moment are not running here.
  const uiLoadedBefore = Date.now() - process.uptime() * 1000;
  const runtimeConfig = () => patchConfig({
    endpoint: `http://127.0.0.1:${PORT}`, endpoints: BRIDGE_PORTS.map(port => `http://127.0.0.1:${port}`), token, runtime: runtimeSource(), version
  });
  const runtimeIdentity = () => runtimeConfig().runtimeHash.slice(0, 16);
  const downloadableRuntime = () => runtimeSource() + (process.env.TRANSLATE_ANYWHERE_TEST_RUNTIME_SUFFIX || '');
  const VOCABULARY_SYNC_KEY = 'vocabulary.sync.v1';
  context.globalState.setKeysForSync([VOCABULARY_SYNC_KEY]);
  const vocabulary = new Vocabulary(path.join(stateFolder, 'vocabulary.json'), { onChange: () => syncVocabulary() });
  // Settings Sync carries globalState keys, not files: mirror the vocabulary into one synced key and merge both ways.
  let vocabularySyncing = false;
  function syncVocabulary() {
    if (vocabularySyncing) return;
    vocabularySyncing = true;
    try {
      const local = vocabulary.snapshot();
      const remote = context.globalState.get(VOCABULARY_SYNC_KEY);
      const merged = mergeVocabulary(local, remote);
      const text = JSON.stringify(merged);
      if (text !== JSON.stringify(mergeVocabulary(local))) {
        vocabulary.replace(merged);
        panel?.refresh();
      }
      if (text !== JSON.stringify(remote)) context.globalState.update(VOCABULARY_SYNC_KEY, merged).then(undefined, logError);
    } catch (error) {
      logError(error);
    } finally {
      vocabularySyncing = false;
    }
  }
  let server;
  const notifyProblem = createProblemNotifier((message, options) => {
    const show = options.level === 'error' ? vscode.window.showErrorMessage : vscode.window.showWarningMessage;
    return show.call(vscode.window, message, ...(options.items || []));
  }, { isOwner: () => !!server });
  let sharedBridge = false;
  let patchStatus = 'Not applied';
  let pendingActivationMessage = '';
  let aiInFlight = 0;
  const aiCache = new Map();
  const onlineTranslator = new OnlineTranslator();
  const onlineRequests = new Set();
  const cancelOnline = () => {
    for (const controller of onlineRequests) controller.abort(new Error('Online translation cancelled: permission or settings changed.'));
    onlineTranslator.cache.clear();
  };
  context.subscriptions.push({ dispose: cancelOnline });
  const translationEngine = () => resolveTranslationEngine(config(), engineMigration.legacyAiDefault);
  const onlineProvider = () => config().get('online.provider', 'google');
  const onlineModel = () => config().get('online.modelId', '');
  const myMemoryEmailSecret = 'translateAnywhere.online.mymemory.email';
  const onlineConsentKey = id => `onlineConsent.v1.${id}`;
  const onlineAuthorized = id => context.globalState.get(onlineConsentKey(id), false) === true;
  async function revokeOnline(id) {
    if (!Object.hasOwn(ONLINE_PROVIDERS, id)) throw new Error('Unknown online translation provider.');
    cancelOnline();
    await context.globalState.update(onlineConsentKey(id), undefined);
    panel?.refresh();
  }
  // Consent is granted only by the explicit sidebar button. Changing a setting never opens a modal dialog.
  async function authorizeOnline(id = onlineProvider()) {
    if (!Object.hasOwn(ONLINE_PROVIDERS, id)) throw new Error('Unknown online translation provider.');
    await context.globalState.update(onlineConsentKey(id), true);
    panel?.refresh();
  }
  const targetLanguage = () => {
    const code = config().get('targetLanguage', 'zh-CN');
    return LANGUAGES[code] ? code : 'zh-CN';
  };
  const AUTHORIZE_HINT = () => L(
    'First use needs your permission: click "Allow access" under AI engine in the Translate Anywhere sidebar (or run "Translate Anywhere: Authorize AI Model") and confirm.',
    '首次使用需授权：在 Translate Anywhere 侧边栏「AI 引擎」中点击「授权使用」（或在命令面板运行「Translate Anywhere: Authorize AI Model」）并确认。',
    'Beim ersten Mal ist Ihre Zustimmung nötig: In der Translate Anywhere-Seitenleiste unter KI-Engine auf "Zugriff erlauben" klicken (oder "Translate Anywhere: Authorize AI Model" ausführen) und bestätigen.'
  );
  // Models the user hid in VS Code's "Language Models" view are left out, like in the Chat model picker. The
  // extension API does not expose that flag, so it is read from this profile's state database (read-only).
  let hiddenCache = { at: 0, set: new Set(), excluded: new Set(), source: '' };
  let hiddenWarned = false;
  let pickerLogged = '';
  // This profile's database, then the application one (the Agents window keeps model preferences there).
  const stateDatabases = () => {
    const profileDb = path.join(path.dirname(stateFolder), 'state.vscdb');
    const marker = `${path.sep}profiles${path.sep}`;
    const at = stateFolder.lastIndexOf(marker);
    const appDb = at < 0 ? profileDb : path.join(stateFolder.slice(0, at), 'globalStorage', 'state.vscdb');
    return [...new Set([profileDb, appDb])].filter(file => fs.existsSync(file));
  };
  function hiddenModels(force = false) {
    if (!force && Date.now() - hiddenCache.at < 5000) return hiddenCache.set;
    let set = new Set();
    let excluded = new Set();
    let source = '';
    try {
      const files = stateDatabases();
      if (files.length) {
        const stored = models().readStoredModels(files);
        excluded = models().parseExcludedModels(stored.cached);
        source = JSON.stringify(stored);
        set = models().parseHiddenModels(stored);
        const picker = models().visibilityPicker(stored);
        const description = picker.from === 'fallback'
          ? `models visible in every candidate picker (standard + ${picker.types.join(' + ')}): VS Code did not record which Chat picker is in use`
          : `${picker.types.length ? picker.types.join(' + ') : 'standard'} picker (from ${picker.from})`;
        if (description !== pickerLogged) output.appendLine(`Model visibility follows the ${pickerLogged = description}.`);
      }
    } catch (error) {
      if (!hiddenWarned) output.appendLine(`Model visibility unavailable (${errorText(error)}); listing all models.`);
      hiddenWarned = true;
    }
    hiddenCache = { at: Date.now(), set, excluded, source };
    return set;
  }
  // Visible VS Code models, in VS Code's own order.
  const visibleModels = async () => {
    const list = await vscode.lm.selectChatModels({});
    const hidden = hiddenModels();
    return list.filter(model => !models().isRouterModel(model) && !models().isHidden(model, hidden));
  };
  const selectableModel = async modelId => {
    const list = await vscode.lm.selectChatModels({ id: modelId });
    hiddenModels();
    return list.find(model => !models().isRouterModel(model) && !models().isHidden(model, hiddenCache.excluded));
  };
  // The saved model; the "Auto" choice of earlier versions counts as no choice.
  const configuredModelId = () => {
    const modelId = config().get('ai.modelId', '');
    return modelId === LEGACY_AUTO_MODEL ? '' : modelId;
  };
  const noModelsError = () => new Error(L('No VS Code language model is available. Sign in to GitHub Copilot or configure a model provider first.',
    '没有可用的 VS Code 语言模型。请先登录 Copilot 或配置模型提供程序。',
    'Kein VS Code-Sprachmodell verfügbar. Melden Sie sich zuerst bei GitHub Copilot an oder konfigurieren Sie einen Modellanbieter.'));
  // Speed-test results ({status, median, first, min, max, runs}), kept across sessions for the sidebar and the model picker.
  const modelTimings = new Map(Object.entries(context.globalState.get('modelTimings', {})));
  const speedRank = model => models().timingRank(modelTimings.get(model.id));
  // A realistic UI sentence; one word measured mostly network noise and let large models look fast.
  const BENCHMARK_TEXT = 'This update makes search results appear faster and fixes a crash when you open very large files.';
  // Measures only models this extension may already use, so no consent dialog pops up per provider. Each model gets
  // an untimed warm-up and three timed runs (median), at most two requests at a time. Then the fastest lightweight model
  // picks the ones for the "Recommended" group (onProgress gets phase 'advice' meanwhile).
  async function measureModels(list, onProgress, token) {
    const results = await models().benchmark(list, async model => {
      const started = performance.now();
      let first;
      await runModel(model, BENCHMARK_TEXT, 20000, () => { first ??= performance.now() - started; }, undefined, token);
      const total = performance.now() - started;
      return { total, first: first ?? total };
    }, {
      runs: 3, concurrency: 2, warmupConcurrency: 4,
      canRun: model => context.languageModelAccessInformation.canSendRequest(model) === true,
      onProgress, isCancelled: () => !!token?.isCancellationRequested
    });
    if (token?.isCancellationRequested) return;
    for (const [id, result] of results) modelTimings.set(id, result);
    for (const [id, result] of results) {
      output.appendLine(`Speed ${id}: ${result.status === 'ok' ? `median ${result.median} ms, first words ${result.first} ms, ${result.min}–${result.max} ms` : result.status}`);
    }
    await context.globalState.update('modelTimings', Object.fromEntries(modelTimings));
    onProgress?.(1, 1, 'advice');
    await adviseModels(list, token);
  }
  // Ids the user's own model judged lightweight and good for translation after the last speed test (empty: none known).
  const modelAdvice = () => new Set(context.globalState.get('modelAdvice', { ids: [] }).ids || []);
  async function adviseModels(list, token) {
    const advisor = models().pickAdvisor(list.filter(model => modelTimings.get(model.id)?.status === 'ok'), speedRank);
    let ids = [];
    if (advisor) {
      try {
        const prompt = models().advicePrompt(list.map(model => ({
          id: model.id, name: model.name, vendor: model.vendor, family: model.family, timing: modelTimings.get(model.id)
        })));
        const answer = await askModel(advisor, prompt, 30000, token);
        ids = models().parseAdvice(answer, list.map(model => model.id)) ?? [];
        output.appendLine(`Recommended by ${advisor.id}: ${ids.length ? ids.join(', ') : '(none)'}`);
      } catch (error) {
        output.appendLine(`Model recommendation skipped (${errorText(error)}).`);
      }
    } else {
      output.appendLine('Model recommendation skipped: no lightweight model was measured, and larger models are not asked to save cost.');
    }
    if (token?.isCancellationRequested) return;
    await context.globalState.update('modelAdvice', { ids, by: advisor?.id || '', at: Date.now() });
  }
  // A plain (non-translation) request, e.g. for the recommendation above.
  async function askModel(model, prompt, timeoutMs, token) {
    const cancellation = new vscode.CancellationTokenSource();
    const timer = setTimeout(() => cancellation.cancel(), timeoutMs);
    const tokenListener = token?.onCancellationRequested(() => cancellation.cancel());
    try {
      const response = await model.sendRequest([vscode.LanguageModelChatMessage.User(prompt)], {
        justification: L('Translate Anywhere asks this model which of your models suit quick translation.',
          'Translate Anywhere 请该模型判断你的哪些模型适合快速翻译。',
          'Translate Anywhere fragt dieses Modell, welche Ihrer Modelle sich für schnelle Übersetzungen eignen.')
      }, cancellation.token);
      let text = '';
      for await (const fragment of response.text) {
        text += fragment;
        if (text.length > 8000) break;
      }
      return text;
    } finally {
      clearTimeout(timer);
      tokenListener?.dispose();
      cancellation.dispose();
    }
  }
  // Recommended visible models, fastest first.
  const recommendedModels = list => {
    const advice = modelAdvice();
    return list.filter(model => advice.has(model.id) && modelTimings.get(model.id)?.status !== 'failed')
      .sort((a, b) => speedRank(a) - speedRank(b));
  };
  // Opens the sidebar with the model list focused.
  async function focusModelPicker() {
    await vscode.commands.executeCommand(`${SettingsPanel.viewType}.focus`);
    panel?.focus('modelId');
  }
  // Model availability is surfaced in the sidebar; startup never adds another prompt.
  // Nothing is chosen for the user: until a model is picked, a translation borrows a light visible model for that
  // request only, says so next to the result, and the user is pointed to the model list.
  const activatedAt = Date.now();
  let defaultTimer;
  function scheduleDefaultModel(delay = 2000) {
    clearTimeout(defaultTimer);
    defaultTimer = setTimeout(() => ensureDefaultModel().catch(logError), delay);
  }
  context.subscriptions.push({ dispose: () => clearTimeout(defaultTimer) });
  async function ensureDefaultModel() {
    if (translationEngine() !== 'ai') return;
    if (config().get('ai.modelId', '') === LEGACY_AUTO_MODEL) {
      await config().update('ai.modelId', undefined, vscode.ConfigurationTarget.Global);
      output.appendLine('The "Auto" translation model choice was removed; please choose a model.');
    }
    if (aiProvider() !== 'vscode' || configuredModelId()) return;
    // Model providers register one after another, so "no models" is only concluded after a grace period.
    if (Date.now() - activatedAt < 15000) return scheduleDefaultModel(15000 - (Date.now() - activatedAt));
    const visible = await visibleModels();
    panel?.refresh();
  }
  const NO_MODEL_HINT = () => L('temporary model, choose yours in the Translate Anywhere sidebar',
    '临时模型，请在 Translate Anywhere 侧边栏选择翻译模型',
    'vorläufiges Modell, wählen Sie Ihres in der Translate Anywhere-Seitenleiste');
  // The chosen model; with borrow, a temporary one ({ model, temporary: true }) while none is chosen.
  async function resolveModel({ borrow = false } = {}) {
    const modelId = configuredModelId();
    if (modelId) {
      // An explicit choice is honoured even if the model was hidden later.
      const configured = await selectableModel(modelId);
      if (configured) return borrow ? { model: configured, temporary: false } : configured;
      throw new Error(L(`The translation model "${modelId}" is not available to this extension in this VS Code window. Check that its provider is active here, then choose a model in the Translate Anywhere sidebar.`,
        `当前 VS Code 窗口未向此扩展提供翻译模型「${modelId}」。请检查该模型的提供方是否已在此窗口启用，然后在 Translate Anywhere 侧边栏中选择模型。`,
        `Das Übersetzungsmodell "${modelId}" ist für diese Erweiterung in diesem VS Code-Fenster nicht verfügbar. Prüfen Sie den Anbieter und wählen Sie ein Modell in der Translate Anywhere-Seitenleiste.`));
    }
    const visible = await visibleModels();
    if (!visible.length) throw noModelsError();
    const fallback = borrow && models().pickPreferred(visible);
    if (fallback) return { model: fallback, temporary: true };
    throw new Error(L('No translation model chosen yet. Pick one in the Translate Anywhere sidebar (AI engine → Model).',
      '尚未选择翻译模型。请在 Translate Anywhere 侧边栏的「AI 引擎 → 模型」中选择。',
      'Noch kein Übersetzungsmodell ausgewählt. Wählen Sie eines in der Translate Anywhere-Seitenleiste (KI-Engine → Modell).'));
  }
  // The list opens immediately; benchmarking is opt-in through the title-bar button.
  async function chooseModel() {
    const list = await visibleModels();
    if (!list.length) throw noModelsError();
    const current = configuredModelId();
    const picker = prompts.createQuickPick();
    picker.title = L('Translate Anywhere: AI translation model', 'Translate Anywhere：选择 AI 翻译模型', 'Translate Anywhere: KI-Übersetzungsmodell');
    picker.placeholder = L('Pick a small, fast model. The speed button measures your authorized models and marks the ones suited to translation (about a minute).',
      '推荐选小而快的模型。点击测速按钮会测量已授权的模型，并标出适合翻译的模型（约一分钟）。',
      'Wählen Sie ein kleines, schnelles Modell. Die Tempo-Schaltfläche misst Ihre autorisierten Modelle und markiert die für Übersetzungen geeigneten (etwa eine Minute).');
    picker.matchOnDescription = picker.matchOnDetail = true;
    const measure = { iconPath: new vscode.ThemeIcon('dashboard'), tooltip: L('Measure translation speed', '测速', 'Übersetzungstempo messen') };
    picker.buttons = [measure];
    const owner = prompts.own(picker);
    const speed = model => {
      const timing = modelTimings.get(model.id);
      if (!timing) return '';
      if (timing.status === 'ok') return `${(timing.median / 1000).toFixed(1)}s · `;
      return timing.status === 'unauthorized' ? L('not authorized yet · ', '未授权 · ', 'noch nicht autorisiert · ') : L('failed · ', '失败 · ', 'fehlgeschlagen · ');
    };
    const render = () => {
      const item = model => ({
        label: model.name,
        description: `${speed(model)}${model.vendor} · ${model.family}${model.id === current ? L(' · current', ' · 当前', ' · aktuell') : ''}`,
        detail: model.id, id: model.id
      });
      // A "Recommended" group exists only after a speed test produced one; otherwise VS Code's order.
      const recommended = recommendedModels(list);
      const ids = new Set(recommended.map(model => model.id));
      const separator = label => ({ label, kind: vscode.QuickPickItemKind.Separator });
      const items = recommended.length
        ? [separator(L('Recommended (light & fast)', '推荐（轻量、快速）', 'Empfohlen (leicht & schnell)')), ...recommended.map(item),
          separator(L('Other models', '其他模型', 'Weitere Modelle')), ...list.filter(model => !ids.has(model.id)).map(item)]
        : list.map(item);
      const active = picker.activeItems[0]?.id ?? current;
      picker.items = items;
      picker.activeItems = [items.find(entry => entry.id && entry.id === active) || items.find(entry => entry.id)];
    };
    render();
    const cancel = new vscode.CancellationTokenSource();
    const result = owner.promise(() => cancel.cancel());
    picker.onDidTriggerButton(async button => {
      if (button !== measure) return;
      picker.busy = true;
      picker.buttons = [owner.closeButton];
      await measureModels(list, () => {}, cancel.token);
      if (cancel.token.isCancellationRequested) return;
      render();
      picker.busy = false;
      picker.buttons = [measure, owner.closeButton];
      panel?.refresh();
    });
    picker.onDidAccept(async () => {
      const item = picker.selectedItems[0];
      if (!item) return;
      await config().update('ai.modelId', item.id, vscode.ConfigurationTarget.Global);
      owner.settle(await resolveModel());
    });
    picker.show();
    return result;
  }
  async function runModel(model, text, timeoutMs, onDelta, signal, token, mode = 'selection', retry = false) {
    const cancellation = new vscode.CancellationTokenSource();
    const timer = setTimeout(() => cancellation.cancel(), timeoutMs);
    const cancel = () => cancellation.cancel();
    signal?.addEventListener('abort', cancel);
    const tokenListener = token?.onCancellationRequested(cancel);
    const language = LANGUAGES[targetLanguage()];
    try {
      const messages = [
        vscode.LanguageModelChatMessage.User(buildPrompt(mode, language, { retry })),
        vscode.LanguageModelChatMessage.User(JSON.stringify({ text }))
      ];
      const native = (context.extension.packageJSON.contributes.configuration.properties[`${SECTION}.targetLanguage`]
        .enumItemLabels[Object.keys(LANGUAGES).indexOf(targetLanguage())] || language).replace(/ \(.*\)$/, '');
      const justification = L(`Translate Anywhere uses this model to translate text you select into ${language}.`,
        `Translate Anywhere 需要使用该模型，把你划选的文本翻译为${native}。`,
        `Translate Anywhere verwendet dieses Modell, um von Ihnen markierten Text zu übersetzen (Zielsprache: ${native}).`);
      const response = await model.sendRequest(messages, { justification }, cancellation.token);
      let translation = '';
      for await (const fragment of response.text) {
        translation += fragment;
        if (translation.length > 6000) {
          cancellation.cancel();
          throw new Error(L('The model output exceeded 6000 characters.', '模型输出超过 6000 字限制。', 'Die Modellausgabe hat 6000 Zeichen überschritten.'));
        }
        onDelta?.(fragment);
      }
      if (cancellation.token.isCancellationRequested) throw new Error(L('AI translation timed out or was cancelled.', 'AI 翻译超时或已取消。',
        'Die KI-Übersetzung hat das Zeitlimit überschritten oder wurde abgebrochen.'));
      if (!translation.trim()) throw new Error(L('The model returned no translation.', '模型未返回译文。', 'Das Modell hat keine Übersetzung geliefert.'));
      return translation.trim();
    } catch (error) {
      if (error instanceof vscode.LanguageModelError && error.code === 'NoPermissions') {
        throw new Error(`${L('This model is not authorized yet.', '尚未授权使用该模型。', 'Dieses Modell ist noch nicht autorisiert.')} ${AUTHORIZE_HINT()}`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      tokenListener?.dispose();
      cancellation.dispose();
    }
  }
  // The AI engine: "vscode" (models offered through VS Code, e.g. Copilot) or a direct HTTP provider.
  const aiProvider = () => {
    const id = config().get('ai.provider', 'vscode');
    return id === 'vscode' || Object.hasOwn(PROVIDERS, id) ? id : 'vscode';
  };
  const secretKey = id => `translateAnywhere.apiKey.${id}`;
  const secretCache = new Map();
  async function readSecret(key) {
    if (secretCache.has(key)) return secretCache.get(key);
    const value = await context.secrets.get(key) || '';
    secretCache.set(key, value);
    return value;
  }
  const AI_PROFILES_KEY = 'aiProfiles.v1';
  const aiProfiles = () => ({ ...(context.globalState.get(AI_PROFILES_KEY, {}) || {}) });
  async function saveAiProfile(id = aiProvider()) {
    if (id === 'vscode') return;
    const profiles = aiProfiles();
    profiles[id] = { apiModel: config().get('ai.apiModel', ''), baseUrl: config().get('ai.baseUrl', '') };
    await context.globalState.update(AI_PROFILES_KEY, profiles);
  }
  const initialProvider = aiProvider();
  if (initialProvider !== 'vscode' && !aiProfiles()[initialProvider]) await context.globalState.update(AI_PROFILES_KEY, {
    ...aiProfiles(), [initialProvider]: { apiModel: config().get('ai.apiModel', ''), baseUrl: config().get('ai.baseUrl', '') }
  });
  const httpProvider = () => resolveProvider(aiProvider(), {
    baseUrl: config().get('ai.baseUrl', ''), model: config().get('ai.apiModel', '')
  });
  async function translate(text, onDelta, signal, mode = 'selection') {
    const selectedEngine = translationEngine();
    if (selectedEngine === 'offline') throw new Error(L(
      'Offline-only mode supports dictionary words, not paragraph/page translation. Choose Online or AI in the sidebar.',
      '仅离线模式只支持词典查词，不支持段落或全文翻译。请在侧边栏选择在线翻译或 AI。',
      'Der Offline-Modus unterstützt nur Wörterbuchabfragen. Für Absätze/Seiten Online oder KI in der Seitenleiste wählen.'));
    if (selectedEngine === 'online') {
      const id = onlineProvider();
      if (!onlineAuthorized(id)) {
        const error = new Error(L('Online translation needs permission. Allow the service in the compact consent card.',
          '在线翻译尚需授权。请在简洁授权卡片中允许此服务。',
          'Die Online-Übersetzung benötigt Ihre Zustimmung. Erlauben Sie den Dienst in der kompakten Karte.'));
        error.code = 'CONSENT_REQUIRED';
        error.provider = id;
        throw error;
      }
      const started = Date.now();
      const controller = new AbortController();
      onlineRequests.add(controller);
      let translation;
      let sourceLanguage;
      try {
        translation = await onlineTranslator.translate({
          provider: id, text, source: config().get('online.sourceLanguage', 'auto'), target: targetLanguage(),
          targetLanguage: LANGUAGES[targetLanguage()], modelId: onlineModel(), mode,
          email: id === 'mymemory' ? await context.secrets.get(myMemoryEmailSecret) || '' : '',
          signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal, onDelta,
          onDetectedLanguage: language => { sourceLanguage = language; }
        });
      } finally { onlineRequests.delete(controller); }
      const elapsed = ((Date.now() - started) / 1000).toFixed(1);
      output.appendLine(`Online ${id}: ${elapsed}s for ${text.length} chars (${mode})`);
      const model = id === 'aihorde'
        ? L(` · ${onlineModel() || 'best available model'}`, ` · ${onlineModel() || '最佳可用模型'}`,
          ` · ${onlineModel() || 'bestes verfügbares Modell'}`)
        : '';
      return {
        translation, source: `${ONLINE_PROVIDERS[id].label}${model} · ${elapsed}s`,
        ...(sourceLanguage ? { sourceLanguage } : {})
      };
    }
    if (selectedEngine !== 'ai') throw new Error(`Unknown translation engine: ${selectedEngine}`);
    const providerId = aiProvider();
    const resolved = providerId === 'vscode' ? await resolveModel({ borrow: true }) : undefined;
    const model = resolved?.model;
    const hinted = result => resolved?.temporary ? { ...result, source: `${result.source} · ${NO_MODEL_HINT()}` } : result;
    const provider = providerId === 'vscode' ? undefined : httpProvider();
    const engine = model ? model.id : `${provider.id}|${provider.baseUrl}|${provider.model}`;
    const key = `${engine}\n${targetLanguage()}\n${mode}\n${text.trim().toLowerCase()}`;
    if (aiCache.has(key)) return hinted(aiCache.get(key));
    if (aiInFlight >= MAX_AI_CONCURRENCY) {
      throw new Error(L(`Too many concurrent AI translations (limit ${MAX_AI_CONCURRENCY}); try again shortly.`,
        `同时进行的 AI 翻译已达 ${MAX_AI_CONCURRENCY} 个上限，请稍后重试。`,
        `Zu viele gleichzeitige KI-Übersetzungen (Limit ${MAX_AI_CONCURRENCY}); bitte gleich erneut versuchen.`));
    }
    aiInFlight++;
    try {
      const started = Date.now();
      let label;
      const attempt = async retry => {
        const output = modelOutputStream(text, onDelta, { buffer: mode === 'markup' });
        let raw;
        try {
          if (model) {
            // The consent dialog would open in this (bridge-owning) window, which may not be the one the user is reading.
            // Only allow it to prompt when this window is focused; otherwise fail fast with instructions.
            if (context.languageModelAccessInformation.canSendRequest(model) !== true && !vscode.window.state.focused) {
              throw new Error(AUTHORIZE_HINT());
            }
            label = model.name;
            raw = await runModel(model, text, 30000, fragment => output.add(fragment), signal, undefined, mode, retry);
          } else {
            const timeout = AbortSignal.timeout(30000);
            label = `${provider.label} ${provider.model}`;
            raw = await translateWithProvider({
              provider, apiKey: await context.secrets.get(secretKey(provider.id)) || '', text, mode, retry,
              language: LANGUAGES[targetLanguage()], onDelta: fragment => output.add(fragment),
              signal: signal ? AbortSignal.any([signal, timeout]) : timeout
            }).catch(error => {
              if (timeout.aborted) throw new Error(L('AI translation timed out after 30 s.', 'AI 翻译超时（30 秒）。', 'Zeitüberschreitung der KI-Übersetzung nach 30 s.'));
              throw error;
            });
          }
          const translation = mode === 'markup'
            ? repairMarkupTags(unwrapModelText(raw), text)
            : unwrapModelText(raw);
          if (isEcho(text, translation, mode)) {
            output.reset();
            return { invalid: 'echo' };
          }
          output.finish(translation);
          return { translation };
        } catch (error) {
          output.reset();
          if (error?.code === 'MODEL_OUTPUT') return { invalid: 'shape', error };
          throw error;
        }
      };
      let attemptResult = await attempt(false);
      if (attemptResult.invalid) {
        output.appendLine(`AI ${engine}: returned invalid ${attemptResult.invalid} output; retrying (${mode})`);
        attemptResult = await attempt(true);
        if (attemptResult.invalid) {
          const shapeError = attemptResult.error;
          if (shapeError) {
            throw new Error(L('The model returned unusable output instead of a translation. Try again or choose another model.',
              '模型返回了无法使用的内容而不是译文。请重试或换一个模型。',
              'Das Modell hat statt einer Übersetzung unbrauchbare Ausgabe geliefert. Erneut versuchen oder ein anderes Modell wählen.'));
          }
          throw new Error(L('The model returned the text untranslated. Try again or choose another model.',
            '模型原样返回了原文，没有翻译。请重试或换一个模型。',
            'Das Modell hat den Text unübersetzt zurückgegeben. Erneut versuchen oder ein anderes Modell wählen.'));
        }
      }
      const translation = attemptResult.translation;
      const elapsed = ((Date.now() - started) / 1000).toFixed(1);
      output.appendLine(`AI ${engine}: ${elapsed}s for ${text.length} chars (${mode})`);
      const result = { translation, source: `AI · ${label} · ${elapsed}s` };
      if (aiCache.size >= 300) aiCache.delete(aiCache.keys().next().value);
      aiCache.set(key, result);
      return hinted(result);
    } finally {
      aiInFlight--;
    }
  }
  function providerError(error, key, provider) {
    if (error?.code === 'OUTPUT_LIMIT') return L('The model reached its token limit before returning a translation.',
      '模型在生成译文前已达到 Token 上限。', 'Das Modell hat vor der Ausgabe einer Übersetzung das Token-Limit erreicht.');
    if (error?.code === 'EMPTY_TRANSLATION') return L('The model returned no translation.',
      '模型未返回译文。', 'Das Modell hat keine Übersetzung geliefert.');
    if (error?.name === 'TimeoutError') return L('The request timed out. Try again.',
      '请求超时，请重试。', 'Zeitüberschreitung der Anfrage. Bitte erneut versuchen.');
    let message = errorText(error);
    if (key) message = message.split(key).join('[redacted]');
    if (error?.status === 401 || error?.status === 403) return L('Key rejected', 'Key \u88ab\u62d2\u7edd', 'Schl\u00fcssel abgelehnt');
    if (error?.status === 404) return L('Model or URL not found', '\u6a21\u578b\u6216 URL \u4e0d\u5b58\u5728', 'Modell oder URL nicht gefunden');
    if (/fetch failed|network|ECONN|ENOTFOUND|ETIMEDOUT/i.test(message)) return L(`Cannot reach ${new URL(provider.baseUrl).host}`, `\u65e0\u6cd5\u8fde\u63a5 ${new URL(provider.baseUrl).host}`, `Keine Verbindung zu ${new URL(provider.baseUrl).host}`);
    return L('Connection test failed', '\u8fde\u63a5\u6d4b\u8bd5\u5931\u8d25', 'Verbindungstest fehlgeschlagen');
  }
  function probeProvider(provider, apiKey) {
    // Reasoning can consume the output budget before the first word of even a short translation.
    return translateWithProvider({
      provider, apiKey, text: 'Hello, world', language: LANGUAGES[targetLanguage()],
      signal: AbortSignal.timeout(30000)
    });
  }
  async function testProviderConnection(id = aiProvider()) {
    const provider = resolveProvider(id, { baseUrl: config().get('ai.baseUrl', ''), model: config().get('ai.apiModel', '') });
    const key = await context.secrets.get(secretKey(id)) || '';
    const started = Date.now();
    try {
      await probeProvider(provider, key);
      return { ok: true, elapsed: Date.now() - started, model: provider.model };
    } catch (error) {
      return { ok: false, elapsed: Date.now() - started, model: provider.model, error: providerError(error, key, provider) };
    }
  }
  // Authorizes a VS Code model, or sends a short test request to an HTTP provider.
  async function authorizeModel() {
    if (aiProvider() !== 'vscode') {
      const provider = httpProvider();
      const apiKey = await context.secrets.get(secretKey(provider.id)) || '';
      const started = Date.now();
      const sample = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: L(`Testing ${provider.label} (${provider.model})…`, `正在测试 ${provider.label}（${provider.model}）…`,
          `${provider.label} (${provider.model}) wird getestet…`) },
        () => probeProvider(provider, apiKey)
      );
      await vscode.window.showInformationMessage(L(`AI translation is ready: ${provider.label} ${provider.model} (${((Date.now() - started) / 1000).toFixed(1)}s) → ${sample}`,
        `AI 翻译可用：${provider.label} ${provider.model}（${((Date.now() - started) / 1000).toFixed(1)} 秒）→ ${sample}`,
        `KI-Übersetzung ist bereit: ${provider.label} ${provider.model} (${((Date.now() - started) / 1000).toFixed(1)} s) → ${sample}`));
      return;
    }
    const model = configuredModelId() ? await resolveModel() : await chooseModel();
    if (!model) return;
    if (context.languageModelAccessInformation.canSendRequest(model) === true) {
      await vscode.window.showInformationMessage(L(`Translate Anywhere is authorized to use ${model.name}.`, `Translate Anywhere 已获得模型授权：${model.name}`,
        `Translate Anywhere darf jetzt ${model.name} verwenden.`));
      return;
    }
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: L(`Requesting access to ${model.name}…`, `正在请求授权并测试 ${model.name}…`,
        `Zugriff auf ${model.name} wird angefordert…`) },
      () => runModel(model, 'hello', 60000)
    );
    await vscode.window.showInformationMessage(L(`AI translation is ready: ${model.name}`, `AI 翻译已可用：${model.name}`, `KI-Übersetzung ist bereit: ${model.name}`));
  }
  async function setApiKey(id = aiProvider()) {
    if (id === 'vscode') {
      id = (await pickProvider(false)) || '';
      if (!id) return false;
    }
    const preset = PROVIDERS[id];
    const value = await prompts.input({
      title: L(`API key for ${preset.label}`, `${preset.label} de API Key`, `API-Schl\u00fcssel f\u00fcr ${preset.label}`),
      prompt: L('Stored in VS Code Secret Storage (the OS keychain), never in settings.json. Leave empty and press Enter to delete the saved key.',
        '\u4fdd\u5b58\u5728 VS Code Secret Storage \u7cfb\u7edf\u94a5\u5319\u4e32\u4e2d\uff0c\u4e0d\u4f1a\u5199\u5165 settings.json\u3002\u7559\u7a7a\u53ef\u5220\u9664\u3002',
        'Wird im VS Code Secret Storage gespeichert und nie in settings.json geschrieben.'),
      password: true,
      placeHolder: preset.keyUrl ? L(`Get a key: ${preset.keyUrl}`, `\u83b7\u53d6 Key\uff1a${preset.keyUrl}`, `Schl\u00fcssel: ${preset.keyUrl}`) : ''
    });
    if (value === undefined) return false;
    if (value.trim()) {
      await context.secrets.store(secretKey(id), value.trim());
      secretCache.set(secretKey(id), value.trim());
    } else {
      await context.secrets.delete(secretKey(id));
      secretCache.set(secretKey(id), '');
    }
    panel?.refresh();
    return true;
  }
  async function setMyMemoryEmail() {
    const stored = await context.secrets.get(myMemoryEmailSecret) || '';
    const value = await prompts.input({
      title: L('MyMemory contact email', 'MyMemory \u8054\u7cfb\u90ae\u7bb1', 'MyMemory-Kontaktadresse'),
      prompt: L('Optional. A valid contact email raises the daily MyMemory allowance from 5,000 to 50,000 characters. Stored in Secret Storage.',
        '\u53ef\u9009\u3002\u6709\u6548\u8054\u7cfb\u90ae\u7bb1\u53ef\u5c06 MyMemory \u6bcf\u65e5\u989d\u5ea6\u4ece 5,000 \u63d0\u9ad8\u5230 50,000 \u5b57\u7b26\u3002',
        'Optional. Eine g\u00fcltige Kontaktadresse erh\u00f6ht das t\u00e4gliche MyMemory-Limit auf 50.000 Zeichen.'),
      value: stored ? '' : undefined,
      placeHolder: stored ? L('Saved; enter a replacement or leave empty to remove it.', '\u5df2\u4fdd\u5b58\uff1b\u7559\u7a7a\u53ef\u5220\u9664\u3002', 'Gespeichert; leer lassen zum Entfernen.') : 'you@example.com (optional)',
      validateInput: value => !value.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) ? undefined
        : L('Enter a valid email address or leave it empty.', '\u8bf7\u8f93\u5165\u6709\u6548\u90ae\u7bb1\u6216\u7559\u7a7a\u3002', 'G\u00fcltige E-Mail-Adresse eingeben oder leer lassen.')
    });
    if (value === undefined) return;
    if (value.trim()) {
      await context.secrets.store(myMemoryEmailSecret, value.trim());
      secretCache.set(myMemoryEmailSecret, value.trim());
    } else {
      await context.secrets.delete(myMemoryEmailSecret);
      secretCache.set(myMemoryEmailSecret, '');
    }
    panel?.refresh();
  }
  // QuickPick of AI engines; switching resets the per-provider endpoint/model overrides.
  async function pickProvider(includeVsCode = true) {
    const current = aiProvider();
    const items = [
      ...(includeVsCode ? [{ id: 'vscode', label: L('VS Code language models (GitHub Copilot etc.)', 'VS Code \u8bed\u8a00\u6a21\u578b\uff08GitHub Copilot \u7b49\uff09', 'VS Code-Sprachmodelle'), description: L('no API key needed', '\u65e0\u9700 API Key', 'kein API-Schl\u00fcssel n\u00f6tig') }] : []),
      ...Object.entries(PROVIDERS).map(([id, preset]) => ({ id, label: preset.label, description: preset.model || '' }))
    ].map(item => ({ ...item, description: `${item.description || ''}${item.id === current ? L(' ? current', ' ? \u5f53\u524d', ' ? aktuell') : ''}` }));
    const picked = await prompts.pick(items, { title: L('Translate Anywhere: AI provider', 'Translate Anywhere\uff1aAI \u670d\u52a1\u5546', 'Translate Anywhere: KI-Anbieter') });
    return picked?.id;
  }
  async function switchProvider(id) {
    if (id !== 'vscode' && !Object.hasOwn(PROVIDERS, id)) throw new Error(`Unknown AI provider: ${id}`);
    const previous = aiProvider();
    if (id === previous) return;
    await saveAiProfile(previous);
    const target = vscode.ConfigurationTarget.Global;
    await config().update('ai.provider', id === 'vscode' ? undefined : id, target);
    const profile = aiProfiles()[id] || {};
    await config().update('ai.apiModel', profile.apiModel || undefined, target);
    await config().update('ai.baseUrl', profile.baseUrl || undefined, target);
    panel?.refresh();
    if (id !== 'vscode' && !PROVIDERS[id].keyOptional && !await context.secrets.get(secretKey(id))) panel?.focus('apiKeyInput');
  }
  // Model list of the HTTP provider; typing a name that is not listed is allowed.
  async function chooseApiModel() {
    const id = aiProvider();
    const preset = PROVIDERS[id];
    const current = config().get('ai.apiModel', '') || preset.model;
    const picker = prompts.createQuickPick();
    const owner = prompts.own(picker);
    picker.title = L(`Translate Anywhere: ${preset.label} model`, `Translate Anywhere\uff1a${preset.label} \u6a21\u578b`, `Translate Anywhere: ${preset.label}-Modell`);
    picker.placeholder = L('Pick a model or type any model name and press Enter', '\u9009\u62e9\u6a21\u578b\uff0c\u6216\u76f4\u63a5\u8f93\u5165\u6a21\u578b\u540d\u540e\u56de\u8f66', 'Modell ausw\u00e4hlen oder Namen eingeben und Enter dr\u00fccken');
    picker.busy = true;
    const toItems = names => [...new Set([current, preset.model, ...names].filter(Boolean))].map(name => ({ label: name }));
    picker.items = toItems([]);
    const result = owner.promise();
    picker.onDidAccept(async () => {
      const name = (picker.selectedItems[0]?.label || picker.value).trim();
      if (!name) return;
      await config().update('ai.apiModel', name === preset.model ? undefined : name, vscode.ConfigurationTarget.Global);
      await saveAiProfile(id);
      owner.settle(name);
    });
    picker.show();
    Promise.resolve().then(async () => listProviderModels({
      provider: resolveProvider(id, { baseUrl: config().get('ai.baseUrl', ''), model: current || 'any' }),
      apiKey: await context.secrets.get(secretKey(id)) || '', signal: AbortSignal.timeout(15000)
    })).then(names => { if (!owner.input) return; picker.items = toItems(names); }, error => {
      picker.placeholder = L(`Could not list models (${errorText(error)}); type a model name`, `\u65e0\u6cd5\u83b7\u53d6\u6a21\u578b\u5217\u8868\uff1a${errorText(error)}`, `Modelle nicht abrufbar: ${errorText(error)}`);
    }).finally(() => { picker.busy = false; });
    return result;
  }
  // Dictionary: a user-chosen file, the copy bundled in the offline VSIX, or a one-time download.
  const dictionaryInfo = JSON.parse(fs.readFileSync(context.asAbsolutePath('data/dictionary-source.json'), 'utf8'));
  let dictionary;
  let dictionaryPromise;
  let dictionaryAbort;
  let downloadPromise;
  let dictionaryState = { status: 'idle' };
  // After a failed automatic download, wait before retrying and warn only once per window.
  let downloadRetryAt = 0;
  const setDictionaryState = state => { dictionaryState = state; panel?.refresh(); };
  function findDictionary() {
    return locateDictionary({
      customPath: config().get('dictionary.path', '').trim(),
      bundledFile: context.asAbsolutePath('data/dictionary.json.gz'),
      storageFolder: stateFolder, sha256: dictionaryInfo.dictionarySHA256
    });
  }
  const loadDictionary = () => {
    if (dictionaryPromise) return dictionaryPromise;
    const controller = new AbortController();
    dictionaryAbort = controller;
    let tracked;
    const work = (async () => {
      let found = findDictionary();
      if (!found) {
        if (!config().get('dictionary.autoDownload', true)) {
          setDictionaryState({ status: 'missing' });
          throw new Error(L('The offline dictionary is not installed.', '离线词典尚未安装。', 'Das Offline-Wörterbuch ist nicht installiert.'));
        }
        if (Date.now() < downloadRetryAt) throw new Error(dictionaryState.error || L('Dictionary download failed.', '词典下载失败。',
          'Download des Wörterbuchs fehlgeschlagen.'));
        await fetchDictionary();
        found = findDictionary();
        if (!found) throw new Error(L('The offline dictionary is not installed.', '离线词典尚未安装。', 'Das Offline-Wörterbuch ist nicht installiert.'));
      }
      setDictionaryState({ status: 'loading', kind: found.kind, file: found.file });
      const loaded = await Dictionary.load(found.file, 'en', {
        signal: controller.signal, knownEntryCount: found.kind === 'custom' ? undefined : dictionaryInfo.entries
      });
      if (controller.signal.aborted) {
        loaded.dispose?.();
        return undefined;
      }
      const entries = found.kind === 'custom'
        ? loaded.entryCount ?? Object.keys(loaded.entries || {}).length
        : dictionaryInfo.entries;
      dictionary = loaded;
      loaded.onFailure = error => {
        if (dictionary !== loaded) return;
        dictionary = undefined;
        dictionaryPromise = undefined;
        dictionaryAbort = undefined;
        loaded.dispose(error);
        setDictionaryState({ status: 'error', error: errorText(error) });
        logError(error);
      };
      setDictionaryState({ status: 'ready', kind: found.kind, file: found.file, entries });
      output.appendLine(`Dictionary loaded (${found.kind}, ${entries} entries): ${found.file}`);
      return loaded;
    })();
    tracked = work.catch(error => {
      if (dictionaryPromise !== tracked) return undefined;
      dictionaryPromise = undefined;
      dictionaryAbort = undefined;
      if (error?.code === 'ABORT_ERR' || error?.name === 'AbortError') return undefined;
      if (dictionaryState.status !== 'missing') setDictionaryState({ status: 'error', error: errorText(error) });
      throw error;
    });
    dictionaryPromise = tracked;
    return tracked;
  };
  function releaseDictionary() {
    dictionaryAbort?.abort();
    dictionaryAbort = undefined;
    dictionary?.dispose?.();
    dictionary = undefined;
    dictionaryPromise = undefined;
  }
  function reloadDictionary() {
    releaseDictionary();
    if (server) loadDictionary().catch(logError);
    else setDictionaryState({ status: 'idle' });
  }
  // Downloads in the background with status-bar progress; lookups fall back to AI until it is ready.
  function fetchDictionary({ manual = false } = {}) {
    downloadPromise ||= vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: L('Translate Anywhere: downloading dictionary', 'Translate Anywhere：正在下载词典',
        'Translate Anywhere: Wörterbuch wird heruntergeladen') },
      async progress => {
        const custom = config().get('dictionary.downloadUrl', '').trim();
        let last = -1;
        const result = await downloadDictionary({
          storageFolder: stateFolder, sha256: dictionaryInfo.dictionarySHA256,
          mirrors: [custom, ...DEFAULT_MIRRORS],
          onProgress: ({ url, received, total }) => {
            const percent = total ? Math.floor(received * 100 / total) : -1;
            if (percent === last) return;
            last = percent;
            progress.report({ message: total ? `${percent}%` : `${(received / 1048576).toFixed(1)} MB` });
            setDictionaryState({ status: 'downloading', percent, received, url });
          }
        });
        output.appendLine(`Dictionary downloaded from ${result.url}`);
        downloadRetryAt = 0;
        return result;
      }
    ).then(result => result, error => {
      logNote(error);
      recordProblem('dictionary-download-failed', error, 'selection');
      downloadRetryAt = Date.now() + 10 * 60 * 1000;
      setDictionaryState({ status: 'error', error: errorText(error).split('\n')[0] });
      const retry = L('Retry', '重试', 'Wiederholen');
      const choose = L('Choose File…', '选择本地文件…', 'Datei auswählen…');
      const offline = L('Offline Package', '离线安装包', 'Offline-Paket');
      const report = reportIssueLabel();
      notifyProblem('dictionary-download-failed',
        L('Translate Anywhere could not download the offline dictionary (AI translation still works). Retry, pick a local dictionary file, or install the offline VSIX.',
          'Translate Anywhere 无法下载离线词典（AI 翻译仍可用）。可重试、指定本地词典文件，或安装离线版 VSIX。',
          'Translate Anywhere konnte das Offline-Wörterbuch nicht herunterladen (die KI-Übersetzung funktioniert weiterhin). Erneut versuchen, eine lokale Wörterbuchdatei auswählen oder die Offline-VSIX installieren.'),
        { userInitiated: manual, items: [retry, choose, offline, report] }).then(choice => {
        if (choice === retry) vscode.commands.executeCommand('translateAnywhere.downloadDictionary');
        if (choice === choose) vscode.commands.executeCommand('translateAnywhere.chooseDictionaryFile');
        if (choice === offline) vscode.env.openExternal(vscode.Uri.parse('https://github.com/MusingZone/vscode-translate-anywhere/releases'));
        if (choice === report) reportIssue({ code: 'dictionary-download-failed', detail: errorText(error) }).catch(logError);
      });
      throw error;
    }).finally(() => { downloadPromise = undefined; });
    return downloadPromise;
  }
  // A busy extension host right after a window opens (or takes over the bridge) can make the first load slow.
  // Wait only briefly, then answer "still loading" so the popup falls back instead of hanging on the lookup.
  const DICTIONARY_WAIT_MS = 2500;
  function withinDictionaryWait(promise) {
    let timer;
    const expired = new Promise(resolve => { timer = setTimeout(resolve, DICTIONARY_WAIT_MS); });
    return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
  }
  async function lookup(text) {
    if (dictionary) return dictionary.lookup(text);
    if (downloadPromise) return { found: false, word: text.trim(), unavailable: true, loading: true };
    // Wait briefly for a disk load; downloads and unavailable dictionaries are reported without blocking.
    const pending = loadDictionary();
    pending.catch(() => {});
    if (downloadPromise) return { found: false, word: text.trim(), unavailable: true, loading: true };
    try {
      const loaded = await withinDictionaryWait(pending);
      if (loaded) return loaded.lookup(text);
      return { found: false, word: text.trim(), unavailable: true, loading: true };
    } catch { /* reported via dictionaryState */ }
    return { found: false, word: text.trim(), unavailable: true };
  }
  // German–Chinese dictionary (HanDeDict): loaded on the first German lookup, downloaded once if not bundled.
  const germanInfo = JSON.parse(fs.readFileSync(context.asAbsolutePath('data/dictionary-de-source.json'), 'utf8'));
  let germanDictionary;
  let germanPromise;
  let germanAbort;
  let germanDownload;
  let germanRetryAt = 0;
  let germanState = { status: 'idle' };
  const setGermanState = state => { germanState = state; panel?.refresh(); };
  const findGerman = () => locateDictionary({
    bundledFile: context.asAbsolutePath('data/dictionary-de.json.gz'),
    storageFolder: stateFolder, sha256: germanInfo.dictionarySHA256, name: 'dictionary-de'
  });
  function fetchGerman() {
    germanDownload ||= vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: L('Translate Anywhere: downloading German dictionary',
        'Translate Anywhere：正在下载德汉词典', 'Translate Anywhere: Deutsch-Chinesisch-Wörterbuch wird heruntergeladen') },
      async progress => {
        let last = -1;
        const result = await downloadDictionary({
          storageFolder: stateFolder, sha256: germanInfo.dictionarySHA256, name: 'dictionary-de', mirrors: GERMAN_MIRRORS,
          onProgress: ({ url, received, total }) => {
            const percent = total ? Math.floor(received * 100 / total) : -1;
            if (percent === last) return;
            last = percent;
            progress.report({ message: total ? `${percent}%` : `${(received / 1048576).toFixed(1)} MB` });
            setGermanState({ status: 'downloading', percent, received, url });
          }
        });
        output.appendLine(`German dictionary downloaded from ${result.url}`);
        germanRetryAt = 0;
        return result;
      }
    ).then(result => result, error => {
      logNote(error);
      recordProblem('dictionary-download-failed', error, 'selection');
      germanRetryAt = Date.now() + 10 * 60 * 1000;
      setGermanState({ status: 'error', error: errorText(error).split('\n')[0] });
      throw error;
    }).finally(() => { germanDownload = undefined; });
    return germanDownload;
  }
  const loadGerman = ({ manual = false } = {}) => {
    if (germanPromise) return germanPromise;
    const controller = new AbortController();
    germanAbort = controller;
    let tracked;
    const work = (async () => {
      let found = findGerman();
      if (!found) {
        if (!manual && (!config().get('dictionary.german', true) || Date.now() < germanRetryAt)) {
          throw new Error(L('The German dictionary is not installed.', '德汉词典尚未安装。', 'Das Deutsch-Chinesisch-Wörterbuch ist nicht installiert.'));
        }
        await fetchGerman();
        found = findGerman();
        if (!found) throw new Error(L('The German dictionary is not installed.', '德汉词典尚未安装。', 'Das Deutsch-Chinesisch-Wörterbuch ist nicht installiert.'));
      }
      setGermanState({ status: 'loading', kind: found.kind });
      const loaded = await Dictionary.load(found.file, 'de', { signal: controller.signal, knownEntryCount: germanInfo.entries });
      if (controller.signal.aborted) {
        loaded.dispose?.();
        return undefined;
      }
      germanDictionary = loaded;
      loaded.onFailure = error => {
        if (germanDictionary !== loaded) return;
        germanDictionary = undefined;
        germanPromise = undefined;
        germanAbort = undefined;
        loaded.dispose(error);
        setGermanState({ status: 'error', error: errorText(error) });
        logError(error);
      };
      setGermanState({ status: 'ready', kind: found.kind, entries: germanInfo.entries });
      output.appendLine(`German dictionary loaded (${found.kind}, ${germanInfo.entries} entries): ${found.file}`);
      return germanDictionary;
    })();
    tracked = work.catch(error => {
      if (germanPromise !== tracked) return undefined;
      germanPromise = undefined;
      germanAbort = undefined;
      if (error?.code === 'ABORT_ERR' || error?.name === 'AbortError') return undefined;
      if (germanState.status !== 'error') setGermanState({ status: 'error', error: errorText(error) });
      throw error;
    });
    germanPromise = tracked;
    return tracked;
  };
  function releaseGermanDictionary() {
    germanAbort?.abort();
    germanAbort = undefined;
    germanDictionary?.dispose?.();
    germanDictionary = undefined;
    germanPromise = undefined;
  }
  function releaseDictionaries() {
    releaseDictionary();
    releaseGermanDictionary();
    setDictionaryState({ status: 'idle' });
    setGermanState({ status: 'idle' });
  }
  context.subscriptions.push({ dispose: releaseDictionaries });
  // German context: HanDeDict first. A miss on a word without umlauts (an English term inside German text, or a
  // misdetected context) falls back to the English dictionary, so English lookups behave exactly as before.
  async function lookupAny(text, language) {
    if (language !== 'de') return lookup(text);
    const german = await lookupGerman(text);
    if (german.found || german.unavailable || /[äöüß]/i.test(text)) return german;
    const english = await lookup(text);
    return english.found ? english : german;
  }
  async function lookupGerman(text) {
    const enabled = config().get('dictionary.german', true);
    if (enabled && germanDictionary) return germanDictionary.lookup(text);
    if (enabled && germanDownload) return { found: false, word: text.trim(), unavailable: true, loading: true, language: 'de' };
    if (enabled && !germanDownload) {
      // Load (or start the one-time download) without blocking: until then the UI falls back to AI.
      const pending = loadGerman();
      pending.catch(() => {});
      if (findGerman()) {
        try {
          const loaded = await withinDictionaryWait(pending);
          if (loaded) return loaded.lookup(text);
          return { found: false, word: text.trim(), unavailable: true, loading: true, language: 'de' };
        } catch { /* reported via germanState */ }
      }
      if (germanDownload) return { found: false, word: text.trim(), unavailable: true, loading: true, language: 'de' };
    }
    return { found: false, word: text.trim(), unavailable: true, language: 'de' };
  }
  const speechEnabled = () => config().get('speech.enabled', true) === true;
  // Everything the injected UI needs; it polls /status, so changes apply without a reload.
  const runtimeSettings = () => {
    const surfaces = config().get('surfaces', {}) || {};
    const shortcuts = config().get('shortcuts', {}) || {};
    return {
      targetLanguage: targetLanguage(),
      uiLanguage: uiLanguage(),
      fullPageMode: config().get('fullPage.mode', 'translationOnly'),
      autoAI: config().get('ai.autoTranslate', true),
      speechEnabled: speechEnabled(),
      translationEngine: translationEngine(),
      onlineProvider: onlineProvider(),
      onlineModelId: onlineModel(),
      onlineSourceLanguage: config().get('online.sourceLanguage', 'auto'),
      onlineAuthorized: onlineAuthorized(onlineProvider()),
      surfaces: Object.fromEntries(SURFACES.map(key => [key, surfaces[key] !== false])),
      shortcuts: {
        paragraph: typeof shortcuts.paragraph === 'string' ? shortcuts.paragraph : 'Alt+Z',
        fullPage: typeof shortcuts.fullPage === 'string' ? shortcuts.fullPage : 'Alt+W'
      },
      tip: tipActive(),
      dot: dotStyle()
    };
  };
  // Look of the selection dot. A custom image lives in globalState (a data URI would clutter settings.json).
  const DOT_DEFAULTS = { size: 7, color: '#e5484d', borderWidth: 1, borderColor: '#ffffff', opacity: 0.85, shape: 'circle', hoverThreshold: 3 };
  const DOT_NUMBERS = { size: [4, 32], borderWidth: [0, 4], opacity: [0.2, 1], hoverThreshold: [1, 12] };
  const hexColor = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  function dotStyle() {
    const get = key => config().get(`dot.${key}`, DOT_DEFAULTS[key]);
    const number = key => {
      const value = Number(get(key));
      const [min, max] = DOT_NUMBERS[key];
      return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : DOT_DEFAULTS[key];
    };
    const icon = context.globalState.get('dotIcon');
    return {
      size: number('size'), borderWidth: number('borderWidth'), opacity: number('opacity'), hoverThreshold: number('hoverThreshold'),
      color: hexColor(get('color'), DOT_DEFAULTS.color), borderColor: hexColor(get('borderColor'), DOT_DEFAULTS.borderColor),
      shape: get('shape') === 'rounded' ? 'rounded' : 'circle',
      icon: typeof icon?.data === 'string' ? icon.data : ''
    };
  }
  const DOT_ICON = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;
  const MAX_DOT_ICON = 64 * 1024;
  // Chosen with the OS file dialog. Small files are kept as they are (an animated GIF stays animated); larger raster
  // images are returned for the sidebar to scale down to 64×64 PNG, since the host has no image library.
  async function pickDotIcon() {
    const [uri] = await vscode.window.showOpenDialog({
      canSelectMany: false, openLabel: L('Use as dot', '用作小圆点', 'Als Punkt verwenden'),
      title: L('Choose an image for the selection dot', '选择小圆点使用的图片', 'Bild für den Auswahlpunkt wählen'),
      filters: { [L('Images', '图片', 'Bilder')]: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }
    }) || [];
    if (!uri) return undefined;
    const bytes = await vscode.workspace.fs.readFile(uri);
    const ext = path.extname(uri.path).slice(1).toLowerCase();
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }[ext];
    const name = path.basename(uri.path);
    if (!mime) throw new Error(L('Choose a PNG, JPG, GIF, WebP or SVG image.', '请选择 PNG、JPG、GIF、WebP 或 SVG 图片。', 'Bitte ein PNG-, JPG-, GIF-, WebP- oder SVG-Bild wählen.'));
    const data = `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
    if (ext === 'svg' || bytes.length <= 16 * 1024) {
      if (data.length > MAX_DOT_ICON) throw new Error(L('This SVG is larger than 48 KB. Choose a simpler icon or a PNG.',
        '该 SVG 超过 48 KB，请选择更简单的图标或 PNG 图片。', 'Dieses SVG ist größer als 48 KB. Bitte ein einfacheres Symbol oder ein PNG wählen.'));
      await setDotIcon(data, name);
      return undefined;
    }
    if (bytes.length > 8 * 1024 * 1024) throw new Error(L('This image is larger than 8 MB.', '图片超过 8 MB。', 'Dieses Bild ist größer als 8 MB.'));
    return { resize: data, name };
  }
  async function setDotIcon(data, name) {
    if (typeof data !== 'string' || data.length > MAX_DOT_ICON || !DOT_ICON.test(data)) {
      throw new Error(L('This image could not be used.', '无法使用这张图片。', 'Dieses Bild kann nicht verwendet werden.'));
    }
    await context.globalState.update('dotIcon', { data, name: String(name || '').slice(0, 120) });
    // Images need more room than a 7 px dot, and a white ring rarely suits them; only defaults are adjusted.
    const unset = key => config().inspect(`dot.${key}`)?.globalValue === undefined;
    if (dotStyle().size < 14) await config().update('dot.size', 16, vscode.ConfigurationTarget.Global);
    if (unset('borderWidth')) await config().update('dot.borderWidth', 0, vscode.ConfigurationTarget.Global);
    if (unset('opacity')) await config().update('dot.opacity', 1, vscode.ConfigurationTarget.Global);
  }
  async function resetDot() {
    await context.globalState.update('dotIcon', undefined);
    for (const key of Object.keys(DOT_DEFAULTS)) await config().update(`dot.${key}`, undefined, vscode.ConfigurationTarget.Global);
  }
  async function customizeDot() {
    await openSidebar('dotEditor');
  }
  // Also the target of "command:" links in the setting descriptions; only known sidebar controls can be focused.
  const SIDEBAR_TARGETS = new Set(['dotEditor', 'scParagraph', 'scFullPage', 'provider', 'modelId', 'targetLanguage', 'vocabList']);
  async function openSidebar(target) {
    await vscode.commands.executeCommand(`${SettingsPanel.viewType}.focus`);
    if (typeof target === 'string' && SIDEBAR_TARGETS.has(target)) panel?.focus(target);
  }
  // One-time hint in the translation popup that paragraph / page shortcuts exist: shown after a long selection,
  // at most three times, never twice within ten minutes, and never again once dismissed or a shortcut was used.
  const TIP_KEY = 'paragraphTip';
  function tipActive() {
    const tip = context.globalState.get(TIP_KEY, { shown: 0, last: 0, done: false });
    const shortcuts = config().get('shortcuts', {}) || {};
    if (shortcuts.paragraph === '' && shortcuts.fullPage === '') return false;
    return !tip.done && tip.shown < 3 && Date.now() - tip.last > 10 * 60 * 1000;
  }
  async function recordTip(action) {
    const tip = context.globalState.get(TIP_KEY, { shown: 0, last: 0, done: false });
    if (action === 'shown') await context.globalState.update(TIP_KEY, { ...tip, shown: tip.shown + 1, last: Date.now() });
    else if (['dismissed', 'used', 'tried'].includes(action)) await context.globalState.update(TIP_KEY, { ...tip, done: true });
  }
  // Markdown files open in the text editor by default; the preview is where reading and translating happen.
  const MARKDOWN_PREVIEW = 'vscode.markdown.preview.editor';
  const isMarkdownGlob = glob => /^(\*\*\/)?\*\.(md|markdown)$/i.test(glob);
  function markdownPreviewIsDefault() {
    const associations = vscode.workspace.getConfiguration('workbench').get('editorAssociations') || {};
    return Object.entries(associations).some(([glob, editor]) => editor === MARKDOWN_PREVIEW && isMarkdownGlob(glob));
  }
  async function setMarkdownPreviewDefault(on) {
    const workbench = vscode.workspace.getConfiguration('workbench');
    const associations = { ...(workbench.inspect('editorAssociations')?.globalValue || {}) };
    for (const glob of Object.keys(associations)) if (isMarkdownGlob(glob) && associations[glob] === MARKDOWN_PREVIEW) delete associations[glob];
    if (on) associations['*.md'] = MARKDOWN_PREVIEW;
    await workbench.update('editorAssociations', Object.keys(associations).length ? associations : undefined, vscode.ConfigurationTarget.Global);
    panel?.refresh();
    if (!on) return;
    // Files already open in a text editor keep it; offer to switch the current one right away.
    const editor = vscode.window.activeTextEditor;
    const reopen = L('Show preview now', '立即切换到预览', 'Vorschau jetzt anzeigen');
    const undo = L('Undo', '撤销', 'Rückgängig');
    const choice = await vscode.window.showInformationMessage(L(
      'Markdown files now open as a preview. To edit one, click "Show Source" in the editor title bar, or right-click its tab → Reopen Editor With… → Text Editor.',
      'Markdown 文件现在默认以预览方式打开。需要编辑时，点击编辑器右上角的“显示源”，或右键标签页 →“重新打开编辑器的方式…”→“文本编辑器”。',
      'Markdown-Dateien werden jetzt als Vorschau geöffnet. Zum Bearbeiten in der Titelleiste des Editors auf "Quelle anzeigen" klicken oder per Rechtsklick auf die Registerkarte → "Editor erneut öffnen mit…" → "Text-Editor".'),
      ...(editor?.document.languageId === 'markdown' ? [reopen] : []), undo);
    if (choice === reopen) await vscode.commands.executeCommand('vscode.openWith', editor.document.uri, MARKDOWN_PREVIEW);
    if (choice === undo) await setMarkdownPreviewDefault(false);
  }
  // Asked once, the first time a Markdown file opens as text while Markdown-preview translation is on.
  async function offerMarkdownPreview(editor) {
    const document = editor?.document;
    if (!document || document.languageId !== 'markdown' || document.uri.scheme !== 'file') return;
    if (context.globalState.get('markdownPreviewOffered') || markdownPreviewIsDefault()) return;
    if (!config().get('integration.enabled', false) || !runtimeSettings().surfaces.markdownPreview) return;
    if (path.dirname(document.uri.fsPath) === stateFolder) return;
    await context.globalState.update('markdownPreviewOffered', true);
    const always = L('Always open as preview', '总是以预览打开', 'Immer als Vorschau öffnen');
    const once = L('Preview this file', '预览此文件', 'Diese Datei als Vorschau');
    const choice = await vscode.window.showInformationMessage(L(
      'Reading Markdown? In the preview you can translate it: select text, or press {0} on a paragraph. Open .md files as a preview by default?',
      '在读 Markdown？预览模式下可以直接翻译：划词，或在段落上按 {0}。要让 .md 文件默认以预览方式打开吗？',
      'Markdown lesen? In der Vorschau können Sie übersetzen: Text markieren oder auf einem Absatz {0} drücken. .md-Dateien standardmäßig als Vorschau öffnen?')
      .replace('{0}', runtimeSettings().shortcuts.paragraph || 'Alt+Z'), always, once);
    if (choice === always) await setMarkdownPreviewDefault(true);
    if (choice === once) await vscode.commands.executeCommand('markdown.showPreview', document.uri);
  }
  // Chromium can leave a long-running VS Code process unable to register webview service workers.
  // Keep the explanation brief and non-actionable; VS Code already shows the technical error.
  let lastWorkerFailureNotice = -Infinity;
  async function explainWebviewWorkerFailure() {
    if (Date.now() - lastWorkerFailureNotice < 10 * 60 * 1000) return;
    lastWorkerFailureNotice = Date.now();
    await vscode.window.showWarningMessage(L(
      'Webview unavailable. Fully quit all VS Code windows, then reopen.',
      'Webview 无法启动。请完全退出所有 VS Code 窗口后重新打开。',
      'Webview nicht verfügbar. VS Code vollständig beenden und neu öffnen.'));
  }
  // A short practice page in the Markdown preview, written in the interface language around English sample text.
  async function openPractice() {
    if (!config().get('integration.enabled', false)) {
      await enable();
      if (!config().get('integration.enabled', false)) return;
    }
    const { paragraph, fullPage } = runtimeSettings().shortcuts;
    const key = value => value ? `**${value}**` : L('(no shortcut set)', '（未设置快捷键）', '(keine Tastenkombination)');
    const sample = [
      'Visual Studio Code is a lightweight but powerful source code editor which runs on your desktop.',
      'It comes with built-in support for JavaScript, TypeScript and Node.js and has a rich ecosystem of extensions for other languages and runtimes.',
      'Extensions let you add languages, debuggers, and tools to your installation to support your development workflow.'
    ];
    const text = [
      `# ${L('Try Translate Anywhere', '试用 Translate Anywhere', 'Translate Anywhere ausprobieren')}`, '',
      `1. ${L('**Select** a few words below, then point at the small red dot.', '**划选**下面的几个词，再把鼠标移到出现的小红点上。',
        'Ein paar Wörter unten **markieren** und dann auf den kleinen roten Punkt zeigen.')}`,
      `2. ${L(`Point at a paragraph and press ${key(paragraph)}: its translation appears in place. Press again to restore.`,
        `鼠标指向一个段落按 ${key(paragraph)}：译文直接出现在原处，再按一次恢复原文。`,
        `Auf einen Absatz zeigen und ${key(paragraph)} drücken: Die Übersetzung erscheint an Ort und Stelle. Erneut drücken stellt das Original wieder her.`)}`,
      `3. ${L(`Press ${key(fullPage)} to translate the whole page, and again to switch back.`,
        `按 ${key(fullPage)} 翻译整页，再按一次切回原文。`, `${key(fullPage)} übersetzt die ganze Seite, erneut drücken schaltet zurück.`)}`, '',
      L('The same works in Chat, Release Notes, Settings and extension pages.', 'Chat、Release Notes、设置页和扩展详情页中同样可用。',
        'Das funktioniert genauso in Chat, Release Notes, Einstellungen und auf Erweiterungsseiten.'), '',
      '---', '', '## Getting Started', '', ...sample.flatMap(line => [line, ''])
    ].join('\n');
    const file = vscode.Uri.file(path.join(stateFolder, 'try-translate-anywhere.md'));
    fs.writeFileSync(file.fsPath, text, 'utf8');
    await vscode.commands.executeCommand('markdown.showPreview', file);
  }
  // Another window may be busy starting up (e.g. after a crash restores several windows), so retry before giving up.
  async function probeSharedBridge(port = PORT) {
    let challengeStatus;
    if (port !== PORT) {
      const nonce = crypto.randomBytes(16).toString('hex');
      const challenge = await fetch(`http://127.0.0.1:${port}/status` + `?nonce=${nonce}`, {
        method: 'GET', headers: { Origin: 'vscode-file://vscode-app' }, signal: AbortSignal.timeout(3000)
      });
      challengeStatus = await challenge.json().catch(() => ({}));
      if (!challenge.ok || challengeStatus.service !== 'immersive-translate-vscode' ||
          Number(challengeStatus.port) !== port || !Number.isSafeInteger(challengeStatus.epoch) ||
          typeof challengeStatus.instance !== 'string' || !challengeStatus.instance ||
          !verifyProof(token, nonce, port, challengeStatus.epoch, challengeStatus.proof)) {
        throw Object.assign(new Error(`Port ${port} is used by an unverified program; it was left untouched.`), { foreign: false });
      }
    }
    const response = await fetch(`http://127.0.0.1:${port}/status`, {
      method: 'POST', headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': token },
      signal: AbortSignal.timeout(3000)
    });
    const status = await response.json().catch(() => ({}));
    if (!response.ok || status.service !== 'immersive-translate-vscode' ||
        (challengeStatus && (Number(status.port) !== port || Number(status.epoch) !== challengeStatus.epoch ||
          status.instance !== challengeStatus.instance))) {
      throw Object.assign(new Error(`Port ${port} is used by another program; it was left untouched.`), { foreign: port === PORT });
    }
    return status;
  }
  async function discoverSharedBridge() {
    const owner = readOwner(stateFolder);
    const preferredPort = BRIDGE_PORTS.includes(Number(owner?.port)) ? Number(owner.port) : PORT;
    const { bridge, failures } = await probeBridgeLadder(BRIDGE_PORTS, probeSharedBridge, preferredPort);
    if (bridge) return { ...bridge.status, port: bridge.port };
    const foreign = failures.find(failure => failure.port === PORT && failure.error?.foreign)?.error;
    if (foreign) throw foreign;
    throw Object.assign(new Error(`No responsive shared bridge on ${BRIDGE_PORTS.join(', ')}.`), {
      ports: failures.map(failure => failure.port)
    });
  }
  // The owner answers translations for every window, so a newer extension host must replace an older owner.
  async function requestHandover({ port = PORT, legacyFocus = false, sameVersionBuild = false } = {}) {
    const build = sameVersionBuild ? { uiHash: runtimeIdentity(), runtimeStartedAt } : {};
    const response = await fetch(`http://127.0.0.1:${port}/handover`, {
      method: 'POST',
      headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ version, ...build, ...(legacyFocus ? { focus: true } : {}) }), signal: AbortSignal.timeout(5000)
    });
    if (response.status === 404) return 'unsupported';
    const result = await response.json().catch(() => ({}));
    return response.ok && result.handover === true ? 'accepted' : 'refused';
  }
  async function retireOlderSecondaryBridges() {
    if (!server) return;
    for (const port of BRIDGE_PORTS) {
      if (port === bridgePort) continue;
      let status;
      try { status = await probeSharedBridge(port); }
      catch { continue; }
      const ownerVersion = typeof status?.version === 'string' ? status.version : '';
      const comparison = ownerVersion ? compareVersions(version, ownerVersion) : 0;
      const ownerBuild = typeof status.runtimeHash === 'string' ? status.runtimeHash : status.uiHash;
      const sameVersionBuild = comparison === 0 && ownerBuild && ownerBuild !== runtimeIdentity() &&
        (!Number.isSafeInteger(status.runtimeStartedAt) || runtimeStartedAt > status.runtimeStartedAt);
      if (!ownerVersion || (comparison <= 0 && !sameVersionBuild)) continue;
      const outcome = await requestHandover({ port, sameVersionBuild }).catch(() => 'refused');
      if (outcome === 'accepted') output.appendLine(`Retired stale ${ownerVersion} bridge on 127.0.0.1:${port}.`);
    }
  }
  function handOver(request) {
    const requester = typeof request === 'string' ? { version: request } : request;
    const comparison = compareVersions(requester.version, version);
    const sameVersionNewerBuild = comparison === 0 && requester.uiHash !== runtimeIdentity() &&
      requester.runtimeStartedAt > runtimeStartedAt;
    if (!server || (comparison <= 0 && !sameVersionNewerBuild)) return false;
    const old = server;
    server = undefined;
    speech.stop();
    sharedBridge = true;
    releaseDictionaries();
    output.appendLine(`Handing the local bridge to a window running version ${requester.version}.`);
    // Let the reply leave first; running translations finish on their open connections.
    setTimeout(() => { old.close(); old.closeIdleConnections?.(); panel?.refresh(); }, 50);
    return true;
  }
  let staleOwner = '';
  async function warnStaleOwner(ownerVersion) {
    if (staleOwner === ownerVersion) return;
    staleOwner = ownerVersion;
    panel?.refresh();
    await notifyProblem('stale-bridge', L(
      `Translate Anywhere: another VS Code window is still running the older version ${ownerVersion}, and it currently handles translations for all windows, so new settings such as the translation engine do not take effect yet. Reload every other VS Code window (Developer: Reload Window) or restart VS Code.`,
      `Translate Anywhere：另一个 VS Code 窗口仍在运行旧版本 ${ownerVersion}，目前由它为所有窗口处理翻译，所以翻译引擎等新设置暂时不会生效。请在其他每个 VS Code 窗口执行「Developer: Reload Window」，或直接重启 VS Code。`,
      `Translate Anywhere: Ein anderes VS Code-Fenster führt noch die ältere Version ${ownerVersion} aus und übernimmt die Übersetzungen für alle Fenster; neue Einstellungen wie die Übersetzungsengine wirken daher noch nicht. Laden Sie alle anderen VS Code-Fenster neu (Developer: Reload Window) oder starten Sie VS Code neu.`), { allowNonOwner: true });
  }
  let bridgeStarting;
  let refusedSameBuildOwner = '';
  let reuseLogged = false;
  function startBridge() {
    if (server) return Promise.resolve();
    bridgeStarting ||= startBridgeOnce().finally(() => { bridgeStarting = undefined; });
    return bridgeStarting;
  }
  let movedBridge;
  const frozenOwner = createFrozenDetector();
  const speech = createSpeechPlayer();
  context.subscriptions.push(speech);
  const bridgeOptions = (port = bridgePort, epoch = bridgeEpoch) => ({
    token, port, epoch, instance, dictionary: { lookup: lookupAny }, translate, vocabulary,
    // A popup may still have the previous setting until its next status refresh.
    speak: (text, lang, signal) => server && speechEnabled()
      ? speech.speak(text, lang, signal) : { cancelled: true },
    getRuntime: () => runtimeModule(downloadableRuntime()),
    onRevokeOnline: revokeOnline,
    onAuthorizeOnline: authorizeOnline,
    onOpenPanel: () => vscode.commands.executeCommand('translateAnywhere.openSidebar'),
    onHandover: handOver,
    onTip: action => recordTip(action).catch(logError),
    onFeedback: payload => writeFeedbackRequest(stateFolder, payload),
    onWebviewProblem: ({ name }) => { if (name === 'InvalidStateError') explainWebviewWorkerFailure().catch(logError); },
    isEnabled: () => config().get('integration.enabled', false),
    shouldMove: () => movedBridge,
    onRuntimeStatus: info => { rendererSwapReports++; rendererHotSwap = info.hotSwap; if (!info.hotSwap && info.hash) rendererFallbackHash = info.hash; },
    getStatus: () => ({ version, bridgeGeneration: BRIDGE_GENERATION, uiHash: runtimeIdentity(),
      runtimeHash: runtimeIdentity(), runtimeStartedAt, hotSwap: rendererHotSwap, runtimeSwapReports: rendererSwapReports, settings: runtimeSettings(), endpoints: BRIDGE_PORTS }),
    onError: logBridgeError
  });
  let rendererHotSwap = true;
  let rendererSwapReports = 0;
  let rendererFallbackHash = '';
  const listen = (port = bridgePort, epoch = bridgeEpoch) => createBridge(bridgeOptions(port, epoch));
  async function startBridgeOnce() {
    try {
      server = await listen(PORT);
      bridgePort = PORT;
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      sharedBridge = true;
      let status;
      try { status = await discoverSharedBridge(); }
      catch (probeError) {
        if (probeError.foreign && probeError.message.includes('another program')) { sharedBridge = false; throw probeError; }
        output.appendLine(`Shared bridge not responding yet (${errorText(probeError)}); takeover monitoring is active.`);
        frozenOwner.fail();
        return;
      }
      const ownerVersion = typeof status?.version === 'string' ? status.version : '';
      const comparison = ownerVersion ? compareVersions(version, ownerVersion) : 0;
      const legacyFocusHandover = comparison === 0 && status.focusHandover === true && status.bridgeGeneration !== BRIDGE_GENERATION;
      const ownerBuild = typeof status.runtimeHash === 'string' ? status.runtimeHash : (typeof status.uiHash === 'string' ? status.uiHash : '');
      const buildKey = `${ownerBuild}:${Number.isSafeInteger(status.runtimeStartedAt) ? status.runtimeStartedAt : 'legacy'}`;
      const sameVersionBuild = comparison === 0 && ownerBuild && ownerBuild !== runtimeIdentity() &&
        refusedSameBuildOwner !== buildKey && (!Number.isSafeInteger(status.runtimeStartedAt) || runtimeStartedAt > status.runtimeStartedAt);
      if (ownerVersion && (comparison > 0 || legacyFocusHandover || sameVersionBuild)) {
        let outcome = await requestHandover({ port: status.port, legacyFocus: legacyFocusHandover, sameVersionBuild }).catch(() => 'refused');
        if (outcome === 'accepted') {
          for (let attempt = 0; attempt < 10 && !server; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 100));
            try { server = await listen(status.port); bridgePort = status.port; }
            catch (listenError) { if (listenError.code !== 'EADDRINUSE') throw listenError; }
          }
        } else if (!server && comparison > 0) {
          output.appendLine(`The bridge-owning window runs older version ${ownerVersion} and refused handover.`);
          warnStaleOwner(ownerVersion).catch(logError);
        } else if (!server && sameVersionBuild) refusedSameBuildOwner = buildKey;
        if (!server) return;
        output.appendLine(`Took over the local bridge from version ${ownerVersion}.`);
      } else {
        if (staleOwner) { staleOwner = ''; panel?.refresh(); }
        if (!reuseLogged) output.appendLine('Reusing the authenticated local bridge from another VS Code window.');
        reuseLogged = true;
        frozenOwner.succeed();
        return;
      }
    }
    sharedBridge = false;
    movedBridge = undefined;
    refusedSameBuildOwner = '';
    frozenOwner.reset();
    bridgeEpoch = Math.max(bridgeEpoch, Date.now());
    writeOwner(stateFolder, { port: bridgePort, epoch: bridgeEpoch, instance, pid: process.pid, at: Date.now() });
    if (staleOwner) { staleOwner = ''; panel?.refresh(); }
    loadDictionary().catch(logError);
    const owned = server;
    context.subscriptions.push({ dispose: () => owned.close() });
    output.appendLine(`Local bridge listening on 127.0.0.1:${bridgePort}`);
    setTimeout(() => retireOlderSecondaryBridges().catch(logNote), 2000);
  }
  let takeoverLogOnce = false;
  async function takeOverFrozenOwner() {
    const previous = readOwner(stateFolder);
    if (!canTakeOver(previous)) return false;
    return withTakeoverLock(stateFolder, async () => {
      const latest = readOwner(stateFolder);
      if (!canTakeOver(latest)) return false;
      try { await discoverSharedBridge(); return false; }
      catch (error) {
        if (error.foreign && error.message.includes('another program')) return false;
      }
      for (const port of BRIDGE_PORTS) {
        try {
          bridgeEpoch = Math.max(Date.now(), Number(latest?.epoch || 0) + 1);
          bridgePort = port;
          server = await listen(port, bridgeEpoch);
          sharedBridge = false;
          movedBridge = undefined;
          frozenOwner.reset();
          writeOwner(stateFolder, { port, epoch: bridgeEpoch, instance, pid: process.pid, at: Date.now() });
          loadDictionary().catch(logError);
          const owned = server;
          context.subscriptions.push({ dispose: () => owned.close() });
          output.appendLine(`Took over a frozen bridge owner on 127.0.0.1:${port}.`);
          panel?.refresh();
          return true;
        } catch (error) { if (error.code !== 'EADDRINUSE') throw error; }
      }
      if (!takeoverLogOnce) output.appendLine('Bridge takeover skipped: every local port in the ladder is occupied.');
      takeoverLogOnce = true;
      return false;
    }) === true;
  }
  let ownerFileCheckedAt = 0;
  async function checkForStepDown() {
    if (!server || Date.now() - ownerFileCheckedAt < 2000) return;
    ownerFileCheckedAt = Date.now();
    const owner = readOwner(stateFolder);
    if (!newerOwnerWins({ instance, epoch: bridgeEpoch }, owner, BRIDGE_PORTS)) return;
    try {
      const nonce = crypto.randomBytes(16).toString('hex');
      const response = await fetch(`http://127.0.0.1:${owner.port}/status` + '?' + `nonce=${nonce}`, { headers: { Origin: 'vscode-file://vscode-app' }, signal: AbortSignal.timeout(2000) });
      const status = await response.json();
      if (!response.ok || Number(status.port) !== Number(owner.port) || status.instance !== owner.instance ||
          !Number.isSafeInteger(status.epoch) || !verifyProof(token, nonce, owner.port, status.epoch, status.proof) ||
          Number(status.epoch) < Number(owner.epoch)) return;
      movedBridge = { port: owner.port };
      const old = server;
      server = undefined;
      speech.stop();
      sharedBridge = true;
      releaseDictionaries();
      setTimeout(() => old.close(), 25);
      panel?.refresh();
      output.appendLine(`Stepping down for bridge ${owner.instance} on port ${owner.port}.`);
    } catch { /* the candidate may already be gone */ }
  }
  async function maintain(mode) {
    return withPatchLock(stateFolder, () => maintainUnlocked(mode));
  }
  async function maintainUnlocked(mode) {
    try {
      return mode === 'apply'
        ? applyPatch(vscode.env.appRoot, stateFolder, runtimeSource(), runtimeConfig())
        : restorePatch(vscode.env.appRoot, stateFolder, true);
    } catch (error) {
      if (!['EACCES', 'EPERM', 'EROFS'].includes(error.code)) throw error;
      const readOnly = readOnlyInstallReason(vscode.env.appRoot);
      if (readOnly || error.code === 'EROFS') throw new Error(readOnlyMessage(readOnly));
      if (!['win32', 'darwin', 'linux'].includes(process.platform)) throw error;
      const { message, button } = elevationText(mode);
      const consent = await vscode.window.showWarningMessage(message, { modal: true }, button);
      if (!consent) throw new Error(L('Administrator confirmation was cancelled; VS Code files were not changed.', '已取消管理员确认，未修改 VS Code 文件。',
        'Administratorbestätigung abgebrochen; VS Code-Dateien wurden nicht geändert.'));
      try {
        const result = await elevatedMaintenance({
          appRoot: vscode.env.appRoot, stateFolder, extensionRoot: context.extensionUri.fsPath,
          codeExecutable: process.execPath, mode,
          prompt: L('Translate Anywhere needs to update VS Code\'s UI files.', 'Translate Anywhere 需要更新 VS Code 的界面文件。',
            'Translate Anywhere muss die UI-Dateien von VS Code aktualisieren.')
        });
        return { ...result, elevated: true };
      } catch (elevationError) {
        if (elevationError.manualCommand) {
          const copy = L('Copy Terminal Command', '复制终端命令', 'Terminalbefehl kopieren');
          const choice = await notifyProblem('command-failed', L(
            `Translate Anywhere: ${elevationError.message}. Run the copied command in a terminal (it asks for your sudo password), then reload the window.`,
            `Translate Anywhere：${elevationError.message}。请在终端中运行已复制的命令（会要求输入 sudo 密码），然后重载窗口。`,
            `Translate Anywhere: ${elevationError.message}. Führen Sie den kopierten Befehl in einem Terminal aus (er fragt nach Ihrem sudo-Passwort) und laden Sie dann das Fenster neu.`), copy);
          if (choice === copy) await vscode.env.clipboard.writeText(elevationError.manualCommand);
          elevationError.notified = true;
        }
        throw elevationError;
      }
    }
  }
  // Apply asks for administrator permission only here; the user chooses the later reload after the Chat is idle.
  function elevationText(mode) {
    const text = platformElevationText();
    return text;
  }
  function platformElevationText() {
    if (process.platform === 'darwin') {
      return {
        message: L('The VS Code application is not writable by your user account. Confirm this one patch operation with an administrator password? No background helper is installed; VS Code updates may ask again.',
          'VS Code 应用对当前用户账户不可写。是否用管理员密码确认这一次修改？不会安装任何后台程序；VS Code 更新后可能需要再次确认。',
          'Die VS Code-Anwendung ist für Ihr Benutzerkonto nicht beschreibbar. Diesen einen Patch-Vorgang mit einem Administratorpasswort bestätigen? Es wird kein Hintergrunddienst installiert; nach VS Code-Updates wird eventuell erneut gefragt.'),
        button: L('Continue as Administrator', '以管理员身份继续', 'Als Administrator fortfahren')
      };
    }
    if (process.platform === 'linux') {
      return {
        message: L('The VS Code installation folder is owned by root (typical for .deb/.rpm installs). Confirm this one patch operation through the system authentication dialog (polkit)? No background service is installed; VS Code updates will ask again.',
          'VS Code 安装目录属于 root（.deb/.rpm 安装通常如此）。是否通过系统认证对话框（polkit）确认这一次修改？不会安装任何后台服务；VS Code 更新后需要再次确认。',
          'Der VS Code-Installationsordner gehört root (typisch für .deb/.rpm-Installationen). Diesen einen Patch-Vorgang über den Systemauthentifizierungsdialog (polkit) bestätigen? Es wird kein Hintergrunddienst installiert; nach VS Code-Updates wird erneut gefragt.'),
        button: L('Continue as Administrator', '以管理员身份继续', 'Als Administrator fortfahren')
      };
    }
    return {
      message: L('The VS Code installation folder needs administrator rights. Confirm this one patch operation through Windows UAC? No persistent admin task is created; VS Code updates will ask again.',
        'VS Code 安装目录需要管理员权限。是否通过 Windows UAC 确认这一次修改？不会创建常驻的管理员任务；VS Code 更新后需要再次确认。',
        'Der VS Code-Installationsordner erfordert Administratorrechte. Diesen einen Patch-Vorgang über die Windows-Benutzerkontensteuerung (UAC) bestätigen? Es wird keine dauerhafte Admin-Aufgabe angelegt; nach VS Code-Updates wird erneut gefragt.'),
      button: L('Continue with UAC', '通过 UAC 继续', 'Mit UAC fortfahren')
    };
  }
  function readOnlyMessage(reason) {
    if (reason === 'translocated') {
      return L('VS Code is running from a temporary read-only location (macOS App Translocation). Move "Visual Studio Code.app" to the Applications folder, start it from there and retry.',
        'VS Code 正从 macOS 的临时只读位置运行（App Translocation）。请把“Visual Studio Code.app”移到“应用程序”文件夹，从那里启动后重试。',
        'VS Code läuft von einem temporären, schreibgeschützten Ort (macOS App Translocation). Verschieben Sie "Visual Studio Code.app" in den Ordner "Programme", starten Sie es von dort und versuchen Sie es erneut.');
    }
    if (reason === 'snap' || reason === 'flatpak') {
      return L(`The ${reason === 'snap' ? 'Snap' : 'Flatpak'} package of VS Code is read-only and cannot be integrated. Install VS Code from the .deb/.rpm package or the .tar.gz archive from code.visualstudio.com instead.`,
        `VS Code 的 ${reason === 'snap' ? 'Snap' : 'Flatpak'} 包是只读的，无法集成。请改用 code.visualstudio.com 提供的 .deb/.rpm 包或 .tar.gz 压缩包安装 VS Code。`,
        `Das ${reason === 'snap' ? 'Snap' : 'Flatpak'}-Paket von VS Code ist schreibgeschützt und kann nicht integriert werden. Installieren Sie VS Code stattdessen aus dem .deb/.rpm-Paket oder dem .tar.gz-Archiv von code.visualstudio.com.`);
    }
    return L('The VS Code installation is on a read-only file system and cannot be integrated.', 'VS Code 安装位于只读文件系统上，无法集成。',
      'Die VS Code-Installation liegt auf einem schreibgeschützten Dateisystem und kann nicht integriert werden.');
  }
  async function openWorkspaceInFreshWindow() {
    const folders = vscode.workspace.workspaceFolders || [];
    if (folders.length > 1 && !vscode.workspace.workspaceFile) {
      const commands = await vscode.commands.getCommands(true);
      if (commands.includes('workbench.action.duplicateWorkspaceInNewWindow')) {
        await vscode.commands.executeCommand('workbench.action.duplicateWorkspaceInNewWindow');
        return;
      }
    }
    const resource = vscode.workspace.workspaceFile || (folders.length === 1 ? folders[0].uri : undefined);
    if (resource) {
      await vscode.commands.executeCommand('vscode.openFolder', resource, { forceNewWindow: true });
    } else {
      await vscode.commands.executeCommand('workbench.action.newWindow');
    }
  }
  async function offerActivation(message) {
    if (!vscode.window.state.focused) {
      pendingActivationMessage = message;
      patchStatus = 'Webviews ready after reopening; renderer pending a new or reloaded window';
      panel?.refresh();
      return;
    }
    pendingActivationMessage = '';
    const reload = { title: L('Reload now', '立即重载', 'Jetzt neu laden') };
    const freshWindow = { title: L('Use a new window', '改用新窗口', 'Neues Fenster verwenden') };
    const later = { title: L('Not now', '暂不处理', 'Nicht jetzt'), isCloseAffordance: true };
    const choice = await vscode.window.showInformationMessage(message, reload, freshWindow, later);
    if (choice === freshWindow) {
      await openWorkspaceInFreshWindow();
    } else if (choice === reload) {
      await vscode.commands.executeCommand('workbench.action.reloadWindow');
    }
  }
  // Patch releases stay quiet; a major/minor release summarizes the most important releases since the prior one.
  async function offerReleaseNote() {
    if (!upgradedFromZero || !releaseNotice || !config().get('notifications.releaseNotes', true) ||
        context.globalState.get(RELEASE_NOTE_SHOWN) || !vscode.window.state.focused) return;
    await new Promise(resolve => setTimeout(resolve, 100));
    await context.globalState.update(RELEASE_NOTE_SHOWN, true);
    if (panel?.view?.visible) return;
    const view = { title: L('View in sidebar', '\u5728\u4fa7\u8fb9\u680f\u67e5\u770b', 'In Seitenleiste ansehen') };
    const feedback = { title: L('Share feedback', '\u53cd\u9988\u4e00\u4e0b', 'Feedback geben') };
    const hide = { title: L("Don't show again", '\u4ee5\u540e\u4e0d\u518d\u663e\u793a', 'Nicht mehr anzeigen'), isCloseAffordance: true };
    const choice = await vscode.window.showInformationMessage(releaseNotice.toast[uiLanguage()], view, feedback, hide);
    if (choice === view) await vscode.commands.executeCommand(`${SettingsPanel.viewType}.focus`);
    else if (choice === feedback) await reportIssue();
    else if (choice === hide) await config().update('notifications.releaseNotes', false, vscode.ConfigurationTarget.Global);
  }
  async function offerInactiveCodeReload(message) {
    if (!vscode.window.state.focused) return;
    const reload = { title: L('Reload this window', '重载当前窗口', 'Dieses Fenster neu laden') };
    const later = { title: L('Not now', '暂不处理', 'Nicht jetzt'), isCloseAffordance: true };
    const choice = await vscode.window.showInformationMessage(message, reload, later);
    if (choice === reload) await vscode.commands.executeCommand('workbench.action.reloadWindow');
  }
  async function offerFullRestart(message) {
    await vscode.window.showInformationMessage(message);
  }
  async function integrate({ userInitiated = false } = {}) {
    if (!server && !sharedBridge) await startBridge();
    const result = await maintain('apply');
    // Another window (or an earlier run) may have patched after this window's UI was loaded.
    const loadedStale = !result.changed && patchedAfter(vscode.env.appRoot, stateFolder, uiLoadedBefore);
    const runtimeNeedsReload = result.runtimeChanged === true && rendererHotSwap === false && rendererFallbackHash && rendererFallbackHash !== runtimeConfig().runtimeHash;
    const rendererActivationNeeded = Boolean((result.changed && result.hadPatch !== true) ||
      result.rendererChanged || loadedStale || runtimeNeedsReload);
    if (result.browserUnsupported) {
      const message = L('Translate Anywhere: this VS Code version has an unsupported integrated browser layout. Other surfaces remain available.',
        'Translate Anywhere：当前 VS Code 的内嵌浏览器布局暂不受支持，其他界面仍可使用。',
        'Translate Anywhere: Das Layout des integrierten Browsers dieser VS Code-Version wird nicht unterstützt. Andere Oberflächen bleiben verfügbar.');
      output.appendLine(message);
      recordProblem('browser-unsupported', message, 'browser');
      const report = reportIssueLabel();
      notifyProblem('browser-unsupported', message, { userInitiated, items: [report] }).then(choice => {
        if (choice === report) return reportIssue({ code: 'browser-unsupported', detail: message });
        return undefined;
      }, logError).catch(logError);
    }
    patchStatus = rendererActivationNeeded || result.mainChanged
      ? 'Webviews ready after reopening; Chat/Settings need a new or reloaded window'
      : result.changed ? 'Updated and active; new webviews use the latest integration' : 'Installed and up to date';
    output.appendLine(patchStatus);
    panel?.refresh();
    if (userInitiated && context.globalState.get('sidebarIntroductionPending') === true && !context.globalState.get('sidebarIntroduced')) {
      await vscode.commands.executeCommand(`${SettingsPanel.viewType}.focus`);
      await context.globalState.update('sidebarIntroduced', true);
      await context.globalState.update('sidebarIntroductionPending', false);
    }
    if (result.changed && result.mainChanged) {
      await offerFullRestart(L('Translate Anywhere removed a legacy BrowserView main-process patch. After saving your work, fully quit and reopen VS Code once to unload that old in-memory code. The new integration does not modify the main process.',
        'Translate Anywhere 已移除旧版内嵌浏览器主进程补丁。保存工作后，请完整退出并重新打开 VS Code 一次，以卸载旧版已驻留内存的代码；新架构不会再修改主进程。',
        'Translate Anywhere hat einen alten BrowserView-Hauptprozess-Patch entfernt. Speichern Sie Ihre Arbeit und starten Sie VS Code einmal vollständig neu, um den alten Speicherstand zu entladen. Die neue Integration ändert den Hauptprozess nicht.'));
    } else if (rendererActivationNeeded) {
      await offerActivation(L(
        'Translate Anywhere needs a fresh renderer for this change. Reload, or use a new window while Chat is busy.',
        'Translate Anywhere 的这项变更需要新的渲染器。请重载；若 Chat 正在运行，也可以先开新窗口。',
        'Translate Anywhere benötigt für diese Änderung einen frischen Renderer. Neu laden oder bei aktivem Chat ein neues Fenster verwenden.'));
    }
    return result.mainChanged || rendererActivationNeeded;
  }
  async function enable() {
    if (!config().get('integration.enabled', false)) {
      const consent = await vscode.window.showWarningMessage(
        L('Enable the Translate Anywhere UI integration?', '启用 Translate Anywhere 界面集成？', 'UI-Integration von Translate Anywhere aktivieren?'),
        {
          modal: true,
          detail: L('This adds a reversible UI script to the local VS Code installation and keeps a backup of the original files. product.json is not changed, and VS Code is never reloaded automatically. Reload afterward for full activation, or use a new window if a Chat/Agent turn is still running. Disable and Restore removes the integration without requiring a full exit.',
            '这会在本机 VS Code 中加入可还原的界面脚本，并保留原文件备份；product.json 不会改动，也不会自动重载窗口。完成后重载即可完整启用；若 Chat/Agent 仍在运行，可以先打开新窗口。禁用并恢复会移除集成，无需完整退出。',
            'Dabei wird der lokalen VS-Code-Installation ein wiederherstellbares UI-Skript hinzugefügt und die Originaldateien werden gesichert. product.json bleibt unverändert; VS Code wird nie automatisch neu geladen. Für die vollständige Aktivierung danach neu laden oder bei laufendem Chat-/Agent-Turn ein neues Fenster verwenden. Deaktivieren & wiederherstellen entfernt die Integration, ohne VS Code vollständig zu beenden.')
        },
        L('Allow and Enable', '允许并启用', 'Zulassen und aktivieren')
      );
      if (!consent) return;
      await config().update('integration.enabled', true, vscode.ConfigurationTarget.Global);
    }
    // Never reload a user's active Chat automatically. The user picks the recommended reload or a safe alternative.
    await integrate({ userInitiated: true });
  }
  function feedbackDiagnostics() {
    let integrity;
    try {
      const inspection = inspectInstallation(vscode.env.appRoot, stateFolder);
      integrity = {
        overall: inspection.overall,
        backupsValid: inspection.backupsValid === true,
        productPristine: inspection.productChecksumsMatch === true,
        effectiveChecksumsMatch: inspection.effectiveChecksumsMatch === true
      };
    } catch (error) {
      logError(error);
      integrity = { overall: 'inspect-error' };
    }
    const engine = translationEngine();
    const translation = { engine };
    if (engine === 'online') translation.provider = onlineProvider();
    if (engine === 'ai') translation.provider = aiProvider();
    return {
      extensionVersion: version,
      vscodeVersion: vscode.version || 'unknown',
      platform: `${process.platform}-${process.arch}`,
      appHost: vscode.env.appHost || 'desktop',
      remote: vscode.env.remoteName ? 'remote' : 'local',
      uiLanguage: uiLanguage(),
      integration: {
        enabled: config().get('integration.enabled', false) === true,
        autoRepair: config().get('integration.autoRepair', true) === true,
        bridgeRole: server ? 'owner' : sharedBridge ? 'shared' : 'not-started',
        integrity
      },
      translation,
      enabledSurfaces: Object.entries(runtimeSettings().surfaces)
        .filter(([, enabled]) => enabled === true).map(([name]) => name),
      ...(lastErrorCode ? { lastErrorCode } : {})
    };
  }
  // The exact scope set VS Code's own GitHub sign-in (Copilot) already holds, so only an "Allow" prompt appears.
  const GITHUB_ISSUE_SCOPES = ['read:user', 'repo', 'user:email', 'workflow'];
  async function githubAccounts() {
    try { return await vscode.authentication?.getAccounts?.('github') || []; }
    catch (error) { logNote(error); return []; }
  }
  async function feedbackInfo() {
    const accounts = await githubAccounts();
    return {
      diagnostics: JSON.stringify(feedbackDiagnostics(), null, 2),
      account: accounts.length === 1 ? accounts[0].label : '*'
    };
  }
  // GitHub rejects very long prefilled URLs; then the full text goes to the clipboard and the page opens with a hint.
  const MAX_ISSUE_URL = 7000;
  async function sendFeedback(action, kind, text, area = '') {
    if (typeof text !== 'string' || text.length > 4000) throw new Error('Invalid feedback.');
    const draft = buildFeedbackDraft(kind, text, feedbackDiagnostics(), version, area);
    if (action === 'copy') {
      await vscode.env.clipboard.writeText(`${draft.title}\n\n${draft.body}`);
      return { ok: true };
    }
    if (action === 'open') {
      let url = feedbackBrowserUrl(draft);
      const copied = url.length > MAX_ISSUE_URL;
      if (copied) {
        await vscode.env.clipboard.writeText(draft.body);
        url = feedbackBrowserUrl({ title: draft.title, body: '<!-- The full report is on your clipboard: paste it here. -->\n' });
      }
      if (await vscode.env.openExternal(vscode.Uri.parse(url)) === false) {
        throw new Error(L('Could not open the browser.', '无法打开浏览器。', 'Der Browser konnte nicht geöffnet werden.'));
      }
      return { ok: true, copied };
    }
    if (action !== 'post') throw new Error('Unsupported feedback action.');
    const accounts = await githubAccounts();
    let session;
    try {
      session = await vscode.authentication.getSession('github', GITHUB_ISSUE_SCOPES, {
        createIfNone: { detail: L('Used once to post your feedback as a public issue. The token is not stored.',
          '仅用于一次性把反馈发布为公开 Issue，不会保存令牌。',
          'Wird einmalig zum Veröffentlichen des Feedbacks als Issue verwendet. Das Token wird nicht gespeichert.') },
        ...(accounts.length === 1 ? { account: accounts[0] } : {})
      });
    } catch (error) {
      logNote(error);
      return { ok: false, cancelled: true };
    }
    if (!session) return { ok: false, cancelled: true };
    const issue = await submitFeedbackIssue(draft, session.accessToken, version, fetch);
    return { ok: true, number: issue.number, url: issue.url };
  }
  async function reportIssue(argument) {
    let prefill;
    if (argument && typeof argument === 'object' && ERROR_CODES.includes(argument.code)) {
      const area = Object.hasOwn(AREAS, argument.area) ? argument.area : undefined;
      prefill = buildErrorPrefill({ code: argument.code, detail: argument.detail, area, lang: uiLanguage() });
      lastErrorCode = argument.code;
    }
    await vscode.commands.executeCommand(`${SettingsPanel.viewType}.focus`);
    if (prefill) panel?.prefillFeedback(prefill);
    else panel?.focus('feedbackText');
  }
  const checkFeedbackRequest = () => {
    try {
      const request = claimFeedbackRequest(stateFolder, { focused: vscode.window.state.focused === true });
      if (request) {
        if (panel) reportIssue(request).catch(logError);
        else pendingFeedbackRequest = request;
      }
    } catch (error) { logError(error); }
  };
  try {
    const watcher = fs.watch(stateFolder, (_event, file) => {
      if (!file || file.toString() === FEEDBACK_REQUEST_FILE) checkFeedbackRequest();
    });
    context.subscriptions.push({ dispose: () => watcher.close() });
  } catch (error) { logError(error); }
  checkFeedbackRequest();
  async function copyDiagnostics() {
    await vscode.env.clipboard.writeText(JSON.stringify(feedbackDiagnostics(), null, 2));
    await vscode.window.showInformationMessage(L(
      'Diagnostics copied. They contain no selected text, keys, tokens, paths or logs.',
      '诊断信息已复制，不含划选文本、Key、令牌、路径或日志。',
      'Diagnosedaten kopiert. Sie enthalten keinen markierten Text, keine Schlüssel, Token, Pfade oder Protokolle.'));
  }
  const guarded = action => async (...args) => {
    try { await action(...args); }
    catch (error) {
      patchStatus = errorText(error);
      logNote(error);
      recordProblem('command-failed', error, 'sidebar');
      panel?.refresh();
      const report = reportIssueLabel();
      const choice = error.notified ? undefined : await notifyProblem('command-failed', `Translate Anywhere: ${errorText(error)}`, { userInitiated: true, level: 'error', items: [report] });
      if (choice === report) await reportIssue({ code: 'command-failed', detail: errorText(error) });
    }
  };
  context.subscriptions.push({ dispose: () => prompts.dismiss('extension-disposed') },
    vscode.commands.registerCommand('translateAnywhere.enable', guarded(enable)),
    vscode.commands.registerCommand('translateAnywhere.authorizeOnline', guarded(authorizeOnline)),
    vscode.commands.registerCommand('translateAnywhere.revokeOnline', guarded(async () => {
      const id = onlineProvider();
      await revokeOnline(id);
      if (sharedBridge) {
        const response = await fetch(`http://127.0.0.1:${PORT}/online/revoke`, {
          method: 'POST',
          headers: { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: id }), signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) throw new Error(`Could not confirm revocation in the bridge-owning window (HTTP ${response.status}).`);
      }
    })),
    vscode.commands.registerCommand('translateAnywhere.disable', guarded(async () => {
      await config().update('integration.enabled', false, vscode.ConfigurationTarget.Global);
      const result = await maintain('restore');
      const restored = result.changed;
      patchStatus = restored
        ? 'Disabled now; disk is pristine and current loaded code is inactive'
        : 'Disabled';
      output.appendLine(patchStatus);
      panel?.refresh();
      if (restored && result.mainChanged) {
        await offerFullRestart(L(
          'A legacy Electron main-process patch was removed. Fully exit VS Code once after saving your work to unload that old code. Current releases no longer modify the main process.',
          '已移除一个旧版 Electron 主进程补丁。保存工作后，请完整退出一次 VS Code 以卸载旧代码；当前版本不再修改主进程。',
          'Ein alter Electron-Hauptprozess-Patch wurde entfernt. Nach dem Speichern VS Code einmal vollständig beenden, um den alten Code zu entladen. Aktuelle Versionen ändern den Hauptprozess nicht.'));
      } else if (restored) {
        await offerInactiveCodeReload(L('Translation is disabled now and VS Code files are pristine on disk. Existing injected code is inactive. A fresh webview/window is already clean; reload this window later, after any active Chat/Agent turn finishes, only if you want to unload the inactive code from memory.',
          '翻译已立即禁用，磁盘上的 VS Code 文件也已恢复。已加载代码会保持惰性；新开的 Webview/窗口已经是干净状态。只有想从内存中卸载惰性代码时，才需等 Chat/Agent 结束后再重载当前窗口。',
          'Die Übersetzung ist jetzt deaktiviert und die VS Code-Dateien sind auf der Festplatte wieder unverändert. Bereits geladener Code bleibt inaktiv. Neue Webviews/Fenster sind bereits sauber; dieses Fenster erst nach einem laufenden Chat-/Agent-Turn neu laden, wenn auch der inaktive Speicherstand entfernt werden soll.'));
      } else {
        await vscode.window.showInformationMessage(L('Translation disabled.', '已禁用翻译。', 'Übersetzung deaktiviert.'));
      }
    })),
    vscode.commands.registerCommand('translateAnywhere.selectModel', guarded(async () => {
      if (aiProvider() !== 'vscode') {
        if (await chooseApiModel()) await authorizeModel();
      } else if (await chooseModel()) {
        await authorizeModel();
      }
    })),
    vscode.commands.registerCommand('translateAnywhere.selectProvider', guarded(async () => {
      const id = await pickProvider();
      if (!id) return;
      await switchProvider(id);
      if (id !== 'vscode' && (PROVIDERS[id].keyOptional || await context.secrets.get(secretKey(id)))) await authorizeModel();
    })),
    vscode.commands.registerCommand('translateAnywhere.setApiKey', guarded(() => setApiKey())),
    vscode.commands.registerCommand('translateAnywhere.setMyMemoryEmail', guarded(setMyMemoryEmail)),
    vscode.commands.registerCommand('translateAnywhere.downloadDictionary', guarded(async () => {
      // A failure is already reported with recovery actions.
      try { await fetchDictionary({ manual: true }); } catch { return; }
      reloadDictionary();
      await vscode.window.showInformationMessage(L('Offline dictionary installed.', '离线词典已安装。', 'Offline-Wörterbuch installiert.'));
    })),
    vscode.commands.registerCommand('translateAnywhere.downloadGermanDictionary', guarded(async () => {
      releaseGermanDictionary();
      germanRetryAt = 0;
      await loadGerman({ manual: true });
      await vscode.window.showInformationMessage(L('German–Chinese dictionary installed.', '德汉词典已安装。', 'Deutsch-Chinesisch-Wörterbuch installiert.'));
    })),
    vscode.commands.registerCommand('translateAnywhere.chooseDictionaryFile', guarded(async () => {
      const [file] = await vscode.window.showOpenDialog({
        canSelectMany: false, title: L('Choose a Translate Anywhere dictionary (.json.gz)', '选择 Translate Anywhere 词典文件（.json.gz）',
          'Translate Anywhere-Wörterbuch auswählen (.json.gz)'),
        filters: { [L('Dictionary', '词典', 'Wörterbuch')]: ['gz'] }
      }) || [];
      if (!file) return;
      // Validate before saving the setting so a bad file never replaces a working dictionary.
      const loaded = await Dictionary.load(file.fsPath);
      try {
        const sample = loaded.sample ? await loaded.sample() : Object.values(loaded.entries || {})[0];
        if (!Array.isArray(sample)) throw new Error(L('Not a Translate Anywhere dictionary file.', '不是有效的词典文件。', 'Keine gültige Translate Anywhere-Wörterbuchdatei.'));
      } finally { loaded.dispose?.(); }
      await config().update('dictionary.path', file.fsPath, vscode.ConfigurationTarget.Global);
    })),
    vscode.commands.registerCommand('translateAnywhere.useDefaultDictionary', guarded(() =>
      config().update('dictionary.path', undefined, vscode.ConfigurationTarget.Global))),
    vscode.commands.registerCommand('translateAnywhere.showLog', () => output.show(true)),
    vscode.commands.registerCommand('translateAnywhere.reportIssue', guarded(reportIssue)),
    vscode.commands.registerCommand('translateAnywhere.copyDiagnostics', guarded(copyDiagnostics)),
    vscode.commands.registerCommand('translateAnywhere.authorizeAI', guarded(authorizeModel)),
    vscode.commands.registerCommand('translateAnywhere.tryIt', guarded(openPractice)),
    vscode.commands.registerCommand('translateAnywhere.customizeDot', guarded(customizeDot)),
    vscode.commands.registerCommand('translateAnywhere.openSidebar', target => guarded(() => openSidebar(target))()),
    vscode.commands.registerCommand('translateAnywhere.openMarkdownAsPreview', guarded(() => setMarkdownPreviewDefault(true))),
    vscode.commands.registerCommand('translateAnywhere.openMarkdownAsText', guarded(() => setMarkdownPreviewDefault(false))),
    vscode.commands.registerCommand('translateAnywhere.openSurfaceSettings', () =>
      vscode.commands.executeCommand('workbench.action.openSettings', `${SECTION}.surfaces`)),
    vscode.commands.registerCommand('translateAnywhere.openSettings', () =>
      vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${context.extension.id}`)),
    vscode.commands.registerCommand('translateAnywhere.openVocabulary', guarded(async () => {
      const file = vscode.Uri.file(path.join(stateFolder, 'vocabulary.md'));
      fs.writeFileSync(file.fsPath, vocabulary.toMarkdown(uiLanguage()), 'utf8');
      await vscode.commands.executeCommand('markdown.showPreview', file);
    })),
    vscode.commands.registerCommand('translateAnywhere.exportVocabulary', guarded(async () => {
      const target = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(path.join(require('node:os').homedir(), 'Documents', 'vocabulary.csv')),
        filters: { CSV: ['csv'] }, title: L('Export vocabulary', '导出生词本', 'Vokabelliste exportieren')
      });
      if (!target) return;
      fs.writeFileSync(target.fsPath, vocabulary.toCsv(), 'utf8');
      await vscode.window.showInformationMessage(L(`Exported ${vocabulary.list().length} entries to ${target.fsPath}`,
        `已导出 ${vocabulary.list().length} 条生词到 ${target.fsPath}`,
        `${vocabulary.list().length} Einträge nach ${target.fsPath} exportiert`));
    })),
    vscode.commands.registerCommand('translateAnywhere.removeVocabulary', guarded(async () => {
      const picked = await prompts.pick(
        vocabulary.list().map(entry => ({ label: entry.text, description: entry.translation.replace(/\s+/g, ' ').slice(0, 80) })),
        { canPickMany: true, title: L('Select vocabulary entries to remove', '选择要从生词本删除的条目',
          'Zu entfernende Einträge der Vokabelliste auswählen'), matchOnDescription: true }
      );
      if (!picked?.length) return;
      const removed = vocabulary.remove(picked.map(item => item.label));
      await vscode.window.showInformationMessage(L(`Removed ${removed} entries.`, `已从生词本删除 ${removed} 条。`, `${removed} Einträge entfernt.`));
    })),
    vscode.commands.registerCommand('translateAnywhere.status', () => {
      let installIntegrity;
      try {
        installIntegrity = inspectInstallation(vscode.env.appRoot, stateFolder);
      } catch (error) {
        installIntegrity = { overall: 'inspect-error', error: errorText(error) };
      }
      const integrityAdvice = installIntegrity.overall === 'original' && installIntegrity.productChecksumsMatch
        ? 'Disk files and product.json are pristine.'
        : installIntegrity.overall === 'patched' && installIntegrity.effectiveChecksumsMatch
          ? 'The integration patch is verified; product.json remains pristine.'
          : installIntegrity.overall === 'untracked'
            ? 'The integration has not been applied to this VS Code installation.'
            : 'Run "Translate Anywhere: Disable and Restore VS Code" or reinstall VS Code if the installation may have changed outside this extension.';
      output.appendLine(JSON.stringify({
        version, appRoot: vscode.env.appRoot, patchStatus,
        enabled: config().get('integration.enabled', false),
        autoRepair: config().get('integration.autoRepair', true),
        aiProvider: aiProvider(), dictionary: dictionaryState, germanDictionary: germanState,
        bridgeListening: !!server || sharedBridge, sharedBridge, modelId: config().get('ai.modelId', ''),
        settings: runtimeSettings(), installIntegrity, integrityAdvice
      }, null, 2));
      output.show(true);
    })
  );
  const heartbeat = setInterval(async () => {
    const timing = frozenOwner.heartbeat();
    if (timing.late) output.appendLine('Bridge heartbeat ran more than 5 s late; frozen-owner counter reset.');
    if (server) return checkForStepDown().catch(logError);
    if (!sharedBridge) return startBridge().catch(logError);
    try {
      await discoverSharedBridge();
      frozenOwner.succeed();
    } catch (probeError) {
      if (frozenOwner.fail() && await takeOverFrozenOwner()) return;
      startBridge().catch(logError);
    }
  }, 10000);
  context.subscriptions.push({ dispose: () => clearInterval(heartbeat) });
  // globalState has no change event: pick up entries synced from other computers or saved in other windows.
  const vocabularyTimer = setInterval(syncVocabulary, 30000);
  context.subscriptions.push({ dispose: () => clearInterval(vocabularyTimer) },
    vscode.window.onDidChangeWindowState(state => {
      if (state.focused) {
        checkFeedbackRequest();
        syncVocabulary();
        if (sharedBridge) startBridge().catch(logError);
        if (pendingActivationMessage) {
          const message = pendingActivationMessage;
          pendingActivationMessage = '';
          offerActivation(message).catch(logError);
        }
      }
    }));
  // Visibility changes do not fire onDidChangeChatModels. Poll only while the sidebar is
  // visible, and refresh only when the relevant profile state actually changes.
  let sidebarVisibility = '';
  const visibilityTimer = setInterval(() => {
    if (!panel?.view?.visible) return;
    hiddenModels(true);
    if (hiddenCache.source !== sidebarVisibility) {
      sidebarVisibility = hiddenCache.source;
      panel.refresh();
    }
  }, 2000);
  context.subscriptions.push({ dispose: () => clearInterval(visibilityTimer) });
  const languageLabels = context.extension.packageJSON.contributes.configuration.properties[`${SECTION}.targetLanguage`].enumItemLabels;
  // The sidebar never waits for the AI Horde model list: it renders the last result and refreshes when a load ends.
  let hordeModels = { models: [], error: '' };
  let hordeLoad;
  function loadHordeModels(force = false) {
    hordeLoad ||= onlineTranslator.listAIHordeModels({ force, signal: AbortSignal.timeout(15000) })
      .then(models => { hordeModels = { models, error: '' }; },
        error => { hordeModels = { models: hordeModels.models, error: errorText(error) }; })
      .finally(() => { hordeLoad = undefined; panel?.refresh(); });
    return hordeLoad;
  }
  const providerModelCache = new Map();
  async function loadProviderModels(id = aiProvider(), force = false) {
    const previous = providerModelCache.get(id);
    if (!force && previous) return previous.promise || previous;
    const current = { models: previous?.models || [], error: '', promise: undefined };
    current.promise = (async () => {
      let provider;
      let key = '';
      try {
        provider = resolveProvider(id, { baseUrl: config().get('ai.baseUrl', ''), model: 'any' });
        key = await readSecret(secretKey(id));
        const models = await listProviderModels({ provider, apiKey: key, signal: AbortSignal.timeout(15000) });
        return Object.assign(current, { models, error: '' , promise: undefined });
      } catch (error) {
        return Object.assign(current, { error: provider ? providerError(error, key, provider) : L('Could not resolve this provider', '\u65e0\u6cd5\u89e3\u6790\u8be5\u670d\u52a1\u5546', 'Anbieter konnte nicht aufgel\u00f6st werden'), promise: undefined });
      } finally { providerModelCache.set(id, current); panel?.refresh(); }
    })();
    providerModelCache.set(id, current);
    return current.promise;
  }
  let panelStateCache;
  function buildPanelState({
    providerId = aiProvider(), providerKey = '', hasMyMemoryEmail = false,
    vscodeModels = [], modelAuthorized = true, vocabularyRecent = [], vocabularyCount = 0,
    hasKey = !!providerKey, keyHint = providerKey ? `\u2022\u2022\u2022\u2022${providerKey.slice(-4)}` : ''
  } = {}) {
    const preset = PROVIDERS[providerId];
    const providerModels = providerModelCache.get(providerId) || { models: [], error: '' };
    const modelId = configuredModelId();
    return {
      version, uiLanguage: uiLanguage(), newUser: !upgradedFromZero, staleBridge: staleOwner,
      problemBadgeEnabled: problemBadgeEnabled(),
      problems: recentProblems.length ? (() => {
        const unseen = recentProblems.filter(problem => !problem.seen);
        const latest = recentProblems.at(-1);
        return {
          count: problemBadgeEnabled() ? unseen.length : 0,
          total: recentProblems.length,
          unseenThrough: unseen.length ? Math.max(...unseen.map(problem => problem.id)) : 0,
          latest: { code: latest.code, detail: latest.detail, count: latest.count }
        };
      })() : null,
      releaseLine: !!releaseNotice && !context.globalState.get(RELEASE_LINE_DISMISSED),
      releaseLineText: releaseNotice?.sidebar[uiLanguage()] || '',
      releaseNotifications: config().get('notifications.releaseNotes', true),
      integration: { enabled: config().get('integration.enabled', false), status: patchStatus },
      targetLanguage: targetLanguage(),
      languages: Object.keys(LANGUAGES).map((code, index) => ({ code, label: languageLabels[index] || code })),
      fullPageMode: config().get('fullPage.mode', 'translationOnly'),
      autoAI: config().get('ai.autoTranslate', true),
      speechEnabled: speechEnabled(),
      translationEngine: translationEngine(),
      onlineProvider: onlineProvider(),
      onlineModelId: onlineModel(),
      onlineModels: hordeModels.models,
      onlineModelsError: hordeModels.error,
      hasMyMemoryEmail,
      onlineSourceLanguage: config().get('online.sourceLanguage', 'auto'),
      onlineAuthorized: onlineAuthorized(onlineProvider()),
      provider: providerId,
      providers: [{ id: 'vscode', label: L('VS Code language models (Copilot…)', 'VS Code 语言模型（Copilot 等）', 'VS Code-Sprachmodelle (Copilot…)') },
        ...Object.entries(PROVIDERS).map(([id, item]) => ({ id, label: item.label }))],
      vscodeModels, modelId, modelAuthorized, benchmark,
      apiModel: config().get('ai.apiModel', ''), baseUrl: config().get('ai.baseUrl', ''),
      apiModels: providerModels.models || [], apiModelsError: providerModels.error || '',
      providerDefaults: preset ? { model: preset.model, baseUrl: preset.baseUrl, keyUrl: preset.keyUrl || '', keyOptional: !!preset.keyOptional } : null,
      hasKey, keyHint,
      dictionary: { ...dictionaryState, path: config().get('dictionary.path', ''), owner: !!server },
      germanDictionary: { ...germanState, enabled: config().get('dictionary.german', true) },
      surfaces: runtimeSettings().surfaces,
      shortcuts: runtimeSettings().shortcuts,
      markdownPreviewDefault: markdownPreviewIsDefault(),
      dot: { ...dotStyle(), iconName: context.globalState.get('dotIcon')?.name || '' },
      vocabularyCount, vocabularyRecent
    };
  }
  // Synchronous data is enough to paint a useful first frame. Slow/remote values are filled by panelState() next.
  const initialPanelState = () => {
    const providerId = aiProvider();
    const cached = panelStateCache?.provider === providerId ? panelStateCache : undefined;
    const providerSecret = secretKey(providerId);
    const providerKey = secretCache.get(providerSecret) || '';
    const keyKnown = secretCache.has(providerSecret);
    const emailKnown = secretCache.has(myMemoryEmailSecret);
    return buildPanelState({
      providerId, providerKey,
      hasKey: keyKnown ? !!providerKey : cached?.hasKey,
      keyHint: providerKey ? undefined : cached?.keyHint,
      hasMyMemoryEmail: emailKnown ? !!secretCache.get(myMemoryEmailSecret) : cached?.hasMyMemoryEmail || false,
      vscodeModels: cached?.vscodeModels, modelAuthorized: cached?.modelAuthorized,
      vocabularyRecent: cached?.vocabularyRecent, vocabularyCount: cached?.vocabularyCount
    });
  };
  // Everything the sidebar renders. Values come from settings, so the panel and the Settings UI stay in sync.
  async function panelState() {
    const providerId = aiProvider();
    const preset = PROVIDERS[providerId];
    const providerKeyPromise = preset ? readSecret(secretKey(providerId)) : Promise.resolve('');
    const myMemoryEmailPromise = readSecret(myMemoryEmailSecret);
    const modelId = configuredModelId();
    const vscodeModelState = (async () => {
      if (translationEngine() !== 'ai' || providerId !== 'vscode') return { vscodeModels: [], modelAuthorized: true };
      try {
        const advice = modelAdvice();
        const describe = (model, extra = {}) => ({
          id: model.id, name: model.name, detail: `${model.vendor} · ${model.family}`,
          recommended: advice.has(model.id) && modelTimings.get(model.id)?.status !== 'failed', timing: modelTimings.get(model.id) ?? null, ...extra
        });
        const visible = await visibleModels();
        const vscodeModels = visible.map(model => describe(model));
        // A model chosen earlier and hidden since stays listed so the selection does not silently change.
        const chosen = modelId ? visible.find(model => model.id === modelId) || await selectableModel(modelId) : undefined;
        if (modelId && !visible.some(model => model.id === modelId)) {
          vscodeModels.push(chosen ? describe(chosen, { hidden: true }) : { id: modelId, name: modelId, detail: '', missing: true, timing: null });
        }
        return { vscodeModels, modelAuthorized: !modelId || !chosen || context.languageModelAccessInformation.canSendRequest(chosen) === true };
      } catch (error) {
        logNote(error);
        return { vscodeModels: [], modelAuthorized: true };
      }
    })();
    const [providerKey, hasMyMemoryEmail, modelState] = await Promise.all([
      providerKeyPromise, myMemoryEmailPromise, vscodeModelState
    ]);
    if (preset && translationEngine() === 'ai' && (providerKey || preset.keyOptional)) loadProviderModels(providerId).catch(logNote);
    if (translationEngine() === 'online' && onlineProvider() === 'aihorde' && !hordeModels.models.length && !hordeModels.error) {
      loadHordeModels();
    }
    const entries = vocabulary.list();
    // Enough for the sidebar's expandable list; the full list opens in an editor.
    const vocabularyRecent = entries.slice(0, 100).map(entry => ({
      text: entry.text.slice(0, 80), phonetic: (entry.phonetic || '').slice(0, 40),
      translation: (entry.translation || '').replace(/\s+/g, ' ').slice(0, 120)
    }));
    return panelStateCache = buildPanelState({
      providerId, providerKey, hasMyMemoryEmail: !!hasMyMemoryEmail,
      vscodeModels: modelState.vscodeModels, modelAuthorized: modelState.modelAuthorized,
      vocabularyRecent, vocabularyCount: entries.length
    });
  }
  // Sidebar speed test: progress and results reach the panel through its state, so they survive the view being hidden.
  let benchmark = null;
  async function benchmarkModels() {
    if (benchmark) return;
    const list = await visibleModels();
    benchmark = { done: 0, total: 0 };
    panel.refresh();
    try {
      await measureModels(list, (done, total, phase) => { benchmark = { done, total, phase: phase || 'speed' }; panel.refresh(); });
    } finally {
      benchmark = null;
      panel.refresh();
    }
  }
  const PANEL_KEYS = /^(targetLanguage|translation\.engine|online\.(provider|modelId|sourceLanguage)|fullPage\.mode|speech\.enabled|ai\.(autoTranslate|provider|modelId|apiModel|baseUrl)|notifications\.releaseNotes|surfaces\.\w+|shortcuts\.(paragraph|fullPage)|dot\.(size|color|borderWidth|borderColor|opacity|shape|hoverThreshold))$/;
  panel = new SettingsPanel(context, {
    state: panelState,
    initialState: initialPanelState,
    onMessage: () => prompts.dismiss('sidebar'),
    visibilityChanged: visible => { if (!visible) prompts.dismiss('panel-hidden'); },
    update: async (key, value) => {
      if (!PANEL_KEYS.test(key)) throw new Error(`Unsupported setting: ${key}`);
      const choices = { 'speech.enabled': [true, false], 'translation.engine': ['ai', 'online', 'offline'], 'online.provider': Object.keys(ONLINE_PROVIDERS),
        'online.sourceLanguage': ['auto', ...ONLINE_LANGUAGES] };
      if (choices[key] && !choices[key].includes(value)) throw new Error(`Invalid value for ${key}`);
      if (key === 'online.modelId' && value && !hordeModels.models.some(model => model.id === value)) {
        throw new Error(`Invalid value for ${key}`);
      }
      if (key === 'ai.provider') return switchProvider(value);
      if (key === 'ai.apiModel' || key === 'ai.baseUrl') {
        await config().update(key, value === '' || value === null ? undefined : value, vscode.ConfigurationTarget.Global);
        await saveAiProfile(aiProvider());
        providerModelCache.delete(aiProvider());
        return;
      }
      if (key.startsWith('dot.')) {
        const name = key.slice(4);
        let next;
        if (DOT_NUMBERS[name]) {
          const [min, max] = DOT_NUMBERS[name];
          const number = Number(value);
          if (!Number.isFinite(number)) throw new Error(`Invalid value for ${key}`);
          next = Math.round(Math.min(max, Math.max(min, number)) * 100) / 100;
        } else if (name === 'shape') next = value === 'rounded' ? 'rounded' : 'circle';
        else next = hexColor(value, undefined);
        if (next === undefined) throw new Error(`Invalid value for ${key}`);
        return config().update(key, next === DOT_DEFAULTS[name] ? undefined : next, vscode.ConfigurationTarget.Global);
      }
      if (key.startsWith('surfaces.') || key.startsWith('shortcuts.')) {
        const [group, name] = key.split('.');
        if (group === 'shortcuts') return config().update(`shortcuts.${name}`, value, vscode.ConfigurationTarget.Global);
        const surfaces = { ...runtimeSettings().surfaces, [name]: !!value };
        return config().update('surfaces', surfaces, vscode.ConfigurationTarget.Global);
      }
      return config().update(key, value === '' || value === null ? undefined : value, vscode.ConfigurationTarget.Global);
    },
    command: (id, ...args) => vscode.commands.executeCommand(id, ...args),
    listModels: async () => (await loadProviderModels(aiProvider(), true)).models,
    setKey: async (id, key) => {
      if (!Object.hasOwn(PROVIDERS, id)) throw new Error(`Unknown AI provider: ${id}`);
      const value = String(key || '').trim();
      if (!value) return;
      await context.secrets.store(secretKey(id), value);
      secretCache.set(secretKey(id), value);
      providerModelCache.delete(id);
      panel?.refresh();
    },
    clearKey: async id => {
      if (!Object.hasOwn(PROVIDERS, id)) throw new Error(`Unknown AI provider: ${id}`);
      await context.secrets.delete(secretKey(id));
      secretCache.set(secretKey(id), '');
      providerModelCache.delete(id);
      panel?.refresh();
    },
    testProvider: () => testProviderConnection(aiProvider()),
    refreshOnlineModels: async () => {
      await loadHordeModels(true);
      if (hordeModels.error) throw new Error(hordeModels.error);
      return hordeModels.models;
    },
    benchmark: benchmarkModels,
    pickDotIcon, setDotIcon, resetDot,
    removeDotIcon: () => context.globalState.update('dotIcon', undefined),
    openExternal: url => vscode.env.openExternal(vscode.Uri.parse(url)),
    feedbackInfo, sendFeedback,
    reportProblem: () => {
      const latest = recentProblems.at(-1);
      return latest ? reportIssue(latest) : undefined;
    },
    dismissProblems: () => { recentProblems.length = 0; },
    markProblemsSeen: through => {
      const boundary = Number(through) || 0;
      for (const problem of recentProblems) if (problem.id <= boundary) problem.seen = true;
    },
    setProblemBadge: enabled => config().update('feedback.problemBadge', !!enabled, vscode.ConfigurationTarget.Global),
    dismissReleaseLine: () => RELEASE_LINE_DISMISSED
      ? context.globalState.update(RELEASE_LINE_DISMISSED, true)
      : undefined
  });
  if (pendingFeedbackRequest) {
    const pending = pendingFeedbackRequest;
    pendingFeedbackRequest = undefined;
    reportIssue(pending).catch(logError);
  } else {
    checkFeedbackRequest();
  }
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(SettingsPanel.viewType, panel, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (!event.affectsConfiguration(SECTION)) return;
      if ((event.affectsConfiguration(SECTION + '.integration.enabled') && !config().get('integration.enabled', false)) ||
          (event.affectsConfiguration(SECTION + '.speech.enabled') && !speechEnabled())) speech.stop();
      if (['translation.engine', 'ai.provider', 'online.provider'].some(key => event.affectsConfiguration(`${SECTION}.${key}`))) prompts.dismiss('settings-changed');
      if ((event.affectsConfiguration(`${SECTION}.ai.apiModel`) || event.affectsConfiguration(`${SECTION}.ai.baseUrl`))) saveAiProfile(aiProvider()).catch(logError);
      if (['translation.engine', 'online', 'targetLanguage'].some(key => event.affectsConfiguration(`${SECTION}.${key}`))) cancelOnline();
      if (event.affectsConfiguration(`${SECTION}.dictionary.path`)) reloadDictionary();
      if (event.affectsConfiguration(`${SECTION}.ai`) || event.affectsConfiguration(`${SECTION}.targetLanguage`)) aiCache.clear();
      if (['ai.provider', 'ai.modelId', 'translation.engine'].some(key => event.affectsConfiguration(`${SECTION}.${key}`))) scheduleDefaultModel();
      panel.refresh();
    }),
    context.secrets.onDidChange(event => { secretCache.delete(event.key); panel.refresh(); }),
    context.languageModelAccessInformation.onDidChange(() => panel.refresh()),
    vscode.lm.onDidChangeChatModels(() => { hiddenCache.at = 0; panel.refresh(); scheduleDefaultModel(); }),
    vscode.window.onDidChangeActiveTextEditor(editor => offerMarkdownPreview(editor).catch(logError)),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('workbench.editorAssociations')) panel.refresh();
    })
  );
  scheduleDefaultModel(3000);
  // Not awaited or run in this activation turn: integration can wait on a lock, a consent dialog, UAC or a
  // notification, and VS Code cannot resolve this extension's views until activate() returns.
  setTimeout(() => startup().catch(logError), 0);
  async function startup() {
    syncVocabulary();
    try {
      for (const root of pruneStaleStates(stateFolder)) output.appendLine(`Removed backups of a VS Code version that is no longer installed: ${root}`);
    } catch (error) { logError(error); }
    try {
      await startBridge();
      if (config().get('integration.enabled', false)) {
        const needsActivation = config().get('integration.autoRepair', true) ? await integrate() : false;
        if (!needsActivation) await offerReleaseNote();
      } else if (!context.globalState.get('welcomeShown')) {
        await context.globalState.update('welcomeShown', true);
        const action = L('Enable…', '启用…', 'Aktivieren…');
        const choice = await vscode.window.showInformationMessage(
          L('Translate Anywhere: select text in Chat, Markdown preview, Release Notes or Settings and hover the red dot to translate. Enable the UI integration to start.',
            'Translate Anywhere：在 Chat、Markdown 预览、Release Notes、设置页中划词并悬停红点即可翻译。启用界面集成后开始使用。',
            'Translate Anywhere: Markieren Sie Text in Chat, Markdown-Vorschau, Release Notes oder Einstellungen und zeigen Sie auf den roten Punkt, um ihn zu übersetzen. Aktivieren Sie zuerst die UI-Integration.'),
          action);
        if (choice === action) await guarded(enable)();
      } else {
        await offerReleaseNote();
      }
    } catch (error) {
      patchStatus = errorText(error);
      logNote(error);
      recordProblem('integration-failed', error, 'sidebar');
      panel?.refresh();
      const report = reportIssueLabel();
      const choice = await notifyProblem('integration-failed', L(
        `Translate Anywhere could not integrate automatically: ${errorText(error)}. Nothing was overwritten; run "Translate Anywhere: Enable / Repair Integration" to retry.`,
        `Translate Anywhere \u81ea\u52a8\u96c6\u6210\u5931\u8d25\uff1a${errorText(error)}\u3002\u672a\u5f3a\u884c\u8986\u76d6\uff1b\u8fd0\u884c Enable / Repair \u68c0\u67e5\u6743\u9650\u6216\u517c\u5bb9\u6027\u3002`,
        `Translate Anywhere konnte nicht automatisch integriert werden: ${errorText(error)}. Es wurde nichts \u00fcberschrieben; f\u00fchren Sie "Translate Anywhere: Enable / Repair Integration" aus, um es erneut zu versuchen.`),
        { level: 'error', items: [report] });
      if (choice === report) await reportIssue({ code: 'integration-failed', detail: errorText(error) });
    }
  }
}
module.exports = { activate };
