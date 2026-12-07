// Stream transcripts to build the touched-file set (3s budget).

import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';

const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit']);
const BUDGET_MS = 3000;

function addTouched(set, raw, repoRoot) {
  if (typeof raw !== 'string' || !raw.trim()) return;
  const abs = path.isAbsolute(raw) ? raw : path.join(repoRoot, raw);
  const rel = path.relative(repoRoot, abs).replace(/\\/g, '/');
  if (rel && !rel.startsWith('..')) set.add(rel);
}

function harvestLine(obj, repoRoot, touched) {
  if (!obj || typeof obj !== 'object') return;
  if (obj.type === 'tool_use' && EDIT_TOOLS.has(obj.name)) {
    const inp = obj.input || {};
    if (inp.file_path) addTouched(touched, inp.file_path, repoRoot);
    if (inp.notebook_path) addTouched(touched, inp.notebook_path, repoRoot);
  }
  if (obj.message?.content) {
    const c = obj.message.content;
    if (Array.isArray(c)) {
      for (const block of c) {
        if (block?.type === 'tool_use' && EDIT_TOOLS.has(block.name)) {
          const inp = block.input || {};
          if (inp.file_path) addTouched(touched, inp.file_path, repoRoot);
          if (inp.notebook_path) addTouched(touched, inp.notebook_path, repoRoot);
        }
      }
    }
  }
}

async function streamFile(filePath, repoRoot, touched, deadline) {
  if (!existsSync(filePath) || Date.now() > deadline) return;
  const rl = createInterface({ input: createReadStream(filePath, { encoding: 'utf8' }) });
  for await (const line of rl) {
    if (Date.now() > deadline) break;
    try {
      harvestLine(JSON.parse(line), repoRoot, touched);
    } catch {}
  }
}

export async function firstTranscriptTs(transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return null;
  const rl = createInterface({ input: createReadStream(transcriptPath, { encoding: 'utf8' }) });
  for await (const line of rl) {
    try {
      const o = JSON.parse(line);
      if (o.timestamp) return Date.parse(o.timestamp) || null;
      if (o.ts) return typeof o.ts === 'number' ? o.ts : Date.parse(o.ts) || null;
    } catch {}
    break;
  }
  return null;
}

export async function collectTouched({ transcriptPath, sessionId, repoRoot, stagedFiles }) {
  const touched = new Set();
  const deadline = Date.now() + BUDGET_MS;
  let skipped = false;

  if (transcriptPath && existsSync(transcriptPath)) {
    await streamFile(transcriptPath, repoRoot, touched, deadline);
    const dir = path.dirname(transcriptPath);
    const subDir = path.join(dir, sessionId || '', 'subagents');
    if (existsSync(subDir)) {
      try {
        for (const f of readdirSync(subDir)) {
          if (Date.now() > deadline) {
            skipped = true;
            break;
          }
          if (f.endsWith('.jsonl')) {
            await streamFile(path.join(subDir, f), repoRoot, touched, deadline);
          }
        }
      } catch {}
    }
  }

  if (Date.now() > deadline) skipped = true;

  const firstTs = transcriptPath ? await firstTranscriptTs(transcriptPath) : null;
  if (firstTs != null && stagedFiles) {
    for (const rel of stagedFiles) {
      const abs = path.join(repoRoot, rel);
      try {
        if (!existsSync(abs)) {
          touched.add(rel);
          continue;
        }
        const st = statSync(abs);
        if (st.mtimeMs >= firstTs) touched.add(rel);
      } catch {
        touched.add(rel);
      }
    }
  }

  return { touched, skipped };
}