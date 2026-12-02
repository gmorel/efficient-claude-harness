// Run git in a resolved directory via execFileSync (no shell).

import { execFileSync } from 'node:child_process';

export function git(dir, args, opts = {}) {
  try {
    return execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
      ...opts,
    });
  } catch (e) {
    if (opts.allowFail) return (e.stdout?.toString?.() ?? '').trim();
    throw e;
  }
}

export function repoRoot(dir) {
  try {
    return git(dir, ['rev-parse', '--show-toplevel']).trim();
  } catch {
    return null;
  }
}

export function currentBranch(dir) {
  try {
    const b = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
    return b === 'HEAD' ? null : b;
  } catch {
    return null;
  }
}

export function upstreamRange(dir) {
  try {
    git(dir, ['rev-parse', '--verify', '@{u}'], { allowFail: false });
    return '@{u}..HEAD';
  } catch {
    const br = currentBranch(dir);
    if (br) {
      try {
        git(dir, ['rev-parse', '--verify', `origin/${br}`]);
        return `origin/${br}..HEAD`;
      } catch {}
    }
    return null;
  }
}