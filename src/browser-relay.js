'use strict';

// Runs in the workbench renderer and never crosses into VS Code's Electron main process.
function installBrowserRelay(root, config, pageRuntime) {
  'use strict';
  if (root.__imtBrowserRelayInstalled) return;
  root.__imtBrowserRelayInstalled = true;
  const allowed = new Set(['/status', '/lookup', '/ai', '/speak', '/vocab', '/pointer', '/tip', '/feedback', '/online/authorize', '/panel']);
  const instances = new Map();
  const opening = new Map();
  let services;
  let syncTimer;
  let syncRunning = false;
  let sequence = 0;
  let disposed = false;
  const endpoints = [...new Set([...(config.endpoints || []), config.endpoint].filter(Boolean))].map(value => value.replace(/\/$/, ''));
  let activeEndpoint = config.endpoint || endpoints[0];
  const configuredTimeout = (key, fallback) => {
    const value = Number(config[key]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  const requestTimeoutMs = configuredTimeout('bridgeRequestTimeoutMs', 5000);
  const streamTimeoutMs = configuredTimeout('bridgeStreamTimeoutMs', 70000);

  const errorText = error => error instanceof Error ? error.message : String(error);
  const report = (where, error) => root.console.error(`[Translate Anywhere] Browser relay ${where}:`, errorText(error));
  const delay = ms => new Promise(resolve => root.setTimeout(resolve, ms));
  const canReplayRequest = (route, payload) =>
    route === '/status' || route === '/lookup' ||
    (route === '/vocab' && payload?.action === 'has') ||
    (route === '/pointer' && payload?.action !== 'down');
  const isTransportFailure = error => error?.name === 'TimeoutError' || error instanceof TypeError ||
    /\bECONNREFUSED\b|\bFailed to fetch\b/i.test(String(error?.message));
  const randomId = () => {
    if (root.crypto?.getRandomValues) {
      const bytes = new Uint8Array(16);
      root.crypto.getRandomValues(bytes);
      return [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
    }
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  };
  const base64 = bytes => {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return root.btoa(binary);
  };
  const closeRequest = request => {
    request.controller.abort(new Error('Browser relay request cancelled'));
    request.closed = true;
  };

  async function send(state, method, params = {}, pageSession) {
    const id = ++sequence;
    const message = { id, method, params };
    if (pageSession !== undefined) message.sessionId = pageSession;
    return new Promise((resolve, reject) => {
      const timeout = root.setTimeout(() => {
        state.commands.delete(id);
        reject(new Error(`Browser CDP request timed out: ${method}`));
      }, 10000);
      state.commands.set(id, { resolve, reject, timeout });
      try {
        state.cdp.sendCDPMessage(state.groupId, message).catch(error => {
          root.clearTimeout(timeout);
          state.commands.delete(id);
          reject(error);
        });
      } catch (error) {
        root.clearTimeout(timeout);
        state.commands.delete(id);
        reject(error);
      }
    });
  }

  async function reply(state, request, payload) {
    if (request.closed) return;
    try {
      await send(state, 'Runtime.evaluate', {
        contextId: request.contextId,
        expression: `globalThis[${JSON.stringify(state.replyBinding)}](${JSON.stringify(payload)})`
      }, request.pageSession);
    } catch (error) {
      request.closed = true;
      closeRequest(request);
      state.requests.delete(request.key);
      if (!state.closed) report('reply failed', error);
    }
  }

  function requestContext(state, message) {
    const contexts = state.contexts.get(message.pageSession);
    return contexts?.has(message.executionContextId);
  }

  const hex = bytes => [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('');
  async function verified(endpoint) {
    const nonce = hex(root.crypto.getRandomValues(new Uint8Array(16)));
    const response = await root.fetch(`${endpoint}/status?nonce=${nonce}`, { method: 'GET', headers: { Origin: 'vscode-file://vscode-app' }, signal: AbortSignal.timeout(2000) });
    const data = await response.json();
    if (!Number.isSafeInteger(data.epoch)) throw new Error('Unverified bridge epoch');
    const key = await root.crypto.subtle.importKey('raw', new root.TextEncoder().encode(config.token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const proof = hex(await root.crypto.subtle.sign('HMAC', key, new root.TextEncoder().encode(`${nonce}${new URL(endpoint).port}${data.epoch}`)));
    if (!response.ok || proof !== String(data.proof || '').toLowerCase()) throw new Error('Bridge proof rejected');
    return { endpoint, epoch: data.epoch };
  }
  async function failover() {
    const found = await Promise.all(endpoints.map(async endpoint => { try { return await verified(endpoint); } catch { return undefined; } }));
    const best = found.filter(Boolean).sort((a, b) => b.epoch - a.epoch)[0];
    if (!best) throw new Error('No verified bridge available');
    activeEndpoint = best.endpoint;
    return activeEndpoint;
  }
  async function bridgeRequest(state, message) {
    let request;
    try {
      if (!message || typeof message !== 'object' || message.capability !== state.capability ||
          typeof message.id !== 'string' || message.id.length > 64 ||
          !Number.isInteger(message.executionContextId) || typeof message.pageSession !== 'string' ||
          !requestContext(state, message)) {
        throw new Error('Invalid browser bridge request');
      }
      if (typeof message.url !== 'string' || typeof message.body !== 'string') {
        throw new Error('Invalid browser bridge request');
      }
      if (new root.TextEncoder().encode(message.body).byteLength > 8192) {
        throw new Error('Browser bridge request exceeds 8192 bytes');
      }
      const url = new URL(message.url);
      if (url.hostname !== '127.0.0.1' || !allowed.has(url.pathname) || !endpoints.some(item => new URL(item).origin === url.origin)) {
        throw new Error('Browser bridge route rejected');
      }
      const key = `${message.executionContextId}:${message.pageSession}:${message.id}`;
      request = {
        id: message.id, key, pageSession: message.pageSession, contextId: message.executionContextId,
        controller: new root.AbortController(), closed: false
      };
      state.requests.set(key, request);
      let body = {};
      try { body = JSON.parse(message.body); } catch {}
      const replayable = canReplayRequest(url.pathname, body);
      let response;
      let reader;
      let firstChunk;
      let responseBytes;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          reader = undefined;
          firstChunk = undefined;
          responseBytes = undefined;
          const timeout = url.pathname === '/speak' ? 310000 : url.pathname === '/ai' ? streamTimeoutMs : requestTimeoutMs;
          const signal = AbortSignal.any([request.controller.signal, AbortSignal.timeout(timeout)]);
          response = await root.fetch(activeEndpoint + url.pathname, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Immersive-Token': config.token },
            body: message.body, signal
          });
          const moved = response.status === 503
            ? await response.clone().json().catch(() => ({}))
            : {};
          if (moved.moved && attempt === 0 && endpoints.length > 1) {
            await response.body?.cancel();
            await failover();
            continue;
          }
          if (url.pathname === '/ai' &&
              (response.headers.get('content-type') || '').includes('ndjson') && response.body) {
            reader = response.body.getReader();
            firstChunk = await reader.read();
          } else {
            responseBytes = new Uint8Array(await response.arrayBuffer());
          }
          break;
        } catch (error) {
          if (!request.controller.signal.aborted && isTransportFailure(error) &&
              attempt === 0 && endpoints.length > 1) {
            await failover();
            if (replayable) continue;
          }
          throw error;
        }
      }
      if (url.pathname !== '/ai') {
        await reply(state, request, {
          id: message.id, type: 'complete', status: response.status,
          contentType: response.headers.get('content-type') || '', body: base64(responseBytes || new Uint8Array())
        });
      } else {
        await reply(state, request, {
          id: message.id, type: 'start', status: response.status,
          contentType: response.headers.get('content-type') || ''
        });
        if (reader) {
          if (firstChunk && !firstChunk.done && firstChunk.value) {
            await reply(state, request, { id: message.id, type: 'chunk', chunk: base64(firstChunk.value) });
          }
          while (!request.closed) {
            const { value, done } = await reader.read();
            if (done) break;
            await reply(state, request, { id: message.id, type: 'chunk', chunk: base64(value) });
          }
        } else if (responseBytes?.length) {
          await reply(state, request, { id: message.id, type: 'chunk', chunk: base64(responseBytes) });
        }
        await reply(state, request, { id: message.id, type: 'end' });
      }
      request.closed = true;
      state.requests.delete(key);
    } catch (error) {
      if (request) {
        await reply(state, request, { id: message.id, type: 'error', error: errorText(error) });
        request.closed = true;
        state.requests.delete(request.key);
      } else {
        report('request rejected', error);
      }
    }
  }

  function pageSource(state) {
    const pageConfig = {
      endpoint: activeEndpoint, endpoints, uiHash: config.uiHash, runtimeHash: config.runtimeHash,
      version: config.version, browser: true, browserOwner: state.owner
    };
    return `(() => {
      'use strict';
      const capability = ${JSON.stringify(state.capability)};
      const requestBinding = ${JSON.stringify(state.requestBinding)};
      const replyBinding = ${JSON.stringify(state.replyBinding)};
      const relayOwner = ${JSON.stringify(state.owner)};
      if (globalThis.__imtRelayOwner === relayOwner) return;
      const root = document.documentElement;
      if (root.dataset.imtRelayOwner !== relayOwner) {
        for (const element of document.querySelectorAll('.imt-dot,.imt-panel,.imt-toast')) element.remove();
        root.dataset.imtRelayOwner = relayOwner;
      }
      globalThis.__imtRelayOwner = relayOwner;
      const requests = new Map();
      let sequence = 0;
      const decode = value => {
        const binary = atob(value);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
        return bytes;
      };
      const finish = item => {
        requests.delete(item.id);
        item.options.signal?.removeEventListener('abort', item.cancel);
      };
      const reject = (item, error) => {
        finish(item);
        if (!item.started) item.reject(error);
        try { item.controller.error(error); } catch { /* already closed */ }
      };
      globalThis[replyBinding] = message => {
        const item = requests.get(message?.id);
        if (!item) return;
        if (message.type === 'complete') {
          finish(item);
          item.resolve(new Response(decode(message.body), {
            status: message.status, headers: { 'content-type': message.contentType || '' }
          }));
        } else if (message.type === 'start') {
          item.started = true;
          item.resolve(new Response(item.stream, {
            status: message.status, headers: { 'content-type': message.contentType || '' }
          }));
        } else if (message.type === 'chunk') {
          if (item.started) item.controller.enqueue(decode(message.chunk));
        } else if (message.type === 'end') {
          finish(item);
          try { item.controller.close(); } catch { /* already closed */ }
        } else if (message.type === 'error') {
          reject(item, new Error(message.error || 'Browser bridge request failed'));
        }
      };
      const transport = (url, options = {}) => new Promise((resolve, reject) => {
        if (options.signal?.aborted) return reject(options.signal.reason || new Error('Request aborted'));
        const item = { id: String(++sequence), options, resolve, reject, started: false };
        item.stream = new ReadableStream({ start(controller) { item.controller = controller; } });
        item.cancel = () => {
          if (!requests.has(item.id)) return;
          finish(item);
          globalThis[requestBinding](JSON.stringify({ capability, type: 'abort', id: item.id }));
          const error = options.signal?.reason || new Error('Request aborted');
          reject(error);
          try { item.controller.error(error); } catch { /* already closed */ }
        };
        requests.set(item.id, item);
        options.signal?.addEventListener('abort', item.cancel, { once: true });
        try {
          globalThis[requestBinding](JSON.stringify({
            capability, type: 'request', id: item.id, url,
            body: typeof options.body === 'string' ? options.body : '{}'
          }));
        } catch (error) {
          finish(item);
          reject(error);
        }
      });
      (${pageRuntime.toString()})(${JSON.stringify(pageConfig)}, transport);
    })();`;
  }

  async function ensurePage(state, pageSession) {
    const tree = await send(state, 'Page.getFrameTree', {}, pageSession);
    const frameId = tree.frameTree?.frame?.id;
    if (!frameId) return;
    const world = await send(state, 'Page.createIsolatedWorld', {
      frameId, worldName: state.worldName, grantUniveralAccess: false
    }, pageSession);
    const contextId = world.executionContextId;
    if (!Number.isInteger(contextId)) return;
    const contexts = state.contexts.get(pageSession) || new Set();
    contexts.add(contextId);
    state.contexts.set(pageSession, contexts);
    const check = await send(state, 'Runtime.evaluate', {
      contextId,
      expression: `({owner:document.documentElement?.dataset.imtRelayOwner,ready:!!document.querySelector('.imt-dot')&&!!document.querySelector('.imt-panel')})`,
      returnByValue: true
    }, pageSession);
    if (check.result?.value?.owner !== state.owner || !check.result?.value?.ready) {
      await send(state, 'Runtime.evaluate', {
        contextId, expression: pageSource(state), awaitPromise: true
      }, pageSession);
    }
  }

  async function attachTarget(state, target) {
    if (!['page', 'iframe'].includes(target.type) ||
        (target.vscodeBrowserViewId && target.vscodeBrowserViewId !== state.input.id) ||
        state.pages.has(target.targetId)) return;
    const attaching = (async () => {
      const attached = await send(state, 'Target.attachToTarget', { targetId: target.targetId, flatten: true });
      const pageSession = attached.sessionId;
      if (!pageSession) return;
      state.pageSessions.add(pageSession);
      state.pageTargets.set(pageSession, target.targetId);
      await send(state, 'Page.enable', {}, pageSession);
      await send(state, 'Runtime.enable', {}, pageSession);
      await send(state, 'Runtime.addBinding', {
        name: state.requestBinding, executionContextName: state.worldName
      }, pageSession);
      await send(state, 'Page.addScriptToEvaluateOnNewDocument', {
        source: pageSource(state), worldName: state.worldName
      }, pageSession);
      await ensurePage(state, pageSession);
    })();
    state.pages.set(target.targetId, attaching);
    try {
      await attaching;
    } catch (error) {
      state.pages.delete(target.targetId);
      throw error;
    }
  }

  function abortContext(state, contextId, pageSession) {
    for (const [key, active] of state.requests) {
      const sameContext = pageSession
        ? active.pageSession === pageSession && (contextId === undefined || active.contextId === contextId)
        : active.contextId === contextId;
      if (sameContext) {
        closeRequest(active);
        state.requests.delete(key);
      }
    }
  }

  async function cdpMessage(state, message) {
    if (typeof message?.id === 'number') {
      const command = state.commands.get(message.id);
      if (!command) return;
      state.commands.delete(message.id);
      root.clearTimeout(command.timeout);
      if (message.error) command.reject(new Error(message.error.message || 'Browser CDP request failed'));
      else if (message.result?.exceptionDetails) {
        const details = message.result.exceptionDetails;
        command.reject(new Error(details.exception?.description || details.text || 'Browser CDP evaluation failed'));
      } else command.resolve(message.result || {});
      return;
    }
    if (message?.method === 'Runtime.bindingCalled' && message.params?.name === state.requestBinding) {
      let payload;
      try { payload = JSON.parse(message.params.payload); }
      catch { report('ignored malformed page request', new Error('Invalid binding payload')); return; }
      payload.executionContextId = message.params.executionContextId;
      payload.pageSession = message.sessionId;
      if (payload.capability !== state.capability || !requestContext(state, payload)) {
        report('rejected page request', new Error('Invalid isolated-world capability'));
        return;
      }
      if (payload.type === 'abort') {
        const active = [...state.requests.values()].find(item =>
          item.id === payload.id && item.contextId === payload.executionContextId &&
          item.pageSession === payload.pageSession);
        if (active) {
          closeRequest(active);
          state.requests.delete(active.key);
        }
        return;
      }
      void bridgeRequest(state, payload);
    } else if (message?.method === 'Target.targetCreated') {
      void attachTarget(state, message.params?.targetInfo || {}).catch(error => {
        if (!state.closed) report('target attachment failed', error);
      });
    } else if (message?.method === 'Target.targetDestroyed') {
      const targetId = message.params?.targetId;
      state.pages.delete(targetId);
      for (const [pageSession, current] of state.pageTargets) {
        if (current === targetId) {
          state.pageSessions.delete(pageSession);
          state.pageTargets.delete(pageSession);
          state.contexts.delete(pageSession);
          abortContext(state, undefined, pageSession);
        }
      }
    } else if (message?.method === 'Runtime.executionContextsCleared') {
      state.contexts.delete(message.sessionId);
      abortContext(state, undefined, message.sessionId);
    } else if (message?.method === 'Runtime.executionContextDestroyed') {
      state.contexts.get(message.sessionId)?.delete(message.params?.executionContextId);
      abortContext(state, message.params?.executionContextId, message.sessionId);
    } else if (message?.method === 'Page.frameNavigated' && !message.params?.frame?.parentId) {
      state.contexts.delete(message.sessionId);
      abortContext(state, undefined, message.sessionId);
      void ensurePage(state, message.sessionId).catch(error => {
        if (!state.closed) report('page reinjection failed', error);
      });
    } else if (message?.method === 'Page.loadEventFired') {
      void ensurePage(state, message.sessionId).catch(error => {
        if (!state.closed) report('page load injection failed', error);
      });
    }
  }

  function release(state) {
    if (!state || state.closed) return false;
    state.closed = true;
    for (const active of state.requests.values()) closeRequest(active);
    state.requests.clear();
    for (const command of state.commands.values()) {
      root.clearTimeout(command.timeout);
      command.reject(new Error('Browser relay closed'));
    }
    state.commands.clear();
    for (const listener of state.listeners) listener.dispose?.();
    return true;
  }

  async function destroy(state) {
    if (!release(state)) return;
    try { await state.cdp.destroySessionGroup(state.groupId); }
    catch (error) { report('session cleanup failed', error); }
  }

  async function open(input) {
    if (disposed || instances.has(input.id) || opening.has(input.id)) return;
    const pending = (async () => {
      const model = await input.resolve();
      const groupId = await services.cdp.createSessionGroup(input.id, model.network);
      const random = randomId();
      const state = {
        input, groupId, cdp: services.cdp, closed: false, commands: new Map(), requests: new Map(),
        pages: new Map(), pageSessions: new Set(), pageTargets: new Map(), contexts: new Map(), listeners: [],
        worldName: `translate-anywhere-${random}`, owner: `${random}-${++sequence}`,
        requestBinding: `__translateAnywhereRequest_${random}`,
        replyBinding: `__translateAnywhereReply_${random}`, capability: randomId()
      };
      const messages = services.cdp.onCDPMessage(groupId)(message => { void cdpMessage(state, message); });
      const destroyed = services.cdp.onDidDestroy(groupId)(() => {
        release(state);
        instances.delete(input.id);
      });
      state.listeners.push(messages, destroyed);
      instances.set(input.id, state);
      await send(state, 'Target.setDiscoverTargets', { discover: true });
      const targets = await send(state, 'Target.getTargets');
      for (const target of targets.targetInfos || []) await attachTarget(state, target);
    })();
    opening.set(input.id, pending);
    try { await pending; }
    catch (error) {
      report(`cannot attach to browser ${input.id}`, error);
      const failed = instances.get(input.id);
      if (failed) {
        instances.delete(input.id);
        await destroy(failed);
      }
    } finally {
      opening.delete(input.id);
    }
  }

  async function sync() {
    if (!services || syncRunning || disposed) return;
    syncRunning = true;
    try {
      const inputs = new Map([...services.browsers.getKnownBrowserViews().values()].map(input => [input.id, input]));
      for (const input of inputs.values()) if (!instances.has(input.id)) void open(input);
      for (const [browserId, state] of [...instances]) {
        if (!inputs.has(browserId)) {
          instances.delete(browserId);
          void destroy(state);
        } else {
          for (const pageSession of state.pageSessions) {
            void ensurePage(state, pageSession).catch(error => {
              if (!state.closed) report('browser health check failed', error);
            });
          }
        }
      }
    } catch (error) {
      report('browser discovery failed', error);
    } finally {
      syncRunning = false;
    }
  }

  function start(next) {
    if (disposed || !next?.cdp || !next?.browsers ||
        (services?.cdp === next.cdp && services?.browsers === next.browsers)) return;
    services = next;
    for (const state of [...instances.values()]) void destroy(state);
    instances.clear();
    root.__imtBrowserRelayListener?.dispose?.();
    if (root.__imtBrowserRelayHealth) root.clearInterval(root.__imtBrowserRelayHealth);
    root.__imtBrowserRelayListener = next.browsers.onDidChangeBrowserViews(() => {
      if (!syncRunning && !syncTimer) syncTimer = root.setTimeout(() => { syncTimer = undefined; void sync(); }, 0);
    });
    root.__imtBrowserRelayHealth = root.setInterval(() => { void sync(); }, 5000);
    void sync();
  }

  root.__imtInstallBrowserRelay = start;
  root.__imtDisposeBrowserRelay = () => {
    disposed = true;
    delete root.__imtBrowserRelayInstalled;
    root.__imtBrowserRelayListener?.dispose?.();
    if (syncTimer) root.clearTimeout(syncTimer);
    if (root.__imtBrowserRelayHealth) root.clearInterval(root.__imtBrowserRelayHealth);
    for (const state of [...instances.values()]) void destroy(state);
    instances.clear();
  };
  if (root.__imtBrowserServices) start(root.__imtBrowserServices);
}

module.exports = { installBrowserRelay };
