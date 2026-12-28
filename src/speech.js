'use strict';
const { execFile } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');

// The script is constant. Text and optional language arrive as UTF-8 JSON on stdin, never as PowerShell source.
const WINDOWS_SPEECH = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -AssemblyName System.Speech
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  if ($request.lang) {
    $voices = $speaker.GetInstalledVoices() | Where-Object Enabled | ForEach-Object VoiceInfo
    $voice = $voices | Where-Object { $_.Culture.Name -eq $request.lang } | Select-Object -First 1
    if (!$voice) {
      $language = $request.lang.Split('-')[0]
      $voice = $voices | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq $language } | Select-Object -First 1
    }
    if (!$voice) { exit 2 }
    $speaker.SelectVoice($voice.Name)
  }
  $speaker.Speak($request.text)
} finally { $speaker.Dispose() }
`;

async function play(text, lang, signal) {
  const run = (file, args, input) => new Promise((resolve, reject) => {
    const child = execFile(file, args, { windowsHide: true, signal, timeout: 300000 },
      (error, stdout) => error ? reject(error) : resolve(stdout));
    // A missing voice or a cancelled invocation can close the pipe before the write completes.
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
  if (process.platform === 'win32') {
    const shell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return run(shell, ['-NoLogo', '-NonInteractive', '-NoProfile', '-Command', WINDOWS_SPEECH], JSON.stringify({ text, lang }));
  }
  if (process.platform === 'darwin') {
    let voice;
    if (lang) {
      const voices = await run('/usr/bin/say', ['-v', '?']);
      const entries = voices.split('\n').map(line => /^(.+?)\s+([a-z]{2}_[A-Z]{2})\s+#/.exec(line)).filter(Boolean);
      voice = entries.find(m => m[2] === lang.replace('-', '_')) ||
        entries.find(m => m[2].startsWith(lang.split('-')[0] + '_'));
      if (!voice) throw new Error('No matching system voice');
    }
    signal.throwIfAborted();
    // Prevent embedded speech commands in selected text.
    return run('/usr/bin/say', voice ? ['-v', voice[1]] : [], text.replace(/\[{2,}/g, ' '));
  }
  if (process.platform === 'linux') {
    const file = existsSync('/usr/bin/espeak-ng') ? '/usr/bin/espeak-ng' : '/usr/bin/espeak';
    const language = lang?.split('-')[0];
    const args = ['-b', '1'];
    if (language) args.push('-v', language === 'zh' && file.endsWith('-ng') ? 'cmn' : language);
    args.push('--stdin');
    return run(file, args, text);
  }
  throw new Error('System speech unavailable');
}

// Only one utterance may play across all windows served by this extension host.
function createSpeechPlayer(playImpl = play) {
  let current;
  const stop = () => current?.abort();
  async function speak(text, lang, signal) {
    signal.throwIfAborted();
    stop();
    const controller = current = new AbortController();
    const playback = AbortSignal.any([controller.signal, signal]);
    try {
      await playImpl(text, lang, playback);
    } catch (error) {
      if (!playback.aborted) throw error;
    } finally {
      if (current === controller) current = undefined;
    }
    return { cancelled: playback.aborted };
  }
  return { speak, stop, dispose: stop };
}

module.exports = { createSpeechPlayer };
