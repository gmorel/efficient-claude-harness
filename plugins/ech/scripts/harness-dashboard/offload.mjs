#!/usr/bin/env node
// Read-only CLI: how much code-work token spend ran outside local Claude (offload share), last N days.
// Metadata and numbers only — never prompt text, message text, or file contents.
//
//   node offload.mjs [--days 14] [--json] [--min-sessions N]
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { createReadStream } from 'node:fs';
import { HOME, PATHS, DATA_DIR } from './lib.mjs';

const PROJECTS = process.env.CLAUDE_PROJECTS_DIR || path.join(HOME, '.claude', 'projects');
const DELEGATION_CALLS = process.env.DELEGATION_CALLS_LEDGER || path.join(DATA_DIR, 'delegation-calls.jsonl');
const DELEGATION_BASH = process.env.DELEGATION_BASH_LEDGER || path.join(DATA_DIR, 'delegation-bash.jsonl');
const HOOK_JOIN_MS = 90e3;
const LANE_OVERHEAD = /ai-coder|composer-coder|composer-merger|delegate/;
const CODE_KINDS = new Set(['implement', 'tests']);
const CAVEATS = [
  'This is an OFFLOAD SHARE, not a counterfactual saving: no ledger records what Claude would have spent without delegation.',
  'Tokens are not comparable across models; cost_usd only exists on some engine rows and never for Claude transcripts.',
  'Old runs.jsonl rows have no caller_session, so some off-Claude runs cannot be joined to a session (shown as unjoined); they stay out of Table B but count in Table A.',
  'Joins marked inferred come from timestamps, not from a recorded session id.',
];

const argv = process.argv.slice(2);
const JSON_OUT = argv.includes('--json');
const dIdx = argv.indexOf('--days');
const DAYS = dIdx >= 0 ? +argv[dIdx + 1] : 14;
const mIdx = argv.indexOf('--min-sessions');
const MIN_SESSIONS = mIdx >= 0 ? +argv[mIdx + 1] : 0;
const NOW = Date.now();
const SINCE = NOW - (Number.isFinite(DAYS) && DAYS > 0 ? DAYS : 14) * 864e5;

const emptyTok = () => ({ in: 0, cache_creation: 0, cache_read: 0, out: 0 });
const addTok = (a, u) => {
  a.in += u.in || 0;
  a.cache_creation += u.cache_creation || 0;
  a.cache_read += u.cache_read || 0;
  a.out += u.out || 0;
};
const freshClaude = t => t.in + t.cache_creation + t.out;
const freshOff = t => t.in + t.out;
const share = (off, claude) => (off + claude) > 0 ? off / (off + claude) : null;
const T = ts => { const t = Date.parse(ts); return Number.isFinite(t) ? t : null; };
const sid8 = s => String(s || '').slice(0, 8);

function kindOf(rel) {
  return /\/subagents\//.test(rel) ? 'subagent' : 'main';
}

function sessionOf(file, kind) {
  if (kind === 'subagent') return (file.match(/\/([0-9a-f-]{36})\/subagents\//i) || [])[1] || null;
  const base = path.basename(file, '.jsonl');
  return /^[0-9a-f-]{36}$/i.test(base) ? base : null;
}

function agentMeta(jsonlFile) {
  try {
    const meta = JSON.parse(fs.readFileSync(jsonlFile.replace(/\.jsonl$/, '.meta.json'), 'utf8'));
    return { agentType: meta.agentType || null };
  } catch { return { agentType: null }; }
}

function usageOf(msg) {
  const u = msg?.usage;
  if (!u || typeof u !== 'object') return null;
  const out = { in: 0, cache_creation: 0, cache_read: 0, out: 0 };
  for (const [k, v] of Object.entries(u)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    if (k === 'input_tokens') out.in = v;
    else if (k === 'cache_creation_input_tokens') out.cache_creation = v;
    else if (k === 'cache_read_input_tokens') out.cache_read = v;
    else if (k === 'output_tokens') out.out = v;
  }
  if (out.in + out.cache_creation + out.cache_read + out.out === 0) return null;
  return out;
}

function dedupeKey(o) {
  const mid = o?.message?.id;
  if (mid) return `m:${mid}`;
  if (o.requestId) return `r:${o.requestId}`;
  if (o.uuid) return `u:${o.uuid}`;
  return null;
}

async function scanTranscript(file, rel, stats, seen, sessions) {
  const kind = kindOf(rel);
  const sess = sessionOf(file, kind);
  const meta = kind === 'subagent' ? agentMeta(file) : { agentType: null };
  const laneOverhead = kind === 'subagent' && meta.agentType && LANE_OVERHEAD.test(String(meta.agentType));

  const rl = readline.createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.includes('"usage"')) continue;
    stats.rowsRead++;
    let o;
    try { o = JSON.parse(line); } catch { stats.rowsDropped++; continue; }
    const ts = T(o.timestamp);
    if (ts == null || ts < SINCE || ts > NOW + 60e3) { stats.rowsDropped++; continue; }
    const u = usageOf(o.message);
    if (!u) { stats.rowsDropped++; continue; }
    const key = dedupeKey(o);
    if (key) {
      if (seen.has(key)) { stats.rowsDropped++; continue; }
      seen.add(key);
    }
    const sid = String(o.sessionId || sess || '').replace(/[^\w-]/g, '').slice(0, 40);
    if (!sid) { stats.rowsDropped++; continue; }
    if (!sessions.has(sid)) sessions.set(sid, { main: emptyTok(), subagent: emptyTok(), laneOverhead: emptyTok() });
    const bucket = kind === 'main' ? 'main' : 'subagent';
    addTok(sessions.get(sid)[bucket], u);
    if (laneOverhead) addTok(sessions.get(sid).laneOverhead, u);
  }
}

function walkJsonl(dir, projectsRoot, stats, seen, sessions, visit) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) { walkJsonl(file, projectsRoot, stats, seen, sessions, visit); continue; }
    if (!e.name.endsWith('.jsonl')) continue;
    stats.filesScanned++;
    const rel = file.slice(projectsRoot.length);
    visit(file, rel);
  }
}

async function loadTranscripts(stats, seen, sessions) {
  const jobs = [];
  const enqueue = (file, rel) => jobs.push(scanTranscript(file, rel, stats, seen, sessions));
  walkJsonl(PROJECTS, PROJECTS, stats, seen, sessions, enqueue);
  await Promise.all(jobs);
}

function laneOfEngine(engine) {
  if (engine === 'cursor-agent') return 'cursor';
  if (engine === 'codex') return 'codex';
  if (engine === 'claude-code') return 'claude-code';
  return 'other';
}

function runStartMs(r) {
  const end = T(r.ts);
  if (end == null) return null;
  const wall = r.wall_ms != null && Number.isFinite(+r.wall_ms) ? +r.wall_ms : null;
  return wall != null ? end - wall : end;
}

function hookRowOk(r, lane) {
  const fam = String(r.family || '');
  const script = String(r.script || '');
  if (fam === 'composer' && script === 'composer-run.mjs') return true;
  if (lane === 'codex' && fam === 'codex') return true;
  return false;
}

function inferHookJoin(run, hooks) {
  const start = run.startMs;
  if (start == null) return null;
  const wsBase = run.workspace ? path.basename(String(run.workspace)) : null;
  const candidates = [];
  for (const h of hooks) {
    if (!hookRowOk(h, run.lane)) continue;
    const ht = T(h.ts);
    if (ht == null || Math.abs(ht - start) > HOOK_JOIN_MS) continue;
    candidates.push({ h, ht, dist: Math.abs(ht - start) });
  }
  if (!candidates.length) return null;
  const basenameHits = wsBase
    ? candidates.filter(c => c.h.cwd && path.basename(String(c.h.cwd)) === wsBase)
    : [];
  const pool = basenameHits.length ? basenameHits : candidates;
  let best = null;
  for (const c of pool) {
    if (!best || c.dist < best.dist) best = c;
  }
  return best ? best.h.session_id || null : null;
}

function loadHookLedger(stats) {
  if (!fs.existsSync(DELEGATION_BASH)) return { found: false, hooks: [] };
  const hooks = [];
  const lines = fs.readFileSync(DELEGATION_BASH, 'utf8').split('\n');
  for (const line of lines) {
    if (!line) continue;
    stats.hookRowsRead++;
    let r;
    try { r = JSON.parse(line); } catch { stats.hookRowsDropped++; continue; }
    const t = T(r.ts);
    if (t == null || t < SINCE || t > NOW + 60e3) { stats.hookRowsDropped++; continue; }
    hooks.push(r);
  }
  return { found: true, hooks };
}

function applyInferredJoins(runs, hooks, sessions) {
  for (const run of runs) {
    if (run.shadow || run.lane === 'claude-code' || (run.lane !== 'cursor' && run.lane !== 'codex')) continue;
    if (run.caller_session) {
      run.joinKey = run.caller_session;
      run.joinKind = 'exact';
      continue;
    }
    const sid = inferHookJoin(run, hooks);
    if (sid && sessions.has(sid)) {
      run.joinKey = sid;
      run.joinKind = 'inferred';
    } else {
      run.joinKey = null;
      run.joinKind = null;
    }
  }
}

function tallyJoins(runs, sessions) {
  const counts = {
    exact: { runs: 0, in: 0, out: 0 },
    inferred: { runs: 0, in: 0, out: 0 },
    unjoined: { runs: 0, in: 0, out: 0 },
  };
  for (const run of runs) {
    if (run.shadow || run.lane === 'claude-code' || (run.lane !== 'cursor' && run.lane !== 'codex')) continue;
    const joined = run.joinKey && sessions.has(run.joinKey);
    const bucket = joined ? (run.joinKind === 'inferred' ? counts.inferred : counts.exact) : counts.unjoined;
    bucket.runs++;
    bucket.in += run.tokens_in;
    bucket.out += run.tokens_out;
  }
  return counts;
}

function loadRuns(stats, runs) {
  const f = PATHS.runs;
  if (!fs.existsSync(f)) return;
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  for (const line of lines) {
    if (!line) continue;
    stats.runRowsRead++;
    let r;
    try { r = JSON.parse(line); } catch { stats.runRowsDropped++; continue; }
    if (r.phase !== 'code') { stats.runRowsDropped++; continue; }
    const t = T(r.ts);
    if (t == null || t < SINCE || t > NOW + 60e3) { stats.runRowsDropped++; continue; }
    const lane = laneOfEngine(r.engine);
    const shadow = typeof r.task === 'string' && r.task.endsWith('-shadow');
    runs.push({
      t,
      startMs: runStartMs(r),
      lane,
      shadow,
      joinKey: null,
      joinKind: null,
      tokens_in: +r.tokens_in || 0,
      tokens_out: +r.tokens_out || 0,
      cache_read: +r.cache_read || 0,
      cost_usd: r.cost_usd != null && Number.isFinite(+r.cost_usd) ? +r.cost_usd : null,
      caller_session: r.caller_session || null,
      session_id: r.session_id || null,
      workspace: r.workspace || null,
      engine: r.engine || null,
    });
  }
}

function extrasFromRuns(runs, joinCounts) {
  const extras = {
    claudeCode: { runs: 0, in: 0, out: 0 },
    shadow: { runs: 0, in: 0, out: 0 },
    unjoined: { ...joinCounts.unjoined },
  };
  for (const run of runs) {
    if (run.lane === 'claude-code') {
      extras.claudeCode.runs++;
      extras.claudeCode.in += run.tokens_in;
      extras.claudeCode.out += run.tokens_out;
    } else if (run.shadow) {
      extras.shadow.runs++;
      extras.shadow.in += run.tokens_in;
      extras.shadow.out += run.tokens_out;
    }
  }
  return extras;
}

function loadDelegation(stats, delegation, composerStarts) {
  if (!fs.existsSync(DELEGATION_CALLS)) return false;
  const lines = fs.readFileSync(DELEGATION_CALLS, 'utf8').split('\n');
  for (const line of lines) {
    if (!line) continue;
    stats.delRowsRead++;
    let r;
    try { r = JSON.parse(line); } catch { stats.delRowsDropped++; continue; }
    const t = T(r.ts);
    if (t == null || t < SINCE || t > NOW + 60e3) { stats.delRowsDropped++; continue; }
    const kind = String(r.kind || 'other');
    const family = String(r.family || '');
    const bucket = CODE_KINDS.has(kind) ? 'code' : kind in { review: 1, plan: 1 } ? kind : 'other';
    const rec = {
      t,
      family,
      kind,
      caller_session: r.caller_session || null,
      in: (+r.tokens_in || 0) + (+r.tokens_reasoning || 0),
      cached: +r.tokens_cached || 0,
      out: +r.tokens_out || 0,
    };
    delegation[bucket].rows++;
    delegation[bucket].in += rec.in;
    delegation[bucket].cached += rec.cached;
    delegation[bucket].out += rec.out;
    if (family === 'composer' && rec.caller_session) composerStarts.push({ t, caller_session: rec.caller_session });
  }
  return true;
}

function dropComposerDupes(runs, composerStarts) {
  const dropped = [];
  for (const run of runs) {
    if (run.lane !== 'cursor' && run.lane !== 'codex') continue;
    if (!run.caller_session) continue;
    const hit = composerStarts.some(c => c.caller_session === run.caller_session && Math.abs(c.t - run.t) <= 60e3);
    if (hit) dropped.push(run);
  }
  for (const d of dropped) {
    const i = runs.indexOf(d);
    if (i >= 0) runs.splice(i, 1);
  }
  return dropped.length;
}

function aggregateRuns(runs, sessions) {
  const offBySession = new Map();
  const lanes = { cursor: { in: 0, out: 0, cache_read: 0, cost_usd: 0, cost_unknown: 0 },
    codex: { in: 0, out: 0, cache_read: 0, cost_usd: 0, cost_unknown: 0 } };
  for (const r of runs) {
    if (r.shadow || r.lane === 'claude-code' || (r.lane !== 'cursor' && r.lane !== 'codex')) continue;
    const lane = lanes[r.lane];
    lane.in += r.tokens_in;
    lane.out += r.tokens_out;
    lane.cache_read += r.cache_read;
    if (r.cost_usd != null) lane.cost_usd += r.cost_usd;
    else lane.cost_unknown++;
    const key = r.joinKey;
    if (!key || !sessions.has(key)) continue;
    if (!offBySession.has(key)) offBySession.set(key, { in: 0, out: 0, cache_read: 0, cost_usd: 0, cost_unknown: 0 });
    const s = offBySession.get(key);
    s.in += r.tokens_in;
    s.out += r.tokens_out;
    s.cache_read += r.cache_read;
    if (r.cost_usd != null) s.cost_usd += r.cost_usd;
    else s.cost_unknown++;
  }
  return { offBySession, lanes };
}

function freshClaudeSession(tok) {
  return freshClaude(tok.main) + freshClaude(tok.subagent);
}

function buildReport(sessions, runs, extras, delegation, delegationFound, hookLedger, joinCounts, stats) {
  const { offBySession, lanes } = aggregateRuns(runs, sessions);
  const delegating = [...sessions.keys()].filter(sid => offBySession.has(sid) && freshOff(offBySession.get(sid)) > 0);

  let claudeDelegating = emptyTok();
  let offDelegating = { in: 0, out: 0 };
  let claudeAll = emptyTok();
  let offAll = { in: 0, out: 0, cache_read: 0 };

  const tableAAll = [];
  const tableATotals = { main: emptyTok(), subagent: emptyTok(), offClaude: { in: 0, out: 0, cache_read: 0 } };
  for (const [sid, tok] of sessions) {
    const off = offBySession.get(sid) || { in: 0, out: 0, cache_read: 0, cost_usd: 0, cost_unknown: 0 };
    tableAAll.push({ session: sid, main: tok.main, subagent: tok.subagent, offClaude: off,
      claudeFresh: freshClaudeSession(tok) });
    addTok(tableATotals.main, tok.main);
    addTok(tableATotals.subagent, tok.subagent);
    tableATotals.offClaude.in += off.in;
    tableATotals.offClaude.out += off.out;
    tableATotals.offClaude.cache_read += off.cache_read;
    addTok(claudeAll, tok.main);
    addTok(claudeAll, tok.subagent);
    offAll.in += off.in;
    offAll.out += off.out;
    offAll.cache_read += off.cache_read;
    if (delegating.includes(sid)) {
      addTok(claudeDelegating, tok.main);
      addTok(claudeDelegating, tok.subagent);
      offDelegating.in += off.in;
      offDelegating.out += off.out;
    }
  }
  offAll.in += extras.unjoined.in;
  offAll.out += extras.unjoined.out;

  const TABLE_A_CAP = 15;
  tableAAll.sort((a, b) => b.claudeFresh - a.claudeFresh);
  const tableA = tableAAll;
  const tableA_shown = tableAAll.slice(0, TABLE_A_CAP);
  const tableA_omitted = Math.max(0, tableAAll.length - TABLE_A_CAP);

  const tableB = delegating
    .map(sid => ({
      session: sid,
      short: sid8(sid),
      main: sessions.get(sid).main,
      laneOverhead: sessions.get(sid).laneOverhead,
      offClaude: offBySession.get(sid),
      offFresh: freshOff(offBySession.get(sid)),
    }))
    .sort((a, b) => b.offFresh - a.offFresh)
    .slice(0, 15);

  const headline = {
    delegating: {
      offload_share_fresh: share(freshOff(offDelegating), freshClaude(claudeDelegating)),
      claude_fresh: freshClaude(claudeDelegating),
      off_claude_fresh: freshOff(offDelegating),
      claude_cache_read: claudeDelegating.cache_read,
    },
    all: {
      offload_share_fresh: share(freshOff(offAll), freshClaude(claudeAll)),
      claude_fresh: freshClaude(claudeAll),
      off_claude_fresh: freshOff(offAll),
      claude_cache_read: claudeAll.cache_read,
      off_cache_read: offAll.cache_read,
    },
  };

  return {
    window: { days: DAYS, since: new Date(SINCE).toISOString(), until: new Date(NOW).toISOString() },
    scan: stats,
    tableA,
    tableA_shown,
    tableA_totals: tableATotals,
    tableA_omitted,
    tableB,
    lanes,
    extras,
    joins: joinCounts,
    delegation,
    delegation_calls: { path: DELEGATION_CALLS, found: delegationFound },
    delegation_bash: { path: DELEGATION_BASH, found: hookLedger.found },
    delegating_session_count: delegating.length,
    min_sessions_note: MIN_SESSIONS > 0 && delegating.length < MIN_SESSIONS
      ? `Fewer than ${MIN_SESSIONS} delegating sessions in the window (found ${delegating.length}).`
      : null,
    headline,
    caveats: CAVEATS,
    no_data: sessions.size === 0 && runs.length === 0,
  };
}

function fmtShare(v) { return v == null ? 'n/a' : (v * 100).toFixed(1) + '%'; }

function printText(rep) {
  if (rep.no_data) {
    console.log('Offload report — no data in the window.');
    console.log(`Window: last ${rep.window.days} days (${rep.window.since} → ${rep.window.until})`);
    for (const c of rep.caveats) console.log(`• ${c}`);
    return;
  }
  console.log('Offload report (read-only; metadata and token numbers only)');
  console.log(`Window: last ${rep.window.days} days (${rep.window.since} → ${rep.window.until})`);
  console.log(`Transcripts: ${rep.scan.filesScanned} files, ${rep.scan.rowsRead} lines with usage, ${rep.scan.rowsDropped} dropped`);
  console.log(`runs.jsonl: ${rep.scan.runRowsRead} code-phase rows read, ${rep.scan.runRowsDropped} dropped`);
  if (rep.delegation_calls.found) {
    console.log(`delegation-calls.jsonl: ${rep.scan.delRowsRead} rows read, ${rep.scan.delRowsDropped} dropped`);
  } else {
    console.log(`delegation-calls.jsonl: not found (${rep.delegation_calls.path})`);
  }
  if (rep.delegation_bash.found) {
    console.log(`delegation-bash.jsonl: ${rep.scan.hookRowsRead} rows read, ${rep.scan.hookRowsDropped} dropped`);
  } else {
    console.log(`delegation-bash.jsonl: not found (${rep.delegation_bash.path})`);
  }
  const j = rep.joins;
  console.log(`joins: exact ${j.exact.runs} runs (in/out ${j.exact.in}/${j.exact.out})  inferred ${j.inferred.runs} (in/out ${j.inferred.in}/${j.inferred.out})  unjoined ${j.unjoined.runs} (in/out ${j.unjoined.in}/${j.unjoined.out})`);
  console.log('');
  console.log('Table A — sessions in window (Claude main/subagent; off-Claude per joined session)');
  const shownA = rep.tableA_shown ?? rep.tableA.slice(0, 15);
  for (const row of shownA) {
    const m = row.main, s = row.subagent, o = row.offClaude;
    console.log(`  ${sid8(row.session)}  main in/cc/out ${m.in}/${m.cache_creation}/${m.out}  sub in/cc/out ${s.in}/${s.cache_creation}/${s.out}  off in/out ${o.in}/${o.out}`);
  }
  if (rep.tableA_omitted > 0) {
    console.log(`  … ${rep.tableA_omitted} more session(s) omitted (top 15 by Claude fresh tokens)`);
  }
  const totA = rep.tableA_totals;
  if (totA) {
    const m = totA.main, s = totA.subagent, o = totA.offClaude;
    console.log(`  totals (all sessions)  main in/cc/out ${m.in}/${m.cache_creation}/${m.out}  sub in/cc/out ${s.in}/${s.cache_creation}/${s.out}  off in/out ${o.in}/${o.out}`);
  }
  console.log(`  lanes (off-Claude code, joined+unjoined): cursor in/out ${rep.lanes.cursor.in}/${rep.lanes.cursor.out}  codex in/out ${rep.lanes.codex.in}/${rep.lanes.codex.out}`);
  console.log(`  Claude-plan comparison runs (claude-code, excluded from share): ${rep.extras.claudeCode.runs} runs, in/out ${rep.extras.claudeCode.in}/${rep.extras.claudeCode.out}`);
  console.log(`  shadow runs (excluded from share): ${rep.extras.shadow.runs} runs, in/out ${rep.extras.shadow.in}/${rep.extras.shadow.out}`);
  console.log(`  unjoined off-Claude runs: ${rep.extras.unjoined.runs} runs, in/out ${rep.extras.unjoined.in}/${rep.extras.unjoined.out}`);
  console.log('');
  console.log('Table B — delegating sessions (top 15 by off-Claude in+out)');
  if (rep.min_sessions_note) console.log(rep.min_sessions_note);
  for (const row of rep.tableB) {
    const m = row.main, lo = row.laneOverhead, o = row.offClaude;
    console.log(`  ${row.short}  main fresh ${freshClaude(m)}  lane-overhead fresh ${freshClaude(lo)}  off fresh ${freshOff(o)}`);
  }
  if (rep.tableB.length) {
    const tot = rep.tableB.reduce((a, r) => ({
      main: freshClaude(r.main) + a.main,
      lane: freshClaude(r.laneOverhead) + a.lane,
      off: freshOff(r.offClaude) + a.off,
    }), { main: 0, lane: 0, off: 0 });
    console.log(`  totals (shown rows)  main ${tot.main}  lane-overhead ${tot.lane}  off ${tot.off}`);
  }
  console.log('');
  console.log(`offload share (fresh tokens, delegating sessions) = ${fmtShare(rep.headline.delegating.offload_share_fresh)}  (off ${rep.headline.delegating.off_claude_fresh} / claude fresh ${rep.headline.delegating.claude_fresh} + off)`);
  console.log(`offload share (fresh tokens, all sessions) = ${fmtShare(rep.headline.all.offload_share_fresh)}  (off ${rep.headline.all.off_claude_fresh} / claude fresh ${rep.headline.all.claude_fresh} + off)`);
  console.log(`cache read (excluded from share): claude ${rep.headline.all.claude_cache_read}, off-Claude ${rep.headline.all.off_cache_read}`);
  console.log('');
  if (rep.delegation_calls.found) {
    const d = rep.delegation;
    console.log(`delegation-calls code work: implement+tests ${d.code.rows} rows, in/out ${d.code.in}/${d.code.out}`);
    console.log(`delegation-calls review/plan/other: review ${d.review.rows}, plan ${d.plan.rows}, other ${d.other.rows}`);
  }
  for (const c of rep.caveats) console.log(`• ${c}`);
}

async function main() {
  const stats = {
    filesScanned: 0, rowsRead: 0, rowsDropped: 0,
    runRowsRead: 0, runRowsDropped: 0,
    delRowsRead: 0, delRowsDropped: 0,
    hookRowsRead: 0, hookRowsDropped: 0,
  };
  const seen = new Set();
  const sessions = new Map();
  await loadTranscripts(stats, seen, sessions);

  const runs = [];
  loadRuns(stats, runs);
  const hookLedger = loadHookLedger(stats);
  applyInferredJoins(runs, hookLedger.hooks, sessions);

  const delegation = {
    code: { rows: 0, in: 0, cached: 0, out: 0 },
    review: { rows: 0, in: 0, cached: 0, out: 0 },
    plan: { rows: 0, in: 0, cached: 0, out: 0 },
    other: { rows: 0, in: 0, cached: 0, out: 0 },
  };
  const composerStarts = [];
  const delegationFound = loadDelegation(stats, delegation, composerStarts);
  dropComposerDupes(runs, composerStarts);

  const joinCounts = tallyJoins(runs, sessions);
  const extras = extrasFromRuns(runs, joinCounts);
  const rep = buildReport(sessions, runs, extras, delegation, delegationFound, hookLedger, joinCounts, stats);
  if (JSON_OUT) console.log(JSON.stringify(rep, null, 2));
  else printText(rep);
}

main().catch(() => {
  console.log('Offload report — no data in the window.');
  for (const c of CAVEATS) console.log(`• ${c}`);
  process.exit(0);
});