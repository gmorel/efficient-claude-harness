// Structure checks for ech-board: manifest, agents, rules, and no owner paths.
// Run: node --test plugins/ech-board/tests/*.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => readFileSync(path.join(ROOT, f), 'utf8');

function front(file) {
  const t = read(file);
  const m = t.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(m, `${file}: missing frontmatter`);
  const out = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i === -1) continue;
    const key = line.slice(0, i).trim();
    const val = line.slice(i + 1).trim();
    out[key] = val;
  }
  return out;
}

function walkFiles(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walkFiles(p, acc);
    else acc.push(p);
  }
  return acc;
}

const PLANNER_TOOLS = 'Read, Write, Grep, Glob, ToolSearch, Artifact, ArtifactData, ArtifactComments';
const WRITER_TOOLS = 'Read, ToolSearch, ArtifactData';

test('the manifest is named ech-board and starts at 0.1.0', () => {
  const m = JSON.parse(read('.claude-plugin/plugin.json'));
  assert.equal(m.name, 'ech-board');
  assert.equal(m.version, '0.1.0');
});

test('board-planner frontmatter and tools', () => {
  const fm = front('agents/board-planner.md');
  assert.equal(fm.name, 'board-planner');
  assert.equal(fm.model, 'opus');
  assert.equal(fm.effort, 'medium');
  assert.equal(fm.tools, PLANNER_TOOLS);
  assert.doesNotMatch(fm.tools, /\bBash\b/);
});

test('board-writer frontmatter and tools', () => {
  const fm = front('agents/board-writer.md');
  assert.equal(fm.name, 'board-writer');
  assert.equal(fm.model, 'sonnet');
  assert.equal(fm.effort, 'low');
  assert.equal(fm.tools, WRITER_TOOLS);
  for (const bad of ['Write', 'Edit', 'Bash']) {
    assert.doesNotMatch(fm.tools, new RegExp(`\\b${bad}\\b`));
  }
});

test('both agent files parse: frontmatter has name and description', () => {
  for (const f of ['agents/board-planner.md', 'agents/board-writer.md']) {
    const fm = front(f);
    assert.ok(fm.name);
    assert.ok(fm.description);
  }
});

test('rules/board-style.md exists and is non-empty', () => {
  const t = read('rules/board-style.md');
  assert.ok(t.trim().length > 0);
});

test('board-planner body references plugin board-style rules', () => {
  const t = read('agents/board-planner.md');
  assert.match(t, /\$\{CLAUDE_PLUGIN_ROOT\}\/rules\/board-style\.md/);
});

test('no file under plugins/ech-board mentions owner paths', () => {
  const bad = /\/Users\/|~\/\.claude/;
  for (const p of walkFiles(ROOT)) {
    const rel = path.relative(ROOT, p);
    assert.doesNotMatch(read(rel), bad, rel);
  }
});