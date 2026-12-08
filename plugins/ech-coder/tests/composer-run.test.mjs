// Ledger fields and check-row logging for composer-run.mjs.
// Uses a fake cursor-agent on PATH — never calls the real CLI or the network.
// Run: node --test plugins/ech-coder/tests/composer-run.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const COMPOSER_RUN = path.join(ROOT, 'scripts', 'composer-run.mjs');

function ledgerLines(logPath) {
  try {
    return readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  } catch { return []; }
}

function lastCodeRow(logPath) {
  const rows = ledgerLines(logPath).filter(r => r.phase === 'code');
  return rows[rows.length - 1] ?? null;
}

function fakeBin(dir, usageJson, totalCost) {
  const binDir = mkdtempSync(path.join(dir, 'bin-'));
  const script = `#!/bin/sh
echo '{"type":"result","result":"ok","session_id":"fake-s","usage":${usageJson}${totalCost != null ? `,"total_cost_usd":${totalCost}` : ''}}'
touch changed.txt
exit 0
`;
  const agent = path.join(binDir, 'cursor-agent');
  writeFileSync(agent, script);
  chmodSync(agent, 0o755);
  return binDir;
}

function gitRepo(parent) {
  const repo = path.join(parent, 'repo');
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, 'readme.txt'), 'init\n');
  const gitEnv = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null' };
  assert.equal(spawnSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'init', '-q'], { env: gitEnv }).status, 0);
  assert.equal(spawnSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A'], { env: gitEnv }).status, 0);
  assert.equal(spawnSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { env: gitEnv }).status, 0);
  return repo;
}

function harness(parent, callerSession) {
  const home = mkdtempSync(path.join(parent, 'home-'));
  const data = mkdtempSync(path.join(parent, 'data-'));
  const log = path.join(data, 'runs.jsonl');
  const brief = path.join(parent, 'brief.txt');
  writeFileSync(brief, 'touch changed.txt\n');
  const env = { ...process.env, HOME: home, CLAUDE_PLUGIN_DATA: data, COMPOSER_LANE_LOG: log };
  delete env.CLAUDE_CODE_SESSION_ID;
  if (callerSession !== undefined) env.CLAUDE_CODE_SESSION_ID = callerSession;
  return { home, data, log, brief, env };
}

function runCode(h, repo, binDir, extraArgv = [], extraEnv = {}) {
  const env = { ...h.env, PATH: binDir + path.delimiter + (process.env.PATH || ''), ...extraEnv };
  return spawnSync(process.execPath, [
    COMPOSER_RUN, 'code', '--brief', h.brief, '--workspace', repo, '--task', 'rows-test', ...extraArgv,
  ], { cwd: repo, env, encoding: 'utf8' });
}

test('code row: caller_session from CLAUDE_CODE_SESSION_ID', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'cr-'));
  const repo = gitRepo(parent);
  const usage = JSON.stringify({ inputTokens: 10, outputTokens: 5 });
  const bin = fakeBin(parent, usage, null);
  const h = harness(parent, 'sess-from-env');
  const r = runCode(h, repo, bin);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(lastCodeRow(h.log)?.caller_session, 'sess-from-env');
});

test('code row: --caller-session overrides env', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'cr-'));
  const repo = gitRepo(parent);
  const usage = JSON.stringify({ inputTokens: 10, outputTokens: 5 });
  const bin = fakeBin(parent, usage, null);
  const h = harness(parent, 'sess-env');
  const r = runCode(h, repo, bin, ['--caller-session', 'sess-flag']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(lastCodeRow(h.log)?.caller_session, 'sess-flag');
});

test('usage_raw keeps only finite numeric keys', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'cr-'));
  const repo = gitRepo(parent);
  const usage = JSON.stringify({
    inputTokens: 1,
    outputTokens: 2,
    cacheReadTokens: 3,
    label: 'x',
    nested: { a: 1 },
    empty: null,
  });
  const bin = fakeBin(parent, usage, null);
  const h = harness(parent, 's');
  runCode(h, repo, bin);
  assert.deepEqual(lastCodeRow(h.log)?.usage_raw, {
    inputTokens: 1,
    outputTokens: 2,
    cacheReadTokens: 3,
  });
});

test('usage_raw is null when fake prints no usage', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'cr-'));
  const repo = gitRepo(parent);
  const bin = fakeBin(parent, 'null', null);
  const h = harness(parent, 's');
  runCode(h, repo, bin);
  assert.equal(lastCodeRow(h.log)?.usage_raw, null);
});

test('reasoning_tokens null without matching key; 7 with reasoningTokens', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'cr-'));
  const repo = gitRepo(parent);
  const bin1 = fakeBin(parent, JSON.stringify({ inputTokens: 1, outputTokens: 1 }), null);
  const h1 = harness(parent, 's');
  runCode(h1, repo, bin1);
  assert.equal(lastCodeRow(h1.log)?.reasoning_tokens, null);

  const parent2 = mkdtempSync(path.join(tmpdir(), 'cr-'));
  const repo2 = gitRepo(parent2);
  const bin2 = fakeBin(parent2, JSON.stringify({ inputTokens: 1, outputTokens: 1, reasoningTokens: 7 }), null);
  const h2 = harness(parent2, 's');
  runCode(h2, repo2, bin2);
  assert.equal(lastCodeRow(h2.log)?.reasoning_tokens, 7);
});

test('cost_partial: formula+cache true; formula no cache false; total_cost_usd false', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'cr-'));
  const repo = gitRepo(parent);
  const binA = fakeBin(parent, JSON.stringify({ inputTokens: 100, outputTokens: 50, cacheReadTokens: 10 }), null);
  const hA = harness(parent, 's');
  runCode(hA, repo, binA);
  assert.equal(lastCodeRow(hA.log)?.cost_partial, true);

  const parentB = mkdtempSync(path.join(tmpdir(), 'cr-'));
  const repoB = gitRepo(parentB);
  const binB = fakeBin(parentB, JSON.stringify({ inputTokens: 100, outputTokens: 50 }), null);
  const hB = harness(parentB, 's');
  runCode(hB, repoB, binB);
  assert.equal(lastCodeRow(hB.log)?.cost_partial, false);

  const parentC = mkdtempSync(path.join(tmpdir(), 'cr-'));
  const repoC = gitRepo(parentC);
  const binC = fakeBin(parentC, JSON.stringify({ inputTokens: 100, outputTokens: 50, cacheReadTokens: 99 }), 0.42);
  const hC = harness(parentC, 's');
  runCode(hC, repoC, binC);
  assert.equal(lastCodeRow(hC.log)?.cost_partial, false);
});

test('check row after in-place code run: stdout keys/order, MERGE, ledger', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'cr-'));
  const repo = gitRepo(parent);
  const usage = JSON.stringify({ inputTokens: 10, outputTokens: 5 });
  const bin = fakeBin(parent, usage, null);
  const h = harness(parent, 'check-sess');
  const codeRun = runCode(h, repo, bin);
  assert.equal(codeRun.status, 0, codeRun.stderr);
  const before = ledgerLines(h.log).length;

  const env = { ...h.env, PATH: bin + path.delimiter + (process.env.PATH || '') };
  const chk = spawnSync(process.execPath, [
    COMPOSER_RUN, 'check', '--repo', repo, '--in-place', '--test-cmd', 'true',
  ], { cwd: repo, env, encoding: 'utf8' });
  assert.equal(chk.status, 0, chk.stderr);

  const parsed = JSON.parse(chk.stdout.trim());
  assert.deepEqual(Object.keys(parsed), [
    'decision', 'why', 'branch', 'in_place', 'files', 'touched_tests', 'test_cmd', 'tests_passed',
  ]);
  assert.equal(parsed.decision, 'MERGE');

  const rows = ledgerLines(h.log);
  assert.equal(rows.length, before + 1);
  const checkRow = rows.filter(r => r.phase === 'check').pop();
  assert.equal(checkRow?.decision, 'MERGE');
  assert.equal(checkRow?.caller_session, 'check-sess');
});

test('failed ledger write does not change check stdout or exit', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'cr-'));
  const repo = gitRepo(parent);
  writeFileSync(path.join(repo, 'changed.txt'), 'x\n');
  const briefMeta = {
    ts: new Date().toISOString(),
    task: 't',
    pre_sha: spawnSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(),
    paths: ['changed.txt'],
    new_files: ['changed.txt'],
  };
  writeFileSync(path.join(repo, '.git', 'coder-lane-last.json'), JSON.stringify(briefMeta));

  const blocker = path.join(parent, 'not-a-dir');
  writeFileSync(blocker, 'file-not-dir');
  const badLog = path.join(blocker, 'runs.jsonl');
  const env = { ...process.env, HOME: mkdtempSync(path.join(parent, 'home-')), COMPOSER_LANE_LOG: badLog };
  delete env.CLAUDE_CODE_SESSION_ID;

  const chk = spawnSync(process.execPath, [
    COMPOSER_RUN, 'check', '--repo', repo, '--in-place', '--test-cmd', 'true',
  ], { cwd: repo, env, encoding: 'utf8' });
  assert.equal(chk.status, 0);
  const parsed = JSON.parse(chk.stdout.trim());
  assert.equal(parsed.decision, 'MERGE');
  assert.deepEqual(Object.keys(parsed), [
    'decision', 'why', 'branch', 'in_place', 'files', 'touched_tests', 'test_cmd', 'tests_passed',
  ]);
});

test('shadow run on codex fails soft when Codex is off and not installed; a plain codex run is still refused', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'cr-'));
  const repo = gitRepo(parent);
  const bin = fakeBin(parent, JSON.stringify({ inputTokens: 10, outputTokens: 5 }), null);
  const h = harness(parent);
  const plain = runCode(h, repo, bin, ['--model', 'codex@medium']);
  assert.equal(plain.status, 3, 'codex stays off for normal runs');
  const r = runCode(h, repo, bin, ['--shadow', 'codex@medium']);
  assert.equal(r.status, 0, 'the primary result is unchanged');
  assert.match(r.stdout, /SHADOW: codex@medium did not run/);
  assert.match(r.stdout, /codex plugin not installed/);
  const pairs = readFileSync(path.join(data(h), 'shadows', 'pairs.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(pairs[0].shadow_ok, false);
  assert.equal(pairs[0].shadow, 'codex@medium');
});

function data(h) { return h.data; }
