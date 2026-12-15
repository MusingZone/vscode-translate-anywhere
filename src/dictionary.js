'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { Worker } = require('node:worker_threads');

const UMLAUTS = { ä: 'a', ö: 'o', ü: 'u' };

/** Candidate base forms for an inflected German word, most likely first. */
function germanCandidates(word) {
  const out = [word];
  const add = value => { if (value.length >= 2 && !out.includes(value)) out.push(value); };
  if (word.includes('ss')) add(word.replace(/ss/g, 'ß'));
  if (word.startsWith('sich ')) add(word.slice(5));
  // Participles: gemacht -> machen, gegangen -> gehen, verkauft -> verkaufen.
  const participle = word.match(/^ge(.{2,}?)(?:et|t|en)$/);
  if (participle) add(participle[1] + 'en'), add(participle[1] + 'n');
  // zu-infinitives inside separable verbs: anzurufen -> anrufen.
  const zu = word.match(/^(.+?)zu(.{3,}en)$/);
  if (zu) add(zu[1] + zu[2]);
  const suffixes = ['ungen', 'innen', 'sten', 'ste', 'ern', 'en', 'em', 'er', 'es', 'est', 'et', 'st', 'te', 'ten', 'tet', 'e', 'n', 's', 't'];
  const verbal = new Set(['est', 'et', 'st', 'te', 'ten', 'tet', 't']);
  for (const suffix of suffixes) {
    if (!word.endsWith(suffix) || word.length - suffix.length < 3) continue;
    const stem = word.slice(0, -suffix.length);
    if (suffix === 'ungen') { add(stem + 'ung'); continue; }
    if (suffix === 'innen') { add(stem + 'in'); continue; }
    if (verbal.has(suffix)) add(stem + 'en');
    add(stem);
    add(stem + 'en');
    add(stem + 'n');
    add(stem + 'e');
  }
  // Plural umlauts: Häuser -> Haus, Bücher -> Buch.
  for (const candidate of [...out]) {
    const plain = candidate.replace(/[äöü](?=[^äöü]*$)/, char => UMLAUTS[char]);
    if (plain !== candidate) add(plain);
  }
  return out;
}

class Dictionary {
  constructor(file, entries, language = 'en') {
    this.entries = entries || JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    this.language = language;
  }

  // Off-thread read/decompress so the bridge stays responsive to other windows during startup.
  static async load(file, language = 'en', { signal, knownEntryCount, timeoutMs = 60000 } = {}) {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('Dictionary load timeout must be positive.');
    const dictionary = new WorkerDictionary(file, language, signal, knownEntryCount);
    const timer = setTimeout(() => {
      const error = new Error('Dictionary load timed out.');
      error.name = 'TimeoutError';
      dictionary.dispose(error);
    }, timeoutMs);
    try {
      await dictionary.ready;
      return dictionary;
    } catch (error) {
      dictionary.dispose(error);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  lookup(text) {
    if (this.language === 'de') return this.lookupGerman(text);
    const word = text.trim().toLowerCase().replace(/[\u2019]/g, "'");
    const candidates = [word];
    if (word.endsWith('ies')) candidates.push(word.slice(0, -3) + 'y');
    if (word.endsWith('s')) candidates.push(word.slice(0, -1));
    if (word.endsWith('es')) candidates.push(word.slice(0, -2));
    if (word.endsWith('ing')) {
      const stem = word.slice(0, -3);
      candidates.push(stem, stem + 'e');
      if (stem.at(-1) === stem.at(-2)) candidates.push(stem.slice(0, -1));
    }
    if (word.endsWith('ed')) candidates.push(word.slice(0, -2), word.slice(0, -1));
    for (const candidate of candidates) {
      if (Object.hasOwn(this.entries, candidate)) {
        const [phonetic, translation] = this.entries[candidate];
        return { found: true, word: candidate, phonetic, translation, source: 'ECDICT (offline)' };
      }
    }
    return { found: false, word };
  }

  lookupGerman(text) {
    const word = text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/^[„"'»«(]+|[“"'»«).,;:!?]+$/g, '');
    for (const candidate of germanCandidates(word)) {
      if (Object.hasOwn(this.entries, candidate)) {
        const [phonetic, translation] = this.entries[candidate];
        return { found: true, word: candidate, phonetic, translation, source: 'HanDeDict (offline)', language: 'de' };
      }
    }
    return { found: false, word, language: 'de' };
  }
}

class WorkerDictionary {
  constructor(file, language, signal, knownEntryCount) {
    this.entryCount = 0;
    this.pending = new Map();
    this.nextId = 0;
    this.requestTimeoutMs = 10000;
    this.disposed = false;
    this.failure = undefined;
    this.signal = signal;
    this.worker = new Worker(path.join(__dirname, 'dictionary-worker.js'), {
      workerData: { file, language, knownEntryCount }
    });
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.worker.on('message', message => this.receive(message));
    this.worker.on('error', error => this.fail(error));
    this.worker.on('exit', code => {
      if (!this.disposed) this.fail(new Error(`Dictionary worker exited unexpectedly with code ${code}.`));
    });
    this.abort = () => {
      const error = new Error('Dictionary load was cancelled.');
      error.name = 'AbortError';
      error.code = 'ABORT_ERR';
      error.expected = true;
      this.dispose(error);
    };
    if (signal) {
      signal.addEventListener('abort', this.abort, { once: true });
      if (signal.aborted) this.abort();
    }
  }

  receive(message) {
    if (this.disposed) return;
    if (message.type === 'ready') {
      this.entryCount = Number(message.entries) || 0;
      this.resolveReady(this);
      return;
    }
    if (message.id === undefined) {
      if (message.type === 'error') this.fail(new Error(message.message || 'Dictionary worker failed.'));
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.type === 'error') pending.reject(new Error(message.message || 'Dictionary lookup failed.'));
    else pending.resolve(message.result);
  }

  fail(error) {
    if (this.disposed || this.failure) return;
    this.failure = error;
    this.rejectReady?.(error);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    this.onFailure?.(error);
  }

  request(type, data = {}) {
    if (this.disposed || this.failure) {
      return Promise.reject(this.failure || new Error('Dictionary worker is closed.'));
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const error = new Error('Dictionary lookup timed out.');
        error.name = 'TimeoutError';
        this.fail(error);
        this.dispose(error);
      }, this.requestTimeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.worker.postMessage({ id, type, ...data }); }
      catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  lookup(text) { return this.request('lookup', { text }); }
  sample() { return this.request('sample'); }

  dispose(error) {
    if (this.disposed) return;
    this.disposed = true;
    this.failure = error || new Error('Dictionary worker is closed.');
    this.rejectReady?.(this.failure);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(this.failure);
    }
    this.pending.clear();
    this.signal?.removeEventListener('abort', this.abort);
    this.worker.terminate().catch(() => {});
  }
}

module.exports = { Dictionary, WorkerDictionary, germanCandidates };
