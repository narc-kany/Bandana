#!/usr/bin/env node
// bandana — the only writer of the task ledgers (<config>/bandana/band/<project>.csv). The importer calls it
// directly; the band, which has no lock or rename of its own, runs it with one row on stdin:
//
//   node hooks/bandana-ledger.js upsert <file.csv>
//
// Every change is read, merge, atomic rename under one lock for the folder, so two sessions ending together
// both keep their row. A ledger that is there but cannot be read is an error, never an empty one.

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('./bandana-config');
const { withLock } = require('./bandana-mem-jsonl');

// The columns the band writes. hooks/band/metrics.ts has the same list, and a test compares the two.
const CSV_HEADER = [
  'key', 'started', 'project', 'name', 'cost_usd', 'turns', 'agent_minutes', 'tokens_total', 'tokens_output',
  'reuse_pct', 'reused', 'new', 'callers_open', 'tests', 'level', 'model',
].join(',');
const ROW = /^([A-Za-z0-9_-]{1,80}),[^\r\n]*$/;
const WAITS = [10, 25, 50, 100, 200, 400]; // under a second in all: the lock goes stale after five

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// '' only when there is no file. A lock held by Excel, an antivirus or a half-done write is waited out, then thrown.
function readLedger(file, waits = WAITS) {
  let last;
  for (let i = 0; ; i++) {
    let text = null;
    try {
      const size = fs.statSync(file).size;
      const raw = fs.readFileSync(file);
      if (raw.length < size) last = Object.assign(new Error('only part of it could be read'), { code: 'EPARTIAL' });
      else text = raw.toString('utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return '';
      last = e;
    }
    // Every ledger ends in a line break: one that does not may be mid-write, so look again before trusting it.
    if (text !== null && (text.endsWith('\n') || i >= waits.length)) return text;
    if (i >= waits.length) {
      throw Object.assign(new Error('cannot read ' + file + ' (' + (last.code || last.message) + '); it was left as it is'), { code: last.code });
    }
    sleep(waits[i]);
  }
}

const locked = (dir, fn) => withLock(path.join(dir, 'ledger.lock'), fn);

// One session's row, in place of its earlier one.
function upsertRow(file, row) {
  const key = ROW.exec(row)?.[1];
  if (!key || key === 'key') throw new Error('not a ledger row');
  locked(path.dirname(file), () => {
    const rows = readLedger(file).split('\n').filter((line) => line !== '' && !line.startsWith('key,') && !line.startsWith(key + ','));
    writeFileAtomic(file, [CSV_HEADER, ...rows, row].join('\n') + '\n');
  });
}

module.exports = { CSV_HEADER, locked, readLedger, upsertRow };

if (require.main === module) {
  const [command, file] = process.argv.slice(2);
  try {
    if (command !== 'upsert' || !file || path.extname(file) !== '.csv') throw new Error('usage: bandana-ledger.js upsert <file.csv> < row');
    upsertRow(path.resolve(file), fs.readFileSync(0, 'utf8').replace(/\r?\n$/, ''));
  } catch (e) {
    process.stderr.write('bandana ledger: ' + e.message + '\n');
    process.exitCode = 1;
  }
}
