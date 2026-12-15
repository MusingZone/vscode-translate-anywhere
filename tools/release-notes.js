'use strict';
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
const heading = new RegExp(`^## \\[${version.replaceAll('.', '\\.')}\\][^\\n]*$`, 'm');
const start = changelog.match(heading);
if (!start) throw new Error(`CHANGELOG.md has no entry for ${version}`);
const from = start.index;
const rest = changelog.slice(from + start[0].length);
const next = rest.search(/^## /m);
const section = next < 0 ? rest : rest.slice(0, next);
process.stdout.write([
  `# Translate Anywhere ${version}`,
  '',
  section.trim(),
  '',
  '---',
  '',
  `Not sure which VSIX to download? Choose \`vscode-translate-anywhere-offline-${version}.vsix\`: it works on every platform and includes the dictionaries. For a smaller download, choose the VSIX matching your platform.`,
  '',
  `Full release history: [CHANGELOG.md](https://github.com/MusingZone/vscode-translate-anywhere/blob/v${version}/CHANGELOG.md)`,
  ''
].join('\n'));
