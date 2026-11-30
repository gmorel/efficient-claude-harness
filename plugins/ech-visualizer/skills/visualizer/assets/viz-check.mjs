#!/usr/bin/env node
/**
 * Verification gate for visualizer pages. Real device emulation via Playwright,
 * driving the installed Google Chrome (no browser download).
 *
 *   node viz-check.mjs <file-or-url> [--shots DIR] [--steps 12]
 *
 * Measures the page in EVERY interactive state, not just on arrival: each chooser
 * (`[aria-pressed]`), each step of a step player, each slider at its maximum. Two
 * independent reviews proved that a rest-only gate left 11 of 12 panels on a real page
 * unmeasured, and that hidden or transparent content passed as "clean".
 *
 * Exit 0 clean · 1 problems · 2 THE GATE DID NOT RUN (never a pass).
 */
import { mkdirSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { homedir, tmpdir } from 'node:os';

const CANDIDATES = [
  process.env.VIZ_PLAYWRIGHT,
  '/usr/lib/node_modules/playwright-core/index.mjs',
].filter(Boolean);
const lib = CANDIDATES.find(p => existsSync(p));
let chromium;
try { ({ chromium } = await import(lib ?? 'playwright-core')); }
catch {
  console.error('✗ THE GATE DID NOT RUN — playwright-core is not installed on this host.\n' +
    '  Install it once:  mkdir -p ~/.local/lib/viz-check && cd ~/.local/lib/viz-check && npm i playwright-core@1.62.1\n' +
    '  Then set VIZ_PLAYWRIGHT to <install dir>/node_modules/playwright-core/index.mjs.\n' +
    '  It also needs Google Chrome present. Never present an ungated page as verified.');
  process.exit(2);
}

const arg = (f, d) => { const i = process.argv.indexOf(f); return i > 0 ? process.argv[i + 1] : d; };
const target = process.argv[2];
if (!target) { console.error('usage: viz-check.mjs <file-or-url> [--shots DIR] [--steps N]'); process.exit(2); }
const url = /^https?:/.test(target) ? target : 'file://' + resolve(target);
const shots = arg('--shots', join(tmpdir(), 'viz-check'));
const MAX_STEPS = +arg('--steps', 14);
const STATE_SHOTS = +arg('--state-shots', 10);   // 0 disables; desktop/light only, for the blind reader
mkdirSync(shots, { recursive: true });
mkdirSync(shots + '/states', { recursive: true });

const VIEWS = [
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  { name: 'tablet', viewport: { width: 834, height: 1112 }, hasTouch: true },
  { name: 'desktop', viewport: { width: 1440, height: 900 } },
];
const THEMES = ['light', 'dark'];

// Injected before the page's own scripts; called again after each state change.
const MEASURE = `window.__vizMeasure = function () {
  const out = { overflow:null, tiny:[], escaped:[], htmlTiny:[], lowContrast:[], ghost:[], smallTaps:[], unstyled:[], prose:[], exempt:0 };
  const de = document.documentElement, vw = de.clientWidth;
  if (de.scrollWidth > vw + 1) {
    const wide = [...document.querySelectorAll('body *')]
      .filter(e => !e.closest('svg') && e.getBoundingClientRect().right > vw + 1)
      .map(e => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0] : ''));
    out.overflow = { docWidth: de.scrollWidth, viewport: vw, blame: [...new Set(wide)].slice(0, 6) };
  }
  const painted = e => { const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  // opacity multiplies down the tree and getComputedStyle(color) never reflects it
  const effOpacity = e => { let o = 1, n = e;
    while (n && n.nodeType === 1) { const v = parseFloat(getComputedStyle(n).opacity); if (!isNaN(v)) o *= v; n = n.parentElement; }
    return o; };
  const parse = s => { const m = (s || '').match(/[\\d.]+/g); return m && m.length >= 3 ? m.slice(0, 3).map(Number) : null; };
  const alphaOf = s => { const m = (s || '').match(/[\\d.]+/g); return m && m.length > 3 ? +m[3] : 1; };
  const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); };
    return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };

  // an SVG lifted out of another page loses the stylesheet its classes needed, and every shape
  // falls back to black. It renders, it has text, it passes every other check — and it is a slab.
  for (const svg of document.querySelectorAll('svg')) {
    if (svg.closest('[data-viz-check="ignore"]')) continue;
    const shapes = [...svg.querySelectorAll('rect,path,circle,polygon,ellipse')]
      .filter(e => { const r = e.getBoundingClientRect(); return r.width > 6 && r.height > 6; });
    if (shapes.length < 8) continue;
    const black = shapes.filter(e => {
      const f = getComputedStyle(e).fill;
      return f === 'rgb(0, 0, 0)' && !e.getAttribute('fill');   // computed black with nothing asked for
    }).length;
    if (black / shapes.length > 0.6)
      out.unstyled.push({ shapes: shapes.length, black, hint: 'classes resolve to no rule — was the stylesheet left behind?' });
  }
  // SVG text: the true on-screen size comes from the screen CTM, which covers viewBox
  // scaling AND any transform — an SVG with no viewBox scaled by transform is the mind-map case.
  for (const t of document.querySelectorAll('svg text')) {
    if (!t.textContent.trim()) continue;
    if (t.closest('[data-viz-check="ignore"]')) { out.exempt++; continue; }
    if (!painted(t)) continue;
    const m = t.getScreenCTM(); if (!m) continue;
    const k = Math.hypot(m.a, m.b);
    const px = parseFloat(getComputedStyle(t).fontSize) * k;
    if (px < 9) out.tiny.push({ text: t.textContent.trim().slice(0, 32), px: +px.toFixed(1) });
  }
  for (const g of document.querySelectorAll('svg g')) {
    if (g.querySelector('g') || g.closest('[data-viz-check="ignore"]')) continue;
    const rect = g.querySelector('rect'), txt = [...g.querySelectorAll('text')];
    if (!rect || !txt.length) continue;
    const rb = rect.getBoundingClientRect();
    for (const t of txt) { const tb = t.getBoundingClientRect();
      // only when the text STARTS inside the box and spills out of it; a legend swatch with the
      // label beside it is not an overflowing node label
      // the label belongs to this box when their centres roughly agree; it has escaped when it
      // spills past either edge. A legend swatch sits far left of its text, so it never matches.
      const tc = (tb.left + tb.right) / 2, rc = (rb.left + rb.right) / 2;
      const mine = tb.width && rb.width && Math.abs(tc - rc) < rb.width;
      const spill = Math.max(tb.right - rb.right, rb.left - tb.left);
      if (mine && spill > 2)
        out.escaped.push({ text: t.textContent.trim().slice(0, 32), over: Math.round(spill) }); }
  }
  const seen = new Set();
  for (const e of document.querySelectorAll('p,li,span,b,i,em,strong,td,th,figcaption,label,button,a,h1,h2,h3,h4,div,code,pre')) {
    if (!e.firstChild || e.firstChild.nodeType !== 3 || !e.textContent.trim()) continue;
    if (!painted(e)) continue;
    if (e.disabled === true || e.getAttribute('aria-disabled') === 'true' || e.closest('[disabled]')) continue;
    const cs = getComputedStyle(e), fs = parseFloat(cs.fontSize);
    if (fs < 9.5) out.htmlTiny.push({ text: e.textContent.trim().slice(0, 28), px: +fs.toFixed(1) });
    const fg = parse(cs.color); if (!fg) continue;
    const a = alphaOf(cs.color) * effOpacity(e);
    if (a < 0.15) { out.ghost.push({ text: e.textContent.trim().slice(0, 32), alpha: +a.toFixed(3) }); continue; }
    let bg = null, n = e;
    while (n && n !== document.documentElement) { const cb = getComputedStyle(n).backgroundColor, b = parse(cb);
      if (b && alphaOf(cb) > .5) { bg = b; break; } n = n.parentElement; }
    if (!bg) bg = parse(getComputedStyle(document.body).backgroundColor) || [255, 255, 255];
    const comp = fg.map((v, i) => a * v + (1 - a) * bg[i]);       // composite the text over its ground
    const L1 = lum(comp), L2 = lum(bg), ratio = (Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05);
    const key = cs.color + '|' + cs.opacity + '|' + bg.join(',');
    if (ratio < 3 && !seen.has(key)) { seen.add(key);
      out.lowContrast.push({ text: e.textContent.trim().slice(0, 28), ratio: +ratio.toFixed(2), color: cs.color }); }
  }
  // prose for the slop lint: one entry per painted text block, outside diagrams and specimens
  for (const e of document.querySelectorAll('p,li,figcaption,td,dd,blockquote,h1,h2,h3,h4')) {
    if (e.closest('svg,code,pre,[data-viz-check="ignore"]') || !painted(e)) continue;
    const t = (e.innerText || '').replace(/\\s+/g, ' ').trim();   // doubled: this is inside a template string
    if (t.length > 20) out.prose.push(t);
  }
  if (matchMedia('(pointer:coarse)').matches)
    for (const b of document.querySelectorAll('button,a,input[type=range],[role=button]')) {
      // WCAG 2.5.8 exempts an inline target inside a sentence; a link in prose is not a button
      if (b.tagName === 'A' && getComputedStyle(b).display === 'inline') continue;
      const r = b.getBoundingClientRect();
      if (r.width && r.height && r.height < 40) out.smallTaps.push({ el: b.id || b.textContent.trim().slice(0, 18) || b.tagName, h: Math.round(r.height) });
    }
  return out;
};
window.__vizStructure = function () {
  const painted = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const bodyText = (document.body.innerText || '').trim();
  const svgParts = [...document.querySelectorAll('svg')].filter(painted)
    .reduce((n, s) => n + s.querySelectorAll('rect,path,circle,line,text,polygon').length, 0);
  const headings = [...document.querySelectorAll('h1,h2,h3')].filter(painted).length;
  const title = (document.title || '').trim();
  const kind = (document.querySelector('meta[name="viz-kind"]')?.content || '').toLowerCase();
  const contract = [];
  // ── TL;DR: the page must answer itself before the reader scrolls
  const tl = document.querySelector('[data-tldr]');
  if (!tl) contract.push('no [data-tldr] block — every page opens with a TL;DR');
  else {
    const txt = (tl.innerText || '').trim();
    const r = tl.getBoundingClientRect();
    if (txt.length < 100) contract.push('[data-tldr] holds only ' + txt.length + ' chars — say the conclusion, not the topic');
    const h2 = document.querySelector('h2');
    if (h2 && r.top > h2.getBoundingClientRect().top) contract.push('[data-tldr] sits below the first section — it must come first');
    if (!(r.width > 0 && r.height > 0)) contract.push('[data-tldr] is not visible');
  }
  // ── motion without an escape hatch
  let hasMotion = false, hasReducedMotion = false;
  for (const sheet of document.styleSheets) {
    let rules; try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of rules || []) {
      if (rule.constructor.name === 'CSSKeyframesRule') hasMotion = true;
      if (rule.media && /prefers-reduced-motion/.test(rule.conditionText || rule.media.mediaText || '')) hasReducedMotion = true;
      if (rule.style && (rule.style.transition || rule.style.animation)) hasMotion = true;
    }
  }
  if (hasMotion && !hasReducedMotion)
    contract.push('the page animates but has no @media (prefers-reduced-motion: reduce) block');
  // every sentence in its own div, so a comment on the Artifact can select one sentence
  const unsplit = [...document.querySelectorAll('p,li,figcaption,dd,td,blockquote')].filter(e =>
    painted(e) && !e.closest('code,pre,svg,button,[data-no-split],[data-viz-check="ignore"]') &&
    !e.querySelector('div.s,p,li,div') &&
    ((e.textContent || '').match(/[.!?…]["'”’»)\\]]*\\s+(?=["'“‘«(]?[A-ZÀ-ÖØ-Þ0-9])/g) || []).length >= 1);
  if (unsplit.length) contract.push(unsplit.length + ' prose block(s) hold several sentences with no per-sentence div — inline assets/sentence-divs.js: "' + unsplit[0].textContent.trim().slice(0, 50) + '"');
  if (!document.querySelector('meta[name="viz-sources"]')) contract.push('no <meta name="viz-sources"> — claims have no stated provenance');
  const hasStep = !!document.querySelector('#next,[data-next]'), hasSlider = !!document.querySelector('input[type=range]');
  const hasPick = !!document.querySelector('[aria-pressed]');
  if (/step|walk/.test(kind) && !hasStep) contract.push('declares step-through, has no next control');
  if (/sim|slider/.test(kind) && !hasSlider) contract.push('declares simulation, has no range input');
  if (/router|pick|tap/.test(kind) && !(hasPick || hasStep)) contract.push('declares a chooser, has nothing to choose');
  return {
    empty: ((bodyText.length < 200 && svgParts < 20) || headings === 0 || !title)
      ? { chars: bodyText.length, headings, svgParts, title: title || '(none)' } : null,
    placeholder: /replace me|untitled|lorem ipsum|your title|template|placeholder|TODO/i.test(title + ' ' + bodyText.slice(0, 600))
      ? (title + ' — ' + bodyText.slice(0, 80)).slice(0, 120) : null,
    contract,
  };
};`;

// Google Chrome on macOS, Chromium on Linux — try each, report which one actually ran
const BROWSERS = [
  ...(process.env.VIZ_CHROME ? [{ what: 'VIZ_CHROME', opts: { executablePath: process.env.VIZ_CHROME } }] : []),
  { what: 'channel:chrome', opts: { channel: 'chrome' } },
  ...['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
      '/snap/bin/chromium', '/Applications/Chromium.app/Contents/MacOS/Chromium']
    .filter(p => existsSync(p)).map(p => ({ what: p, opts: { executablePath: p } })),
];
let browser, launchedWith, lastErr;
for (const b of BROWSERS) {
  try { browser = await chromium.launch(b.opts); launchedWith = b.what; break; }
  catch (e) { lastErr = e; }
}
if (!browser) {
  console.error('✗ THE GATE DID NOT RUN — no usable browser on this host.\n  tried: ' +
    BROWSERS.map(b => b.what).join(', ') + '\n  ' + String(lastErr).split('\n')[0] +
    '\n  Install Chrome or Chromium, or set VIZ_CHROME to a binary. Never present an ungated page as verified.');
  process.exit(2);
}

const problems = [];
let exempted = 0, statesSeen = 0;
const proseSeen = new Set();   // every sentence a reader can reach, across all states
const note = (view, theme, kind, detail) => problems.push({ view, theme, kind, detail });

for (const v of VIEWS) {
  for (const theme of THEMES) {
    const ctx = await browser.newContext({ ...v, colorScheme: theme });
    const page = await ctx.newPage();
    const errs = [];
    page.on('console', m => { if (m.type() !== 'error') return;
      if (/Failed to load resource/i.test(m.text())) return;   // the URL comes from the listeners below
      errs.push(m.text()); });
    page.on('response', r => { if (r.status() >= 400 && !/favicon/i.test(r.url())) errs.push(r.status() + ' ' + r.url()); });
    page.on('requestfailed', r => { if (!/favicon/i.test(r.url())) errs.push('request failed: ' + r.url()); });
    page.on('pageerror', e => errs.push('uncaught: ' + String(e).split('\n')[0]));  // dropped in a rewrite, restored
    await page.addInitScript(MEASURE);
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(250);

    const struct = await page.evaluate(() => window.__vizStructure());
    if (struct.empty) note(v.name, theme, 'page-is-empty', struct.empty);
    if (struct.placeholder) note(v.name, theme, 'placeholder-content', struct.placeholder);
    if (struct.contract.length) note(v.name, theme, 'broken-promise', struct.contract);

    // ── measure at rest, then in every state a reader can reach
    const merged = { tiny: [], escaped: [], htmlTiny: [], lowContrast: [], ghost: [], smallTaps: [], unstyled: [], overflow: null };
    const dead = [];
    let shotN = 0;
    const take = async label => {
      // measure settled pixels: text caught mid-cross-fade reads as low-contrast and is not
      await page.evaluate(async () => {
        try { await Promise.race([
          Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))),
          new Promise(r => setTimeout(r, 800)),
        ]); } catch {}
      });
      const r = await page.evaluate(() => window.__vizMeasure());
      statesSeen++;
      exempted = Math.max(exempted, r.exempt);
      for (const k of ['tiny', 'escaped', 'htmlTiny', 'lowContrast', 'ghost', 'smallTaps', 'unstyled'])
        for (const item of r[k]) merged[k].push({ ...item, state: label });
      if (r.overflow && !merged.overflow) merged.overflow = { ...r.overflow, state: label };
      if (v.name === 'desktop' && theme === 'light') for (const t of r.prose) proseSeen.add(t);
      // one readable frame per state, on the surface the blind reader actually reads
      if (v.name === 'desktop' && theme === 'light' && shotN < STATE_SHOTS) {
        const slug = String(++shotN).padStart(2, '0') + '-' + label.replace(/[^a-z0-9]+/gi, '-');
        // frame 1 is the whole page (what a reader arrives at); the rest are viewport diffs,
        // because a tall near-identical page repeated ten times is unreadable
        await page.screenshot({ path: `${shots}/states/${slug}.png`, fullPage: shotN === 1 });
      }
    };
    await take('arrival');

    const nChoosers = await page.evaluate(() => document.querySelectorAll('[aria-pressed]').length);
    for (let i = 0; i < Math.min(nChoosers, 14); i++) {
      const changed = await page.evaluate(async i => {
        const els = [...document.querySelectorAll('[aria-pressed]')];
        const el = els[i]; if (!el) return null;
        const r = el.getBoundingClientRect(); if (!r.width || !r.height) return null;
        if (el.getAttribute('aria-pressed') === 'true') return 'already-selected';  // nothing to change
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') return null;  // a locked guess is not dead
      const fire = el => { if (typeof el.click === 'function') el.click();
        else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); };
        const before = document.body.innerText; fire(el);
        el.scrollIntoView({ block: 'center' });
        await new Promise(r => setTimeout(r, 120));
        return document.body.innerText !== before;
      }, i);
      if (changed === null) continue;
      if (changed === 'already-selected') { await take(`chooser ${i + 1} (already selected)`); continue; }
      if (changed === false) dead.push(`chooser #${i + 1} changed nothing`);
      await take(`chooser ${i + 1}`);
    }

    const hasNext = await page.evaluate(() => !!document.querySelector('#next,[data-next]'));
    if (hasNext) {
      for (let s = 1; s <= MAX_STEPS; s++) {
        const moved = await page.evaluate(async () => {
          const n = document.querySelector('#next,[data-next]');
          if (!n || n.disabled) return 'end';
          const before = document.body.innerText;
          if (typeof n.click === 'function') n.click();
          else n.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          n.scrollIntoView({ block: 'center' });
          await new Promise(r => setTimeout(r, 120));
          return document.body.innerText !== before ? 'moved' : 'stuck';
        });
        if (moved === 'end') break;
        if (moved === 'stuck') { if (s === 1) dead.push('next control changed nothing'); break; }
        await take(`step ${s + 1}`);
      }
    }

    const nSliders = await page.evaluate(() => document.querySelectorAll('input[type=range]').length);
    for (let i = 0; i < Math.min(nSliders, 8); i++) {
      const changed = await page.evaluate(async i => {
        const sl = [...document.querySelectorAll('input[type=range]')][i]; if (!sl) return null;
        const before = document.body.innerText;
        sl.dataset.vizWas = sl.value; sl.value = String(+sl.max);
        sl.dispatchEvent(new Event('input', { bubbles: true }));
        sl.scrollIntoView({ block: 'center' });
        await new Promise(r => setTimeout(r, 120));
        return document.body.innerText !== before;
      }, i);
      if (changed === null) continue;
      if (changed === false) dead.push(`slider #${i + 1} changed nothing`);
      await take(`slider ${i + 1} at max`);
      await page.evaluate(i => { const sl = [...document.querySelectorAll('input[type=range]')][i];
        if (sl && sl.dataset.vizWas !== undefined) { sl.value = sl.dataset.vizWas; sl.dispatchEvent(new Event('input', { bubbles: true })); } }, i);
    }

    if (merged.overflow) note(v.name, theme, 'horizontal-scroll', merged.overflow);
    if (merged.tiny.length) note(v.name, theme, 'text-too-small', merged.tiny.slice(0, 8));
    if (merged.escaped.length) note(v.name, theme, 'label-overflows-box', merged.escaped.slice(0, 8));
    if (merged.htmlTiny.length) note(v.name, theme, 'html-text-too-small', merged.htmlTiny.slice(0, 6));
    if (merged.lowContrast.length) note(v.name, theme, 'contrast-under-3to1', merged.lowContrast.slice(0, 6));
    if (merged.ghost.length) note(v.name, theme, 'invisible-text', merged.ghost.slice(0, 6));
    if (merged.smallTaps.length) note(v.name, theme, 'tap-target-under-40px', merged.smallTaps.slice(0, 8));
    if (merged.unstyled.length) note(v.name, theme, 'unstyled-svg', merged.unstyled.slice(0, 3));
    if (dead.length) note(v.name, theme, 'dead-control', [...new Set(dead)]);
    if (exempted > 8) note(v.name, theme, 'over-broad-exemption',
      `${exempted} text nodes exempted — data-viz-check="ignore" is for one deliberate specimen, not a wrapper`);
    if (errs.length) note(v.name, theme, 'console-error', [...new Set(errs)].slice(0, 4));

    await page.reload({ waitUntil: 'networkidle' });
    await page.screenshot({ path: `${shots}/${v.name}-${theme}.png`, fullPage: true });
    await ctx.close();
  }
}
await browser.close();

// ── slop lint: the sentence shapes that read as generated. Narrow on purpose — each rule is a
// shape a human editor would cut, not a style preference. Quote a specimen inside
// data-viz-check="ignore" when the page is about the pattern itself.
const SLOP = [
  // the negation must sit on the sentence's own verb, so "a context that is not yours. This is…" passes
  ['negation-flip', /(?:^|[.!?]\s+)(?:\S+\s+){0,3}?(?:is|are|was|were)(?: not|n't)\b[^.!?]{0,80}[.!?]\s+(?:It|That|This|They)(?:'s|'re| is| was| are| were)\b/],
  ['negation-flip', /(?:^|[.!?]\s+)(?:\S+\s+){0,3}?n['’](?:est|était|sont)\s+pas\b[^.!?]{0,80}[.!?]\s+(?:C['’]est|Ce sont|Il s['’]agit)\b/i],
  ['not-x-its-y', /\b(?:is|are|was|'s) not [^.,;:—–]{1,40}[,;—–]\s*(?:it|this|that|they)(?:'s|'re| is| are)\b/i],
  ['not-x-its-y', /\bce n['’]est pas [^.,;:—–]{1,40}[,;—–]\s*c['’]est\b/i],
  ['not-just', /\b(?:it's|it is|this is|that's|that is) not (?:just|only|merely|simply)\b/i],
  ['not-just', /\bce n['’]est pas (?:seulement|juste|simplement)\b/i],
  ['filler', /\b(?:at its core|put simply|simply put|at the end of the day|here's the thing|this is where it gets interesting|let's dive|it's worth noting|the real story is|au fond|en un mot|c['’]est là que ça devient intéressant)\b/i],
];
const slop = [];
for (const t of proseSeen) {
  for (const [rule, re] of SLOP) { const m = t.match(re);
    if (m) slop.push({ rule, text: t.slice(Math.max(0, m.index - 20), m.index + m[0].length + 20) }); }
  const dashes = (t.match(/—/g) || []).length;
  if (dashes >= 3 && t.length < 360) slop.push({ rule: 'em-dash-pileup', dashes, text: t.slice(0, 70) });
}
if (slop.length) note('desktop', 'light', 'slop-prose', slop.slice(0, 10));

console.log(JSON.stringify({ url, browser: launchedWith, shots, statesMeasured: statesSeen, exemptedTextNodes: exempted, problems }, null, 2));
const ex = exempted ? `  (${exempted} text nodes exempted via data-viz-check="ignore" — verify each is a deliberate specimen)` : '';
console.log(problems.length
  ? `\n✗ ${problems.length} problem(s) across ${statesSeen} measured states — look at ${shots}/phone-light.png first${ex}`
  : `\n✓ clean across ${VIEWS.length} viewports × ${THEMES.length} themes, ${statesSeen} interactive states measured${ex}`);
console.log(STATE_SHOTS
  ? `  ${shots}/states/ holds one frame per interactive state — give these to the blind reader, not just the arrival shot.`
  : '  state screenshots disabled (--state-shots 0): the blind reader will only see the arrival state.');
process.exit(problems.length ? 1 : 0);
