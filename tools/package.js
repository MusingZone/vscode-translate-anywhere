#!/usr/bin/env node
// Builds the release VSIXs into dist/ (dictionaries: English–Chinese ECDICT, German–Chinese HanDeDict):
//   vscode-translate-anywhere-<target>-<version>.vsix   lite, one per desktop platform: dictionaries downloaded on first use
//                                                       (Marketplace build)
//   vscode-translate-anywhere-offline-<version>.vsix    offline, universal: dictionaries bundled (GitHub Releases)
// Usage: node tools/package.js [--lite-only|--offline-only] [--target win32-x64] [-- extra vsce args]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { auditRepository } = require('./privacy-audit');

const root = path.resolve(__dirname, '..');
auditRepository(root, { includeDist: false });
const args = process.argv.slice(2);
const extra = args.includes('--') ? args.slice(args.indexOf('--') + 1) : [];
const own = args.includes('--') ? args.slice(0, args.indexOf('--')) : args;
// The extension is plain JavaScript; the Marketplace keeps one lite package per desktop platform (UI extension).
const TARGETS = ['win32-x64', 'win32-arm64', 'darwin-x64', 'darwin-arm64', 'linux-x64', 'linux-arm64', 'linux-armhf'];
const targets = own.includes('--target') ? [own[own.indexOf('--target') + 1]] : TARGETS;
const variants = own.includes('--lite-only') ? ['lite'] : own.includes('--offline-only') ? ['offline'] : ['lite', 'offline'];
const { name, version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const DICTIONARY_RULES = ['data/dictionary.json.gz', 'data/dictionary-de.json.gz'];

const ignore = fs.readFileSync(path.join(root, '.vscodeignore'), 'utf8');
for (const rule of DICTIONARY_RULES) {
  if (!ignore.split(/\r?\n/).includes(rule)) throw new Error(`.vscodeignore must contain "${rule}" (lite build).`);
  if (variants.includes('offline') && !fs.existsSync(path.join(root, rule))) {
    throw new Error(`${rule} is missing; run "py -3 tools/build.py" / "py -3 tools/build-de.py" first.`);
  }
}
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
const packageTemp = path.join(root, 'dist', `.package-${process.pid}`);
fs.mkdirSync(packageTemp, { recursive: true });
const offlineIgnore = path.join(packageTemp, '.vscodeignore');
fs.writeFileSync(offlineIgnore, ignore.split(/\r?\n/).filter(line => !DICTIONARY_RULES.includes(line)).join('\n'));

// Prefer a local @vscode/vsce, then npx. On Windows call npx's JavaScript entry point directly:
// spawning npx.cmd with shell:true concatenates arguments without quoting, which breaks the
// absolute --ignoreFile path when the repository is under a corporate OneDrive path with spaces.
const local = path.join(root, 'node_modules', '@vscode', 'vsce', 'vsce');
const npxCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
const vsce = process.env.VSCE ? [process.execPath, process.env.VSCE] : fs.existsSync(local) ? [process.execPath, local]
  : fs.existsSync(npxCli) ? [process.execPath, npxCli, '--yes', '@vscode/vsce']
    : [process.platform === 'win32' ? 'npx.cmd' : 'npx', '--yes', '@vscode/vsce'];

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
try {
  for (const variant of variants) {
    // The offline package is universal: it is installed manually from a VSIX on any platform.
    for (const target of variant === 'offline' ? [null] : targets) {
      const out = path.join('dist', `${name}-${target ? target : 'offline'}-${version}.vsix`);
      const cmd = [...vsce, 'package', ...(target ? ['--target', target] : []), '-o', out,
        ...(variant === 'offline' ? ['--ignoreFile', offlineIgnore] : []), ...extra];
      console.log(`> ${variant} ${target || 'universal'}`);
      const result = spawnSync(cmd[0], cmd.slice(1), { cwd: root, stdio: 'inherit', shell: cmd[0].endsWith('.cmd') });
      if (result.status !== 0) process.exit(result.status || 1);
      console.log(`  ${out} (${(fs.statSync(path.join(root, out)).size / 1048576).toFixed(2)} MB)`);
    }
  }
} finally {
  fs.rmSync(packageTemp, { recursive: true, force: true });
}
auditRepository(root);
