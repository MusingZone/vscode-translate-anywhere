'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const { Dictionary } = require('./dictionary');

let dictionary;
try {
  dictionary = new Dictionary(workerData.file, undefined, workerData.language);
  let entries = workerData.knownEntryCount;
  if (!Number.isSafeInteger(entries) || entries < 0) {
    entries = 0;
    for (const _ in dictionary.entries) entries++;
  }
  parentPort.postMessage({ type: 'ready', entries });
} catch (error) {
  parentPort.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  parentPort.close();
}

parentPort.on('message', message => {
  if (message.type === 'dispose') {
    parentPort.close();
    return;
  }
  try {
    let result;
    if (message.type === 'lookup') result = dictionary.lookup(message.text);
    else if (message.type === 'sample') {
      for (const word in dictionary.entries) {
        result = dictionary.entries[word];
        break;
      }
    } else throw new Error(`Unknown dictionary request: ${message.type}`);
    parentPort.postMessage({ id: message.id, type: 'result', result });
  } catch (error) {
    parentPort.postMessage({
      id: message.id, type: 'error',
      message: error instanceof Error ? error.message : String(error)
    });
  }
});
