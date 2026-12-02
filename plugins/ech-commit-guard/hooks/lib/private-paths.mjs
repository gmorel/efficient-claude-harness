// Path-based private file rules (basename and segments).

import path from 'node:path';

export function isPrivatePath(filePath) {
  const base = path.basename(filePath);
  const norm = filePath.replace(/\\/g, '/');

  if (base === '.env') return true;
  if (base.startsWith('.env.') && base !== '.env.example' && base !== '.env.sample') return true;
  if (base.endsWith('.jsonl')) return true;
  if (norm.split('/').includes('.delegate')) return true;
  if (base.endsWith('.pem') || base.endsWith('.key')) return true;
  if (base.startsWith('id_rsa')) return true;
  if (base === '.npmrc' || base === '.netrc') return true;
  return false;
}

const GEN_SEG = new Set(['dist', 'build', 'node_modules', 'coverage']);

export function isGeneratedPath(filePath) {
  const norm = filePath.replace(/\\/g, '/');
  const parts = norm.split('/');
  if (parts.some(p => GEN_SEG.has(p))) return 'generated directory';
  if (norm.endsWith('.min.js')) return 'minified js';
  if (norm.endsWith('.map')) return 'source map';
  const base = path.basename(filePath);
  if (base === 'package-lock.json' || base === 'yarn.lock' || base === 'pnpm-lock.yaml') {
    return 'lock file';
  }
  return null;
}