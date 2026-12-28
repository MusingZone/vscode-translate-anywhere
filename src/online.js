'use strict';

const { buildPrompt, isEcho, unwrapModelText, repairMarkupTags, sseData } = require('./providers');

const AI_HORDE_CHAT_URL = 'https://oai.aihorde.net/v1/chat/completions';
const AI_HORDE_MODELS_URL = 'https://oai.aihorde.net/v1/models';
const AI_HORDE_GUEST_KEY = '0000000000';
const AI_HORDE_MODEL_CACHE_MS = 60000;
const AI_HORDE_MAX_TOKENS = 1024;
const ONLINE_PROVIDERS = {
  google: { label: 'Google Translate (experimental)', url: 'https://translate.googleapis.com/translate_a/single' },
  mymemory: { label: 'MyMemory', url: 'https://api.mymemory.translated.net/get' },
  aihorde: { label: 'AI Horde (free community AI)' }
};
const ONLINE_LANGUAGES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'pt', 'it', 'ru', 'uk',
  'ar', 'hi', 'vi', 'th', 'id', 'tr', 'pl', 'nl'];
function normalizeLanguageCode(value) {
  const input = typeof value === 'object' && value
    ? value.language || value.code || value.lang
    : value;
  if (typeof input !== 'string') return undefined;
  const code = input.trim().replace(/_/g, '-').toLowerCase();
  if (!code) return undefined;
  if (code === 'zh' || code === 'zh-hans' || code === 'cmn' || code.startsWith('zh-cn')) return 'zh-CN';
  if (code === 'zh-hant' || code.startsWith('zh-tw') || code === 'yue') return 'zh-TW';
  return ONLINE_LANGUAGES.find(language => language.toLowerCase() === code) ||
    ONLINE_LANGUAGES.find(language => language.toLowerCase() === code.split('-')[0]);
}
// Instruction-tuned families that translate well; uncensored, role-play and debug fine-tunes do not.
const AI_HORDE_MODEL_FAMILIES = /(?:qwen|gemma|glm|deepseek|mistral)/i;
const AI_HORDE_MODEL_EXCLUDES = /(?:uncensored|abliterat|heretic|roleplay|nsfw|(?:^|[-_/])rp(?:[-_/]|$)|debug)/i;

function retryAfterSeconds(value) {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, (date - Date.now()) / 1000) : 0;
}

// Workers must accept the requested output length. Larger limits come first: they usually belong to larger models,
// while tiny models (0.6B-2B) advertise only a few hundred tokens.
function filterAIHordeModels(items) {
  const seen = new Set();
  return (Array.isArray(items) ? items : [])
    .map(item => ({ id: String(item?.id || '').trim(), maxTokens: Number(item?.top_provider?.max_completion_tokens) || 0 }))
    .filter(model => model.id && !seen.has(model.id) && seen.add(model.id) && AI_HORDE_MODEL_FAMILIES.test(model.id) &&
      !AI_HORDE_MODEL_EXCLUDES.test(model.id) && model.maxTokens >= AI_HORDE_MAX_TOKENS)
    .sort((a, b) => b.maxTokens - a.maxTokens || a.id.localeCompare(b.id));
}

async function errorDetail(response) {
  try {
    const text = await response.text();
    try {
      const data = JSON.parse(text);
      return String(data?.error?.message || data?.message || data?.error || text).slice(0, 300);
    } catch { return String(text).slice(0, 300); }
  } catch { return ''; }
}

async function listAIHordeModels({ fetchImpl = fetch, signal } = {}) {
  let response;
  try {
    response = await fetchImpl(AI_HORDE_MODELS_URL, {
      signal, redirect: 'error', credentials: 'omit',
      headers: { Accept: 'application/json', Authorization: `Bearer ${AI_HORDE_GUEST_KEY}`, 'X-Title': 'Translate Anywhere' }
    });
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error('AI Horde: could not load the free model list. Check connectivity and try again.', { cause: error });
  }
  if (!response.ok) {
    const detail = await errorDetail(response);
    throw new Error(`AI Horde: model list HTTP ${response.status}${detail ? `: ${detail}` : ''}.`);
  }
  let data;
  try { data = await response.json(); }
  catch { throw new Error('AI Horde: invalid model list response.'); }
  const models = filterAIHordeModels(data?.data);
  if (!models.length) throw new Error('AI Horde: no translation-suitable community model is online right now.');
  return models;
}

// Keep paragraph boundaries and whitespace outside requests; MyMemory allows at most 500 UTF-8 bytes.
function splitSegments(text, maxBytes = 500) {
  const segments = [];
  for (const paragraph of text.split(/((?:\r\n|[\r\n])+)/)) {
    if (!paragraph) continue;
    if (/^\s+$/.test(paragraph)) { segments.push({ whitespace: paragraph }); continue; }
    let remaining = paragraph;
    while (remaining) {
      const leading = /^\s+/.exec(remaining)?.[0];
      if (leading) {
        segments.push({ whitespace: leading });
        remaining = remaining.slice(leading.length);
        continue;
      }
      let end = 0;
      let bytes = 0;
      let boundary = 0;
      for (const char of remaining) {
        const size = Buffer.byteLength(char);
        if (bytes + size > maxBytes) break;
        bytes += size;
        end += char.length;
        if (/\s/.test(char)) boundary = end - char.length;
      }
      if (!end) throw new Error('The translation segment limit is too small.');
      if (end < remaining.length && boundary > 0) end = boundary;
      const chunk = remaining.slice(0, end);
      const content = chunk.trimEnd();
      segments.push({ text: content });
      if (content.length < chunk.length) segments.push({ whitespace: chunk.slice(content.length) });
      remaining = remaining.slice(end);
    }
  }
  return segments;
}

function decodeEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, entity) => {
    if (entity[0] !== '#') return named[entity.toLowerCase()];
    const point = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : whole;
  });
}

// The reply is buffered, not streamed to the caller: leaked reasoning, double-encoded UTF-8 and echoed
// instructions can only be recognised in the complete text, and an echo is retried on another worker.
async function translateWithAIHorde({
  text, targetLanguage, modelId, models, mode, signal, fetchImpl
}) {
  const selection = modelId ? { model: modelId } : { models };
  const body = {
    ...selection,
    messages: [
      { role: 'system', content: buildPrompt(mode, targetLanguage) },
      { role: 'user', content: JSON.stringify({ text }) }
    ],
    max_tokens: AI_HORDE_MAX_TOKENS,
    temperature: 0,
    stream: true,
    horde: { include_reasoning: false }
  };
  let response;
  try {
    response = await fetchImpl(AI_HORDE_CHAT_URL, {
      method: 'POST', signal, redirect: 'error', credentials: 'omit',
      headers: {
        Accept: 'application/json', 'Content-Type': 'application/json',
        Authorization: `Bearer ${AI_HORDE_GUEST_KEY}`, 'X-Title': 'Translate Anywhere'
      },
      body: JSON.stringify(body)
    });
  } catch (error) {
    signal.throwIfAborted();
    throw new Error('AI Horde: network request failed. The community service may be unavailable; try again later.', { cause: error });
  }
  if (!response.ok) {
    const detail = await errorDetail(response);
    const shouldRetry = response.headers?.get?.('x-should-retry');
    const limited = (response.status === 429 || response.status === 503) && shouldRetry !== 'false';
    const quota = response.status === 402 ? ' Free anonymous capacity is unavailable right now; try later.' : '';
    throw Object.assign(new Error(`AI Horde: HTTP ${response.status}.${quota}${detail ? ` ${detail}` : ''}`), {
      retryable: limited, retryAfter: retryAfterSeconds(response.headers?.get?.('retry-after'))
    });
  }
  let data;
  let translation = '';
  if ((response.headers.get('content-type') || '').includes('event-stream')) {
    for await (const payload of sseData(response.body)) {
      if (!payload) continue;
      if (payload === '[DONE]') break;
      let event;
      try { event = JSON.parse(payload); } catch { continue; }
      if (event.error) throw new Error(`AI Horde: ${String(event.error.message || event.error).slice(0, 300)}`);
      const fragment = event.choices?.[0]?.delta?.content || '';
      if (!fragment) continue;
      translation += fragment;
      if (translation.length > 6000) throw new Error('AI Horde: the translation exceeded 6000 characters.');
    }
  } else {
    try { data = await response.json(); }
    catch { throw new Error('AI Horde: invalid JSON response.'); }
    if (data?.error) throw new Error(`AI Horde: ${String(data.error.message || data.error).slice(0, 300)}`);
    const content = data?.choices?.[0]?.message?.content;
    translation = typeof content === 'string' ? content
      : Array.isArray(content) ? content.map(part => part?.text || '').join('') : '';
  }
  if (typeof translation !== 'string') translation = '';
  translation = cleanAIHordeText(translation);
  if (mode === 'markup') translation = repairMarkupTags(translation, text);
  if (!translation || translation.length > 6000) throw new Error('AI Horde: empty or invalid translation.');
  // Some workers echo the instructions instead of answering; another worker may do better.
  if (translation.startsWith(body.messages[0].content.slice(0, 60))) {
    throw Object.assign(new Error('AI Horde: the community worker returned no translation. Try again.'), { retryable: true, retryAfter: 0 });
  }
  // Weak workers sometimes copy the placeholder names from the instructions (<gN>) or return the text untranslated.
  const placeholder = /<\s*\/?\s*[gx]\s*[a-z]\w*\s*\/?\s*>/i;
  if ((placeholder.test(translation) && !placeholder.test(text)) || isEcho(text, translation, mode)) {
    throw Object.assign(new Error('AI Horde: the community worker returned the text untranslated. Try again.'), { retryable: true, retryAfter: 0 });
  }
  return translation;
}

// Volunteer workers differ: some leak reasoning despite include_reasoning=false, some double-encode UTF-8.
function cleanAIHordeText(text) {
  text = text.trim();
  if (/[\u0080-\u00ff]/.test(text) && !/[^\u0000-\u00ff]/.test(text)) {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(text, char => char.charCodeAt(0))); }
    catch { /* genuine Latin-1 text */ }
  }
  try {
    return unwrapModelText(text);
  } catch (error) {
    const detail = /unfinished reasoning/.test(error.message) ? 'unfinished reasoning' :
      /malformed JSON/.test(error.message) ? 'malformed translation JSON' :
      /unfinished code fence/.test(error.message) ? 'unfinished translation code fence' :
      'unsupported translation JSON';
    throw Object.assign(new Error(`AI Horde: the worker returned ${detail}. Try again.`), {
      retryable: true, retryAfter: 0, cause: error
    });
  }
}

async function translateSegment({
  provider, text, source, target, targetLanguage, mode, modelId, models, email, signal, fetchImpl
}) {
  const preset = ONLINE_PROVIDERS[provider];
  if (provider === 'aihorde') {
    const translation = await translateWithAIHorde({
      text, targetLanguage, modelId, models, mode, signal, fetchImpl
    });
    return { translation };
  }
  const url = new URL(preset.url);
  if (provider === 'google') {
    url.search = new URLSearchParams({ client: 'gtx', sl: source, tl: target, dt: 't', q: text }).toString();
  } else {
    // MyMemory detects the source language itself when given "Autodetect".
    const params = new URLSearchParams({ q: text, langpair: `${source === 'auto' ? 'Autodetect' : source}|${target}`, mt: '1' });
    if (email) params.set('de', email);
    url.search = params.toString();
  }
  let response;
  try {
    response = await fetchImpl(url.toString(), { signal, redirect: 'error', credentials: 'omit', headers: { Accept: 'application/json' } });
  } catch (error) {
    signal.throwIfAborted();
    throw new Error(`${preset.label}: network request failed. Check connectivity / proxy settings.`, { cause: error });
  }
  if (!response.ok) {
    const limited = response.status === 429 || response.status === 503;
    throw Object.assign(new Error(`${preset.label}: HTTP ${response.status}.${limited ? (provider === 'google'
      ? ' Google is temporarily refusing requests from your network (common behind shared corporate proxies). Try again shortly or switch the online service to MyMemory in the Translate Anywhere sidebar.'
      : ' Rate limit reached; try later or choose another engine.') : ''}`), {
      retryable: limited, retryAfter: retryAfterSeconds(response.headers?.get?.('retry-after'))
    });
  }
  let data;
  try { data = await response.json(); }
  catch { throw new Error(`${preset.label}: invalid JSON response.`); }
  let translation;
  if (provider === 'google') {
    if (!Array.isArray(data) || !Array.isArray(data[0]) || !data[0].length ||
        !data[0].every(part => Array.isArray(part) && typeof part[0] === 'string')) {
      throw new Error(`${preset.label}: unexpected response format. The experimental endpoint may have changed.`);
    }
    translation = data[0].map(part => part[0]).join('');
  } else {
    if (data?.quotaFinished || Number(data?.responseStatus) === 429) {
      const allowance = email ? '50,000' : '5,000';
      throw new Error(`MyMemory: daily quota exhausted (${allowance} characters/day with the current contact-email setting). Try later or choose another engine.`);
    }
    if (Number(data?.responseStatus) !== 200 || data?.mtLangSupported === false) {
      throw new Error('MyMemory: translation rejected. Check the source/target language and service quota.');
    }
    translation = data?.responseData?.translatedText;
    if (typeof translation === 'string') translation = decodeEntities(translation);
  }
  if (typeof translation !== 'string' || !translation.trim() || translation.length > 6000) {
    throw new Error(`${preset.label}: empty or invalid translation.`);
  }
  const detected = provider === 'google' ? data[2]
    : data?.responseData?.detectedLanguage ?? data?.detectedLanguage;
  return {
    translation: translation.trim(),
    detectedLanguage: source === 'auto' ? normalizeLanguageCode(detected) : normalizeLanguageCode(source)
  };
}

// Google's refusals behind shared proxies are usually brief and tied to one egress node, so a rate-limited
// request is retried at most twice with backoff. All waits share one budget; a Retry-After beyond what is left
// is honoured by giving up instead of retrying early. Never another service.
const RETRY_DELAYS = [400, 1200];
const RETRY_BUDGET_MS = 3000;
async function translateWithRetry(options, delays = RETRY_DELAYS, budget = RETRY_BUDGET_MS) {
  let remaining = budget;
  for (let attempt = 0; ; attempt++) {
    try { return await translateSegment(options); }
    catch (error) {
      if (!error.retryable || attempt >= delays.length) throw error;
      const wait = Math.max(delays[attempt], error.retryAfter * 1000);
      if (wait > remaining) throw error;
      remaining -= wait;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { options.signal.removeEventListener('abort', abort); resolve(); }, wait);
        const abort = () => { clearTimeout(timer); reject(options.signal.reason); };
        options.signal.addEventListener('abort', abort, { once: true });
      });
    }
  }
}

class OnlineTranslator {
  constructor({ fetchImpl = fetch, concurrency = 2, timeoutMs = 30000, retryDelays = RETRY_DELAYS, retryBudgetMs = RETRY_BUDGET_MS } = {}) {
    this.fetchImpl = fetchImpl;
    this.retryDelays = retryDelays;
    this.retryBudgetMs = retryBudgetMs;
    this.concurrency = concurrency;
    this.timeoutMs = timeoutMs;
    this.active = 0;
    this.queue = [];
    this.cache = new Map();
    this.aiHordeModels = [];
    this.aiHordeModelsAt = 0;
  }

  async acquire(signal) {
    signal.throwIfAborted();
    if (this.active < this.concurrency) { this.active++; return; }
    if (this.queue.length >= 24) throw new Error('Online translation queue is full; try again shortly.');
    await new Promise((resolve, reject) => {
      const entry = { resolve: () => { signal.removeEventListener('abort', abort); resolve(); } };
      const abort = () => {
        this.queue.splice(this.queue.indexOf(entry), 1);
        reject(signal.reason);
      };
      this.queue.push(entry);
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  release() {
    const next = this.queue.shift();
    if (next) next.resolve();
    else this.active--;
  }

  async listAIHordeModels({ force = false, signal } = {}) {
    if (!force && this.aiHordeModels.length && Date.now() - this.aiHordeModelsAt < AI_HORDE_MODEL_CACHE_MS) {
      return [...this.aiHordeModels];
    }
    const available = await listAIHordeModels({ fetchImpl: this.fetchImpl, signal });
    this.aiHordeModels = available;
    this.aiHordeModelsAt = Date.now();
    return [...available];
  }

  async translate({
    provider, text, source = 'auto', target, targetLanguage = target, modelId = '', email = '', mode = 'selection',
    signal, onDelta, onDetectedLanguage
  }) {
    if (!Object.hasOwn(ONLINE_PROVIDERS, provider)) throw new Error('Unknown online translation provider.');
    if (!ONLINE_LANGUAGES.includes(target) || !(source === 'auto' || ONLINE_LANGUAGES.includes(source))) {
      throw new Error('Unsupported online translation language.');
    }
    if (typeof text !== 'string' || !text.trim() || text.length > 1200) throw new Error('Select between 1 and 1200 characters.');
    signal?.throwIfAborted();
    // AI Horde detects the source language itself.
    if (provider === 'aihorde') source = 'auto';
    const key = JSON.stringify([provider, source, target, text, ...provider === 'aihorde' ? [modelId, mode] : []]);
    if (this.cache.has(key)) {
      const result = this.cache.get(key);
      onDetectedLanguage?.(result.detectedLanguage);
      return result.translation;
    }
    const totalTimeout = provider === 'aihorde' ? Math.max(this.timeoutMs, 60000) : this.timeoutMs;
    const timeout = AbortSignal.timeout(totalTimeout);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let acquired = false;
    try {
      await this.acquire(combined);
      acquired = true;
      combined.throwIfAborted();
      let translation = '';
      let detectedLanguage = source !== 'auto' ? normalizeLanguageCode(source) : undefined;
      if (provider === 'aihorde') {
        // One request keeps paragraph context; the model keeps the line breaks.
        const models = modelId ? [] : (await this.listAIHordeModels({ signal: combined })).slice(0, 5).map(model => model.id);
        const result = await translateWithRetry({
          provider, text, targetLanguage, mode, modelId, models, signal: combined, fetchImpl: this.fetchImpl
        }, this.retryDelays, this.retryBudgetMs);
        translation = result.translation;
        combined.throwIfAborted();
        onDelta?.(translation);
        combined.throwIfAborted();
      } else {
        const segments = splitSegments(text, provider === 'mymemory' ? 500 : 1000);
        for (const segment of segments) {
          combined.throwIfAborted();
          const result = segment.whitespace !== undefined ? { translation: segment.whitespace }
            : source === target ? { translation: segment.text, detectedLanguage: source }
              : await translateWithRetry({
                provider, text: segment.text, source, target, email, signal: combined, fetchImpl: this.fetchImpl
              }, this.retryDelays, this.retryBudgetMs);
          const part = result.translation;
          detectedLanguage ||= result.detectedLanguage;
          combined.throwIfAborted();
          translation += part;
          if (translation.length > 6000) throw new Error('Online translation exceeded 6000 characters.');
          onDelta?.(part);
          combined.throwIfAborted();
        }
      }
      if (this.cache.size >= 300) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(key, { translation, detectedLanguage });
      onDetectedLanguage?.(detectedLanguage);
      return translation;
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (timeout.aborted) throw new Error(`Online translation timed out after ${Math.round(totalTimeout / 1000)} s.` +
        (provider === 'aihorde' ? ' AI Horde queue wait is included; it is not recommended for full-page translation. Try a shorter selection or another service.' : ''));
      throw error;
    } finally {
      if (acquired) this.release();
    }
  }
}

module.exports = {
  ONLINE_PROVIDERS, ONLINE_LANGUAGES, OnlineTranslator, RETRY_BUDGET_MS, splitSegments,
  AI_HORDE_CHAT_URL, AI_HORDE_MODELS_URL, AI_HORDE_GUEST_KEY, filterAIHordeModels
};
