// All commit-guard checks for one trigger. Returns short reason strings and hit buckets.

import path from 'node:path';
import { existsSync } from 'node:fs';
import { git, repoRoot, currentBranch, upstreamRange } from './git-run.mjs';
import { secretHit } from './patterns.mjs';
import { isPrivatePath, isGeneratedPath } from './private-paths.mjs';
import { collectTouched } from './outside-task.mjs';

function parseDiffFiles(diffText) {
  const chunks = [];
  let file = null;
  let lines = [];
  for (const line of diffText.split('\n')) {
    const m = /^\+{3} b\/(.+)$/.exec(line);
    if (m) {
      if (file && lines.length) chunks.push({ file, lines });
      file = m[1];
      lines = [];
      continue;
    }
    if (line.startsWith('+') && !line.startsWith('+++') && file) {
      lines.push(line.slice(1));
    }
  }
  if (file && lines.length) chunks.push({ file, lines });
  return chunks;
}

function scanSecretsInDiff(diffText, reasons, counts) {
  for (const { file, lines } of parseDiffFiles(diffText)) {
    for (const line of lines) {
      const kind = secretHit(line);
      if (kind) {
        reasons.push(`secrets: ${file} (${kind})`);
        counts.secrets = (counts.secrets || 0) + 1;
        break;
      }
    }
  }
}

function scanPrivateStrings(text, file, privateStrings, reasons, counts) {
  for (const s of privateStrings) {
    if (!s) continue;
    if (text.includes(s)) {
      reasons.push(`private string: ${file}`);
      counts['private-strings'] = (counts['private-strings'] || 0) + 1;
      return;
    }
  }
}

function scanPathsPrivate(files, privateStrings, reasons, counts) {
  for (const f of files) {
    if (isPrivatePath(f)) {
      reasons.push(`private-files: ${f}`);
      counts['private-files'] = (counts['private-files'] || 0) + 1;
    }
    scanPrivateStrings(f, f, privateStrings, reasons, counts);
  }
}

function stagedFileList(dir) {
  return git(dir, ['diff', '--cached', '--name-only']).trim().split('\n').filter(Boolean);
}

function commitDiff(dir, kind) {
  if (kind === 'commit-all') {
    const t = git(dir, ['diff', 'HEAD']).trim();
    if (t) return t;
  }
  return git(dir, ['diff', '--cached']);
}

async function checkSecretsAndPrivate(trigger, root, cfg, reasons, counts) {
  const files = stagedFileList(trigger.dir);
  scanPathsPrivate(files, cfg.private_strings || [], reasons, counts);
  const diff = commitDiff(trigger.dir, trigger.kind);
  scanSecretsInDiff(diff, reasons, counts);
  for (const { file, lines } of parseDiffFiles(diff)) {
    const blob = lines.join('\n');
    scanPrivateStrings(blob, file, cfg.private_strings || [], reasons, counts);
  }
}

async function checkOutsideTask(trigger, ctx, root, cfg, reasons, counts) {
  if (!cfg.outside_task) return;
  if (trigger.kind !== 'commit' && trigger.kind !== 'commit-all') return;
  if (!ctx.transcript_path || !existsSync(ctx.transcript_path)) return;
  const staged = stagedFileList(trigger.dir);
  const { touched, skipped } = await collectTouched({
    transcriptPath: ctx.transcript_path,
    sessionId: ctx.session_id,
    repoRoot: root,
    stagedFiles: staged,
  });
  if (skipped) {
    reasons.push('outside-task check skipped');
    counts['outside-task'] = (counts['outside-task'] || 0) + 1;
    return;
  }
  for (const f of staged) {
    const rel = f.replace(/\\/g, '/');
    if (!touched.has(rel)) {
      reasons.push(`outside task: ${rel}`);
      counts['outside-task'] = (counts['outside-task'] || 0) + 1;
    }
  }
}

function checkUnsafeGit(trigger, reasons, counts) {
  const br = currentBranch(trigger.dir);
  const mainish = br === 'main' || br === 'master';

  if ((trigger.kind === 'commit' || trigger.kind === 'commit-all') && mainish) {
    reasons.push(`unsafe-git: commit on ${br}`);
    counts['unsafe-git'] = (counts['unsafe-git'] || 0) + 1;
  }
  if (trigger.kind === 'merge' && mainish) {
    reasons.push(`unsafe-git: merge on ${br}`);
    counts['unsafe-git'] = (counts['unsafe-git'] || 0) + 1;
  }
  if (trigger.kind === 'pr-merge') {
    reasons.push('unsafe-git: gh pr merge needs a second look');
    counts['unsafe-git'] = (counts['unsafe-git'] || 0) + 1;
  }
  if (trigger.kind === 'push') {
    if (trigger.force) {
      reasons.push('unsafe-git: force push');
      counts['unsafe-git'] = (counts['unsafe-git'] || 0) + 1;
    }
    const destBranch = pushDestination(trigger, br);
    if (destBranch === 'main' || destBranch === 'master') {
      reasons.push(`unsafe-git: push to ${destBranch}`);
      counts['unsafe-git'] = (counts['unsafe-git'] || 0) + 1;
    }
    for (const ref of trigger.refspecs || []) {
      if (ref.startsWith('+')) {
        reasons.push('unsafe-git: force refspec');
        counts['unsafe-git'] = (counts['unsafe-git'] || 0) + 1;
        break;
      }
    }
  }
}

function pushDestination(trigger, branch) {
  const specs = trigger.refspecs || [];
  if (!specs.length) return branch;
  const last = specs[specs.length - 1];
  const colon = last.indexOf(':');
  const tail = colon >= 0 ? last.slice(colon + 1) : last;
  return (tail.replace(/^\+/, '').split('/').pop()) || tail;
}

function stagedBlobSize(dir, file) {
  try {
    const hash = git(dir, ['rev-parse', ':0:' + file]).trim();
    return Number(git(dir, ['cat-file', '-s', hash]).trim()) || 0;
  } catch {
    return 0;
  }
}

function checkBigGenerated(trigger, files, dir, maxKb, reasons, counts) {
  const limit = (maxKb || 1024) * 1024;
  for (const f of files) {
    const gen = isGeneratedPath(f);
    if (gen) {
      reasons.push(`big-or-generated: ${f} (${gen})`);
      counts['big-or-generated'] = (counts['big-or-generated'] || 0) + 1;
      continue;
    }
    try {
      const mode = git(dir, ['diff', '--cached', '--numstat', '--', f]).trim();
      const first = mode.split('\n')[0]?.split(/\s+/);
      if (first && first[0] === '-' && first[1] === '-') {
        reasons.push(`big-or-generated: ${f} (binary)`);
        counts['big-or-generated'] = (counts['big-or-generated'] || 0) + 1;
        continue;
      }
    } catch {}
    const sz = stagedBlobSize(dir, f);
    if (sz > limit) {
      reasons.push(`big-or-generated: ${f} (large file)`);
      counts['big-or-generated'] = (counts['big-or-generated'] || 0) + 1;
    }
  }
}

function pushCommitShas(dir) {
  const range = upstreamRange(dir);
  if (range) {
    return git(dir, ['rev-list', range]).trim().split('\n').filter(Boolean);
  }
  return [git(dir, ['rev-parse', 'HEAD']).trim()].filter(Boolean);
}

function diffForCommit(dir, sha) {
  const parent = git(dir, ['rev-parse', sha + '^'], { allowFail: true });
  if (parent) return git(dir, ['show', '-p', '--format=', sha], { allowFail: true }) || '';
  return git(dir, ['show', '-p', '--format=', '--root', sha], { allowFail: true }) || '';
}

function filesInCommit(dir, sha) {
  return git(dir, ['diff-tree', '--no-commit-id', '--name-only', '-r', sha])
    .trim().split('\n').filter(Boolean);
}

async function checkPushRange(trigger, cfg, reasons, counts) {
  const dir = trigger.dir;
  const shas = pushCommitShas(dir);
  const allFiles = new Set();
  for (const sha of shas) {
    const diff = diffForCommit(dir, sha);
    scanSecretsInDiff(diff, reasons, counts);
    for (const { file, lines } of parseDiffFiles(diff)) {
      scanPrivateStrings(lines.join('\n'), file, cfg.private_strings || [], reasons, counts);
      allFiles.add(file);
    }
    for (const f of filesInCommit(dir, sha)) allFiles.add(f);
  }
  scanPathsPrivate([...allFiles], cfg.private_strings || [], reasons, counts);
  for (const f of allFiles) {
    const gen = isGeneratedPath(f);
    if (gen) {
      reasons.push(`big-or-generated: ${f} (${gen})`);
      counts['big-or-generated'] = (counts['big-or-generated'] || 0) + 1;
    }
  }
}

export async function runChecks(trigger, ctx, cfg) {
  const reasons = [];
  const counts = {};
  const root = repoRoot(trigger.dir);
  if (!root) return { reasons, counts, hits: [] };

  if (trigger.kind === 'push') {
    await checkPushRange(trigger, cfg, reasons, counts);
    checkUnsafeGit(trigger, reasons, counts);
  } else {
    if (trigger.kind === 'commit' || trigger.kind === 'commit-all') {
      await checkSecretsAndPrivate(trigger, root, cfg, reasons, counts);
      await checkOutsideTask(trigger, ctx, root, cfg, reasons, counts);
      const files = stagedFileList(trigger.dir);
      checkBigGenerated(trigger, files, trigger.dir, cfg.max_kb, reasons, counts);
    } else if (trigger.kind === 'merge') {
      // merge-only: unsafe git
    }
    checkUnsafeGit(trigger, reasons, counts);
  }

  const hits = [];
  for (const k of ['secrets', 'private-files', 'private-strings', 'outside-task', 'unsafe-git', 'big-or-generated']) {
    if (counts[k]) hits.push(k);
  }
  return { reasons, counts, hits };
}