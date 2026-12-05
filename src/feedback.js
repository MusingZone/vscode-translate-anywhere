'use strict';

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

module.exports = { buildFeedbackDraft, feedbackBrowserUrl, submitFeedbackIssue, ISSUE_API_URL };
