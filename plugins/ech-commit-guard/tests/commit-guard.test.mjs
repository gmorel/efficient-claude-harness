// commit-guard hook tests — each case uses an isolated temp git repo and data dir.
// Run: node --test plugins/ech-commit-guard/tests/commit-guard.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  mkdtempSync, writeFileSync, readFileSync, existsSync, utimesSync, mkdirSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(HERE, '..', 'hooks', 'commit-guard.mjs');

function git(repo, args) {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
}

function initRepo() {
  const data = mkdtempSync(path.join(tmpdir(), 'cg-data-'));
  const cfgPath = path.join(data, 'commit-guard.json');
  const repo = mkdtempSync(path.join(tmpdir(), 'cg-repo-'));
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 't']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'commit.gpgsign', 'false']);
  return { repo, data, cfgPath };
}

function runHook({ data, cfgPath }, input, extra = {}) {
  const env = {
    PATH: process.env.PATH,
    HARNESS_DATA_DIR: data,
    COMMIT_GUARD_CONFIG: cfgPath,
    ...extra,
  };
  return new Promise(resolve => {
    const p = spawn(process.execPath, [HOOK], { env });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('close', code => {
      let json = null;
      try { if (out.trim()) json = JSON.parse(out); } catch {}
      resolve({ code, out, err, json });
    });
    p.stdin.end(JSON.stringify(input));
  });
}

function bashInput(repo, command, extra = {}) {
  return {
    session_id: extra.session_id || 'sess-1',
    transcript_path: extra.transcript_path,
    cwd: repo,
    tool_name: 'Bash',
    tool_input: { command },
    ...extra.agent_id ? { agent_id: extra.agent_id } : {},
  };
}

function stage(repo, rel, content) {
  const abs = path.join(repo, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  git(repo, ['add', rel]);
}

function fakeAws() {
  return 'AKIA' + '0123456789ABCDEFG';
}

function readLedger(data) {
  const f = path.join(data, 'commit-guard.jsonl');
  if (!existsSync(f)) return [];
  return readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
}

test('clean commit passes silently', async () => {
  const sb = initRepo();
  stage(sb.repo, 'readme.txt', 'ok\n');
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "init"'));
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
  const led = readLedger(sb.data);
  assert.equal(led.length, 1);
  assert.equal(led[0].decision, 'pass');
});

test('secrets in staged diff produce a hit', async () => {
  const sb = initRepo();
  const secret = fakeAws();
  stage(sb.repo, 'leak.txt', secret + '\n');
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"'));
  assert.equal(r.code, 0);
  assert.match(r.json?.hookSpecificOutput?.permissionDecisionReason || r.out, /secrets:/);
  assert.ok(!r.out.includes(secret) && !r.err.includes(secret));
  const led = JSON.stringify(readLedger(sb.data));
  assert.ok(!led.includes(secret));
});

test('private file .env staged', async () => {
  const sb = initRepo();
  stage(sb.repo, '.env', 'X=1\n');
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"'));
  assert.match(r.out, /private-files:.*\.env/);
});

test('private string from config', async () => {
  const sb = initRepo();
  writeFileSync(sb.cfgPath, JSON.stringify({ private_strings: ['MY_UNIQUE_PLACEHOLDER_XYZ'] }));
  stage(sb.repo, 'a.txt', 'MY_UNIQUE_PLACEHOLDER_XYZ\n');
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"'));
  assert.match(r.out, /private string: a\.txt/);
  assert.ok(!r.out.includes('MY_UNIQUE_PLACEHOLDER_XYZ'));
});

function repoOnMain(sb) {
  stage(sb.repo, 'init.txt', 'i\n');
  git(sb.repo, ['commit', '-m', 'init']);
  git(sb.repo, ['branch', '-M', 'main']);
}

test('commit on main is unsafe-git', async () => {
  const sb = initRepo();
  repoOnMain(sb);
  stage(sb.repo, 'a.txt', '1\n');
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"'));
  assert.match(r.out, /unsafe-git: commit on main/);
});

test('force push hits unsafe-git', async () => {
  const sb = initRepo();
  stage(sb.repo, 'a.txt', '1\n');
  git(sb.repo, ['commit', '-m', 'c']);
  const r = await runHook(sb, bashInput(sb.repo, 'git push --force'));
  assert.match(r.out, /unsafe-git: force push/);
});

test('gh pr merge always hits', async () => {
  const sb = initRepo();
  const r = await runHook(sb, bashInput(sb.repo, 'gh pr merge 1'));
  assert.match(r.out, /gh pr merge needs a second look/);
});

test('big file over max_kb', async () => {
  const sb = initRepo();
  writeFileSync(sb.cfgPath, JSON.stringify({ max_kb: 1 }));
  const big = 'x'.repeat(3000);
  stage(sb.repo, 'big.txt', big);
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"'));
  assert.match(r.out, /big-or-generated: big\.txt \(large file\)/);
});

test('binary file hit', async () => {
  const sb = initRepo();
  const abs = path.join(sb.repo, 'bin.dat');
  writeFileSync(abs, Buffer.from([0, 1, 2, 255]));
  git(sb.repo, ['add', 'bin.dat']);
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"'));
  assert.match(r.out, /big-or-generated: bin\.dat \(binary\)/);
});

test('lock file hit', async () => {
  const sb = initRepo();
  stage(sb.repo, 'package-lock.json', '{}\n');
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"'));
  assert.match(r.out, /big-or-generated: package-lock\.json \(lock file\)/);
});

test('outside task flags only unstaged-in-transcript file', async () => {
  const sb = initRepo();
  const transcriptDir = mkdtempSync(path.join(tmpdir(), 'cg-tr-'));
  const sessionId = 'sess-outside';
  const transcript = path.join(transcriptDir, 't.jsonl');
  const ts = '2025-06-01T12:00:00.000Z';
  writeFileSync(transcript, JSON.stringify({ timestamp: ts, type: 'tool_use', name: 'Edit', input: { file_path: 'a.txt' } }) + '\n');
  stage(sb.repo, 'a.txt', 'aa\n');
  stage(sb.repo, 'b.txt', 'bb\n');
  const bAbs = path.join(sb.repo, 'b.txt');
  utimesSync(bAbs, new Date('2025-01-01'), new Date('2025-01-01'));
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"', {
    session_id: sessionId,
    transcript_path: transcript,
  }));
  const reason = r.json?.hookSpecificOutput?.permissionDecisionReason || r.out;
  assert.match(reason, /outside task: b\.txt/);
  assert.doesNotMatch(reason, /outside task: a\.txt/);
});

test('COMMIT_GUARD=ask shape', async () => {
  const sb = initRepo();
  repoOnMain(sb);
  stage(sb.repo, 'z.txt', 'z\n');
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"'), { COMMIT_GUARD: 'ask' });
  assert.equal(r.json.hookSpecificOutput.permissionDecision, 'ask');
  assert.ok(r.json.hookSpecificOutput.permissionDecisionReason);
});

test('COMMIT_GUARD=warn shape', async () => {
  const sb = initRepo();
  repoOnMain(sb);
  stage(sb.repo, 'z.txt', 'z\n');
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"'), { COMMIT_GUARD: 'warn' });
  assert.equal(r.json.hookSpecificOutput.permissionDecision, 'allow');
  assert.ok(r.json.hookSpecificOutput.additionalContext);
});

test('COMMIT_GUARD=block shape', async () => {
  const sb = initRepo();
  repoOnMain(sb);
  stage(sb.repo, 'z.txt', 'z\n');
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"'), { COMMIT_GUARD: 'block' });
  assert.equal(r.json.hookSpecificOutput.permissionDecision, 'deny');
});

test('COMMIT_GUARD=off produces no output', async () => {
  const sb = initRepo();
  repoOnMain(sb);
  stage(sb.repo, 'z.txt', 'z\n');
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"'), { COMMIT_GUARD: 'off' });
  assert.equal(r.out, '');
  assert.equal(readLedger(sb.data).length, 0);
});

test('kill switch file silences hits', async () => {
  const sb = initRepo();
  repoOnMain(sb);
  stage(sb.repo, 'z.txt', 'z\n');
  writeFileSync(path.join(sb.data, 'commit-guard.off'), '');
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"'));
  assert.equal(r.out, '');
});

test('non-JSON stdin exits 0 with error ledger', async () => {
  const sb = initRepo();
  const code = await new Promise(resolve => {
    const p = spawn(process.execPath, [HOOK], {
      env: { PATH: process.env.PATH, HARNESS_DATA_DIR: sb.data, COMMIT_GUARD_CONFIG: sb.cfgPath },
    });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.on('close', c => resolve({ c, out }));
    p.stdin.end('not json');
  });
  assert.equal(code.c, 0);
  assert.equal(code.out, '');
  const led = readLedger(sb.data);
  assert.equal(led[led.length - 1].decision, 'error');
});

test('non-git command: no output, no ledger', async () => {
  const sb = initRepo();
  const r = await runHook(sb, bashInput(sb.repo, 'ls -la'));
  assert.equal(r.out, '');
  assert.equal(readLedger(sb.data).length, 0);
});

test('git -C and cd && resolve directory', async () => {
  const sb = initRepo();
  const sub = path.join(sb.repo, 'sub');
  mkdirSync(sub);
  git(sub, ['init']);
  git(sub, ['config', 'user.name', 't']);
  git(sub, ['config', 'user.email', 't@example.com']);
  git(sub, ['config', 'commit.gpgsign', 'false']);
  writeFileSync(path.join(sub, 'f.txt'), 'f\n');
  git(sub, ['add', 'f.txt']);
  let r = await runHook(sb, bashInput(sb.repo, `git -C ${sub} commit -m "x"`));
  assert.equal(r.code, 0);
  assert.equal(readLedger(sb.data).length, 1);

  const sb2 = initRepo();
  const sub2 = path.join(sb2.repo, 'sub');
  mkdirSync(sub2, { recursive: true });
  git(sub2, ['init']);
  git(sub2, ['config', 'user.name', 't']);
  git(sub2, ['config', 'user.email', 't@example.com']);
  git(sub2, ['config', 'commit.gpgsign', 'false']);
  writeFileSync(path.join(sub2, 'g.txt'), 'g\n');
  git(sub2, ['add', 'g.txt']);
  r = await runHook(sb2, bashInput(sb2.repo, `cd sub && git commit -m "x"`));
  assert.equal(readLedger(sb2.data).length, 1);
});

test('subagent input is still checked', async () => {
  const sb = initRepo();
  repoOnMain(sb);
  stage(sb.repo, 'z.txt', 'z\n');
  const r = await runHook(sb, bashInput(sb.repo, 'git commit -m "x"', { agent_id: 'sub-1' }));
  assert.match(r.out, /unsafe-git/);
});

test('example config keys match schema', async () => {
  const root = path.join(HERE, '..');
  const schema = JSON.parse(readFileSync(path.join(root, 'commit-guard.schema.json'), 'utf8'));
  const example = JSON.parse(readFileSync(path.join(root, 'config.example.json'), 'utf8'));
  for (const k of Object.keys(example)) assert.ok(k in schema.properties);
  const { loadConfig } = await import(HOOK);
  const tmp = mkdtempSync(path.join(tmpdir(), 'cg-cfg-'));
  const f = path.join(tmp, 'c.json');
  writeFileSync(f, readFileSync(path.join(root, 'config.example.json')));
  assert.equal(loadConfig(f).max_kb, 1024);
});