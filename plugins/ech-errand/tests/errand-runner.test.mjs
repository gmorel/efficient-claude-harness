// Structure checks for the errand-runner agent: frontmatter, read-only body, Write limited to /tmp.
// Run: node --test plugins/ech-errand/tests/*.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = 'agents/errand-runner.md';
const read = f => readFileSync(path.join(ROOT, f), 'utf8');

function front(file) {
  const t = read(file);
  const m = t.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(m, `${file}: missing frontmatter`);
  const out = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i === -1) continue;
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

const TOOLS = 'Bash, Read, Grep, Glob, Write';

test('errand-runner frontmatter', () => {
  const fm = front(AGENT);
  assert.equal(fm.name, 'errand-runner');
  assert.equal(fm.model, 'sonnet');
  assert.equal(fm.effort, 'low');
  assert.equal(fm.tools, TOOLS);
  assert.doesNotMatch(fm.tools, /\bEdit\b/);
});

test('body forbids destructive and network actions', () => {
  const body = read(AGENT).replace(/^---[\s\S]*?---\n/, '');
  for (const word of ['commit', 'push', 'reset', 'checkout', 'delete', 'install', 'network']) {
    assert.match(body, new RegExp(word, 'i'), `expected mention of forbidden: ${word}`);
  }
});

test('body limits Write to /tmp', () => {
  const body = read(AGENT);
  assert.match(body, /\/tmp/);
  assert.match(body, /Write is allowed only.*\/tmp/i);
});

test('the agent has no Edit tool', () => {
  const fm = front(AGENT);
  assert.doesNotMatch(fm.tools, /\bEdit\b/);
});