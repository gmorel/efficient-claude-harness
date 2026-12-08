// Ledger rows of remote-run.mjs: max-turns pass-through, child error text, refusal and bad-file reasons.
// Uses a fake delegate client through DELEGATE_CMD — never calls the real service.
// Run: node --test plugins/ech-coder/tests/remote-run.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REMOTE_RUN = path.join(ROOT, 'scripts', 'remote-run.mjs');

// FAKE_MODE: submit_fail | job_fail | ok. Every call appends its argv to FAKE_LOG.
const FAKE = `
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const [cmd, ...rest] = process.argv.slice(2);
appendFileSync(process.env.FAKE_LOG, JSON.stringify([cmd, ...rest]) + '\\n');
if (cmd === 'submit') {
  if (process.env.FAKE_MODE === 'submit_fail') { process.stderr.write('service said no, key sk-ant-abcdefghijklmnop\\n'); process.exit(1); }
  console.log('submitted abc-123  profile=implement');
} else if (cmd === 'wait') {
  const dir = path.join(process.cwd(), '.delegate', rest[0]);
  mkdirSync(dir, { recursive: true });
  const failed = process.env.FAKE_MODE === 'job_fail';
  writeFileSync(path.join(dir, 'job.json'), JSON.stringify(failed ? { status: 'failed', error: 'error_max_turns' } : { status: 'succeeded', artifacts: [] }));
} else if (cmd === 'apply') { /* nothing to apply */ }
`;

function setup() {
  const parent = mkdtempSync(path.join(tmpdir(), 'rr-'));
  const ws = path.join(parent, 'ws');
  mkdirSync(path.join(ws, 'src'), { recursive: true });
  writeFileSync(path.join(ws, 'a.txt'), 'plain\n');
  writeFileSync(path.join(ws, 'task.md'), 'do it\n');
  const fake = path.join(parent, 'fake-delegate.mjs');
  writeFileSync(fake, FAKE);
  const ledger = path.join(parent, 'ledger.jsonl');
  const fakeLog = path.join(parent, 'fake.log');
  return { parent, ws, fake, ledger, fakeLog };
}

function run(s, files, extraArgs = [], extraEnv = {}) {
  const env = { PATH: process.env.PATH, HOME: s.parent, DELEGATE_LEDGER: s.ledger, DELEGATE_CMD: s.fake, FAKE_LOG: s.fakeLog, ...extraEnv };
  const r = spawnSync(process.execPath, [REMOTE_RUN, 'run', '--workspace', s.ws, '--task', 'task.md', '--files', files, ...extraArgs], { env, encoding: 'utf8' });
  const rows = existsSync(s.ledger) ? readFileSync(s.ledger, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
  const calls = existsSync(s.fakeLog) ? readFileSync(s.fakeLog, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
  return { r, row: rows[rows.length - 1] ?? null, calls };
}

test('max-turns: passed to submit and recorded; absent when unset', () => {
  const s = setup();
  const set = run(s, 'a.txt', ['--max-turns', '60']);
  assert.equal(set.row.max_turns, 60);
  assert.match(set.calls.find(c => c[0] === 'submit').join(' '), /--max-turns 60/);
  const s2 = setup();
  const unset = run(s2, 'a.txt');
  assert.equal(unset.row.max_turns, null);
  assert.doesNotMatch(unset.calls.find(c => c[0] === 'submit').join(' '), /max-turns/);
});

test('max-turns: env default, flag wins, junk is refused', () => {
  const s = setup();
  assert.equal(run(s, 'a.txt', [], { DELEGATE_MAX_TURNS: '40' }).row.max_turns, 40);
  const s2 = setup();
  assert.equal(run(s2, 'a.txt', ['--max-turns', '7'], { DELEGATE_MAX_TURNS: '40' }).row.max_turns, 7);
  const bad = run(setup(), 'a.txt', ['--max-turns', 'lots']);
  assert.equal(bad.r.status, 1);
  assert.equal(bad.row, null);
});

test('error_max_turns failure prints a hint and keeps the error in the row', () => {
  const s = setup();
  const x = run(s, 'a.txt', [], { FAKE_MODE: 'job_fail' });
  assert.equal(x.r.status, 4);
  assert.equal(x.row.outcome, 'remote_failed');
  assert.match(x.row.error, /error_max_turns/);
  assert.match(x.r.stderr, /higher --max-turns/);
});

test('submit failure records the child stderr, not the command line, and masks secrets', () => {
  const s = setup();
  const x = run(s, 'a.txt', [], { FAKE_MODE: 'submit_fail' });
  assert.equal(x.r.status, 4);
  assert.match(x.row.error, /^service said no/);
  assert.doesNotMatch(x.row.error, /Command failed|node |sk-ant-abcdefghijklmnop/);
  assert.match(x.row.error, /\[redacted\]/);
});

test('refused_secret rows name the rule and the file, never the matched text', () => {
  const s = setup();
  writeFileSync(path.join(s.ws, '.npmrc'), 'registry=x\n');
  const byName = run(s, '.npmrc');
  assert.equal(byName.row.outcome, 'refused_secret');
  assert.equal(byName.row.error, 'filename:.npmrc at .npmrc');
  const s2 = setup();
  writeFileSync(path.join(s2.ws, 'src', 'k.txt'), 'x\nkey = sk-ant-abcdefghijklmnop\n');
  const byContent = run(s2, 'src/k.txt');
  assert.equal(byContent.row.error, 'content:sk-ant at src/k.txt:2');
  assert.doesNotMatch(JSON.stringify(byContent.row), /abcdefghijklmnop/);
  assert.equal(byContent.r.status, 2);
});

test('bad_files rows name the path and the reason, and a directory is not an EISDIR crash', () => {
  const cases = [
    ['/etc/hosts', /^absolute path: \/etc\/hosts$/],
    ['../x', /^parent traversal \(\.\.\): \.\.\/x$/],
    ['nope.txt', /^missing: nope\.txt$/],
    ['src', /^is a directory: src$/],
  ];
  for (const [files, want] of cases) {
    const x = run(setup(), files);
    assert.equal(x.row.outcome, 'bad_files', files);
    assert.match(x.row.error, want, files);
    assert.equal(x.r.status, 3, files);
    assert.doesNotMatch(x.r.stderr, /EISDIR/, files);
  }
});
