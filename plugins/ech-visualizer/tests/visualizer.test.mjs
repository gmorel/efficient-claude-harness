// Structure, hygiene and behaviour checks for ech-visualizer.
//
// Walks every file under the plugin, refuses owner-specific strings, checks asset syntax,
// exercises the Python helpers in an isolated temp tree, and confirms the gate fails closed
// when playwright-core is not loadable.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = path.join(ROOT, 'skills', 'visualizer');
const ASSETS = path.join(SKILL, 'assets');

function* walkFiles(dir) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) yield* walkFiles(full);
    else yield full;
  }
}

function rel(p) {
  return path.relative(ROOT, p);
}

function sortedPluginPaths() {
  return [...walkFiles(ROOT)].map(rel).sort();
}

function ban(parts, flags = '') {
  return new RegExp(parts.join(''), flags);
}

const OWNER_RULES = [
  ban(['/', 'Vol', 'umes', '/']),
  ban(['/', 'ho', 'me', '/'], 'i'),
  ban(['/', 'Use', 'rs', '/'], 'i'),
  ban(['g', 'm', 'o', 'r', 'e', 'l'], 'i'),
  ban(['g', 'u', 'i', 'l', 'l', 'a', 'u', 'm', 'e', 'm', 'o', 'r', 'e', 'l'], 'i'),
  ban(['c', 'm', 'u', 'x'], 'i'),
  ban(['r', 'e', 't', 'i', 'r', 'e', 'd'], 'i'),
  ban(['all', ' ?manager|', 'all', 'manager|', 'all', 'pricer|', 'pre', 'fill'], 'i'),
  ban(['J', 'e', 'v']),
  ban(['~', '/', '.', 'c', 'l', 'a', 'u', 'd', 'e', '/', 's', 'k', 'i', 'l', 'l', 's', '/'], 'i'),
  ban(['\\b', 'm', 'e', '@']),
  ban(['t', 'l', 'd', 'r', '\\.', 'p', 'n', 'g'], 'i'),
  ban(['20[2-9]\\d-[01]\\d-[0-3]\\d']),
];

test('manifest and SKILL frontmatter', () => {
  const m = JSON.parse(readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(m.name, 'ech-visualizer');
  assert.equal(m.version, '0.1.0');

  const skill = readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.match(skill, /^---\n/);
  assert.match(skill, /^name: visualizer$/m);
  assert.match(skill, /^description: /m);
});

test('owner scan: no banned strings in any plugin file', () => {
  const hits = [];
  for (const file of walkFiles(ROOT)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const re of OWNER_RULES) {
        if (re.test(line)) hits.push(`${rel(file)}:${i + 1}: ${line.trim()}`);
      }
    }
  }
  assert.equal(hits.length, 0, hits.join('\n'));
});

test('syntax: node --check on JS assets', () => {
  for (const name of ['viz-check.mjs', 'sentence-divs.js']) {
    const file = path.join(ASSETS, name);
    const r = spawnSync(process.execPath, ['--check', file]);
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
  }
});

test('syntax: py_compile on Python assets (outside the repo)', () => {
  for (const name of ['viz-index.py', 'viz-artifact-copy.py']) {
    const src = path.join(ASSETS, name);
    const dir = mkdtempSync(path.join(tmpdir(), 'viz-py-'));
    const copy = path.join(dir, name);
    cpSync(src, copy);
    const r = spawnSync('python3', ['-I', '-m', 'py_compile', copy], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
  }
});

test('Python helpers and artifact stamp in an isolated tree', () => {
  const before = sortedPluginPaths();

  const base = mkdtempSync(path.join(tmpdir(), 'viz-test-'));
  mkdirSync(path.join(base, 'home'), { recursive: true });
  mkdirSync(path.join(base, 'tmp'), { recursive: true });
  const docroot = path.join(base, 'docroot');
  mkdirSync(docroot, { recursive: true });
  cpSync(ASSETS, path.join(base, 'assets'), { recursive: true });

  const sample = path.join(docroot, 'sample.html');
  const sampleHtml = `<!doctype html>
<html><head><title>Sample page</title>
<meta name="viz-kind" content="test"><meta name="viz-subject" content="fixture"></head>
<body><p>First sentence here. Second sentence there.</p></body></html>`;
  writeFileSync(sample, sampleHtml);
  const sampleBytes = readFileSync(sample);

  const env = {
    ...process.env,
    HOME: path.join(base, 'home'),
    TMPDIR: path.join(base, 'tmp'),
    VIZ_DOCROOT: docroot,
  };

  const runPy = (args) => spawnSync('python3', ['-I', ...args], {
    cwd: base, env, encoding: 'utf8',
  });

  const idx = runPy(['assets/viz-index.py']);
  assert.equal(idx.status, 0, idx.stderr);
  const indexPath = path.join(docroot, 'index.html');
  assert.ok(existsSync(indexPath));
  assert.match(readFileSync(indexPath, 'utf8'), /Sample page/);

  const copy = runPy(['assets/viz-artifact-copy.py', 'docroot/sample.html']);
  assert.equal(copy.status, 0, copy.stderr);
  const outPath = copy.stdout.trim().split('\n').pop();
  assert.ok(outPath.startsWith(path.join(base, 'tmp')));
  assert.ok(existsSync(outPath));
  const outText = readFileSync(outPath, 'utf8');
  assert.doesNotMatch(outText, /^<\s*!doctype/i);
  assert.match(outText, /data-sentence-divs/);
  assert.deepEqual(readFileSync(sample), sampleBytes);

  const stamp = runPy([
    'assets/viz-artifact-copy.py', 'docroot/sample.html',
    '--stamp', 'https://example.com/artifact/fixture',
  ]);
  assert.equal(stamp.status, 0, stamp.stderr);
  const stamped = readFileSync(sample, 'utf8');
  assert.match(stamped, /name="viz-artifact"\s+content="https:\/\/example\.com\/artifact\/fixture"/);

  assert.deepEqual(sortedPluginPaths(), before);
});

test('shebang files are executable (at least three)', () => {
  let shebangs = 0;
  for (const file of walkFiles(ROOT)) {
    const head = readFileSync(file).subarray(0, 2).toString();
    if (head !== '#!') continue;
    shebangs++;
    const mode = statSync(file).mode;
    assert.ok(mode & 0o111, `${rel(file)} is not executable`);
  }
  assert.ok(shebangs >= 3, `expected >= 3 shebang files, got ${shebangs}`);
});

test('viz-check gate fails closed without playwright', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'viz-gate-'));
  mkdirSync(path.join(base, 'home'), { recursive: true });
  mkdirSync(path.join(base, 'none'), { recursive: true });
  writeFileSync(path.join(base, 'none', 'index.mjs'), 'export const chromium = null;\n');
  const docroot = path.join(base, 'docroot');
  mkdirSync(docroot, { recursive: true });
  const page = path.join(docroot, 'sample.html');
  writeFileSync(page, '<!doctype html><title>x</title><body></body>');

  const r = spawnSync(process.execPath, [
    path.join(ASSETS, 'viz-check.mjs'), page,
  ], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: path.join(base, 'home'),
      VIZ_PLAYWRIGHT: path.join(base, 'none', 'index.mjs'),
    },
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /THE GATE DID NOT RUN/);
  assert.doesNotMatch(r.stderr, /^    at /m);
});