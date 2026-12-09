'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const REPOSITORY = 'MusingZone/vscode-translate-anywhere';
const ISSUE_API_URL = `https://api.github.com/repos/${REPOSITORY}/issues`;
const ISSUE_WEB_URL = `https://github.com/${REPOSITORY}/issues/new`;

const PREFIXES = {
  bug: '[Bug]',
  idea: '[Idea]',
  praise: '[Feedback]',
  other: '[Feedback]'
};
const DEFAULTS = {
  bug: 'Something is not working as expected.',
  idea: 'I have an idea for Translate Anywhere.',
  praise: 'Translate Anywhere works well.',
  other: 'Feedback from Translate Anywhere.'
};
const ERROR_CODES = Object.freeze([
  'lookup-failed', 'ai-failed', 'online-failed', 'vocab-failed', 'integration-failed',
  'command-failed', 'dictionary-download-failed', 'browser-unsupported',
  'paragraph-failed', 'browser-unavailable', 'extension-error'
]);
const VALID_ERROR_CODES = new Set(ERROR_CODES);
function createProblemNotifier(notify, { windowMs = 10 * 60 * 1000, isOwner = () => true, now = Date.now } = {}) {
  const lastShown = new Map();
  return (code, message, options = {}) => {
    if (!options.userInitiated && !options.allowNonOwner && !isOwner()) return Promise.resolve(undefined);
    const time = now();
    if (!options.userInitiated && time - (lastShown.get(code) ?? -Infinity) < windowMs) return Promise.resolve(undefined);
    if (!options.userInitiated) lastShown.set(code, time);
    return Promise.resolve(notify(message, options));
  };
}
const AREAS = {
  selection: 'Selection / dictionary',
  paragraph: 'Paragraph translation',
  fullPage: 'Full-page translation',
  markdown: 'Markdown preview / Release Notes',
  browser: 'Integrated browser / local HTML',
  extensions: 'Other extension pages',
  sidebar: 'Sidebar / setup',
  other: 'Other'
};

function sanitizeErrorDetail(text) {
  if (typeof text !== 'string') return '';
  let line = text.split(/\r?\n/, 1)[0];
  const urls = [];
  line = line.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, match => {
    try {
      const url = new URL(match);
      const safe = `${url.protocol}//${url.host}`;
      urls.push(safe);
      return `\u0000URL${urls.length - 1}\u0000`;
    } catch { return '[redacted URL]'; }
  });
  line = line
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted email]')
    .replace(/(["'])(?:[A-Za-z]:[\\/]|\\\\|\/)[\s\S]*?\1/g, '$1[redacted path]$1')
    .replace(/\b[A-Za-z]:[\\/][^\r\n"']*(?=:\d+(?::\d+)?(?:\b|$))/g, '[redacted path]')
    .replace(/\\\\[^\s"'<>]+(?:\\[^\s"'<>]+)+/g, '[redacted path]')
    .replace(/\b[A-Za-z]:[\\/][^\s"'<>]+/g, '[redacted path]')
    .replace(/(^|[\s(])\/(?:[^/\s"'<>]+\/)*[^/\s"'<>]+/g, '$1[redacted path]')
    .replace(/(?<![A-Za-z0-9_\-+/=])[A-Za-z0-9_\-+/=]{24,}(?![A-Za-z0-9_\-+/=])/g, '[redacted token]')
    .replace(/\u0000URL(\d+)\u0000/g, (_match, index) => urls[Number(index)] || '[redacted URL]')
    .replace(/\s+/g, ' ').trim();
  return line.slice(0, 200);
}

function buildErrorPrefill({ code, detail, lang, area = '' } = {}) {
  if (!VALID_ERROR_CODES.has(code)) throw new Error('Invalid error code.');
  const areas = {
    'lookup-failed': 'selection', 'ai-failed': 'selection', 'online-failed': 'selection', 'vocab-failed': 'selection',
    'integration-failed': 'sidebar', 'command-failed': 'sidebar', 'dictionary-download-failed': 'selection',
    'browser-unsupported': 'browser', 'paragraph-failed': 'paragraph', 'browser-unavailable': 'browser',
    'extension-error': 'other'
  };
  const selectedArea = area && Object.hasOwn(AREAS, area) ? area : areas[code];
  const safe = sanitizeErrorDetail(detail);
  const language = String(lang || 'en').toLowerCase().startsWith('zh') ? 'zh' :
    String(lang || 'en').toLowerCase().startsWith('de') ? 'de' : 'en';
  const prompt = {
    en: `Error: ${code}${safe ? ` - ${safe}` : ''}\nWhat I was doing: `,
    zh: `\u9519\u8BEF\uFF1A${code}${safe ? ` - ${safe}` : ''}\n\u6211\u5F53\u65F6\u5728\u505A\u4EC0\u4E48\uFF1A`,
    de: `Fehler: ${code}${safe ? ` - ${safe}` : ''}\nWas ich gerade getan habe: `
  }[language];
  return { kind: 'bug', area: selectedArea, text: prompt };
}

const FEEDBACK_REQUEST_FILE = 'feedback-request.json';
function feedbackPayload(value) {
  if (!value || !VALID_ERROR_CODES.has(value.code)) return undefined;
  if (value.area !== undefined && value.area !== '' && !Object.hasOwn(AREAS, value.area)) return undefined;
  return {
    code: value.code,
    area: value.area && Object.hasOwn(AREAS, value.area) ? value.area : '',
    detail: sanitizeErrorDetail(typeof value.detail === 'string' ? value.detail.slice(0, 300) : '')
  };
}

function writeFeedbackRequest(stateFolder, value) {
  const payload = feedbackPayload(value);
  if (!payload) throw new Error('Invalid feedback request.');
  fs.mkdirSync(stateFolder, { recursive: true });
  const request = { id: crypto.randomUUID(), ...payload, at: Date.now() };
  const target = path.join(stateFolder, FEEDBACK_REQUEST_FILE);
  const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(request), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temp, target);
  } finally {
    try { fs.unlinkSync(temp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return request;
}

function claimFeedbackRequest(stateFolder, { focused, now = Date.now() } = {}) {
  if (!focused) return undefined;
  const target = path.join(stateFolder, FEEDBACK_REQUEST_FILE);
  const claimed = path.join(stateFolder, `.feedback-request-${process.pid}-${crypto.randomUUID()}.json`);
  try { fs.renameSync(target, claimed); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
  let request;
  try {
    request = JSON.parse(fs.readFileSync(claimed, 'utf8'));
  } catch {
    return undefined;
  } finally {
    try { fs.unlinkSync(claimed); } catch { /* already removed */ }
  }
  const payload = feedbackPayload(request);
  if (!payload || !Number.isFinite(request.at) || now < request.at || now - request.at > 15000) return undefined;
  return payload;
}

function buildFeedbackDraft(kind, message, diagnostics, version, area = '') {
  if (area !== '' && !Object.hasOwn(AREAS, area)) throw new Error('Invalid feedback area.');
  const normalizedKind = Object.hasOwn(PREFIXES, kind) ? kind : 'other';
  const text = String(message || '').trim() || DEFAULTS[normalizedKind];
  const subject = text.split(/\r?\n/, 1)[0].replace(/\s+/g, ' ').slice(0, 100);
  const title = `${PREFIXES[normalizedKind]} ${subject} (v${version})`;
  const body = [
    '## Feedback',
    '',
    text.slice(0, 4000),
    '',
    ...(area ? [`Area: ${AREAS[area]}`, ''] : []),
    '<details>',
    '<summary>Sanitized environment from Translate Anywhere</summary>',
    '',
    '```json',
    JSON.stringify(diagnostics, null, 2),
    '```',
    '',
    '</details>',
    '',
    '> Submitted from the extension. No selected text, API keys, tokens, workspace paths or logs are added automatically.'
  ].join('\n');
  return { kind: normalizedKind, title, body };
}

function feedbackBrowserUrl(draft) {
  const url = new URL(ISSUE_WEB_URL);
  url.searchParams.set('title', draft.title);
  url.searchParams.set('body', draft.body);
  return url.toString();
}

async function submitFeedbackIssue(draft, token, version, fetchImpl) {
  if (typeof token !== 'string' || !token) throw new Error('GitHub sign-in is required.');
  if (typeof fetchImpl !== 'function') throw new Error('Network unavailable.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let response;
  try {
    response = await fetchImpl(ISSUE_API_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': `vscode-translate-anywhere/${version}`,
        'X-GitHub-Api-Version': '2026-03-10'
      },
      body: JSON.stringify({ title: draft.title, body: draft.body }),
      signal: controller.signal
    });
  } catch (error) {
    if (controller.signal.aborted) throw new Error('GitHub did not respond within 15 seconds.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
  const raw = await response.text();
  let payload;
  try { payload = raw ? JSON.parse(raw) : {}; }
  catch { payload = {}; }
  if (!response.ok) {
    const message = typeof payload.message === 'string' ? payload.message : `HTTP ${response.status}`;
    const error = new Error(`GitHub rejected the feedback: ${message}`);
    error.status = response.status;
    throw error;
  }
  if (!Number.isInteger(payload.number) || typeof payload.html_url !== 'string') {
    throw new Error('GitHub returned an invalid issue response.');
  }
  const issueUrl = new URL(payload.html_url);
  if (issueUrl.hostname.toLowerCase() !== 'github.com') {
    throw new Error('GitHub returned an unexpected issue URL.');
  }
  return { number: payload.number, url: issueUrl.toString() };
}

module.exports = {
  AREAS, ERROR_CODES, FEEDBACK_REQUEST_FILE, buildErrorPrefill, createProblemNotifier, buildFeedbackDraft, claimFeedbackRequest, feedbackBrowserUrl,
  sanitizeErrorDetail, submitFeedbackIssue, writeFeedbackRequest, ISSUE_API_URL
};
