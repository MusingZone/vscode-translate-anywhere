'use strict';
// Runs inside the VS Code extension host launched by run.js (IMT_STAGE selects the step).
const fs = require('node:fs');
const crypto = require('node:crypto');
const vscode = require('vscode');
const { pathsFor } = require('../../src/patcher');

const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(what, check, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for: ${what}`);
}

// On failure, print the extension's own output channel so CI logs show why.
function dumpExtensionLog(extension) {
  console.log(`extension active: ${extension && extension.isActive}`);
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]);
  try {
    for (const file of walk(`${process.env.IMT_USER_DATA}/logs`).filter(file => /Translate Anywhere/.test(file))) {
      console.log(`--- ${file}\n${fs.readFileSync(file, 'utf8')}`);
    }
  } catch (error) {
    console.log(`No extension log: ${error.message}`);
  }
}

async function rendererEvaluate(expression) {
  const active = fs.readFileSync(`${process.env.IMT_USER_DATA}/DevToolsActivePort`, 'utf8').trim().split(/\r?\n/);
  const port = Number(active[0]);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const target = targets.find(item => item.type === 'page' && /^vscode-file:/.test(item.url)) || targets.find(item => item.type === 'page');
  if (!target?.webSocketDebuggerUrl) throw new Error('Workbench renderer CDP target unavailable');
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    const timeout = setTimeout(() => { socket.close(); reject(new Error('Renderer CDP evaluation timed out')); }, 5000);
    socket.addEventListener('open', () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
      expression, returnByValue: true, awaitPromise: true
    } })));
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id !== 1) return;
      clearTimeout(timeout);
      socket.close();
      if (message.result?.exceptionDetails) reject(new Error(message.result.exceptionDetails.text || 'Renderer evaluation failed'));
      else resolve(message.result?.result?.value);
    });
    socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Renderer CDP connection failed')); }, { once: true });
  });
}

async function run() {
  const extension = vscode.extensions.getExtension('musingzone.vscode-translate-anywhere');
  try {
    await stage(extension);
  } catch (error) {
    dumpExtensionLog(extension);
    throw error;
  }
}

async function stage(extension) {
  const files = pathsFor(process.env.IMT_APP_ROOT);
  const pristine = JSON.parse(process.env.IMT_PRISTINE);
  const patched = () => fs.readFileSync(files.bundle, 'utf8').includes('IMMERSIVE_TRANSLATE_BEGIN')
    && fs.readFileSync(files.webview, 'utf8').includes('IMMERSIVE_TRANSLATE_BEGIN');
  if (!extension) throw new Error('Extension not found');
  // Integration continues after activate() without waiting for the staged activation choice, so watch disk effects.
  if (process.env.IMT_STAGE === 'integrate') {
    await waitFor('the extension to patch VS Code on startup', patched);
    const response = await fetch(`http://127.0.0.1:${process.env.TRANSLATE_ANYWHERE_PORT || 17865}/status`,
      { method: 'POST', headers: { Origin: 'vscode-file://vscode-app' } });
    if (response.status !== 401) throw new Error(`Bridge should reject unauthenticated requests, got ${response.status}`);
    return;
  }
  if (process.env.IMT_STAGE === 'takeover') {
    if (!patched()) throw new Error('Patch missing before frozen-owner takeover');
    const tokenFile = `${process.env.IMT_USER_DATA}/User/globalStorage/musingzone.vscode-translate-anywhere/bridge-token`;
    const token = fs.readFileSync(tokenFile, 'utf8');
    const port = Number(process.env.TRANSLATE_ANYWHERE_PORT || 17865) + 1;
    let status;
    await waitFor('another isolated VS Code window to take over the frozen primary owner', async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/status`, { method: 'POST', headers: {
          Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': token
        } });
        status = await response.json();
        return response.ok && status.port === port && status.instance;
      } catch { return false; }
    }, 70000);
    console.log(`isolated frozen-owner takeover: port=${status.port}, epoch=${status.epoch}, instance=${status.instance}`);
    return;
  }
  // Relaunched on the patched build: the workbench loaded (this host runs), the patch is kept, then disable restores.
  if (!patched()) throw new Error('Patch missing after relaunch');
  await waitFor('the extension to activate', () => extension.isActive, 60000);
  await sleep(3000);
  if (!patched()) throw new Error('Patch removed after relaunch');
  const tokenFile = `${process.env.IMT_USER_DATA}/User/globalStorage/musingzone.vscode-translate-anywhere/bridge-token`;
  const token = fs.readFileSync(tokenFile, 'utf8');
  let marker;
  await waitFor('the real workbench renderer to complete Blob-module import', async () => {
    try {
      marker = await rendererEvaluate(`({stub:!!globalThis.__translateAnywhereRuntimeStub,hotSwap:globalThis.__translateAnywhereRuntimeStub?.hotSwap,error:globalThis.__translateAnywhereRuntimeStub?.error,ui:!!globalThis.__immersiveTranslateInstalled,url:location.href})`);
      if (marker?.stub && !marker?._logged) { console.log('isolated renderer marker', JSON.stringify(marker)); marker._logged = true; }
      return marker?.stub === true && marker?.hotSwap === true && marker?.ui === true;
    } catch { return false; }
  }, 60000);
  console.log(`isolated VS Code Blob import: stub=${marker.stub}, hotSwap=${marker.hotSwap}, ui=${marker.ui}, error=${marker.error || ''}`);
  const extensionSettings = vscode.workspace.getConfiguration('extensions');
  const previousAutoRestart = extensionSettings.inspect('autoRestart')?.globalValue;
  let autoRestartResult = false;
  try {
    await extensionSettings.update('autoRestart', true, vscode.ConfigurationTarget.Global);
    autoRestartResult = extensionSettings.get('autoRestart') === true;
  } catch {}
  console.log(`isolated VS Code extensions.autoRestart update: ${autoRestartResult ? 'supported' : 'unsupported'}`);
  try { await extensionSettings.update('autoRestart', previousAutoRestart, vscode.ConfigurationTarget.Global); } catch {}
  vscode.commands.executeCommand('translateAnywhere.disable');
  await waitFor('Disable to restore the original files',
    () => Object.entries(files).every(([key, file]) => sha(file) === pristine[key]));
}
module.exports = { run };
