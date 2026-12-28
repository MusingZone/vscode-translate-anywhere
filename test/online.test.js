'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  ONLINE_PROVIDERS, ONLINE_LANGUAGES, OnlineTranslator, splitSegments, filterAIHordeModels,
  AI_HORDE_CHAT_URL, AI_HORDE_MODELS_URL, AI_HORDE_GUEST_KEY
} = require('../src/online');

const json = data => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
const google = text => json([[[text, 'source']], null, 'en']);
const mymemory = text => json({ responseStatus: 200, quotaFinished: false, responseData: { translatedText: text } });
const hordeModels = () => json({ data: [
  { id: 'Qwen/Qwen4-35B-A3B', top_provider: { max_completion_tokens: 16384 } },
  { id: 'Qwen/Qwen3.8-Flash-Next', top_provider: { max_completion_tokens: 3584 } },
  { id: 'koboldcpp/gemma-4-E4B-it', top_provider: { max_completion_tokens: 2048 } }
] });
const hordeReply = text => json({ model: 'Qwen/Qwen4-35B-A3B', choices: [{ finish_reason: 'stop',
  message: { role: 'assistant', content: text } }] });
const options = { provider: 'google', source: 'auto', target: 'zh-CN', text: 'Hello world.' };

test('online providers and languages match the manifest; new users default online', () => {
  const properties = require('../package.json').contributes.configuration.properties;
  assert.deepEqual(properties['translateAnywhere.online.provider'].enum, Object.keys(ONLINE_PROVIDERS));
  assert.deepEqual(properties['translateAnywhere.targetLanguage'].enum, ONLINE_LANGUAGES);
  assert.deepEqual(properties['translateAnywhere.online.sourceLanguage'].enum, ['auto', ...ONLINE_LANGUAGES]);
  assert.equal(properties['translateAnywhere.translation.engine'].default, 'online');
});

test('UTF-8 segmentation is lossless, within 500 bytes, and never joins paragraphs', () => {
  for (const text of ['hello world', '  a \r\n\r\n b\n', 'first\rsecond\r\nthird', '你好😀'.repeat(260), 'word '.repeat(400), 'x'.repeat(1200), '']) {
    const segments = splitSegments(text);
    assert.equal(segments.map(part => part.whitespace ?? part.text).join(''), text);
    for (const { text: part } of segments) {
      if (part === undefined) continue;
      assert.ok(part.length > 0);
      assert.ok(Buffer.byteLength(part) <= 500);
      assert.ok(!/[\r\n]/.test(part));
      assert.ok(!/[\ud800-\udbff]$/.test(part), 'no dangling high surrogate');
    }
  }
});

test('Google uses fixed HTTPS endpoint, no credentials, and joins response segments', async () => {
  const translator = new OnlineTranslator({ fetchImpl: async (url, init) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin + parsed.pathname, ONLINE_PROVIDERS.google.url);
    assert.equal(parsed.searchParams.get('q'), options.text);
    assert.equal(parsed.searchParams.get('sl'), 'auto');
    assert.equal(parsed.searchParams.get('tl'), 'zh-CN');
    assert.equal(parsed.searchParams.get('client'), 'gtx');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.deepEqual(init.headers, { Accept: 'application/json' });
    return json([[['你好', 'Hello'], ['世界。', 'world.']], null, 'en']);
  } });
  const deltas = [];
  assert.equal(await translator.translate({ ...options, onDelta: part => deltas.push(part) }), '你好世界。');
  assert.deepEqual(deltas, ['你好世界。']);
});

test('online auto detection reaches callers and survives memory-cache hits', async () => {
  const detected = [];
  const translator = new OnlineTranslator({ fetchImpl: async () =>
    json([[['Bonjour', 'bonjour']], null, 'fr'])
  });
  const request = () => translator.translate({
    ...options, text: 'bonjour', onDetectedLanguage: language => detected.push(language)
  });
  assert.equal(await request(), 'Bonjour');
  assert.equal(await request(), 'Bonjour');
  assert.deepEqual(detected, ['fr', 'fr']);

  const myMemoryDetected = [];
  const myMemory = new OnlineTranslator({ fetchImpl: async () => json({
    responseStatus: 200, responseData: {
      translatedText: 'hola', detectedLanguage: 'es'
    }
  }) });
  await myMemory.translate({
    ...options, provider: 'mymemory', text: 'Hola',
    onDetectedLanguage: language => myMemoryDetected.push(language)
  });
  assert.deepEqual(myMemoryDetected, ['es']);
});

test('MyMemory uses Autodetect for an automatic source and splits long multibyte paragraphs without losing whitespace', async () => {
  let calls = 0;
  let pair = 'zh-CN|de';
  const translator = new OnlineTranslator({ fetchImpl: async url => {
    calls++;
    const params = new URL(url).searchParams;
    assert.equal(params.get('langpair'), pair);
    const text = params.get('q');
    assert.ok(Buffer.byteLength(text) <= 500);
    assert.ok(!text.includes('\n'));
    assert.equal(params.get('key'), null);
    assert.equal(params.get('de'), null, 'no email submitted');
    return mymemory(text);
  } });
  pair = 'Autodetect|zh-CN';
  assert.equal(await translator.translate({ ...options, provider: 'mymemory' }), options.text);
  assert.equal(calls, 1);
  pair = 'zh-CN|de';
  calls = 0;
  const text = ' \n' + '你好😀'.repeat(150) + '\n\n  第二段 ';
  assert.equal(await translator.translate({ provider: 'mymemory', text, source: 'zh-CN', target: 'de' }), text);
  assert.ok(calls > 3);
});

test('AI Horde lists only translation-suited models that accept the requested output, largest limit first', () => {
  const models = filterAIHordeModels([
    { id: 'gpt-6-luna', top_provider: { max_completion_tokens: 4096 } },
    { id: 'koboldcpp/Gemma-4-E4B-it-Ultra-Uncensored-Heretic', top_provider: { max_completion_tokens: 4096 } },
    { id: 'koboldcpp/L3-8B-Stheno-v3.2', top_provider: { max_completion_tokens: 4096 } },
    { id: 'tiny/Qwen-0.6B', top_provider: { max_completion_tokens: 512 } },
    { id: 'koboldcpp/gemma-4-E4B-it', top_provider: { max_completion_tokens: 2048 } },
    { id: 'Qwen/Qwen3.8-Flash-Next', top_provider: { max_completion_tokens: 3584 } },
    { id: 'Qwen/Qwen4-35B-A3B', top_provider: { max_completion_tokens: 16384 } }
  ]);
  assert.deepEqual(models.map(model => model.id), [
    'Qwen/Qwen4-35B-A3B', 'Qwen/Qwen3.8-Flash-Next', 'koboldcpp/gemma-4-E4B-it'
  ]);
});

test('AI Horde uses its public anonymous guest API, pinned model, translation prompt and memory-only cache', async () => {
  let calls = 0;
  const translator = new OnlineTranslator({ fetchImpl: async (url, init) => {
    calls++;
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, `Bearer ${AI_HORDE_GUEST_KEY}`);
    assert.equal(url, AI_HORDE_CHAT_URL, 'a pinned model needs no model list');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers['X-Title'], 'Translate Anywhere');
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'Qwen/Qwen4-35B-A3B');
    assert.equal(body.stream, true);
    assert.equal(body.horde.include_reasoning, false);
    assert.equal(body.messages.length, 2);
    assert.match(body.messages[0].content, /technical documentation|dictionary and translator/);
    assert.deepEqual(JSON.parse(body.messages[1].content), { text: 'Hello world.' });
    return hordeReply('你好，世界。');
  } });
  const request = { provider: 'aihorde', source: 'auto', target: 'zh-CN',
    targetLanguage: 'Simplified Chinese', modelId: 'Qwen/Qwen4-35B-A3B', ...{ text: options.text } };
  const deltas = [];
  assert.equal(await translator.translate({ ...request, onDelta: delta => deltas.push(delta) }), '你好，世界。');
  assert.equal(await translator.translate(request), '你好，世界。');
  assert.deepEqual(deltas, ['你好，世界。']);
  assert.equal(calls, 1, 'the repeated request is served from the memory cache');
});

test('AI Horde automatic mode chooses a bounded model set and never touches the personal VS Code model API', async () => {
  let requestBody;
  const translator = new OnlineTranslator({ fetchImpl: async (url, init) => {
    if (url === AI_HORDE_MODELS_URL) return hordeModels();
    requestBody = JSON.parse(init.body);
    return hordeReply('自动结果');
  } });
  assert.equal(await translator.translate({
    provider: 'aihorde', source: 'auto', target: 'zh-CN', targetLanguage: 'Simplified Chinese',
    text: 'Automatic result', modelId: ''
  }), '自动结果');
  assert.equal(requestBody.model, undefined);
  assert.deepEqual(requestBody.models, [
    'Qwen/Qwen4-35B-A3B', 'Qwen/Qwen3.8-Flash-Next', 'koboldcpp/gemma-4-E4B-it'
  ]);
  assert.ok(requestBody.models.length <= 5);
});

test('AI Horde streams are cleaned and validated before anything reaches the caller', async () => {
  const sse = fragments => new Response([
    ...fragments.flatMap(content => ['data: ' + JSON.stringify({ choices: [{ delta: { content } }] }), '']),
    'data: [DONE]',
    ''
  ].join('\n'), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
  let calls = 0;
  const translator = new OnlineTranslator({ retryDelays: [0], fetchImpl: async (_url, init) => {
    const prompt = JSON.parse(init.body).messages[0].content;
    // The first worker echoes the instructions; the retry leaks reasoning split across fragments.
    return ++calls === 1 ? sse([prompt.slice(0, 40), prompt.slice(40)])
      : sse(['The user wants', ' Chinese.</th', 'ink>你好，', '世界。']);
  } });
  const deltas = [];
  assert.equal(await translator.translate({
    provider: 'aihorde', source: 'auto', target: 'zh-CN', targetLanguage: 'Simplified Chinese',
    modelId: 'Qwen/Qwen4-35B-A3B', text: 'Hello world.', onDelta: delta => deltas.push(delta)
  }), '你好，世界。');
  assert.equal(calls, 2);
  assert.deepEqual(deltas, ['你好，世界。'], 'neither the echo nor the reasoning is shown');

  const failed = new OnlineTranslator({ fetchImpl: async () =>
    new Response(`data: ${JSON.stringify({ error: { message: 'No worker accepted the request' } })}\n\ndata: [DONE]\n`, {
      headers: { 'Content-Type': 'text/event-stream' }
    }) });
  await assert.rejects(failed.translate({
    provider: 'aihorde', source: 'auto', target: 'zh-CN', targetLanguage: 'Simplified Chinese',
    modelId: 'Qwen/Qwen4-35B-A3B', text: 'Another sentence.'
  }), /No worker accepted/);
});

test('AI Horde repairs worker quirks seen live: leaked reasoning, double-encoded UTF-8 and echoed instructions', async () => {
  const replies = [
    'The user wants Chinese.</think>推送前请先运行 npm test。',
    '<analysis>translation plan</analysis>检查结束。',
    Buffer.from('运行 npm test。', 'utf8').toString('latin1'),
    'Grüße aus Köln'
  ];
  let echoed = 0;
  const translator = new OnlineTranslator({ retryDelays: [0], fetchImpl: async (_url, init) => {
    if (replies.length) return hordeReply(replies.shift());
    echoed++;
    return hordeReply(JSON.parse(init.body).messages[0].content);
  } });
  const request = text => translator.translate({ provider: 'aihorde', target: 'zh-CN', targetLanguage: 'Simplified Chinese',
    modelId: 'Qwen/Qwen4-35B-A3B', text });
  assert.equal(await request('One.'), '推送前请先运行 npm test。');
  assert.equal(await request('Two.'), '检查结束。');
  assert.equal(await request('Three.'), '运行 npm test。');
  assert.equal(await request('Four.'), 'Grüße aus Köln', 'genuine Latin-1 text is left alone');
  await assert.rejects(request('Five.'), /returned no translation/);
  assert.equal(echoed, 2, 'an echo is retried once on another worker, then reported');
  replies.push('<reasoning>unfinished', '重试后成功。');
  assert.equal(await request('Six.'), '重试后成功。', 'unfinished reasoning is retried, never displayed');
});

test('AI Horde retries a worker that returns long markup untranslated or with placeholder tags', async () => {
  const source = '<g1>Feedback flow</g1>: the current version requests a broad scope and posts a public issue directly.';
  const replies = [
    '<gN>Feedback flow</gN>: The current version requests a broad scope and posts a public issue directly.',
    source,
    '<g1>反馈流程</g1>：当前版本请求过宽的权限并直接发布公开 issue。'
  ];
  const translator = new OnlineTranslator({ retryDelays: [0, 0], fetchImpl: async () => hordeReply(replies.shift()) });
  const request = text => translator.translate({ provider: 'aihorde', target: 'zh-CN', targetLanguage: 'Simplified Chinese',
    modelId: 'Qwen/Qwen4-35B-A3B', mode: 'markup', text });
  assert.equal(await request(source), '<g1>反馈流程</g1>：当前版本请求过宽的权限并直接发布公开 issue。');
  assert.equal(replies.length, 0);
  replies.push('VS Code');
  assert.equal(await request('VS Code'), 'VS Code', 'short names may legitimately stay unchanged');
  replies.push('Visual Studio Code');
  assert.equal(await request('Visual Studio Code'), 'Visual Studio Code', 'product titles may legitimately stay unchanged');
  replies.push('Open settings.', '打开设置。');
  assert.equal(await translator.translate({ provider: 'aihorde', target: 'zh-CN', targetLanguage: 'Simplified Chinese',
    modelId: 'Qwen/Qwen4-35B-A3B', mode: 'paragraph', text: 'Open settings.' }), '打开设置。',
  'short paragraph echoes are retried in the online AI path too');
  replies.push('Ein <gN>-Tag bleibt erhalten.');
  assert.equal(await request('A literal <gN> tag stays.'), 'Ein <gN>-Tag bleibt erhalten.', 'placeholders already in the source are fine');
});

test('MyMemory can send a locally supplied contact email for the documented higher quota', async () => {
  let contact;
  const translator = new OnlineTranslator({ fetchImpl: async url => {
    contact = new URL(url).searchParams.get('de');
    return mymemory('translated');
  } });
  await translator.translate({ ...options, provider: 'mymemory', source: 'en', email: 'reader@example.com' });
  assert.equal(contact, 'reader@example.com');
});

test('AI Horde unwraps only a complete text JSON envelope before echo validation and display', async () => {
  const source = 'Translate what you read in VS Code: <g1>Chat</g1>, <g2>Markdown preview</g2> and other built-in pages.';
  const translated = '翻译你在 VS Code 中看到的内容：<g1>聊天</g1>、<g2>Markdown 预览</g2>和其他内置页面。';
  const replies = [
    JSON.stringify({ text: translated }),
    '```json\n' + JSON.stringify({ text: translated }) + '\n```',
    JSON.stringify({ text: source }),
    '{"text": "truncated',
    JSON.stringify({ text: translated, explanation: 'unexpected' }),
    translated
  ];
  const deltas = [];
  const translator = new OnlineTranslator({ retryDelays: [0, 0, 0], fetchImpl: async () => hordeReply(replies.shift()) });
  const request = () => {
    translator.cache.clear();
    return translator.translate({ provider: 'aihorde', target: 'zh-CN', targetLanguage: 'Simplified Chinese',
      modelId: 'Qwen/Qwen4-35B-A3B', mode: 'markup', text: source, onDelta: delta => deltas.push(delta) });
  };
  assert.equal(await request(), translated);
  assert.equal(await request(), translated);
  assert.equal(await request(), translated);
  assert.deepEqual(deltas, [translated, translated, translated], 'JSON syntax, malformed output and echoes never reach the caller');
  assert.equal(replies.length, 0);

  const failed = new OnlineTranslator({ retryDelays: [], fetchImpl: async () => hordeReply('{"text":42}') });
  await assert.rejects(failed.translate({ provider: 'aihorde', target: 'zh-CN', modelId: 'test', text: source }), /unsupported translation JSON/);
  assert.equal(failed.cache.size, 0);
});

test('online cache is case-sensitive and isolated by provider, source and target', async () => {
  let calls = 0;
  const translator = new OnlineTranslator({ fetchImpl: async url => {
    calls++;
    return new URL(url).hostname === 'translate.googleapis.com' ? google('result') : mymemory('result');
  } });
  await translator.translate(options);
  await translator.translate(options);
  assert.equal(calls, 1);
  await translator.translate({ ...options, text: options.text.toLowerCase() });
  await translator.translate({ ...options, target: 'de' });
  await translator.translate({ ...options, source: 'en' });
  await translator.translate({ ...options, provider: 'mymemory', source: 'en' });
  assert.equal(calls, 5);
  for (let i = 0; i < 305; i++) await translator.translate({ ...options, text: String(i) });
  assert.equal(translator.cache.size, 300);
});

test('online failures are explicit, not cached and never fall back to another service', async () => {
  const cases = [
    [() => new Response('', { status: 429 }), /HTTP 429.*MyMemory/, 3],
    [() => new Response('', { status: 503 }), /HTTP 503/, 3],
    [() => new Response('', { status: 403 }), /HTTP 403/, 1],
    [() => new Response('<html>captcha</html>'), /invalid JSON/, 1],
    [() => json({ unexpected: true }), /unexpected response format/, 1],
    [() => google(''), /empty or invalid/, 1],
    [() => google('x'.repeat(6001)), /empty or invalid/, 1],
    [() => { throw new Error('URL containing private input'); }, /network request failed/, 1]
  ];
  for (const [response, expected, attempts] of cases) {
    let calls = 0;
    const translator = new OnlineTranslator({ retryDelays: [1, 1], fetchImpl: async url => {
      calls++;
      assert.equal(new URL(url).hostname, 'translate.googleapis.com');
      return response();
    } });
    await assert.rejects(translator.translate(options), expected);
    assert.equal(calls, attempts, 'only rate-limit responses are retried, at most twice, on the same service');
    assert.equal(translator.cache.size, 0);
  }
  for (const data of [
    { quotaFinished: true, responseStatus: 200 },
    { responseStatus: '429' },
    { responseStatus: 403 },
    { responseStatus: 200, mtLangSupported: false },
    { responseStatus: 200, responseData: { translatedText: 123 } },
    null
  ]) {
    const translator = new OnlineTranslator({ fetchImpl: async () => json(data) });
    await assert.rejects(translator.translate({ ...options, provider: 'mymemory', source: 'en' }), /quota|rejected|invalid/);
  }
});

test('MyMemory decodes entities as plain text, never markup', async () => {
  const translator = new OnlineTranslator({ fetchImpl: async () => mymemory('A &amp; B &lt;script&gt; &#x1F600; &#39; &#xD800;') });
  assert.equal(await translator.translate({ ...options, provider: 'mymemory', source: 'en' }), "A & B <script> 😀 ' &#xD800;");
});

test('online validates input before sending and same-language requests stay local', async () => {
  let calls = 0;
  const translator = new OnlineTranslator({ fetchImpl: async () => { calls++; return google('result'); } });
  for (const change of [{ provider: '__proto__' }, { target: 'xx' }, { source: 'xx' }, { text: '' }, { text: 123 }, { text: 'x'.repeat(1201) }]) {
    await assert.rejects(translator.translate({ ...options, ...change }));
  }
  assert.equal(await translator.translate({ ...options, source: 'en', target: 'en' }), options.text);
  assert.equal(calls, 0);
});

test('online bounds concurrency and removes cancelled queued work', async () => {
  const pending = [];
  let calls = 0;
  const translator = new OnlineTranslator({ concurrency: 1, fetchImpl: (_url, { signal }) => {
    calls++;
    return new Promise((resolve, reject) => {
      pending.push(() => resolve(google('translated')));
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  } });
  const first = translator.translate(options);
  const controller = new AbortController();
  const cancelled = translator.translate({ ...options, text: 'second', signal: controller.signal });
  const third = translator.translate({ ...options, text: 'third' });
  const rejection = assert.rejects(cancelled, /cancel queued/);
  controller.abort(new Error('cancel queued'));
  await rejection;
  assert.equal(calls, 1);
  assert.equal(translator.queue.length, 1);
  pending.shift()();
  assert.equal(await first, 'translated');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
  pending.shift()();
  assert.equal(await third, 'translated');
  assert.equal(translator.active, 0);
  assert.equal(translator.queue.length, 0);
});

test('aborting in flight prevents later segments, caching and success', async () => {
  const controller = new AbortController();
  let calls = 0;
  const translator = new OnlineTranslator({ fetchImpl: async () => { calls++; return mymemory('result'); } });
  await assert.rejects(translator.translate({
    ...options, provider: 'mymemory', source: 'en', text: 'a'.repeat(1100), signal: controller.signal,
    onDelta: () => controller.abort(new Error('permission revoked'))
  }), /permission revoked/);
  assert.equal(calls, 1);
  assert.equal(translator.cache.size, 0);
  assert.equal(translator.active, 0);
});

test('online timeout includes queue wait and releases all slots', async () => {
  const keepAlive = setInterval(() => {}, 100);
  try {
    const translator = new OnlineTranslator({ concurrency: 1, timeoutMs: 25, fetchImpl: (_url, { signal }) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) });
    await Promise.all([
      assert.rejects(translator.translate(options), /timed out/),
      assert.rejects(translator.translate({ ...options, text: 'queued' }), /timed out/)
    ]);
    assert.equal(translator.active, 0);
    assert.equal(translator.queue.length, 0);
  } finally { clearInterval(keepAlive); }
});

test('AI Horde timeout explains queue wait and discourages full-page translation', async t => {
  const originalTimeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', ms => {
    assert.equal(ms, 60000);
    return originalTimeout(25);
  });
  const keepAlive = setInterval(() => {}, 100);
  try {
    const translator = new OnlineTranslator({ fetchImpl: (_url, { signal }) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) });
    await assert.rejects(translator.translate({ provider: 'aihorde', target: 'zh-CN', modelId: 'test', text: 'Hello.' }),
      /timed out after 60 s.*AI Horde queue wait.*not recommended for full-page/);
    assert.equal(translator.cache.size, 0);
    assert.equal(translator.active, 0);
  } finally { clearInterval(keepAlive); }
});

test('default online limits are exactly two active and 24 queued; overflow never reaches the network', async () => {
  const controller = new AbortController();
  let calls = 0;
  const translator = new OnlineTranslator({ fetchImpl: (_url, { signal }) => {
    calls++;
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  const tasks = Array.from({ length: 26 }, (_, index) =>
    assert.rejects(translator.translate({ ...options, text: String(index), signal: controller.signal }), /cancel all/));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
  assert.equal(translator.active, 2);
  assert.equal(translator.queue.length, 24);
  await assert.rejects(translator.translate({ ...options, text: 'overflow' }), /queue is full/);
  controller.abort(new Error('cancel all'));
  await Promise.all(tasks);
  assert.equal(calls, 2);
  assert.equal(translator.active, 0);
  assert.equal(translator.queue.length, 0);
});

test('authenticated bridge revocation reaches the owner even when integration is disabled; it cannot grant consent', async () => {
  const { createBridge } = require('../src/bridge');
  const revoked = [];
  const server = await createBridge({
    token: 'test-secret', isEnabled: () => false, port: 0, onError: error => { throw error; },
    onRevokeOnline: async provider => revoked.push(provider)
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}/online/revoke`;
    const headers = { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': 'test-secret', 'Content-Type': 'application/json' };
    const send = (body, overrides = {}) => fetch(url, { method: 'POST', headers: { ...headers, ...overrides }, body: JSON.stringify(body) });
    assert.equal((await send({ provider: 'google' }, { Origin: 'https://example.com' })).status, 403);
    assert.equal((await send({ provider: 'google' }, { 'X-Immersive-Token': 'wrong' })).status, 401);
    assert.equal((await send({ provider: 'invalid' })).status, 400);
    assert.deepEqual(revoked, []);
    assert.deepEqual(await (await send({ provider: 'google', authorized: true })).json(), { revoked: true });
    assert.deepEqual(revoked, ['google'], 'route only revokes, regardless of extra grant-like fields');
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('bridge handover is authenticated, validated, and only offered to the callback', async () => {
  const { createBridge, compareVersions } = require('../src/bridge');
  assert.equal(compareVersions('0.7.0', '0.6.5'), 1);
  assert.equal(compareVersions('0.6.10', '0.6.9'), 1);
  assert.equal(compareVersions('0.7.0', '0.7.0'), 0);
  assert.equal(compareVersions('0.6.5', '1.0.0'), -1);
  const asked = [];
  const server = await createBridge({
    token: 'test-secret', isEnabled: () => false, port: 0, onError: error => { throw error; },
    onHandover: requester => {
      asked.push(requester);
      const requestVersion = typeof requester === 'string' ? requester : requester.version;
      return compareVersions(requestVersion, '0.7.0') > 0 || requester.runtimeStartedAt > 2000;
    }
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}/handover`;
    const headers = { Origin: 'vscode-file://vscode-app', 'X-Immersive-Token': 'test-secret', 'Content-Type': 'application/json' };
    const send = (body, overrides = {}) => fetch(url, { method: 'POST', headers: { ...headers, ...overrides }, body: JSON.stringify(body) });
    assert.equal((await send({ version: '9.0.0' }, { 'X-Immersive-Token': 'wrong' })).status, 401);
    assert.equal((await send({ version: '9.0.0' }, { Origin: 'https://example.com' })).status, 403);
    assert.equal((await send({ version: 'latest' })).status, 400);
    assert.equal((await send({ version: '0.7.1', focus: 'yes' })).status, 400);
    assert.equal((await send({ version: '0.7.1', uiHash: 'bad!', runtimeStartedAt: 3000 })).status, 400);
    assert.equal((await send({ version: '0.7.1', uiHash: 'aabbccdd', runtimeStartedAt: NaN })).status, 400);
    assert.equal((await send({ version: '0.7.1', uiHash: 'aabbccdd' })).status, 400);
    assert.deepEqual(asked, []);
    assert.deepEqual(await (await send({ version: '0.6.5' })).json(), { handover: false });
    assert.deepEqual(await (await send({ version: '0.7.1' })).json(), { handover: true });
    assert.deepEqual(await (await send({ version: '0.7.0', uiHash: 'AABBCCDD', runtimeStartedAt: 3000 })).json(), { handover: true });
    assert.deepEqual(asked, ['0.6.5', '0.7.1', { version: '0.7.0', uiHash: 'aabbccdd', runtimeStartedAt: 3000 }]);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('a transient Google refusal recovers on retry, and cancellation stops the backoff wait', async () => {
  let calls = 0;
  const translator = new OnlineTranslator({ retryDelays: [1, 1], fetchImpl: async () => {
    calls++;
    return calls === 1 ? new Response('', { status: 429 }) : google('你好');
  } });
  assert.equal(await translator.translate(options), '你好');
  assert.equal(calls, 2);

  calls = 0;
  const slow = new OnlineTranslator({ retryDelays: [2000], fetchImpl: async () => { calls++; return new Response('', { status: 429 }); } });
  const controller = new AbortController();
  const pending = assert.rejects(slow.translate({ ...options, text: 'Other.', signal: controller.signal }), /stop/);
  await new Promise(resolve => setTimeout(resolve, 20));
  controller.abort(new Error('stop'));
  await pending;
  assert.equal(calls, 1, 'no request after cancellation');
  assert.equal(slow.active, 0);
});

test('all retry waits share one budget, and a longer Retry-After gives up instead of retrying early', async () => {
  let calls = 0;
  let retryAfter = '';
  const refuse = async () => {
    calls++;
    return new Response('', { status: 429, headers: retryAfter ? { 'Retry-After': retryAfter } : {} });
  };
  const budgeted = new OnlineTranslator({ retryDelays: [30, 30], retryBudgetMs: 40, fetchImpl: refuse });
  const started = Date.now();
  await assert.rejects(budgeted.translate({ ...options, text: 'Budget.' }), /HTTP 429/);
  assert.equal(calls, 2, 'the second wait would exceed the shared budget, so it is not attempted');
  assert.ok(Date.now() - started < 200);

  calls = 0;
  retryAfter = '1';
  await assert.rejects(budgeted.translate({ ...options, text: 'Retry-After.' }), /HTTP 429/);
  assert.equal(calls, 1, 'Retry-After beyond the remaining budget is not retried early');

  const { RETRY_BUDGET_MS } = require('../src/online');
  assert.equal(RETRY_BUDGET_MS, 3000);
});
