// Split a shell command into segments and detect git/gh commit-guard triggers.
// Respects single and double quotes; tracks cd across segments and git -C.

import path from 'node:path';
import { homedir } from 'node:os';

const SEG_SPLIT = /&&|\|\||[;|\n]/;

export function splitSegments(command) {
  const out = [];
  let buf = '';
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      buf += c;
      if (c === quote && command[i - 1] !== '\\') quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      buf += c;
      continue;
    }
    if (c === '&' && command[i + 1] === '&') {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
      i++;
      continue;
    }
    if (c === '|' && command[i + 1] === '|') {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
      i++;
      continue;
    }
    if (c === ';' || c === '|' || c === '\n') {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
      continue;
    }
    buf += c;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function shellWords(s) {
  const w = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote && s[i - 1] !== '\\') quote = null;
      else cur += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (/\s/.test(c)) {
      if (cur) {
        w.push(cur);
        cur = '';
      }
      continue;
    }
    cur += c;
  }
  if (cur) w.push(cur);
  return w;
}

function expandHome(p) {
  if (typeof p !== 'string') return p;
  return p.startsWith('~/') ? path.join(homedir(), p.slice(2))
    : p === '~' ? homedir() : p;
}

function stripLeading(segment) {
  let rest = segment.trim();
  for (;;) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=([^\s]+)\s+/.exec(rest);
    if (!m) break;
    rest = rest.slice(m[0].length);
  }
  if (rest === 'rtk' || rest.startsWith('rtk ')) {
    rest = rest === 'rtk' ? '' : rest.slice(4);
  }
  return rest.trim();
}

function commitIsAll(args) {
  for (const a of args) {
    if (a === '-a' || a === '--all') return true;
    if (a.startsWith('-') && !a.startsWith('--') && a.includes('a')) return true;
  }
  return false;
}

function parseGitPushUnsafe(args) {
  let force = false;
  const refspecs = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--force' || a === '-f') force = true;
  else if (a.startsWith('--force-with-lease')) force = true;
    else if (a.startsWith('-') && a.length > 1 && !a.startsWith('--')) {
      for (const ch of a.slice(1)) if (ch === 'f') force = true;
    } else if (!a.startsWith('-')) refspecs.push(a);
  }
  return { force, refspecs };
}

function pushDest(refspec, branch) {
  if (!refspec) return branch;
  const colon = refspec.indexOf(':');
  const tail = colon >= 0 ? refspec.slice(colon + 1) : refspec;
  const dest = tail.replace(/^\+/, '');
  const base = dest.split('/').pop() || dest;
  return base;
}

function parseSegment(segment, cwd) {
  const triggers = [];
  let dir = cwd;
  let rest = stripLeading(segment);
  const cdMatch = /^cd\s+(\S+)(?:\s+(.*))?$/.exec(rest);
  if (cdMatch) {
    const target = expandHome(cdMatch[1]);
    dir = path.isAbsolute(target) ? target : path.resolve(dir, target);
    rest = (cdMatch[2] || '').trim();
    if (!rest) return { dir, triggers };
  }

  const words = shellWords(rest);
  if (!words.length) return { dir, triggers };

  if (words[0] === 'gh' && words[1] === 'pr' && words[2] === 'merge') {
    triggers.push({ kind: 'pr-merge', dir });
    return { dir, triggers };
  }

  if (words[0] !== 'git') return { dir, triggers };

  let i = 1;
  let gitDir = dir;
  if (words[i] === '-C' && words[i + 1]) {
    const t = expandHome(words[i + 1]);
    gitDir = path.isAbsolute(t) ? t : path.resolve(dir, t);
    i += 2;
  }
  while (i < words.length) {
    const a = words[i];
    if (a === '-c' && words[i + 1]) {
      i += 2;
      continue;
    }
    if (a === '--no-pager') {
      i++;
      continue;
    }
    break;
  }
  const sub = words[i];
  if (!sub) return { dir, triggers };
  const args = words.slice(i + 1);

  if (sub === 'commit') {
    const kind = commitIsAll(args) ? 'commit-all' : 'commit';
    triggers.push({ kind, dir: gitDir, args });
  } else if (sub === 'merge') {
    triggers.push({ kind: 'merge', dir: gitDir });
  } else if (sub === 'push') {
    const { force, refspecs } = parseGitPushUnsafe(args);
    triggers.push({ kind: 'push', dir: gitDir, force, refspecs });
  }
  return { dir: gitDir, triggers };
}

/** @returns {{ kind: string, dir: string, force?: boolean, refspecs?: string[] }[]} */
export function parseTriggers(command, initialCwd) {
  const segments = splitSegments(String(command || ''));
  let cwd = initialCwd || process.cwd();
  const all = [];
  for (const seg of segments) {
    const { dir, triggers } = parseSegment(seg, cwd);
    cwd = dir;
    for (const t of triggers) all.push(t);
  }
  return all;
}