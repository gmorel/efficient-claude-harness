#!/usr/bin/env node
// PreToolUse hook (Bash): double-check git commit, merge, push and gh pr merge before they run.
//
// Parses chained shell commands, runs local git inspections (secrets, private paths, transcript scope,
// unsafe branch moves, large or generated blobs), then asks by default, warns, or denies.
// Subagents are checked too (unlike errand-router).
//
// Switches: COMMIT_GUARD=ask (default) | warn | block | off, or create <data>/commit-guard.off.
// COMMIT_GUARD_CONFIG=<absolute path to JSON> else ~/.config/harness/commit-guard.json.
// Ledger: <data>/commit-guard.jsonl, one line per trigger. Hits and counts only — never paths, commands or secrets.
// <data> is HARNESS_DATA_DIR, else CLAUDE_PLUGIN_DATA, else ~/.claude/harness-data.
// Fails open: any crash exits 0, prints nothing, appends one ledger line with decision error.

import { appendFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTriggers } from './lib/parse-command.mjs';
import { runChecks } from './lib/checks.mjs';
import { repoRoot } from './lib/git-run.mjs';

const DATA_DIR = process.env.HARNESS_DATA_DIR || process.env.CLAUDE_PLUGIN_DATA
  || path.join(homedir(), '.claude', 'harness-data');
const LEDGER = path.join(DATA_DIR, 'commit-guard.jsonl');
const OFF_FILE = path.join(DATA_DIR, 'commit-guard.off');
const DEFAULT_CONFIG = path.join(homedir(), '.config', 'harness', 'commit-guard.json');

const sha = s => createHash('sha256').update(String(s ?? '')).digest('hex').slice(0, 12);

function mode() {
  if (existsSync(OFF_FILE)) return 'off';
  const m = process.env.COMMIT_GUARD;
  if (!m) return 'ask';
  if (['ask', 'warn', 'block', 'off'].includes(m)) return m;
  return 'ask';
}

export function loadConfig(file = process.env.COMMIT_GUARD_CONFIG || DEFAULT_CONFIG) {
  if (!existsSync(file)) {
    return { private_strings: [], max_kb: 1024, outside_task: true };
  }
  const o = JSON.parse(readFileSync(file, 'utf8'));
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new TypeError('bad config');
  return {
    private_strings: Array.isArray(o.private_strings) ? o.private_strings.filter(s => typeof s === 'string') : [],
    max_kb: typeof o.max_kb === 'number' ? o.max_kb : 1024,
    outside_task: o.outside_task !== false,
  };
}

function logLine(rec) {
  try {
    mkdirSync(path.dirname(LEDGER), { recursive: true });
    appendFileSync(LEDGER, JSON.stringify({ ts: new Date().toISOString(), ...rec }) + '\n', 'utf8');
  } catch {}
}

function offHint(dataDir) {
  return ` Turn off: COMMIT_GUARD=warn or off, or create ${dataDir}/commit-guard.off.`;
}

function formatReasons(reasons, dataDir) {
  const tail = offHint(dataDir);
  if (reasons.length <= 8) return reasons.join('\n') + tail;
  const head = reasons.slice(0, 8).join('\n');
  const more = reasons.length - 8;
  return `${head}\n+${more} more${tail}`;
}

function emit(decision, text) {
  if (decision === 'ask') {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: text,
      },
    }));
  } else if (decision === 'warn') {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        additionalContext: text,
      },
    }));
  } else if (decision === 'deny') {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: text,
      },
    }));
  }
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function cheapGitGh(cmd) {
  return /\bgit\b/.test(cmd) || /\bgh\b/.test(cmd);
}

function repoId(dir) {
  const root = repoRoot(dir);
  if (!root) return 'unknown';
  return sha(path.basename(root));
}

async function main() {
  const m = mode();
  if (m === 'off') return;

  const inp = await readStdin();
  if (!inp || inp.tool_name !== 'Bash') return;
  const command = String(inp.tool_input?.command || '');
  if (!cheapGitGh(command)) return;

  const cfg = loadConfig();
  const triggers = parseTriggers(command, inp.cwd || process.cwd());
  if (!triggers.length) return;

  const allReasons = [];
  let anyHit = false;

  for (const trigger of triggers) {
    const { reasons, counts, hits } = await runChecks(trigger, inp, cfg);
    const decision = hits.length
      ? (m === 'block' ? 'deny' : m === 'warn' ? 'warn' : 'ask')
      : 'pass';
    logLine({
      mode: m,
      decision,
      trigger: trigger.kind,
      repo: repoId(trigger.dir),
      hits,
      counts,
    });
    if (hits.length) {
      anyHit = true;
      allReasons.push(...reasons);
    }
  }

  if (!anyHit) return;
  const text = formatReasons(allReasons, DATA_DIR);
  if (m === 'block') emit('deny', text);
  else if (m === 'warn') emit('warn', text);
  else emit('ask', text);
}

let isMain = false;
try { isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] || ''); } catch {}

if (isMain) {
  main().catch(e => {
    try {
      logLine({ mode: mode(), decision: 'error', trigger: '-', repo: '-', hits: [], counts: {}, error: e?.constructor?.name || 'Error' });
    } catch {}
  }).finally(() => process.exit(0));
}