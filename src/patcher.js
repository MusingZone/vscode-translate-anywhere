'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { installBrowserRelay } = require('./browser-relay');
const { STUB_VERSION, installRuntimeStub } = require('./stub');
const RUNTIME_ABI = 'v1';

const BEGIN = '/* IMMERSIVE_TRANSLATE_BEGIN */';
const END = '/* IMMERSIVE_TRANSLATE_END */';
const digest = text => crypto.createHash('sha256').update(text).digest('hex');
// Static layout changes must invalidate old patch state. Runtime code intentionally stays outside this hash
// because it is downloaded and hot-swapped without rewriting VS Code; patcher/stub changes cannot be hot-swapped.
const STATIC_PATCH_IDENTITY = `${STUB_VERSION}:${RUNTIME_ABI}:${digest([
  fs.readFileSync(__filename, 'utf8'), installRuntimeStub.toString(), installBrowserRelay.toString()
].join('\n')).slice(0, 16)}`;
// vscode.env.appRoot reports "c:\..." while other callers pass "C:\..."; state is keyed by this path.
const normalizeRoot = root => path.resolve(root).replace(/^[a-z]:/, drive => drive.toUpperCase());
const pathsFor = root => ({
  bundle: path.join(root, 'out', 'vs', 'workbench', 'workbench.desktop.main.js'),
  html: path.join(root, 'out', 'vs', 'code', 'electron-browser', 'workbench', 'workbench.html'),
  loader: path.join(root, 'out', 'vs', 'code', 'electron-browser', 'workbench', 'workbench.js'),
  webview: path.join(root, 'out', 'vs', 'workbench', 'contrib', 'webview', 'browser', 'pre', 'index.html'),
  browserMain: path.join(root, 'out', 'mainImpl.js'),
  browserPreload: path.join(root, 'out', 'vs', 'platform', 'browserView', 'electron-browser', 'preload-browserView.js'),
  product: path.join(root, 'product.json'),
  // The Agents window (VS Code 1.146+) is a separate renderer with its own page, loader and bundle.
  sessionsBundle: path.join(root, 'out', 'vs', 'sessions', 'sessions.desktop.main.js'),
  sessionsHtml: path.join(root, 'out', 'vs', 'sessions', 'electron-browser', 'sessions.html'),
  sessionsLoader: path.join(root, 'out', 'vs', 'sessions', 'electron-browser', 'sessions.js')
});
// Absent in VS Code versions without the Agents window; those installations are patched without them.
const OPTIONAL = new Set(['sessionsBundle', 'sessionsHtml', 'sessionsLoader', 'browserMain', 'browserPreload']);
const KIND = { sessionsBundle: 'bundle', sessionsHtml: 'html', sessionsLoader: 'loader' };
// VS Code's integrity check: base64 SHA-256 without padding, compared to product.json "checksums".
const vscodeChecksum = text => crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('base64').replace(/=+$/, '');
const CHECKSUMMED = {
  bundle: 'vs/workbench/workbench.desktop.main.js',
  html: 'vs/code/electron-browser/workbench/workbench.html',
  loader: 'vs/code/electron-browser/workbench/workbench.js',
  sessionsBundle: 'vs/sessions/sessions.desktop.main.js',
  sessionsHtml: 'vs/sessions/electron-browser/sessions.html',
  sessionsLoader: 'vs/sessions/electron-browser/sessions.js'
};
// "Reload Window" keeps the renderer process, which serves module scripts from its in-memory cache by URL, so a
// reload would keep running the previously loaded bundle. Versioned URLs make every new patch load fresh.
const STAMP = /\?imt=[0-9a-f]+/g;
const BROWSER_SERVICE = /this\.cdpService=([A-Za-z_$][\w$]*);this\.browserViewService=([A-Za-z_$][\w$]*);/g;
const BROWSER_HOOK =
  'globalThis.__imtBrowserServices={cdp:this.cdpService,browsers:this.browserViewService};' +
  'globalThis.__imtInstallBrowserRelay?.(globalThis.__imtBrowserServices);';
const LEGACY_BROWSER_MAIN_ATTACH =
  /\(globalThis\.__imtAttachBrowserMain\?\.\(([$\w]+)\.ipc\),((?:[$\w]+)\.ipc\.on\(["']vscode:browserView:keydown["'],(?:[$\w]+)\))\)/g;
// Per window type: how the page loads its loader, how the loader imports the bundle, and where product.json is
// relative to the page.
const WINDOWS = {
  workbench: {
    keys: { bundle: 'bundle', html: 'html', loader: 'loader' },
    loaderScript: /(src="\.\/workbench\.js)(")/,
    bundleImport: /("vs\/workbench\/workbench\.desktop\.main\.js)(")/,
    product: '../../../../../product.json'
  },
  sessions: {
    keys: { bundle: 'sessionsBundle', html: 'sessionsHtml', loader: 'sessionsLoader' },
    loaderScript: /(src="\.\/sessions\.js)(")/,
    bundleImport: /("vs\/sessions\/sessions\.desktop\.main\.js)(")/,
    product: '../../../../product.json'
  }
};
const withoutChecksums = text => text.replace(/"checksums"\s*:\s*\{[^}]*\}/, '');
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// product.json stays pristine. Old renderer windows keep their in-memory pristine checksums, while a newly
// loaded patched renderer verifies all unmodified files and deliberately excludes the files this extension
// owns (those are verified against patch state by the extension host). This lets a new renderer coexist with
// an active old Chat window and makes restore unable to leave the "installation corrupt" warning behind.
const FRESH = '(await globalThis.__imtFreshChecksums?.())||';
const FRESH_NULLISH = '(await globalThis.__imtFreshChecksums?.())??';
const ISPURE =
  /(async\s+_isPure\s*\(\s*\)\s*\{[^}]*?\b(?:let|const|var)\s+[$\w]+\s*=\s*\(?\s*)(this\.productService\.checksums(?:\s*(\|\||\?\?)\s*\{\s*\})?)(?=\s*\)?\s*[,;}])/;
const PATCHED_PATHS = JSON.stringify(Object.values(CHECKSUMMED));
const freshHelper = product => `globalThis.__imtFreshChecksums=async()=>{try{` +
  `const r=await fetch(new URL('${product}',location.href),{cache:'no-store'});` +
  `const p=r.ok?await r.json():null;if(!p?.checksums||typeof p.checksums!=='object')return null;` +
  `const checksums={...p.checksums};for(const path of ${PATCHED_PATHS})delete checksums[path];return checksums}catch{return null}};`;
// Removes exactly what patchSources adds, so "only our patch differs" can be verified against the backup.
function withoutOurPatch(key, text, endpoint) {
  key = KIND[key] || key;
  const block = new RegExp(`\\n${escapeRegExp(BEGIN)}[\\s\\S]*?${escapeRegExp(END)}\\n`, 'g');
  if (key === 'bundle') return text.replace(block, '')
    .split(FRESH).join('').split(FRESH_NULLISH).join('').split(BROWSER_HOOK).join('')
    .split('globalThis.__imtBrowserServices={cdp:this.cdpService,browsers:this.browserViewService};' +
      'globalThis.__imtInstallBrowserRelay?.(globalThis.__imtBrowserServices);').join('');
  if (key === 'html') {
    const endpoints = Array.isArray(endpoint) ? endpoint : [endpoint];
    for (const item of endpoints) text = text.replace(` ${item}`, '');
    return text.replace(/connect-src([^;]+);/, match => match.replace(/\s+;/, ';')).replace(STAMP, '');
  }
  if (key === 'loader') return text.replace(STAMP, '');
  if (key === 'browserMain') return text.replace(block, '')
    .replace(LEGACY_BROWSER_MAIN_ATTACH, '$2')
    .replace(/\(globalThis\.__imtAttachBrowser\((\w+)\),(\w+\.ipc\.on\("vscode:browserView:keydown",\w+\))\)/g, '$2');
  if (key === 'browserPreload') return text.replace(block, '');
  if (key === 'webview') {
    const endpoints = Array.isArray(endpoint) ? endpoint : [endpoint];
    for (const item of endpoints) text = text.replace(` ${item}`, '');
    return text.replace(block, '').replace(/connect-src[^;]*; /, '').replace(/script-src blob: /, 'script-src ').replace(/'sha256-[A-Za-z0-9+/=]+'/g, "'sha256'");
  }
  return withoutChecksums(text);
}

// Serializes patching across VS Code windows (each runs its own extension host). The holder keeps the lock fresh
// while it waits for the user (consent dialog, UAC), so other windows wait instead of treating it as abandoned.
async function withPatchLock(stateFolder, action, { timeoutMs = 600000, staleMs = 60000 } = {}) {
  fs.mkdirSync(stateFolder, { recursive: true });
  const lock = path.join(stateFolder, 'patch.lock');
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > staleMs) { fs.unlinkSync(lock); continue; }
      } catch { continue; }
      if (Date.now() > deadline) throw new Error('Another VS Code window is still patching; try again shortly.');
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
  const keepAlive = setInterval(() => {
    try { const now = new Date(); fs.utimesSync(lock, now, now); } catch { /* removed */ }
  }, staleMs / 4);
  keepAlive.unref?.();
  try { return await action(); }
  finally {
    clearInterval(keepAlive);
    try { fs.unlinkSync(lock); } catch { /* already removed */ }
  }
}

// Patch identity is deliberately independent of runtime contents: downloaded code can hot-swap in place.
const runtimeModule = runtime => `export const runtime = (\n${runtime}\n); export async function start(config, host) { return runtime(config, undefined, host); }`;
// Legacy state only has "<stub>:<abi>..." as patchIdentity. The explicit renderer identity lets future
// webview-only repairs update without a reload while real stub/relay changes still require a fresh renderer.
const rendererIdentity = () => digest([
  STUB_VERSION, RUNTIME_ABI, installRuntimeStub.toString(), installBrowserRelay.toString(),
  BROWSER_SERVICE.source, BROWSER_HOOK, FRESH, FRESH_NULLISH, ISPURE.source
].join('\n')).slice(0, 16);
const patchConfig = ({ endpoint, endpoints = [], token, runtime, version }) => {
  const ladder = [...new Set([...(endpoints || []), endpoint].filter(Boolean))];
  const module = runtimeModule(runtime);
  return { endpoint, endpoints: ladder, token, uiHash: digest(STATIC_PATCH_IDENTITY).slice(0, 16),
    embeddedHash: digest(module), runtimeHash: digest(module), patchIdentity: STATIC_PATCH_IDENTITY,
    rendererPatchIdentity: rendererIdentity(),
    ...(version ? { version } : {}) };
};
// True when this installation's patched files were written after `since` (ms), i.e. a renderer started before
// that moment is still running the unpatched (or previously patched) UI.
function patchedAfter(root, stateFolder, since) {
  root = normalizeRoot(root);
  const stateFile = path.join(stateFolder, `patch-${digest(root).slice(0, 16)}.json`);
  try {
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    return Object.values(state.files).some(record => fs.statSync(record.file).mtimeMs > since);
  } catch { return false; }
}

// Each VS Code update installs into a new folder; backups of folders that no longer exist are dead weight (~20 MB each).
function pruneStaleStates(stateFolder) {
  const removed = [];
  let names;
  try { names = fs.readdirSync(stateFolder); } catch { return removed; }
  for (const name of names.filter(file => /^patch-[0-9a-f]{16}\.json$/.test(file))) {
    const stateFile = path.join(stateFolder, name);
    let state;
    try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { continue; }
    if (!state?.root || fs.existsSync(state.root)) continue;
    // An unplugged drive or offline share is not an uninstalled version: its install folder must still be there.
    if (!fs.existsSync(path.resolve(state.root, '..', '..', '..'))) continue;
    const prefix = name.slice('patch-'.length, -'.json'.length);
    for (const file of names.filter(other => other.startsWith(`${prefix}-`) && other.endsWith('.original'))) {
      try { fs.unlinkSync(path.join(stateFolder, file)); } catch { /* best effort */ }
    }
    try { fs.unlinkSync(stateFile); removed.push(state.root); } catch { /* best effort */ }
  }
  return removed;
}

function addConnectSource(html, endpoint) {
  const sources = Array.isArray(endpoint) ? endpoint : [endpoint];
  let count = 0;
  const result = html.replace(/connect-src(\s+)([^;"]+)(;)/g, (match, space, existing, end) => {
    count++;
    return `connect-src${space}${existing} ${sources.join(' ')}${end}`;
  });
  if (count !== 1) throw new Error('Unsupported workbench CSP: expected exactly one connect-src directive');
  return result;
}

// Injects the runtime into one window type's bundle, allows the bridge in its page CSP and versions its URLs.
function patchWindow(window, originals, block, config) {
  const { keys } = window;
  let source = originals[keys.bundle];
  if ([...source.matchAll(BROWSER_SERVICE)].length === 1) {
    source = source.replace(BROWSER_SERVICE, match => match + BROWSER_HOOK);
  }
  if (!source.includes('Copyright (C) Microsoft Corporation')) throw new Error('Unsupported workbench bundle');
  const html0 = originals[keys.html];
  let checksummed = false;
  if (typeof originals.product !== 'string') throw new Error('Unsupported product.json layout; installation left unchanged');
  let checksums;
  try { checksums = JSON.parse(originals.product).checksums || {}; }
  catch { throw new Error('Unsupported product.json layout; installation left unchanged'); }
  checksummed = Object.hasOwn(checksums, CHECKSUMMED[keys.bundle]);
  const bundleSource = checksummed
    ? source.replace(ISPURE, (_all, prefix, checksums, operator) =>
      `${prefix}${operator === '??' ? FRESH_NULLISH : FRESH}${checksums}`)
    : source;
  if (checksummed && bundleSource === source) {
    throw new Error('Unsupported VS Code integrity-check layout; installation left unchanged');
  }
  const bundleBlock = bundleSource === source ? block : block.replace(`${BEGIN}\n`, `${BEGIN}\n${freshHelper(window.product)}\n`);
  const bundle = bundleSource + '\n' + bundleBlock + '\n';
  let html = addConnectSource(html0, config.endpoints || config.endpoint);
  let loader = originals[keys.loader];
  // Both URLs must change together: a fresh loader is only fetched if the page references it under a new URL.
  const countOf = (text, pattern) => (text.match(new RegExp(pattern.source, 'g')) || []).length;
  if (loader !== undefined && countOf(html, window.loaderScript) === 1 && countOf(loader, window.bundleImport) === 1) {
    const stamp = `?imt=${digest(bundle).slice(0, 12)}`;
    html = html.replace(window.loaderScript, `$1${stamp}$2`);
    loader = loader.replace(window.bundleImport, `$1${stamp}$2`);
  }
  const patched = { [keys.bundle]: bundle, [keys.html]: html };
  if (loader !== undefined) patched[keys.loader] = loader;
  return patched;
}

function patchSources(originals, runtime, config) {
  const relay = `;(${installBrowserRelay.toString()})(globalThis,${JSON.stringify(config)},(${runtime}));`;
  const swapRelay = `(runtime,nextConfig=${JSON.stringify(config)}) => {` +
    ` globalThis.__imtDisposeBrowserRelay?.();` +
    ` (${installBrowserRelay.toString()})(globalThis,nextConfig,runtime);` +
    ` }`;
  const block = `${BEGIN}\n;(${installRuntimeStub.toString()})(${JSON.stringify(config)},(${runtime}),${swapRelay});\n${relay}\n${END}`;
  const patched = patchWindow(WINDOWS.workbench, originals, block, config);
  if (originals.sessionsBundle !== undefined && originals.sessionsHtml !== undefined) {
    // Best effort: an Agents window layout this version does not recognize stays untouched.
    try { Object.assign(patched, patchWindow(WINDOWS.sessions, originals, block, config)); }
    catch { /* keep the Agents window files as they are */ }
  }
  for (const key of ['sessionsBundle', 'sessionsHtml', 'sessionsLoader']) {
    if (patched[key] === undefined && originals[key] !== undefined) patched[key] = originals[key];
  }
  const pattern = /(<script async type="module">)([\s\S]*?)(<\/script>)/g;
  const scripts = [...originals.webview.matchAll(pattern)];
  if (scripts.length !== 1 || !originals.webview.includes("const getActiveFrame =")) {
    throw new Error('Unsupported webview preload layout; installation left unchanged');
  }
  const workerOption = /^[ \t]*const disableServiceWorker = searchParams\.has\('disableServiceWorker'\);$/gm;
  if ([...scripts[0][2].matchAll(workerOption)].length !== 1) {
    throw new Error('Unsupported webview service-worker layout; installation left unchanged');
  }
  // Our only webview is self-contained; VS Code's worker-free mode avoids an unnecessary failure point.
  // Other webviews keep their worker. A Chromium registration failure (microsoft/vscode#125993) is only recorded so the
  // runtime can explain it; VS Code still receives the very same promise.
  const workerFree = `${BEGIN}\nif (searchParams.get('extensionId')?.toLowerCase() === 'musingzone.vscode-translate-anywhere') {\n` +
    `  searchParams.set('disableServiceWorker', 'true');\n` +
    `} else if (typeof navigator !== 'undefined' && navigator.serviceWorker && !searchParams.has('disableServiceWorker')) {\n` +
    `  const imtContainer = navigator.serviceWorker;\n  const imtRegister = imtContainer.register;\n` +
    `  imtContainer.register = function (...args) {\n    const pending = imtRegister.apply(this, args);\n` +
    `    pending.catch(error => {\n      globalThis.__imtWorkerFailure = String(error?.name || 'Error');\n` +
    `      try { globalThis.dispatchEvent(new Event('imt-worker-failure')); } catch {}\n    });\n    return pending;\n  };\n}\n${END}`;
  const script = scripts[0][2].replace(workerOption, match => `\n${workerFree}\n${match}`) + '\n' + block + '\n';
  // HTML parsers normalize CRLF before evaluating inline scripts and CSP hashes.
  const oldHash = crypto.createHash('sha256').update(scripts[0][2].replace(/\r\n?/g, '\n')).digest('base64');
  const newHash = crypto.createHash('sha256').update(script.replace(/\r\n?/g, '\n')).digest('base64');
  if (!originals.webview.includes(`'sha256-${oldHash}'`)) {
    throw new Error('Webview script CSP hash mismatch; installation left unchanged');
  }
  const webview = originals.webview
    .replace(pattern, (_all, open, _script, close) => open + script + close)
    .replace(`'sha256-${oldHash}'`, `'sha256-${newHash}'`)
    .replace(/script-src /, "script-src blob: ")
    .replace("frame-src 'self';", `connect-src ${(config.endpoints || [config.endpoint]).join(' ')}; frame-src 'self';`);
  patched.webview = webview;
  if (originals.browserMain !== undefined) patched.browserMain = originals.browserMain;
  if (originals.browserPreload !== undefined) patched.browserPreload = originals.browserPreload;
  // Keep product.json byte-for-byte pristine so renderer windows started before the patch keep valid checksums.
  if (originals.product !== undefined) patched.product = originals.product;
  return patched;
}

function supportsBrowser(originals) {
  const supported = source => typeof source === 'string' &&
    [...source.matchAll(BROWSER_SERVICE)].length === 1;
  return supported(originals.bundle) &&
    (originals.sessionsBundle === undefined || supported(originals.sessionsBundle));
}

function atomicWrite(file, text) {
  const temp = file + '.immersive-translate.tmp';
  const previous = fs.existsSync(file) ? fs.statSync(file) : null;
  try {
    fs.writeFileSync(temp, text, 'utf8');
    if (previous && process.platform !== 'win32') {
      fs.chmodSync(temp, previous.mode & 0o7777);
      // An elevated (root) run must not leave root-owned files in a user-owned installation,
      // or the user's own VS Code updates and later unprivileged repairs would fail.
      if (process.getuid?.() === 0) fs.chownSync(temp, previous.uid, previous.gid);
    }
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function applyPatch(root, stateFolder, runtime, config) {
  root = normalizeRoot(root);
  fs.mkdirSync(stateFolder, { recursive: true });
  const files = Object.fromEntries(Object.entries(pathsFor(root)).filter(([key, file]) => !OPTIONAL.has(key) || fs.existsSync(file)));
  const stateFile = path.join(stateFolder, `patch-${digest(root).slice(0, 16)}.json`);
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : null;
  const productRecord = state?.files.product;
  const productBackup = productRecord && fs.existsSync(productRecord.backup) ? fs.readFileSync(productRecord.backup, 'utf8') : undefined;
  const originalChecksums = productBackup !== undefined && digest(productBackup) === productRecord.originalHash
    ? JSON.parse(productBackup).checksums : undefined;
  const originals = {};
  const current = {};
  for (const [key, file] of Object.entries(files)) {
    current[key] = fs.readFileSync(file, 'utf8');
    // State written by older versions has no record for newly managed files (e.g. product.json).
    const record = state?.files[key];
    // An older window can drop Agents records while leaving their patched files and backups behind.
    // Only trust an untracked backup when the verified original product.json authenticates its contents.
    const backupFile = record?.backup || (OPTIONAL.has(key) ? path.join(stateFolder, `${digest(root).slice(0, 16)}-${key}.original`) : undefined);
    const backup = backupFile && fs.existsSync(backupFile) ? fs.readFileSync(backupFile, 'utf8') : undefined;
    const backupValid = backup !== undefined && (record ? digest(backup) === record.originalHash
      : vscodeChecksum(backup) === originalChecksums?.[CHECKSUMMED[key]]);
    if (record && digest(current[key]) === record.patchedHash) {
      if (!backupValid) throw new Error(`Backup corrupted: ${file}`);
      originals[key] = backup;
    } else if (backupValid && withoutOurPatch(key, current[key], config.endpoints || config.endpoint) === withoutOurPatch(key, backup, config.endpoints || config.endpoint)) {
      // Only our own patch differs from the verified pristine backup: an earlier/interrupted run of this extension
      // (e.g. an older UI version or two windows patching concurrently). Rebuild from the backup instead of failing.
      originals[key] = backup;
    } else if (current[key].includes(BEGIN) || (record && digest(current[key]) !== record.originalHash) || (backupValid && current[key] !== backup)) {
      throw new Error(`Installation changed outside this extension: ${file}. Restore or reinstall VS Code before repair.`);
    } else {
      originals[key] = current[key];
    }
  }
  const expectedHash = state?.runtimeHash;
  const hadPatch = !!state && Object.keys(state.files || {}).length > 0;
  const legacyRendererIdentity = String(state?.patchIdentity || '').split(':').slice(0, 2).join(':');
  const rendererCompatible = state?.rendererPatchIdentity
    ? state.rendererPatchIdentity === config.rendererPatchIdentity
    : legacyRendererIdentity === `${STUB_VERSION}:${RUNTIME_ABI}`;
  const rendererChanged = hadPatch && !rendererCompatible;
  const stablePatch = state?.patchIdentity && state.patchIdentity === config.patchIdentity &&
    Object.keys(files).every(key => state.files[key] && digest(current[key]) === state.files[key].patchedHash);
  if (stablePatch) return { changed: false, stateFile, browserUnsupported: !supportsBrowser(originals), mainChanged: false,
    runtimeChanged: expectedHash !== config.runtimeHash, hadPatch, rendererChanged };
  const patched = patchSources(originals, runtime, config);
  const browserUnsupported = !supportsBrowser(originals);
  const changedKeys = Object.keys(files).filter(key => current[key] !== patched[key]);
  if (changedKeys.length === 0 && Object.keys(files).every(key => state?.files[key])) {
    return { changed: false, stateFile, browserUnsupported, mainChanged: false, hadPatch, rendererChanged };
  }
  // Preflight every target before changing any file.
  for (const key of changedKeys) {
    const file = files[key];
    fs.accessSync(file, fs.constants.W_OK);
    const probe = file + '.immersive-translate.tmp';
    fs.writeFileSync(probe, '', { flag: 'wx' });
    fs.unlinkSync(probe);
  }
  const next = { root, patchIdentity: config.patchIdentity, rendererPatchIdentity: config.rendererPatchIdentity,
    runtimeHash: config.runtimeHash, files: {} };
  for (const [key, file] of Object.entries(files)) {
    const backup = path.join(stateFolder, `${digest(root).slice(0, 16)}-${key}.original`);
    if (!fs.existsSync(backup)) fs.writeFileSync(backup, originals[key], 'utf8');
    if (digest(fs.readFileSync(backup, 'utf8')) !== digest(originals[key])) {
      throw new Error(`Existing backup differs: ${backup}`);
    }
    next.files[key] = { file, backup, originalHash: digest(originals[key]), patchedHash: digest(patched[key]) };
  }
  const written = [];
  try {
    for (const key of changedKeys) {
      const file = files[key];
      atomicWrite(file, patched[key]);
      written.push(key);
    }
    atomicWrite(stateFile, JSON.stringify(next, null, 2));
  } catch (error) {
    const rollbackErrors = [];
    for (const key of written.reverse()) {
      try { atomicWrite(files[key], current[key]); }
      catch (rollbackError) { rollbackErrors.push(String(rollbackError)); }
    }
    if (rollbackErrors.length) throw new Error(`${error}; rollback failed: ${rollbackErrors.join('; ')}`);
    throw error;
  }
  return {
    changed: true, stateFile, browserUnsupported,
    mainChanged: current.browserMain !== undefined && patched.browserMain !== current.browserMain,
    hadPatch, rendererChanged
  };
}

function restorePatch(root, stateFolder, details = false) {
  root = normalizeRoot(root);
  const stateFile = path.join(stateFolder, `patch-${digest(root).slice(0, 16)}.json`);
  if (!fs.existsSync(stateFile)) return details ? { changed: false, mainChanged: false } : false;
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const restore = [];
  for (const record of Object.values(state.files)) {
    const hash = digest(fs.readFileSync(record.file, 'utf8'));
    if (hash === record.originalHash) continue;
    if (hash !== record.patchedHash) throw new Error(`Refusing to overwrite externally changed file: ${record.file}`);
    const original = fs.readFileSync(record.backup, 'utf8');
    if (digest(original) !== record.originalHash) throw new Error(`Backup corrupted: ${record.backup}`);
    restore.push({ ...record, original });
  }
  const written = [];
  try {
    for (const record of restore) {
      const current = fs.readFileSync(record.file, 'utf8');
      atomicWrite(record.file, record.original);
      written.push({ file: record.file, current });
    }
  } catch (error) {
    const errors = [];
    for (const record of written.reverse()) {
      try { atomicWrite(record.file, record.current); }
      catch (rollbackError) { errors.push(String(rollbackError)); }
    }
    if (errors.length) throw new Error(`${error}; restore rollback failed: ${errors.join('; ')}`);
    throw error;
  }
  const changed = restore.length > 0;
  const mainChanged = restore.some(record => path.basename(record.file).toLowerCase() === 'mainimpl.js');
  return details ? { changed, mainChanged } : changed;
}

// Read-only integrity view for "Show Status". It does not repair anything and does not create missing files.
function inspectInstallation(root, stateFolder) {
  root = normalizeRoot(root);
  const stateFile = path.join(stateFolder, `patch-${digest(root).slice(0, 16)}.json`);
  if (!fs.existsSync(stateFile)) return { tracked: false, stateFile, overall: 'untracked' };
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const files = {};
  let unexpected = false;
  let allOriginal = true;
  let allPatched = true;
  let backupsValid = true;
  for (const [key, record] of Object.entries(state.files || {})) {
    const currentExists = fs.existsSync(record.file);
    const backupExists = fs.existsSync(record.backup);
    const currentHash = currentExists ? digest(fs.readFileSync(record.file, 'utf8')) : '';
    const backupHash = backupExists ? digest(fs.readFileSync(record.backup, 'utf8')) : '';
    const status = !currentExists ? 'missing'
      : currentHash === record.originalHash ? 'original'
      : currentHash === record.patchedHash ? 'patched' : 'changed-outside';
    const backup = backupExists && backupHash === record.originalHash ? 'valid' : 'invalid';
    if (status === 'changed-outside' || status === 'missing') unexpected = true;
    if (status !== 'original') allOriginal = false;
    if (record.patchedHash !== record.originalHash && status !== 'patched') allPatched = false;
    if (backup !== 'valid') backupsValid = false;
    files[key] = { status, backup };
  }
  let productChecksumsMatch = false;
  let effectiveChecksumsMatch = false;
  try {
    const productFile = state.files?.product?.file;
    if (productFile && fs.existsSync(productFile)) {
      const checksums = JSON.parse(fs.readFileSync(productFile, 'utf8')).checksums || {};
      productChecksumsMatch = Object.entries(CHECKSUMMED).every(([key, relative]) => {
        const record = state.files?.[key];
        if (!record?.file || !fs.existsSync(record.file)) return true;
        return checksums[relative] === vscodeChecksum(fs.readFileSync(record.file, 'utf8'));
      });
      effectiveChecksumsMatch = Object.entries(CHECKSUMMED).every(([key, relative]) => {
        const record = state.files?.[key];
        if (!record?.file || !fs.existsSync(record.file)) return true;
        return record.patchedHash !== record.originalHash || checksums[relative] === vscodeChecksum(fs.readFileSync(record.file, 'utf8'));
      });
    }
  } catch { productChecksumsMatch = false; effectiveChecksumsMatch = false; }
  const checksumsValid = allOriginal ? productChecksumsMatch : effectiveChecksumsMatch;
  const overall = unexpected ? 'changed-outside' : !backupsValid || !checksumsValid ? 'invalid'
    : allOriginal ? 'original' : allPatched ? 'patched' : 'mixed';
  return { tracked: true, stateFile, root, overall, files, backupsValid, productChecksumsMatch, effectiveChecksumsMatch };
}

module.exports = {
  applyPatch, restorePatch, inspectInstallation, patchSources, pathsFor, digest, normalizeRoot,
  withPatchLock, patchConfig, runtimeModule, patchedAfter, pruneStaleStates, withoutOurPatch
};
