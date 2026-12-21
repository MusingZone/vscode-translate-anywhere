'use strict';

const LOCALES = ['en', 'zh', 'de'];
const RELEASE_SUMMARIES = Object.freeze({
  '1.1.0': Object.freeze({
    priority: 100,
    toast: Object.freeze({
      en: 'new installs default to Online, and UI-only updates hot-swap without a reload',
      zh: '\u65b0\u5b89\u88c5\u9ed8\u8ba4\u4f7f\u7528\u5728\u7ebf\u7ffb\u8bd1\uff0c\u4ec5 UI \u66f4\u65b0\u53ef\u70ed\u66ff\u6362\u800c\u65e0\u9700\u91cd\u8f7d\u7a97\u53e3',
      de: 'Neue Installationen nutzen standardm\u00e4\u00dfig Online, und reine UI-Updates werden ohne Neuladen ausgetauscht'
    }),
    sidebar: Object.freeze({
      en: 'Online-first setup and in-place UI updates',
      zh: '\u5728\u7ebf\u4f18\u5148\u4e0e UI \u70ed\u66f4\u65b0',
      de: 'Online-Standard und UI-Hot-Swap'
    })
  }),
  '1.1.1': Object.freeze({
    priority: 90,
    toast: Object.freeze({
      en: 'safer bridge recovery and more reliable offline lookups',
      zh: '\u51bb\u7ed3\u7a97\u53e3\u5b89\u5168\u63a5\u7ba1\uff0c\u79bb\u7ebf\u67e5\u8bcd\u66f4\u53ef\u9760',
      de: 'sichere Bridge-\u00dcbernahme und zuverl\u00e4ssige Offline-W\u00f6rtersuche'
    }),
    sidebar: Object.freeze({
      en: 'Safe bridge recovery and more reliable offline lookups',
      zh: '\u51bb\u7ed3\u7a97\u53e3\u5b89\u5168\u63a5\u7ba1\u4e0e\u66f4\u53ef\u9760\u7684\u79bb\u7ebf\u67e5\u8bcd',
      de: 'Sichere Bridge-\u00dcbernahme und zuverl\u00e4ssige Offline-W\u00f6rtersuche'
    })
  }),
  '1.2.0': Object.freeze({
    priority: 80,
    toast: Object.freeze({
      en: 'the sidebar is faster, and red-dot hover works reliably after either selection direction',
      zh: '\u4fa7\u8fb9\u680f\u6253\u5f00\u66f4\u5feb\uff0c\u4ece\u5de6\u5f80\u53f3\u6216\u4ece\u53f3\u5f80\u5de6\u5212\u8bcd\u540e\u90fd\u80fd\u60ac\u505c\u7ea2\u70b9\u5373\u7ffb\u8bd1',
      de: 'die Seitenleiste ist schneller, und das Zeigen auf den roten Punkt funktioniert in beide Markierrichtungen'
    }),
    sidebar: Object.freeze({
      en: 'Faster sidebar and reliable red-dot hover',
      zh: '\u4fa7\u8fb9\u680f\u66f4\u5feb\uff0c\u7ea2\u70b9\u60ac\u505c\u7ffb\u8bd1\u66f4\u7a33\u5b9a',
      de: 'Schnellere Seitenleiste und zuverl\u00e4ssiger Rotpunkt-Hover'
    })
  })
});

function parseReleaseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version || ''));
  if (!match) return undefined;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), value: match[0] };
}

const compareVersions = (left, right) => {
  const a = parseReleaseVersion(left);
  const b = parseReleaseVersion(right);
  if (!a || !b) return 0;
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
};
const isFeatureRelease = version => parseReleaseVersion(version)?.patch === 0;
const releaseLabel = version => {
  const parsed = parseReleaseVersion(version);
  return parsed ? `${parsed.major}.${parsed.minor}` : String(version || '');
};
const cleanSummary = value => String(value || '').trim().replace(/[.!。；;]+$/, '');

function localizedEntrySummaries(entries, field) {
  return Object.fromEntries(LOCALES.map(locale => [locale, entries.map(entry =>
    `${entries.length > 1 ? `${entry.version}: ` : ''}${cleanSummary(entry[field][locale])}`)]));
}

function finishSentence(value, locale) {
  const punctuation = locale === 'zh' ? '\u3002' : '.';
  return `${String(value).replace(/[.!。；;]+$/, '')}${punctuation}`;
}

function releaseNoticeFor(version, summaries = RELEASE_SUMMARIES) {
  const target = parseReleaseVersion(version);
  if (!target || target.patch !== 0 || !summaries[target.value]) return undefined;
  const records = Object.entries(summaries)
    .map(([recordVersion, summary]) => ({ ...summary, version: recordVersion, parsed: parseReleaseVersion(recordVersion) }))
    .filter(record => record.parsed)
    .sort((left, right) => compareVersions(left.version, right.version));
  const previous = records.filter(record =>
    record.parsed.patch === 0 && compareVersions(record.version, target.value) < 0).at(-1);
  const covered = records.filter(record =>
    compareVersions(record.version, target.value) <= 0 &&
    (!previous || compareVersions(record.version, previous.version) > 0));
  const targetEntry = covered.find(record => record.version === target.value);
  if (!targetEntry) return undefined;
  const chosen = [targetEntry];
  for (const candidate of covered.filter(record => record !== targetEntry)
    .sort((left, right) => Number(right.priority || 0) - Number(left.priority || 0))) {
    const proposed = [...chosen, candidate].sort((left, right) => compareVersions(left.version, right.version));
    const localized = localizedEntrySummaries(proposed, 'toast');
    if (proposed.length <= 3 && LOCALES.every(locale =>
      `${localized[locale].join(locale === 'zh' ? '\uff1b' : '; ')}`.length <= 145)) chosen.push(candidate);
  }
  const highlighted = chosen.sort((left, right) => compareVersions(left.version, right.version));
  const toast = Object.fromEntries(LOCALES.map(locale => {
    const phrases = localizedEntrySummaries(highlighted, 'toast')[locale];
    const prefix = { en: 'Translate Anywhere', zh: 'Translate Anywhere', de: 'Translate Anywhere' }[locale];
    return [locale, finishSentence(`${prefix} ${releaseLabel(version)}: ${phrases.join(locale === 'zh' ? '\uff1b' : '; ')}`, locale)];
  }));
  const sidebar = Object.fromEntries(LOCALES.map(locale => {
    const phrases = localizedEntrySummaries(highlighted, 'sidebar')[locale];
    const prefix = { en: 'Version', zh: '\u7248\u672c', de: 'Version' }[locale];
    return [locale, finishSentence(`${prefix} ${releaseLabel(version)}: ${phrases.join(locale === 'zh' ? '\uff1b' : '; ')}`, locale)];
  }));
  return {
    version: target.value,
    coveredVersions: covered.map(entry => entry.version),
    highlightedVersions: highlighted.map(entry => entry.version),
    toast, sidebar
  };
}

module.exports = { RELEASE_SUMMARIES, parseReleaseVersion, isFeatureRelease, releaseNoticeFor };
