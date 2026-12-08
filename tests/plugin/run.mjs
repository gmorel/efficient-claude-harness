#!/usr/bin/env node
// Plugin-only checks for the harness plugin hooks. Teammate-runnable: needs node and git, nothing else.
// It runs the NEW hooks alone — route-gate from plugins/ech/hooks and errand-router from plugins/ech-errand/hooks — against a local Jev stub, in a temp directory with a temp HOME.
// It needs NO ~/.claude/hooks originals and NO owner config (ERRAND_ROUTER_CONFIG is not read here), so it makes no parity claim.
// The owner-only parity table lives in tests/parity/run.mjs.
//
// Usage: node tests/plugin/run.mjs [--keep]
//   --keep leaves the temp directory in place.
// Exit: 0 every check PASS and the ledger-guard unit checks pass, 1 any FAIL, 3 bad usage or a missing hook file.
// Every child gets a minimal environment and a temp HOME, so the result does not depend on the caller's HOME or ERRAND_ROUTER_CONFIG.
// Prove it: env -u ERRAND_ROUTER_CONFIG HOME="$(mktemp -d)" node tests/plugin/run.mjs

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync, existsSync, symlinkSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const USAGE = 'usage: run.mjs [--keep]\n';
const args = process.argv.slice(2);
const KEEP = args.includes('--keep');
if (args.some(a => a !== '--keep')) { process.stderr.write(USAGE); process.exit(3); }

// ---------------------------------------------------------------- paths

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOKS_ECH = path.resolve(HERE, '..', '..', 'plugins', 'ech', 'hooks');
const HOOKS_ERRAND = path.resolve(HERE, '..', '..', 'plugins', 'ech-errand', 'hooks');
const RG = path.join(HOOKS_ECH, 'route-gate.mjs');
const ER = path.join(HOOKS_ERRAND, 'errand-router.mjs');
for (const f of [RG, ER]) {
  if (!existsSync(f)) { process.stderr.write(`missing hook file: ${f}\n`); process.exit(3); }
}
const HOOK = { rg: realpathSync(RG), er: realpathSync(ER) };
const COMPOSER_RUN = path.resolve(HERE, '..', '..', 'plugins', 'ech', 'scripts', 'composer-run.mjs');
const SNAPSHOT_PATH = path.resolve(HERE, '..', '..', 'plugins', 'ech', 'scripts', 'lib', 'snapshot-path.mjs');
const OFFLOAD = path.resolve(HERE, '..', '..', 'plugins', 'ech', 'scripts', 'harness-dashboard', 'offload.mjs');

const TMP = realpathSync(mkdtempSync(path.join(tmpdir(), 'hook-plugin-')));
const HOME_DIR = path.join(TMP, 'home');
const CLAUDE_DIR = path.join(HOME_DIR, '.claude');
const FIXTURES = path.join(TMP, 'fixtures');
const CONFIG_COPY = path.join(FIXTURES, 'route-gate.json');
const LANE_SCRIPT = path.join(FIXTURES, 'composer-run.mjs');
const CURSOR_BIN = path.join(FIXTURES, 'cursor-agent');
const NO_KEY_FILE = path.join(TMP, 'no-jev-key-file');
const KEY_FILE = path.join(FIXTURES, 'jev.env');
const MISSING = path.join(TMP, 'missing');
const REPO = path.join(TMP, 'repo');
const NONGIT = path.join(TMP, 'nongit');
const DUMMY_KEY = 'harness-dummy-key';

// ---------------------------------------------------------------- session ids (the arm is chosen by the same hash as the hooks)

const firstByte = s => createHash('sha256').update(String(s)).digest()[0];
function pickSid(prefix, parity) {
  for (let i = 0; ; i++) if (firstByte(`${prefix}-${i}`) % 2 === parity) return `${prefix}-${i}`;
}
const SID_NUDGE = pickSid('er-nudge', 0);
const SID_RG = 'rg-session';

// ---------------------------------------------------------------- fixtures

const lines = (n, tag = 'v') => Array.from({ length: n }, (_, i) => `const ${tag}${i} = ${i};`).join('\n') + '\n';
const GIT_ENV = { PATH: process.env.PATH || '/usr/bin:/bin', HOME: HOME_DIR, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
function git(...a) {
  const r = spawnSync('git', a, { env: GIT_ENV, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')} failed: ${r.stderr}`);
}
function put(f, s) { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, s); }

function buildFixtures() {
  mkdirSync(path.join(CLAUDE_DIR, 'agents'), { recursive: true });
  mkdirSync(path.join(CLAUDE_DIR, 'sessions'), { recursive: true });
  // route-gate reads the session file to tell an interactive session from a subagent or a scripted one.
  put(path.join(CLAUDE_DIR, 'sessions', `${SID_NUDGE}.json`), JSON.stringify({ sessionId: SID_NUDGE, kind: 'interactive' }));
  put(path.join(CLAUDE_DIR, 'sessions', `${SID_RG}.json`), JSON.stringify({ sessionId: SID_RG, kind: 'interactive' }));
  // Fixed config, the same thresholds the parity fallback uses.
  put(CONFIG_COPY, '{ "mode": "warn", "maxLines": 15, "maxFilesPerPrompt": 3 }\n');
  put(LANE_SCRIPT, '');
  put(CURSOR_BIN, '');
  // A dotenv-style file holding only a dummy key, in the shape the owner's real file uses (export, quotes, a neighbour line).
  put(KEY_FILE, `OTHER_SETTING=1\nexport TYPESAFE_AI_JEV_API_KEY="${DUMMY_KEY}"\n`);

  put(path.join(REPO, 'src', 'a.ts'), lines(5, 'a'));
  put(path.join(REPO, 'src', 'b.ts'), lines(5, 'b'));
  put(path.join(REPO, 'src', 'c.ts'), lines(5, 'c'));
  put(path.join(REPO, 'src', 'd.ts'), lines(5, 'd'));
  put(path.join(REPO, 'src', 'many.ts'), 'foo();\nbar();\n'.repeat(8));
  put(path.join(REPO, 'README.md'), '# fixture\n');
  put(path.join(REPO, '.env'), 'KEY=old\n');
  git('-c', 'init.defaultBranch=main', 'init', '-q', REPO);
  git('-C', REPO, 'add', '-A');
  git('-C', REPO, '-c', 'user.name=h', '-c', 'user.email=h@h', 'commit', '-q', '-m', 'fixture');
  put(path.join(NONGIT, 'a.ts'), lines(3, 'n'));
}

// ---------------------------------------------------------------- Jev stub

const answer = (choice, confidence) => ({ status: 200, body: JSON.stringify({ answers: { voie: { choice, confidence, probabilities: { [choice]: confidence } } }, usage: { input_tokens: 1, output_tokens: 1 } }) });
const answerCoder = (choice, confidence) => ({ status: 200, body: JSON.stringify({ answers: { lane: { choice, confidence, probabilities: { [choice]: confidence } } }, usage: { input_tokens: 1, output_tokens: 1 } }) });
const JEV_EXPLORE_92 = answer('explore', 0.92);
const stub = { response: JEV_EXPLORE_92, bodies: [] };
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    let body;
    try { body = JSON.parse(raw); } catch { body = { unparsable: raw.length }; }
    // hasKey: the key is in the body (a leak). authOk: the bearer token is the dummy key. The value itself is never recorded.
    stub.bodies.push({ body, hasKey: raw.includes(DUMMY_KEY), authOk: req.headers.authorization === `Bearer ${DUMMY_KEY}` });
    const r = stub.response;
    res.writeHead(r.status, { 'Content-Type': 'application/json', Connection: 'close' });
    res.end(r.body);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const STUB_URL = `http://127.0.0.1:${server.address().port}/v1/systemone`;
// A port with nothing listening: bind it, read it, release it.
const dead = http.createServer();
await new Promise(r => dead.listen(0, '127.0.0.1', r));
const DEAD_URL = `http://127.0.0.1:${dead.address().port}/v1/systemone`;
await new Promise(r => dead.close(r));

// ---------------------------------------------------------------- cases (only the shapes the checks use)

const R = p => path.join(REPO, p);
const bash = command => ({ tool: 'Bash', input: { command } });
const write = (p, n) => ({ tool: 'Write', input: { file_path: p, content: lines(n) } });
const ERRANDS = [
  `cat ${R('src/a.ts')}`,
  `sed -n 1,20p ${R('src/b.ts')}`,
  `grep -n foo ${R('src')}`,
  `git -C ${REPO} log --oneline -5`,
  `cat ${R('src/c.ts')} | head -n 3`,
  `grep -rn bar ${R('src')}`,
];
const run = n => ERRANDS.slice(0, n).map(bash);

// ---------------------------------------------------------------- one child run

// Every check gets its own root, so a ledger line from one check can never show up in another.
function childEnv(profile, root, extra) {
  const env = {
    PATH: process.env.PATH || '/usr/bin:/bin',
    HOME: HOME_DIR,
    CLAUDE_CONFIG_DIR: CLAUDE_DIR,
    HARNESS_DATA_DIR: path.join(root, 'data'),
    ROUTING_LEDGER: path.join(root, 'routing.jsonl'),
    ROUTE_GATE_STATE: path.join(root, 'route-gate-state.json'),
    ROUTE_GATE_CONFIG: CONFIG_COPY,
    ROUTE_GATE_LANE_SCRIPT: LANE_SCRIPT,
    ROUTE_GATE_CURSOR_BIN: CURSOR_BIN,
    ERRAND_ROUTER_LEDGER: path.join(root, 'errand-router.jsonl'),
    ERRAND_ROUTER_STATE_DIR: path.join(root, 'errand-state'),
    COMPOSER_LANE_LOG: path.join(root, 'runs.jsonl'),
    JEV_ENV_FILE: NO_KEY_FILE,
    JEV_URL: STUB_URL,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
  };
  // 'plugin' is Jev mode on with the dummy key; 'default' is the plain mode.
  if (profile === 'plugin') { env.ERRAND_ROUTER_JEV = '1'; env.TYPESAFE_AI_JEV_API_KEY = DUMMY_KEY; }
  for (const [k, v] of Object.entries(extra || {})) { if (v === null) delete env[k]; else env[k] = v; }
  return env;
}

function runNode(file, stdin, env, cwd) {
  return new Promise(resolve => {
    let done = false;
    const finish = r => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const ch = spawn(process.execPath, [file], { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => ch.kill('SIGKILL'), 20000);
    ch.stdout.on('data', d => { out += d; });
    ch.stderr.on('data', d => { err += d; });
    ch.on('error', e => finish({ rc: -1, out, err: String(e) }));
    ch.on('close', code => finish({ rc: code, out, err }));
    ch.stdin.on('error', () => {});
    ch.stdin.end(stdin);
  });
}

const readLedger = f => { try { return readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return { unparsable: l }; } }); } catch { return []; } };

function decisionOf(stdout) {
  const s = stdout.trim();
  if (!s) return { kind: 'silent', text: '' };
  let j;
  try { j = JSON.parse(s); } catch { return { kind: 'raw', text: s }; }
  const h = j?.hookSpecificOutput || {};
  if (h.permissionDecision) return { kind: h.permissionDecision, text: h.permissionDecisionReason ?? '', event: h.hookEventName };
  if (h.additionalContext != null) return { kind: 'warn', text: h.additionalContext, event: h.hookEventName };
  return { kind: 'json', text: s };
}

// One check's steps through the NEW hook only. c: { id, hook: 'rg'|'er', env?, steps }.
async function runSide(c, profile) {
  const root = path.join(TMP, 'runs', profile, c.id);
  mkdirSync(root, { recursive: true });
  const ledgerFile = path.join(root, c.hook === 'rg' ? 'routing.jsonl' : 'errand-router.jsonl');
  const out = [];
  let seen = 0;
  for (let i = 0; i < c.steps.length; i++) {
    const st = c.steps[i];
    const id = `toolu_${c.id}_${i + 1}`;
    const inp = c.hook === 'rg'
      ? { session_id: st.sid || SID_RG, prompt_id: `p-${c.id}`, cwd: REPO, hook_event_name: 'PreToolUse', tool_name: st.tool, tool_input: st.input, tool_use_id: id }
      : { session_id: st.sid || SID_NUDGE, cwd: REPO, hook_event_name: 'PreToolUse', tool_name: st.tool, tool_input: st.input, tool_use_id: id };
    stub.response = c.jev || JEV_EXPLORE_92;
    stub.bodies = [];
    const env = childEnv(profile, root, { ...(c.env || {}) });
    const t0 = Date.now();
    const r = await runNode(HOOK[c.hook], JSON.stringify(inp), env, REPO);
    const ms = Date.now() - t0;
    const all = readLedger(ledgerFile);
    const recs = all.slice(seen);
    seen = all.length;
    out.push({ rc: r.rc, ms, decision: decisionOf(r.out), ledger: recs, bodies: stub.bodies, raw: r.out + r.err });
  }
  return out;
}

// ---------------------------------------------------------------- comparison helpers

const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
function ledgerView(rec) {
  const o = {};
  for (const k of Object.keys(rec).sort()) {
    const v = rec[k];
    if (k === 'ts' || k.endsWith('_id')) o[k] = '<skip>';
    else if (typeof v === 'string' && (TS_RE.test(v) || v.startsWith(TMP))) o[k] = '<skip>';
    else if (k === 'jev_ms') o[k] = v === null ? null : typeof v;
    else o[k] = v;
  }
  return o;
}
const canon = v => Array.isArray(v) ? v.map(canon) : (v && typeof v === 'object') ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v;
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
function stepEqual(o, n) {
  return o.rc === n.rc
    && o.decision.kind === n.decision.kind && o.decision.text === n.decision.text && o.decision.event === n.decision.event
    && same(o.ledger.map(ledgerView), n.ledger.map(ledgerView))
    && same(o.bodies.map(b => b.body), n.bodies.map(b => b.body));
}
// Criteria keys of every stub request, each sorted and joined. The body is { model, state, questions: { voie: { type, instructions, criteria } } }.
const critKeys = steps => steps.flatMap(s => s.bodies).map(b => Object.keys(b.body?.questions?.voie?.criteria || {}).sort().join(','));
const sentKeys = (steps, want) => { const k = critKeys(steps); return k.length === 1 && k[0] === [...want].sort().join(','); };
const callsOf = steps => steps.reduce((s, x) => s + x.bodies.length, 0);
const GENERIC_LANES = ['explore', 'main'];
const CODER_LANES = ['ai-coder', 'ai-coder-high', 'main'];
const NONE_CRITERION = { when: 'no lane in the list fits this call' };
const coderCritKeys = steps => steps.flatMap(s => s.bodies).map(b => Object.keys(b.body?.questions?.lane?.criteria || {}).sort().join(','));
const sentCoderKeys = (steps, want) => { const k = coderCritKeys(steps); return k.length === 1 && k[0] === [...want].sort().join(','); };
const RG_JEV_ENV = { ROUTE_GATE_JEV: '1', TYPESAFE_AI_JEV_API_KEY: DUMMY_KEY };

// ---------------------------------------------------------------- the checks

const CHECKS = [
  { id: 'po-lanes-override', hook: 'er', what: 'ERRAND_ROUTER_LANES override: request criteria are exactly explore, main, none',
    env: { ERRAND_ROUTER_LANES: '{"explore":"Explore: custom text.","main":"main thread."}' }, profile: 'plugin', steps: run(3),
    check: s => sentKeys(s, ['explore', 'main', 'none']) },
  { id: 'po-lanes-not-json', hook: 'er', what: 'ERRAND_ROUTER_LANES not JSON: request criteria are the generic lanes + none',
    env: { ERRAND_ROUTER_LANES: 'not json' }, profile: 'plugin', steps: run(3),
    check: s => sentKeys(s, [...GENERIC_LANES, 'none']) },
  { id: 'po-lanes-none-reserved', hook: 'er', what: 'ERRAND_ROUTER_LANES {"none":"x"}: none is not taken, the generic lanes apply',
    env: { ERRAND_ROUTER_LANES: '{"none":"x"}' }, profile: 'plugin', steps: run(3),
    check: s => sentKeys(s, [...GENERIC_LANES, 'none']) && same(s[2].bodies[0].body.questions.voie.criteria.none, NONE_CRITERION) },
  { id: 'po-jev-no-key', hook: 'er', what: 'ERRAND_ROUTER_JEV=1 without a key: no stub call, same output as the default mode (nudge at streak 3, names ech-errand:code-explorer)',
    env: { TYPESAFE_AI_JEV_API_KEY: null }, profile: 'plugin', steps: run(3),
    check: async (s, c) => {
      const d = await runSide({ ...c, id: c.id + '-default-twin', env: {} }, 'default');
      return callsOf(s) === 0 && s[2].decision.kind === 'warn' && s[2].decision.text.includes('ech-errand:code-explorer')
        && s.every((x, i) => stepEqual(x, d[i]));
    } },
  { id: 'po-jev-dead-url', hook: 'er', what: 'ERRAND_ROUTER_JEV=1, key, JEV_URL on a closed port: silent, exit 0, each run under 3 s',
    env: { JEV_URL: DEAD_URL }, profile: 'plugin', steps: run(3),
    check: s => s.every(x => x.rc === 0 && x.decision.kind === 'silent' && x.ms < 3000) && s[2].ledger.some(r => r.action === 'jev-null') },
  { id: 'po-jev-file-key', hook: 'er', what: 'JEV_ENV_FILE supplies the key only when TYPESAFE_AI_JEV_API_KEY is empty; without JEV_ENV_FILE no file is read; the key never reaches stdout, stderr or a ledger',
    env: { TYPESAFE_AI_JEV_API_KEY: null, JEV_ENV_FILE: KEY_FILE }, profile: 'plugin', steps: run(3),
    check: async (s, c) => {
      const noFile = await runSide({ ...c, id: c.id + '-no-file', env: { TYPESAFE_AI_JEV_API_KEY: null, JEV_ENV_FILE: null } }, 'plugin');
      const fromFile = callsOf(s) === 1 && s[2].bodies[0]?.authOk === true && s[2].decision.kind === 'warn';
      const noDefault = callsOf(noFile) === 0 && noFile[2].decision.kind === 'warn';
      const leak = s.some(x => x.raw.includes(DUMMY_KEY) || JSON.stringify(x.ledger).includes(DUMMY_KEY));
      return fromFile && noDefault && !leak;
    } },
  { id: 'po-jev-redact-before-slice', hook: 'er', what: 'ERRAND_ROUTER_JEV=1: token straddling char 500 does not leak a fragment into the stub body',
    profile: 'plugin', steps: (() => {
      const secret = 'sk_test_' + 'Z'.repeat(28);
      const pad = 'p'.repeat(479);
      const cmd = `grep -e '${pad}\n${secret}' ${R('src/a.ts')}`;
      return [...ERRANDS.slice(0, 2).map(bash), bash(cmd)];
    })(),
    check: s => {
      const secret = 'sk_test_' + 'Z'.repeat(28);
      const raw = JSON.stringify(s[2].bodies[0]?.body ?? {});
      for (let len = secret.length; len >= 8; len--) {
        for (let i = 0; i <= secret.length - len; i++) {
          if (raw.includes(secret.slice(i, i + len))) return false;
        }
      }
      return callsOf(s) === 1 && raw.includes('sk_***');
    } },
  { id: 'po-rg-prefix-unset', hook: 'rg', what: 'ROUTE_GATE_AGENT_PREFIX unset: deny reason names ech:ai-coder',
    env: { ROUTE_GATE: 'deny' }, profile: 'default', steps: [write(R('src/a.ts'), 20)],
    check: s => s[0].decision.kind === 'deny' && s[0].decision.text.includes('through the ech:ai-coder agent') },
  { id: 'po-rg-prefix-empty', hook: 'rg', what: 'ROUTE_GATE_AGENT_PREFIX empty: deny reason names ai-coder',
    env: { ROUTE_GATE: 'deny', ROUTE_GATE_AGENT_PREFIX: '' }, profile: 'default', steps: [write(R('src/a.ts'), 20)],
    check: s => s[0].decision.kind === 'deny' && s[0].decision.text.includes('through the ai-coder agent') && !s[0].decision.text.includes('harness:') },
  { id: 'po-rg-jev-no-key', hook: 'rg', what: 'ROUTE_GATE_JEV=1 without a key: no stub call, same output as default (warn at 20 lines)',
    env: { ...RG_JEV_ENV, TYPESAFE_AI_JEV_API_KEY: null }, profile: 'default', steps: [write(R('src/a.ts'), 20)],
    check: async (s, c) => {
      const d = await runSide({ ...c, id: c.id + '-default-twin', env: {} }, 'default');
      return callsOf(s) === 0 && s[0].decision.kind === 'warn' && stepEqual(s[0], d[0]);
    } },
  { id: 'po-rg-jev-main-warn', hook: 'rg', what: 'ROUTE_GATE_JEV=1, stub main 0.9 in warn mode: silent pass, ledger jev_action jev-main-silent',
    env: RG_JEV_ENV, profile: 'default', jev: answerCoder('main', 0.9), steps: [write(R('src/a.ts'), 20)],
    check: s => callsOf(s) === 1 && sentCoderKeys(s, [...CODER_LANES, 'none']) && s[0].decision.kind === 'silent' && s[0].ledger[0]?.jev_action === 'jev-main-silent' && s[0].ledger[0]?.verdict === 'pass' },
  { id: 'po-rg-jev-upgrade-high', hook: 'rg', what: 'ROUTE_GATE_JEV=1, stub ai-coder-high 0.9 on .ts: warn names ech:ai-coder-high',
    env: RG_JEV_ENV, profile: 'default', jev: answerCoder('ai-coder-high', 0.9), steps: [write(R('src/a.ts'), 20)],
    check: s => s[0].decision.kind === 'warn' && s[0].decision.text.includes('ech:ai-coder-high') && s[0].ledger[0]?.jev_action === 'upgrade-high' },
  { id: 'po-rg-jev-guarded', hook: 'rg', what: 'ROUTE_GATE_JEV=1, stub ai-coder on guarded .env: still ech:ai-coder-high',
    env: RG_JEV_ENV, profile: 'default', jev: answerCoder('ai-coder', 0.9), steps: [write(R('.env'), 2)],
    check: s => s[0].decision.kind === 'warn' && s[0].decision.text.includes('ech:ai-coder-high') && s[0].ledger[0]?.jev_action === 'keep-guarded' },
  { id: 'po-rg-jev-low-conf', hook: 'rg', what: 'ROUTE_GATE_JEV=1, low confidence: unchanged warn',
    env: RG_JEV_ENV, profile: 'default', jev: answerCoder('main', 0.5), steps: [write(R('src/a.ts'), 20)],
    check: async (s, c) => {
      const d = await runSide({ ...c, id: c.id + '-no-jev', env: {} }, 'default');
      return s[0].ledger[0]?.jev_action === 'low-confidence'
        && s[0].decision.kind === d[0].decision.kind && s[0].decision.text === d[0].decision.text;
    } },
  { id: 'po-rg-jev-dead-url', hook: 'rg', what: 'ROUTE_GATE_JEV=1, JEV_URL on a closed port: unchanged warn, exit 0, under 3 s',
    env: { ...RG_JEV_ENV, JEV_URL: DEAD_URL }, profile: 'default', steps: [write(R('src/a.ts'), 20)],
    check: async (s, c) => {
      const d = await runSide({ ...c, id: c.id + '-no-jev', env: {} }, 'default');
      return s[0].rc === 0 && s[0].ms < 3000 && s[0].ledger[0]?.jev_action === 'jev-null'
        && s[0].decision.kind === d[0].decision.kind && s[0].decision.text === d[0].decision.text;
    } },
  { id: 'po-rg-jev-deny-main', hook: 'rg', what: 'ROUTE_GATE_JEV=1 in deny mode, stub main 0.9: still deny',
    env: { ...RG_JEV_ENV, ROUTE_GATE: 'deny' }, profile: 'default', jev: answerCoder('main', 0.9), steps: [write(R('src/a.ts'), 20)],
    check: s => s[0].decision.kind === 'deny' && s[0].ledger[0]?.jev_action === 'keep-deny' },
  { id: 'po-rg-jev-pass', hook: 'rg', what: 'ROUTE_GATE_JEV=1, small edit (pass): no stub call',
    env: RG_JEV_ENV, profile: 'default', steps: [write(R('src/a.ts'), 3)],
    check: s => callsOf(s) === 0 && s[0].decision.kind === 'silent' && s[0].ledger[0]?.verdict === 'pass' },
  { id: 'po-rg-jev-no-leak', hook: 'rg', what: 'ROUTE_GATE_JEV=1: the key never appears in stdout, stderr or the ledger',
    env: RG_JEV_ENV, profile: 'default', jev: answerCoder('ai-coder', 0.9), steps: [write(R('src/a.ts'), 20)],
    check: s => s.every(x => !x.raw.includes(DUMMY_KEY) && !JSON.stringify(x.ledger).includes(DUMMY_KEY) && x.bodies.every(b => !b.hasKey)) },
  { id: 'po-rg-jev-send-text-off', hook: 'rg', what: 'ROUTE_GATE_JEV default: stub state has no new_text',
    env: RG_JEV_ENV, profile: 'default', jev: answerCoder('ai-coder', 0.9), steps: [write(R('src/a.ts'), 20)],
    check: s => callsOf(s) === 1 && s[0].bodies[0]?.body?.state?.new_text === undefined },
  { id: 'po-rg-jev-send-text-on', hook: 'rg', what: 'ROUTE_GATE_JEV_SEND_TEXT=1: stub state includes redacted new_text (truncated)',
    env: { ...RG_JEV_ENV, ROUTE_GATE_JEV_SEND_TEXT: '1' }, profile: 'default', jev: answerCoder('ai-coder', 0.9),
    steps: [write(R('src/a.ts'), 20)],
    check: s => {
      const t = s[0].bodies[0]?.body?.state?.new_text;
      return typeof t === 'string' && t.length > 0 && t.length <= 400;
    } },
  { id: 'po-rg-jev-redact-before-slice', hook: 'rg', what: 'ROUTE_GATE_JEV_SEND_TEXT=1: token straddling char 400 does not leak a fragment into the stub body',
    env: { ...RG_JEV_ENV, ROUTE_GATE_JEV_SEND_TEXT: '1' }, profile: 'default', jev: answerCoder('ai-coder', 0.9),
    steps: [(() => {
      const secret = 'sk_test_' + 'Z'.repeat(28);
      const pad = 'p'.repeat(392);
      const content = pad + secret + '\n' + lines(19);
      return { tool: 'Write', input: { file_path: R('src/a.ts'), content } };
    })()],
    check: s => {
      const secret = 'sk_test_' + 'Z'.repeat(28);
      const raw = JSON.stringify(s[0].bodies[0]?.body ?? {});
      for (let len = secret.length; len >= 8; len--) {
        for (let i = 0; i <= secret.length - len; i++) {
          if (raw.includes(secret.slice(i, i + len))) return false;
        }
      }
      return callsOf(s) === 1;
    } },
  { id: 'po-config-absent', hook: 'er', what: 'ERRAND_ROUTER_CONFIG names a missing file: no error, request criteria are the generic lanes + none',
    env: { ERRAND_ROUTER_CONFIG: path.join(MISSING, 'errand-router.json') }, profile: 'plugin', steps: run(3),
    check: s => s.every(x => x.rc === 0) && sentKeys(s, [...GENERIC_LANES, 'none']) },
];

// ---------------------------------------------------------------- main

const results = [];
let exit = 0;
try {
  buildFixtures();
  const { decideCoderJev } = await import(path.join(HOOKS_ECH, 'lib', 'route-gate-jev.mjs'));
  const unitCoderJev = () => {
    assertCoder(d => d.action === 'jev-null', decideCoderJev({ verdict: 'warn', mode: 'warn', guarded: false, jev: null }));
    assertCoder(d => d.action === 'low-confidence', decideCoderJev({ verdict: 'warn', mode: 'warn', guarded: false, jev: { choice: 'main', confidence: 0.5 } }));
    assertCoder(d => d.action === 'jev-main-silent' && d.verdict === 'pass' && d.suppressOutput, decideCoderJev({ verdict: 'warn', mode: 'warn', guarded: false, jev: { choice: 'main', confidence: 0.9 } }));
    assertCoder(d => d.action === 'keep-deny', decideCoderJev({ verdict: 'deny', mode: 'deny', guarded: false, jev: { choice: 'main', confidence: 0.9 } }));
    assertCoder(d => d.action === 'keep-guarded' && d.target === 'ai-coder-high', decideCoderJev({ verdict: 'warn', mode: 'warn', guarded: true, jev: { choice: 'ai-coder', confidence: 0.9 } }));
    assertCoder(d => d.action === 'keep-guarded' && d.target === 'ai-coder-high' && d.verdict === 'warn', decideCoderJev({ verdict: 'warn', mode: 'warn', guarded: true, jev: { choice: 'main', confidence: 0.9 } }));
    assertCoder(d => d.action === 'upgrade-high' && d.target === 'ai-coder-high', decideCoderJev({ verdict: 'warn', mode: 'warn', guarded: false, jev: { choice: 'ai-coder-high', confidence: 0.9 } }));
    assertCoder(d => d.action === 'agree' && d.target === 'ai-coder', decideCoderJev({ verdict: 'warn', mode: 'warn', guarded: false, jev: { choice: 'ai-coder', confidence: 0.9 } }));
    assertCoder(d => d.action === 'keep-none' && d.verdict === 'warn', decideCoderJev({ verdict: 'warn', mode: 'warn', guarded: false, jev: { choice: 'none', confidence: 0.9 } }));
    return true;
  };
  function assertCoder(pred, d) { if (!pred(d)) throw new Error('decideCoderJev unit check failed'); }
  results.push(`${unitCoderJev() ? 'PASS' : 'FAIL'} decideCoderJev — pure function unit checks`);

  for (const c of CHECKS) {
    const steps = await runSide(c, c.profile);
    let ok = false;
    try { ok = !steps.some(x => x.bodies.some(b => b.hasKey)) && await c.check(steps, c); } catch { ok = false; }
    results.push(`${ok ? 'PASS' : 'FAIL'} ${c.id} — ${c.what}`);
  }

  // Symlinked hook path and symlinked repo cwd: must still warn and append a ledger line.
  try {
    const symRoot = path.join(TMP, 'runs', 'default', 'po-rg-symlink-hook');
    mkdirSync(symRoot, { recursive: true });
    const hookLink = path.join(symRoot, 'route-gate-symlink.mjs');
    const repoLink = path.join(symRoot, 'repo-symlink');
    try { symlinkSync(RG, hookLink); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    try { symlinkSync(REPO, repoLink); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const symEnv = childEnv('default', symRoot, {});
    const symInp = JSON.stringify({
      session_id: SID_RG, prompt_id: 'p-symlink', cwd: repoLink, hook_event_name: 'PreToolUse',
      tool_name: 'Write', tool_input: { file_path: path.join(repoLink, 'src', 'a.ts'), content: lines(20) }, tool_use_id: 'toolu_symlink',
    });
    const symR = await runNode(hookLink, symInp, symEnv, repoLink);
    const symLedger = readLedger(path.join(symRoot, 'routing.jsonl'));
    const symOk = symR.rc === 0
      && decisionOf(symR.out).kind === 'warn'
      && symLedger.length === 1
      && symLedger[0].verdict === 'warn';
    results.push(`${symOk ? 'PASS' : 'FAIL'} po-rg-symlink-hook — symlinked hook file and repo dir: 20-line Write warns and logs one ledger line`);
    if (!symOk) exit = 1;
  } catch (e) {
    results.push(`FAIL po-rg-symlink-hook — ${e && e.message || e}`);
    exit = 1;
  }

  // /tmp (not /private/tmp) file_path: Jev state path must be repo-relative without .. or leading /.
  try {
    const tmpRepo = `/tmp/ech-rg-${process.pid}`;
    rmSync(tmpRepo, { recursive: true, force: true });
    mkdirSync(path.join(tmpRepo, 'src'), { recursive: true });
    put(path.join(tmpRepo, 'src', 'a.ts'), lines(5, 't'));
    git('-c', 'init.defaultBranch=main', 'init', '-q', tmpRepo);
    git('-C', tmpRepo, 'add', '-A');
    git('-C', tmpRepo, '-c', 'user.name=h', '-c', 'user.email=h@h', 'commit', '-q', '-m', 'tmp');
    const tmpRoot = path.join(TMP, 'runs', 'default', 'po-rg-tmp-path');
    mkdirSync(tmpRoot, { recursive: true });
    put(path.join(tmpRoot, 'composer-run.mjs'), '');
    put(path.join(tmpRoot, 'cursor-agent'), '');
    const tmpEnv = childEnv('default', tmpRoot, {
      ROUTE_GATE_JEV: '1',
      TYPESAFE_AI_JEV_API_KEY: DUMMY_KEY,
      ROUTE_GATE_LANE_SCRIPT: path.join(tmpRoot, 'composer-run.mjs'),
      ROUTE_GATE_CURSOR_BIN: path.join(tmpRoot, 'cursor-agent'),
    });
    const tmpFp = `${tmpRepo}/src/a.ts`;
    if (!tmpFp.startsWith('/tmp/')) throw new Error('tmp fixture not under /tmp');
    stub.response = answerCoder('ai-coder', 0.9);
    stub.bodies = [];
    const tmpInp = JSON.stringify({
      session_id: SID_RG, prompt_id: 'p-tmp-path', cwd: tmpRepo, hook_event_name: 'PreToolUse',
      tool_name: 'Write', tool_input: { file_path: tmpFp, content: lines(20) }, tool_use_id: 'toolu_tmp',
    });
    const tmpR = await runNode(HOOK.rg, tmpInp, tmpEnv, tmpRepo);
    const p = stub.bodies[0]?.body?.state?.path;
    const tmpOk = tmpR.rc === 0 && typeof p === 'string' && !p.includes('..') && !p.startsWith('/');
    results.push(`${tmpOk ? 'PASS' : 'FAIL'} po-rg-tmp-path — /tmp file_path: Jev state.path is repo-relative (no .., no leading /)`);
    if (!tmpOk) exit = 1;
    rmSync(tmpRepo, { recursive: true, force: true });
  } catch (e) {
    results.push(`FAIL po-rg-tmp-path — ${e && e.message || e}`);
    exit = 1;
  }

  // composer-run snapshot: git-path resolution for linked worktrees and plain repos.
  try {
    const { coderLaneSnapshotPath } = await import(SNAPSHOT_PATH);
    const runCheck = (repo) => {
      const r = spawnSync(process.execPath, [COMPOSER_RUN, 'check', '--repo', repo, '--test-cmd', 'true'],
        { env: GIT_ENV, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`check failed: ${(r.stderr || r.stdout || '').trim()}`);
      return JSON.parse(r.stdout);
    };
    const writeSnapshot = (dir, paths) => {
      const snap = coderLaneSnapshotPath(dir);
      mkdirSync(path.dirname(snap), { recursive: true });
      writeFileSync(snap, JSON.stringify({ ts: new Date().toISOString(), paths, new_files: [] }));
      return snap;
    };

    const mainRepo = path.join(TMP, 'composer-snapshot-main');
    const wtRepo = path.join(TMP, 'composer-snapshot-wt');
    rmSync(mainRepo, { recursive: true, force: true });
    rmSync(wtRepo, { recursive: true, force: true });
    put(path.join(mainRepo, 'a.txt'), 'a\n');
    put(path.join(mainRepo, 'b.txt'), 'b\n');
    git('-c', 'init.defaultBranch=main', 'init', '-q', mainRepo);
    git('-C', mainRepo, 'add', '-A');
    git('-C', mainRepo, '-c', 'user.name=h', '-c', 'user.email=h@h', 'commit', '-q', '-m', 'init');
    git('-C', mainRepo, 'worktree', 'add', '-q', wtRepo, '-b', 'composer-snapshot-wt');

    const gitMeta = path.join(wtRepo, '.git');
    const wtUsesGitFile = existsSync(gitMeta) && !statSync(gitMeta).isDirectory();
    const wtGitDir = spawnSync('git', ['-C', wtRepo, 'rev-parse', '--git-dir'], { env: GIT_ENV, encoding: 'utf8' }).stdout.trim();
    const wtGitDirAbs = path.isAbsolute(wtGitDir) ? wtGitDir : path.resolve(wtRepo, wtGitDir);
    const wtSnap = writeSnapshot(wtRepo, ['b.txt']);
    put(path.join(wtRepo, 'a.txt'), 'user edit\n');
    put(path.join(wtRepo, 'b.txt'), 'engine edit\n');
    const wtCheck = runCheck(wtRepo);
    const wtOk = wtUsesGitFile
      && existsSync(wtSnap)
      && wtSnap === path.join(wtGitDirAbs, 'coder-lane-last.json')
      && wtCheck.files === 1
      && wtCheck.decision === 'MERGE';
    results.push(`${wtOk ? 'PASS' : 'FAIL'} po-composer-snapshot-worktree — snapshot via git-path in a linked worktree; check reads it (1 file, not status)`);
    if (!wtOk) exit = 1;

    const plainRepo = path.join(TMP, 'composer-snapshot-plain');
    rmSync(plainRepo, { recursive: true, force: true });
    put(path.join(plainRepo, 'a.txt'), 'a\n');
    put(path.join(plainRepo, 'b.txt'), 'b\n');
    git('-c', 'init.defaultBranch=main', 'init', '-q', plainRepo);
    git('-C', plainRepo, 'add', '-A');
    git('-C', plainRepo, '-c', 'user.name=h', '-c', 'user.email=h@h', 'commit', '-q', '-m', 'init');
    const plainSnap = writeSnapshot(plainRepo, ['b.txt']);
    put(path.join(plainRepo, 'a.txt'), 'user edit\n');
    put(path.join(plainRepo, 'b.txt'), 'engine edit\n');
    const plainCheck = runCheck(plainRepo);
    const plainExpected = path.join(plainRepo, '.git', 'coder-lane-last.json');
    const plainOk = plainSnap === plainExpected
      && existsSync(plainSnap)
      && plainCheck.files === 1
      && plainCheck.decision === 'MERGE';
    results.push(`${plainOk ? 'PASS' : 'FAIL'} po-composer-snapshot-plain — snapshot at .git/coder-lane-last.json in a normal repo; check reads it`);
    if (!plainOk) exit = 1;
  } catch (e) {
    results.push(`FAIL po-composer-snapshot-worktree — ${e && e.message || e}`);
    results.push(`FAIL po-composer-snapshot-plain — skipped after worktree setup error`);
    exit = 1;
  }

  // offload.mjs: temp HOME with transcripts, runs.jsonl, dedupe and share rules.
  try {
    const OFFLOAD_SID = '11111111-2222-3333-4444-555555555555';
    const offloadRoot = path.join(TMP, 'offload-fixture');
    const offloadHome = path.join(offloadRoot, 'home');
    const offloadData = path.join(offloadRoot, 'data');
    const offloadProjects = path.join(offloadHome, '.claude', 'projects', '-proj');
    const sessDir = path.join(offloadProjects, OFFLOAD_SID, 'subagents');
    mkdirSync(sessDir, { recursive: true });
    const ts = new Date().toISOString();
    const assist = (id, u) => JSON.stringify({
      type: 'assistant', timestamp: ts, sessionId: OFFLOAD_SID,
      message: { id, role: 'assistant', model: 'claude-sonnet', usage: {
        input_tokens: u.in, cache_creation_input_tokens: u.cc, cache_read_input_tokens: u.cr, output_tokens: u.out,
      } },
    });
    const mainFile = path.join(offloadProjects, `${OFFLOAD_SID}.jsonl`);
    put(mainFile, [assist('msg-dup-1', { in: 100, cc: 10, cr: 50, out: 20 }), assist('msg-dup-1', { in: 100, cc: 10, cr: 50, out: 20 })].join('\n') + '\n');
    const agentId = 'agent001';
    put(path.join(sessDir, `agent-${agentId}.jsonl`), assist('msg-sub-1', { in: 30, cc: 5, cr: 10, out: 15 }) + '\n');
    put(path.join(sessDir, `agent-${agentId}.meta.json`), JSON.stringify({ agentType: 'ech:ai-coder' }) + '\n');
    const runsPath = path.join(offloadData, 'runs.jsonl');
    const runRow = o => JSON.stringify({ ts, phase: 'code', ...o }) + '\n';
    put(runsPath, [
      runRow({ engine: 'cursor-agent', caller_session: OFFLOAD_SID, session_id: 'curs-sess', tokens_in: 200, tokens_out: 100, cache_read: 5, cost_usd: 0.01, task: 't1' }),
      runRow({ engine: 'codex', caller_session: OFFLOAD_SID, session_id: 'cod-sess', tokens_in: 50, tokens_out: 25, task: 't2' }),
      runRow({ engine: 'claude-code', caller_session: OFFLOAD_SID, session_id: 'cl-sess', tokens_in: 1000, tokens_out: 500, task: 't3' }),
      runRow({ engine: 'cursor-agent', caller_session: OFFLOAD_SID, session_id: 'sh-sess', tokens_in: 999, tokens_out: 999, task: 'job-shadow' }),
      runRow({ engine: 'cursor-agent', caller_session: null, session_id: 'orphan-engine-sess', tokens_in: 40, tokens_out: 10, task: 't4' }),
    ].join(''));
    const offloadEnv = {
      PATH: process.env.PATH || '/usr/bin:/bin',
      HOME: offloadHome,
      HARNESS_DATA_DIR: offloadData,
      CLAUDE_PROJECTS_DIR: path.join(offloadHome, '.claude', 'projects'),
      COMPOSER_LANE_LOG: runsPath,
      DELEGATION_CALLS_LEDGER: path.join(offloadData, 'missing-delegation-calls.jsonl'),
    };
    const OFFLOAD_CAVEAT_SNIPS = [
      'OFFLOAD SHARE, not a counterfactual saving',
      'not comparable across models',
      'unjoined',
    ];
    const jsonR = spawnSync(process.execPath, [OFFLOAD, '--json', '--days', '14'], { env: offloadEnv, encoding: 'utf8' });
    if (jsonR.status !== 0) throw new Error(`offload --json exit ${jsonR.status}: ${jsonR.stderr}`);
    const rep = JSON.parse(jsonR.stdout);
    const claudeFresh = 100 + 10 + 20 + 30 + 5 + 15;
    const offJoined = 200 + 100 + 50 + 25;
    const shareDeleg = offJoined / (claudeFresh + offJoined);
    const offAll = offJoined + 40 + 10;
    const shareAll = offAll / (claudeFresh + offAll);
    const offloadOk = jsonR.status === 0
      && rep.delegation_calls.found === false
      && rep.extras.claudeCode.runs === 1
      && rep.extras.shadow.runs === 1
      && rep.extras.unjoined.runs === 1
      && rep.headline.delegating.off_claude_fresh === offJoined
      && Math.abs(rep.headline.delegating.offload_share_fresh - shareDeleg) < 1e-9
      && rep.headline.all.off_claude_fresh === offAll
      && Math.abs(rep.headline.all.offload_share_fresh - shareAll) < 1e-9
      && rep.caveats.length === 4
      && rep.delegation_bash.found === false
      && rep.joins.exact.runs === 2
      && rep.joins.inferred.runs === 0
      && rep.joins.unjoined.runs === 1
      && rep.scan.rowsDropped >= 1;
    results.push(`${offloadOk ? 'PASS' : 'FAIL'} po-offload-fixture — --json totals, dedupe, claude-code/shadow/unjoined excluded from delegating share`);
    if (!offloadOk) exit = 1;
    const textR = spawnSync(process.execPath, [OFFLOAD, '--days', '14'], { env: offloadEnv, encoding: 'utf8' });
    const caveatsOk = textR.status === 0 && OFFLOAD_CAVEAT_SNIPS.every(c => textR.stdout.includes(c))
      && textR.stdout.includes('Joins marked inferred come from timestamps');
    results.push(`${caveatsOk ? 'PASS' : 'FAIL'} po-offload-text — text report prints the four caveat lines`);
    if (!caveatsOk) exit = 1;
    const hookMissingOk = textR.stdout.includes('delegation-bash.jsonl: not found');
    results.push(`${hookMissingOk ? 'PASS' : 'FAIL'} po-offload-hook-missing — missing delegation-bash ledger reported, no crash`);
    if (!hookMissingOk) exit = 1;

    const INFER_SID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const inferRoot = path.join(TMP, 'offload-infer');
    const inferHome = path.join(inferRoot, 'home');
    const inferData = path.join(inferRoot, 'data');
    const inferProj = path.join(inferHome, '.claude', 'projects', '-infer');
    mkdirSync(inferProj, { recursive: true });
    const inferTs = '2026-11-20T12:00:30.000Z';
    const wallMs = 25_000;
    const startMs = Date.parse(inferTs) - wallMs;
    const hookNear = new Date(startMs + 5e3).toISOString().replace('.000Z', '+00:00');
    const hookFarProj = new Date(startMs + 40e3).toISOString().replace('.000Z', '+00:00');
    const inferAssist = JSON.stringify({
      type: 'assistant', timestamp: inferTs, sessionId: INFER_SID,
      message: { id: 'infer-main', role: 'assistant', model: 'claude-sonnet', usage: {
        input_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 10,
      } },
    });
    put(path.join(inferProj, `${INFER_SID}.jsonl`), inferAssist + '\n');
    const inferRuns = path.join(inferData, 'runs.jsonl');
    put(inferRuns, JSON.stringify({
      ts: inferTs, phase: 'code', engine: 'cursor-agent', caller_session: null,
      session_id: 'cursor-only-sess', workspace: '/tmp/x/proj', wall_ms: wallMs,
      tokens_in: 80, tokens_out: 20, task: 'infer-task',
    }) + '\n');
    const inferHook = path.join(inferData, 'delegation-bash.jsonl');
    put(inferHook, [
      JSON.stringify({ ts: hookNear, session_id: 'wrong-session-11111111-2222-3333-4444-555555555555', cwd: '/tmp/x/other', family: 'composer', script: 'composer-run.mjs', flags: '' }),
      JSON.stringify({ ts: hookFarProj, session_id: INFER_SID, cwd: '/srv/u/proj', family: 'composer', script: 'composer-run.mjs', flags: '' }),
    ].join('\n') + '\n');
    const inferEnv = {
      PATH: offloadEnv.PATH,
      HOME: inferHome,
      HARNESS_DATA_DIR: inferData,
      CLAUDE_PROJECTS_DIR: inferProj,
      COMPOSER_LANE_LOG: inferRuns,
      DELEGATION_CALLS_LEDGER: path.join(inferData, 'no-delegation-calls.jsonl'),
    };
    const inferR = spawnSync(process.execPath, [OFFLOAD, '--json', '--days', '3650'], { env: inferEnv, encoding: 'utf8' });
    if (inferR.status !== 0) throw new Error(`offload infer exit ${inferR.status}: ${inferR.stderr}`);
    const inferRep = JSON.parse(inferR.stdout);
    const inferB = inferRep.tableB.find(r => r.session === INFER_SID);
    const inferOk = inferRep.delegation_bash.found === true
      && inferRep.joins.exact.runs === 0
      && inferRep.joins.inferred.runs === 1
      && inferRep.joins.inferred.in === 80
      && inferRep.joins.unjoined.runs === 0
      && inferB && inferB.offClaude.in === 80 && inferB.offClaude.out === 20;
    results.push(`${inferOk ? 'PASS' : 'FAIL'} po-offload-inferred — hook ledger basename match joins run to Claude session`);
    if (!inferOk) exit = 1;

    const TRAP_SID = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';
    const trapRoot = path.join(TMP, 'offload-trap');
    const trapHome = path.join(trapRoot, 'home');
    const trapData = path.join(trapRoot, 'data');
    const trapProj = path.join(trapHome, '.claude', 'projects', '-trap');
    mkdirSync(trapProj, { recursive: true });
    put(path.join(trapProj, `${TRAP_SID}.jsonl`), JSON.stringify({
      type: 'assistant', timestamp: inferTs, sessionId: TRAP_SID,
      message: { id: 'trap-1', role: 'assistant', model: 'claude-sonnet', usage: {
        input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1,
      } },
    }) + '\n');
    const trapRuns = path.join(trapData, 'runs.jsonl');
    put(trapRuns, JSON.stringify({
      ts: inferTs, phase: 'code', engine: 'cursor-agent', caller_session: null,
      session_id: TRAP_SID, tokens_in: 99, tokens_out: 1, task: 'trap',
    }) + '\n');
    const trapEnv = { ...inferEnv, HOME: trapHome, HARNESS_DATA_DIR: trapData, CLAUDE_PROJECTS_DIR: trapProj, COMPOSER_LANE_LOG: trapRuns, DELEGATION_BASH_LEDGER: path.join(trapData, 'empty-bash.jsonl') };
    put(path.join(trapData, 'empty-bash.jsonl'), '');
    const trapR = spawnSync(process.execPath, [OFFLOAD, '--json', '--days', '3650'], { env: trapEnv, encoding: 'utf8' });
    const trapRep = JSON.parse(trapR.stdout);
    const trapOk = trapR.status === 0
      && trapRep.joins.unjoined.runs === 1
      && trapRep.joins.inferred.runs === 0
      && !trapRep.tableB.some(r => r.session === TRAP_SID);
    results.push(`${trapOk ? 'PASS' : 'FAIL'} po-offload-no-session-id-join — runs.jsonl session_id is never a join key`);
    if (!trapOk) exit = 1;

    const capRoot = path.join(TMP, 'offload-cap');
    const capHome = path.join(capRoot, 'home');
    const capData = path.join(capRoot, 'data');
    const capProj = path.join(capHome, '.claude', 'projects', '-cap');
    mkdirSync(capProj, { recursive: true });
    const capSids = [];
    let expectedClaudeFresh = 0;
    for (let i = 0; i < 16; i++) {
      const sid = `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`;
      capSids.push(sid);
      const fresh = (i + 1) * 10;
      expectedClaudeFresh += fresh;
      put(path.join(capProj, `${sid}.jsonl`), JSON.stringify({
        type: 'assistant', timestamp: inferTs, sessionId: sid,
        message: { id: `cap-${i}`, role: 'assistant', model: 'claude-sonnet', usage: {
          input_tokens: fresh, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0,
        } },
      }) + '\n');
    }
    const capEnv = { ...inferEnv, HOME: capHome, HARNESS_DATA_DIR: capData, CLAUDE_PROJECTS_DIR: capProj,
      COMPOSER_LANE_LOG: path.join(capData, 'no-runs.jsonl'), DELEGATION_BASH_LEDGER: path.join(capData, 'no-bash.jsonl') };
    const capR = spawnSync(process.execPath, [OFFLOAD, '--json', '--days', '3650'], { env: capEnv, encoding: 'utf8' });
    const capRep = JSON.parse(capR.stdout);
    const claudeFreshTok = t => (t.in || 0) + (t.cache_creation || 0) + (t.out || 0);
    const capShownFresh = (capRep.tableA_shown || []).reduce((n, r) => n + (r.claudeFresh ?? 0), 0);
    const capTotalFresh = claudeFreshTok(capRep.tableA_totals.main) + claudeFreshTok(capRep.tableA_totals.subagent);
    const capOk = capR.status === 0
      && capRep.tableA.length === 16
      && (capRep.tableA_shown || []).length === 15
      && capRep.tableA_omitted === 1
      && capTotalFresh === expectedClaudeFresh
      && capShownFresh < expectedClaudeFresh;
    results.push(`${capOk ? 'PASS' : 'FAIL'} po-offload-table-a-cap — Table A shows 15 sessions, totals over all`);
    if (!capOk) exit = 1;
    const emptyHome = path.join(offloadRoot, 'empty-home');
    mkdirSync(emptyHome, { recursive: true });
    const emptyEnv = { PATH: offloadEnv.PATH, HOME: emptyHome, HARNESS_DATA_DIR: path.join(offloadRoot, 'empty-data') };
    const emptyR = spawnSync(process.execPath, [OFFLOAD, '--days', '14'], { env: emptyEnv, encoding: 'utf8' });
    const emptyOk = emptyR.status === 0 && emptyR.stdout.toLowerCase().includes('no data');
    results.push(`${emptyOk ? 'PASS' : 'FAIL'} po-offload-empty — empty HOME exits 0 with a no-data report`);
    if (!emptyOk) exit = 1;
  } catch (e) {
    results.push(`FAIL po-offload-fixture — ${e && e.message || e}`);
    results.push('FAIL po-offload-text — skipped after offload fixture error');
    results.push('FAIL po-offload-empty — skipped after offload fixture error');
    results.push('FAIL po-offload-hook-missing — skipped after offload fixture error');
    results.push('FAIL po-offload-inferred — skipped after offload fixture error');
    results.push('FAIL po-offload-no-session-id-join — skipped after offload fixture error');
    results.push('FAIL po-offload-table-a-cap — skipped after offload fixture error');
    exit = 1;
  }

  // The ledger-guard unit checks live next to the parity tool, which uses the same module.
  const g = spawnSync(process.execPath, [path.join(HERE, 'ledger-guard.test.mjs')], { encoding: 'utf8' });
  results.push(`${g.status === 0 ? 'PASS' : 'FAIL'} ledger-guard — unit checks for the parity ledger split (tests/plugin/ledger-guard.test.mjs)`);
  // harness-config decides which engine a lane runs, and an agent and a runner must never disagree about
  // it. Its checks used to sit in a file no runner called, so they could rot unnoticed.
  const hc = spawnSync(process.execPath, ['--test', path.join(HERE, '..', 'harness-config.test.mjs')], { encoding: 'utf8' });
  results.push(`${hc.status === 0 ? 'PASS' : 'FAIL'} harness-config — engine and lane selection (tests/harness-config.test.mjs)`);
} catch (e) {
  process.stderr.write(`harness error: ${e && e.stack || e}\n`);
  exit = 1;
}

const failed = results.filter(r => !r.startsWith('PASS')).length;
const out = ['PLUGIN-ONLY checks (NEW hooks alone, no originals, no owner config)', ...results,
  `PASS ${results.length - failed} · FAIL ${failed}`];
if (failed || results.length < CHECKS.length + 13) exit = 1;
try { server.closeAllConnections?.(); server.close(); } catch {}
if (!KEEP) { try { rmSync(TMP, { recursive: true, force: true }); } catch {} }
// A pipe is asynchronous on macOS: exit only once the table is flushed.
process.stdout.write(out.join('\n') + '\n', () => process.exit(exit));
