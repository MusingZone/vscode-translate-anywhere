#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');

const TEXT_EXTENSIONS = new Set([
  '.cjs', '.css', '.html', '.js', '.json', '.md', '.mjs', '.ps1', '.py', '.sh', '.svg', '.ts', '.txt', '.xml', '.yaml', '.yml'
]);
const SKIP_FILES = new Set(['tools/privacy-audit.js']);
const DEFAULT_RULES = [
  ['absolute user path', /(?:^|[\s"'`(])(?:[A-Za-z]:[\\/](?:Users|Documents and Settings)[\\/]|\/(?:home|Users)\/)[^\s"'`<>()]+/gmi],
  ['OneDrive tenant path', /\bOneDrive\s+-\s+[^\\/\r\n]{2,}/g],
  ['private network address', /\b(?:10(?:\.\d{1,3}){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|192\.168(?:\.\d{1,3}){2})\b/g],
  ['Windows environment path', /%(?:APPDATA|LOCALAPPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH)%[\\/]?/gi],
  ['exposed token', /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b/g]
];

function textFile(file) {
  const extension = path.extname(file).toLowerCase();
  return !extension || TEXT_EXTENSIONS.has(extension) || path.basename(file).startsWith('.');
}

function lineNumber(text, index) {
  return 1 + (text.slice(0, index).match(/\n/g) || []).length;
}

function scanText(label, buffer, rules, findings) {
  if (buffer.includes(0)) return;
  const text = buffer.toString('utf8');
  for (const [name, expression] of rules) {
    expression.lastIndex = 0;
    for (const match of text.matchAll(expression)) {
      findings.push(`${label}:${lineNumber(text, match.index)}: ${name}`);
    }
  }
}

function zipEntries(file) {
  const archive = fs.readFileSync(file);
  let eocd = -1;
  for (let index = archive.length - 22; index >= Math.max(0, archive.length - 65557); index--) {
    if (archive.readUInt32LE(index) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new Error(`Invalid VSIX archive: ${file}`);
  const count = archive.readUInt16LE(eocd + 10);
  let offset = archive.readUInt32LE(eocd + 16);
  const entries = [];
  for (let index = 0; index < count; index++) {
    if (archive.readUInt32LE(offset) !== 0x02014b50) throw new Error(`Invalid VSIX directory: ${file}`);
    const method = archive.readUInt16LE(offset + 10);
    const compressedSize = archive.readUInt32LE(offset + 20);
    const nameLength = archive.readUInt16LE(offset + 28);
    const extraLength = archive.readUInt16LE(offset + 30);
    const commentLength = archive.readUInt16LE(offset + 32);
    const localOffset = archive.readUInt32LE(offset + 42);
    const name = archive.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    const localNameLength = archive.readUInt16LE(localOffset + 26);
    const localExtraLength = archive.readUInt16LE(localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = archive.subarray(dataOffset, dataOffset + compressedSize);
    const contents = method === 0 ? compressed : method === 8 ? zlib.inflateRawSync(compressed)
      : (() => { throw new Error(`Unsupported VSIX compression method ${method} in ${file}`); })();
    entries.push({ name, contents });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function denyListRules(filename) {
  if (!filename) return [];
  const values = fs.readFileSync(filename, 'utf8').split(/\r?\n/).map(value => value.trim())
    .filter(value => value && !value.startsWith('#'));
  return values.map((value, index) => {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const start = /^\w/.test(value) ? '\\b' : '';
    const end = /\w$/.test(value) ? '\\b' : '';
    return [`local deny term ${index + 1}`, new RegExp(`${start}${escaped}${end}`, 'gi')];
  });
}

function auditRepository(root, { includeDist = true, denyList = process.env.VTA_PRIVACY_DENYLIST } = {}) {
  const rules = [...DEFAULT_RULES, ...denyListRules(denyList)];
  const output = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root });
  const files = output.toString().split('\0').filter(Boolean)
    .filter(file => !SKIP_FILES.has(file) && fs.existsSync(path.join(root, file)) && fs.statSync(path.join(root, file)).isFile())
    .filter(textFile);
  const findings = [];
  for (const file of files) scanText(file, fs.readFileSync(path.join(root, file)), rules, findings);

  if (includeDist) {
    const dist = path.join(root, 'dist');
    if (fs.existsSync(dist)) {
      for (const name of fs.readdirSync(dist).filter(name => name.endsWith('.vsix'))) {
        for (const entry of zipEntries(path.join(dist, name))) {
          if (textFile(entry.name)) scanText(`dist/${name}!/${entry.name}`, entry.contents, rules, findings);
        }
      }
    }
  }
  if (findings.length) throw new Error(`Privacy audit failed:\n${[...new Set(findings)].join('\n')}`);
  return { files: files.length };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const denyIndex = args.indexOf('--deny-list');
  const denyList = denyIndex >= 0 ? args[denyIndex + 1] : process.env.VTA_PRIVACY_DENYLIST;
  if (denyIndex >= 0 && !denyList) throw new Error('--deny-list requires a file path');
  const result = auditRepository(path.resolve(__dirname, '..'), {
    includeDist: !args.includes('--source-only'), denyList
  });
  console.log(`Privacy audit passed (${result.files} source files${args.includes('--source-only') ? '' : ' plus VSIX contents'}).`);
}

module.exports = { auditRepository };
