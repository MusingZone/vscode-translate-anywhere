'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PORTS } = require('./bridge');

const OWNER_FILE = 'bridge-owner.json';
const LOCK_FILE = 'bridge-takeover.lock';
const proofFor = (token, nonce, port, epoch) => crypto.createHmac('sha256', String(token))
  .update(String(nonce) + String(port) + String(epoch)).digest('hex');
const verifyProof = (token, nonce, port, epoch, proof) => {
  const expected = proofFor(token, nonce, port, epoch);
  return /^[0-9a-f]{64}$/i.test(String(proof)) && expected.length === String(proof).length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(proof)));
};
const readOwner = stateFolder => {
  try { return JSON.parse(fs.readFileSync(path.join(stateFolder, OWNER_FILE), 'utf8')); }
  catch { return undefined; }
};
function writeOwner(stateFolder, owner) {
  fs.mkdirSync(stateFolder, { recursive: true });
  const file = path.join(stateFolder, OWNER_FILE);
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(owner), { mode: 0o600 });
  fs.renameSync(temp, file);
}
async function withTakeoverLock(stateFolder, action, { now = Date.now, staleMs = 30000 } = {}) {
  const lock = path.join(stateFolder, LOCK_FILE);
  fs.mkdirSync(stateFolder, { recursive: true });
  let fd;
  try {
    fd = fs.openSync(lock, 'wx');
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: now() }));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    try {
      const stale = now() - fs.statSync(lock).mtimeMs > staleMs;
      if (!stale) return undefined;
      fs.unlinkSync(lock);
      fd = fs.openSync(lock, 'wx');
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: now() }));
    } catch { return undefined; }
  }
  try { return await action(); }
  finally { try { fs.closeSync(fd); } catch {} try { fs.unlinkSync(lock); } catch {} }
}
async function probeBridgeLadder(ports, probe, preferredPort = ports[0]) {
  const candidates = [...new Set(ports.map(Number))];
  const failures = [];
  const attempt = async port => {
    try {
      const status = await probe(port);
      const epoch = Number(status?.epoch);
      return { port, status, epoch: Number.isSafeInteger(epoch) && epoch >= 0 ? epoch : 0 };
    } catch (error) {
      failures.push({ port, error });
      return undefined;
    }
  };
  const preferred = candidates.includes(Number(preferredPort)) ? Number(preferredPort) : candidates[0];
  const results = await Promise.all(candidates.map(attempt));
  const bridge = results.filter(Boolean).sort((a, b) =>
    b.epoch - a.epoch || Number(b.port === preferred) - Number(a.port === preferred))[0];
  return { bridge, failures };
}
const canTakeOver = (owner, now = Date.now(), cooldownMs = 60000) => {
  const at = Number(owner?.at);
  return !Number.isFinite(at) || now - at >= cooldownMs;
};
const newerOwnerWins = (current, candidate, ports = PORTS) => !!candidate && candidate.instance !== current.instance &&
  Number(candidate.epoch) > Number(current.epoch) && ports.includes(Number(candidate.port));

function createFrozenDetector({ now = Date.now, thresholdMs = 20000, minimumFailures = 3, loadSkewMs = 5000 } = {}) {
  let failures = 0;
  let failedSince = 0;
  let expectedAt = now();
  const heartbeat = () => {
    const actual = now();
    const late = actual - expectedAt;
    expectedAt = actual + 10000;
    if (late > loadSkewMs) {
      failures = 0;
      failedSince = 0;
      return { late: true, frozen: false };
    }
    return { late: false, frozen: false };
  };
  return {
    heartbeat,
    fail() {
      const at = now();
      if (!failedSince) failedSince = at;
      failures++;
      return failures >= minimumFailures && at - failedSince >= thresholdMs;
    },
    succeed() { failures = 0; failedSince = 0; },
    reset() { failures = 0; failedSince = 0; },
    snapshot() { return { failures, failedSince }; }
  };
}

module.exports = { PORTS, OWNER_FILE, LOCK_FILE, proofFor, verifyProof, readOwner, writeOwner,
  withTakeoverLock, probeBridgeLadder, createFrozenDetector, canTakeOver, newerOwnerWins };
