'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const { timingSafeEqual } = crypto;
const { ONLINE_PROVIDERS } = require('./online');
const { AREAS, ERROR_CODES, sanitizeErrorDetail } = require('./feedback');

const BRIDGE_ROUTES = new Set(['/status', '/lookup', '/ai', '/speak', '/vocab', '/pointer', '/tip', '/feedback', '/online/authorize', '/online/revoke', '/panel', '/handover', '/runtime/meta', '/runtime', '/runtime/status', '/webview']);
const ERROR_CODE_SET = new Set(ERROR_CODES);
const PORT = Number(process.env.TRANSLATE_ANYWHERE_PORT) || 17865;
const PORTS = Object.freeze([PORT, PORT + 1, PORT + 2]);
function allowedOrigin(origin) { return origin === 'vscode-file://vscode-app' || /^vscode-webview:\/\/[a-z0-9-]+$/i.test(origin || ''); }
function proofFor(token, nonce, port, epoch) { return crypto.createHmac('sha256', token).update(`${nonce}${port}${epoch}`).digest('hex'); }
function validToken(supplied, token) {
  const actual = Buffer.from(String(supplied || ''));
  const expected = Buffer.from(String(token || ''));
  return expected.length > 0 && actual.length === expected.length && timingSafeEqual(actual, expected);
}
function createBridge({ token, dictionary, translate, speak, vocabulary, isEnabled, getStatus = () => ({}), getRuntime = () => '',
  onTip = () => {}, onRevokeOnline, onAuthorizeOnline, onOpenPanel, onHandover, onFeedback = () => {}, onRuntimeStatus = () => {},
  onWebviewProblem = () => {},
  onError = () => {}, shouldMove = () => undefined, port = PORT, epoch = Date.now(), instance = crypto.randomUUID() }) {
  let actualPort = port;
  let lastPointer = { time: 0, source: '' };
  let lastAcceptedFeedback = -Infinity;
  const handleRequest = async (req, res) => {
    const origin = req.headers.origin;
    const requestUrl = new URL(req.url, `http://127.0.0.1:${port}`);
    const route = requestUrl.pathname;
    const cors = () => allowedOrigin(origin) ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {};
    const reply = (status, data) => {
      if (res.destroyed) return;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors() });
      res.end(JSON.stringify(data));
    };
    if (!allowedOrigin(origin)) return reply(403, { error: 'Origin rejected' });
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Immersive-Token', 'Access-Control-Max-Age': '600', 'Vary': 'Origin' });
      return res.end();
    }
    const challenge = requestUrl.searchParams.get('nonce');
    if (route === '/status' && req.method === 'GET' && /^[0-9a-f]{16,128}$/i.test(challenge || '')) {
      const status = getStatus();
      return reply(200, { service: 'immersive-translate-vscode', epoch, instance, port: actualPort,
        runtimeHash: status.runtimeHash || status.uiHash || '', proof: proofFor(token, challenge, actualPort, epoch) });
    }
    if (!validToken(req.headers['x-immersive-token'], token)) return reply(401, { error: 'Invalid bridge token' });
    if (!BRIDGE_ROUTES.has(route) || !['GET', 'POST'].includes(req.method)) return reply(404, { error: 'Unknown route' });
    if (route === '/status') return reply(200, { ...getStatus(), service: 'immersive-translate-vscode', enabled: isEnabled(), epoch, instance, port: actualPort });
    const moved = route !== '/runtime/status' ? shouldMove() : undefined;
    if ((route === '/ai' || route === '/lookup' || route === '/speak') && moved?.port) return reply(503, { moved: moved.port, error: 'Bridge ownership moved' });
    if (route === '/runtime/meta') {
      const runtime = String(getRuntime() || '');
      const status = getStatus();
      return reply(200, {
        hash: crypto.createHash('sha256').update(runtime).digest('hex'), size: Buffer.byteLength(runtime),
        ...(typeof status.version === 'string' ? { version: status.version } : {}),
        ...(typeof status.runtimeHash === 'string' ? { runtimeHash: status.runtimeHash } : {}),
        ...(typeof status.uiHash === 'string' ? { uiHash: status.uiHash } : {})
      });
    }
    if (route === '/runtime') {
      const runtime = String(getRuntime() || '');
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Runtime-Signature': crypto.createHmac('sha256', token).update(runtime).digest('hex'), 'Access-Control-Expose-Headers': 'X-Runtime-Signature', ...cors() });
      return res.end(runtime);
    }
    if (!isEnabled() && !['/online/revoke', '/online/authorize', '/handover', '/runtime/status'].includes(route)) {
      return reply(409, { error: 'Translation integration is disabled' });
    }
    let size = 0;
    const chunks = [];
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8192) { reply(413, { error: 'Request exceeds 8192 bytes' }); req.destroy(); return; }
        chunks.push(chunk);
      }
      let body = {};
      if (chunks.length) {
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch { return reply(400, { error: 'Invalid JSON' }); }
      }
      if (route === '/online/authorize' || route === '/online/revoke') {
        if (!Object.hasOwn(ONLINE_PROVIDERS, body.provider)) return reply(400, { error: 'Unknown online translation provider' });
        if (route === '/online/authorize') {
          if (!onAuthorizeOnline) return reply(503, { error: 'Online permission management unavailable' });
          await onAuthorizeOnline(body.provider);
          return reply(200, { authorized: true, provider: body.provider });
        }
        if (!onRevokeOnline) return reply(503, { error: 'Online permission management unavailable' });
        await onRevokeOnline(body.provider);
        return reply(200, { revoked: true });
      }
      if (route === '/runtime/status') {
        onRuntimeStatus({ hotSwap: body.hotSwap === true, hash: typeof body.hash === 'string' ? body.hash.slice(0, 64) : '' });
        return reply(200, { ok: true });
      }
      if (route === '/handover') {
        if (typeof body.version !== 'string' || !/^\d+\.\d+\.\d+/.test(body.version)) return reply(400, { error: 'Invalid version' });
        if (body.focus !== undefined && typeof body.focus !== 'boolean') return reply(400, { error: 'Invalid focus flag' });
        const hasBuild = body.uiHash !== undefined || body.runtimeStartedAt !== undefined;
        if (hasBuild && (typeof body.uiHash !== 'string' || !/^[0-9a-f]{8,64}$/i.test(body.uiHash) ||
            !Number.isSafeInteger(body.runtimeStartedAt) || body.runtimeStartedAt <= 0)) return reply(400, { error: 'Invalid runtime identity' });
        const requester = hasBuild ? { version: body.version, uiHash: body.uiHash.toLowerCase(), runtimeStartedAt: body.runtimeStartedAt,
          ...(body.focus !== undefined ? { focus: body.focus } : {}) } : body.version;
        return reply(200, { handover: !!onHandover?.(requester) });
      }
      if (route === '/panel') {
        await onOpenPanel?.();
        return reply(200, { opened: true });
      }
      if (route === '/pointer') {
        if (body.action === 'down' && typeof body.source === 'string' && body.source) lastPointer = { time: Date.now(), source: body.source.slice(0, 64) };
        return reply(200, lastPointer);
      }
      if (route === '/tip') {
        if (!['shown', 'dismissed', 'tried', 'used'].includes(body.action)) return reply(400, { error: 'Unknown tip action' });
        onTip(body.action);
        return reply(200, { ok: true });
      }
      if (route === '/webview') {
        if (body.problem !== 'service-worker' || typeof body.name !== 'string' || !/^[A-Za-z]{1,40}$/.test(body.name)) {
          return reply(400, { error: 'Invalid webview problem' });
        }
        onWebviewProblem({ problem: body.problem, name: body.name });
        return reply(200, { ok: true });
      }
      if (route === '/feedback') {
        if (!ERROR_CODE_SET.has(body.code)) return reply(400, { error: 'Invalid error code' });
        if (body.area !== undefined && (typeof body.area !== 'string' || !Object.hasOwn(AREAS, body.area))) return reply(400, { error: 'Invalid feedback area' });
        if (typeof body.detail !== 'string') return reply(400, { error: 'Invalid error detail' });
        const now = Date.now();
        if (now - lastAcceptedFeedback < 2000) return reply(200, { queued: false });
        lastAcceptedFeedback = now;
        const payload = { code: body.code, detail: sanitizeErrorDetail(body.detail.slice(0, 300)) };
        if (body.area !== undefined) payload.area = body.area;
        await onFeedback(payload);
        return reply(200, { queued: true });
      }
      if (typeof body?.text !== 'string' || !body.text.trim() || body.text.length > 1200) return reply(400, { error: 'Select between 1 and 1200 characters' });
      if (route === '/speak') {
        if (req.method !== 'POST' || (body.lang !== undefined &&
            (typeof body.lang !== 'string' || !/^[a-z]{2}(-[A-Z]{2})?$/.test(body.lang)))) {
          return reply(400, { error: 'Invalid speech request' });
        }
        if (!speak) return reply(503, { error: 'Speech unavailable' });
        const controller = new AbortController();
        res.once('close', () => { if (!res.writableFinished) controller.abort(); });
        try {
          return reply(200, await speak(body.text, body.lang, controller.signal));
        } catch {
          // A native engine's error message can include the text it was asked to read.
          return reply(503, { error: 'Speech unavailable' });
        }
      }
      if (route === '/lookup') return reply(200, await dictionary.lookup(body.text, body.lang === 'de' ? 'de' : 'en'));
      if (route === '/vocab') {
        if (!vocabulary) return reply(404, { error: 'Vocabulary unavailable' });
        if (!['has', 'toggle'].includes(body.action)) return reply(400, { error: 'Unknown vocabulary action' });
        const field = value => typeof value === 'string' ? value.slice(0, 2000) : '';
        const entry = { text: body.text.trim(), translation: field(body.translation), phonetic: field(body.phonetic) };
        return reply(200, { saved: body.action === 'has' ? vocabulary.has(entry.text) : vocabulary.toggle(entry) });
      }
      const mode = ['paragraph', 'markup'].includes(body.mode) ? body.mode : 'selection';
      const abort = new AbortController();
      res.on('close', () => { if (!res.writableFinished) abort.abort(); });
      let streaming = false;
      // A null delta means the text streamed so far is discarded (the model is asked again).
      const onDelta = delta => {
        if (res.destroyed || (delta === null && !streaming)) return;
        if (!streaming) { streaming = true; res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', ...cors() }); }
        res.write(JSON.stringify(delta === null ? { reset: true } : { delta }) + '\n');
      };
      try {
        const result = await translate(body.text, onDelta, abort.signal, mode);
        if (!streaming) return reply(200, result);
        if (!res.destroyed) res.end(JSON.stringify({ done: true, ...result }) + '\n');
      } catch (error) {
        if (!streaming) { if (error?.code === 'CONSENT_REQUIRED') return reply(403, { error: error.message, code: error.code, provider: error.provider }); throw error; }
        if (!abort.signal.aborted) onError(error);
        if (!res.destroyed) res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error), code: error.code, provider: error.provider }) + '\n');
      }
    } catch (error) {
      onError(error);
      reply(error?.code === 'CONSENT_REQUIRED' ? 403 : 500, { error: error instanceof Error ? error.message : String(error),
        ...(error?.code ? { code: error.code } : {}), ...(error?.provider ? { provider: error.provider } : {}) });
    }
  };
  const server = http.createServer(handleRequest);
  server.requestTimeout = 65000;
  server.headersTimeout = 10000;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { actualPort = server.address().port; server.removeListener('error', reject); server.on('error', onError); resolve(server); });
  });
}
function compareVersions(a, b) {
  const parse = value => String(value || '').split('.').slice(0, 3).map(part => Number.parseInt(part, 10) || 0);
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) ? 1 : -1;
  return 0;
}
module.exports = { PORT, PORTS, proofFor, validToken, allowedOrigin, compareVersions, createBridge };
