# Code kit

Everything below is dependency-free and belongs inline in the one file. Start from
`assets/shell.html` — it already contains the tokens, the pan/zoom, the player and a working
radial map — and replace the data list.

## Theme tokens

Define the full light palette on bare `:root`, then override only what changes. Never let a
colour exist solely inside a media query.

```css
:root{
  --bg:#faf9f5; --panel:#fff; --ink:#141413; --muted:#6b6862; --line:#e3e0d8;
  --accent:#cc785c;            /* one warm accent, used for emphasis only */
  --accent2:#3f6f7d;           /* second meaning: cross-links, external systems */
  --warn:#b4531f; --ok:#4d7c52;
  --shadow:0 1px 2px rgba(0,0,0,.05),0 8px 24px rgba(0,0,0,.06);
}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){
  --bg:#181715; --panel:#221f1d; --ink:#f2efe7; --muted:#a09a90; --line:#332f2b;
  --accent:#e08a67; --accent2:#7fb2c2; --warn:#e2925c; --ok:#87b78d;
  --shadow:0 1px 2px rgba(0,0,0,.4),0 8px 24px rgba(0,0,0,.35);
}}
:root[data-theme="dark"]{ /* repeat the dark block so an explicit toggle wins both ways */ }
body{background:var(--bg);color:var(--ink);margin:0;
  font:15px/1.55 ui-sans-serif,-apple-system,"Segoe UI",system-ui,sans-serif;}
```

In SVG use `fill="var(--ink)"` etc. — CSS variables cascade into inline SVG.

## Radial layout — mind maps

Wedge per subtree proportional to its visible leaf count, so dense branches get room.

```js
function layout(root, ringGap = 170){
  const leaves = n => (n.collapsed || !n.children?.length)
      ? 1 : n.children.reduce((s,c)=>s+leaves(c),0);
  (function place(n,a0,a1,depth){
    n.angle=(a0+a1)/2; n.r=depth*ringGap;
    n.x=Math.cos(n.angle)*n.r; n.y=Math.sin(n.angle)*n.r;
    if(n.collapsed||!n.children?.length) return;
    const total=leaves(n); let a=a0;
    for(const c of n.children){ const span=(a1-a0)*leaves(c)/total; place(c,a,a+span,depth+1); a+=span; }
  })(root,-Math.PI,Math.PI,0);
  return root;
}
// edge: quadratic curve that leaves the parent along its own radius
const edge=(p,c)=>`M${p.x},${p.y} Q${(p.x+c.x)/2},${(p.y+c.y)/2} ${c.x},${c.y}`;
```

Labels on the left half must not read upside down:

```js
const flip = Math.cos(n.angle) < 0;
// transform: rotate to the radius, then rotate 180° and anchor="end" when flipped
`translate(${n.x},${n.y}) rotate(${n.angle*180/Math.PI}${flip?') rotate(180':''})`
```

Re-layout and re-render on every collapse toggle. Do not animate positions on the first paint;
animate only on toggle (`transition:transform .28s cubic-bezier(.4,0,.2,1)`).

## Pan and zoom

Zoom about the cursor: the world point under the pointer must not move.

```js
let vt={x:0,y:0,k:1};
const apply=()=>g.setAttribute('transform',`translate(${vt.x},${vt.y}) scale(${vt.k})`);
svg.addEventListener('wheel',e=>{
  e.preventDefault();
  const r=svg.getBoundingClientRect(), mx=e.clientX-r.left, my=e.clientY-r.top;
  const k=Math.min(4,Math.max(.2, vt.k*Math.exp(-e.deltaY*0.0015)));
  vt.x=mx-(mx-vt.x)*k/vt.k; vt.y=my-(my-vt.y)*k/vt.k; vt.k=k; apply();
},{passive:false});
let drag=null;
svg.addEventListener('pointerdown',e=>{drag={x:e.clientX-vt.x,y:e.clientY-vt.y};svg.setPointerCapture(e.pointerId);});
svg.addEventListener('pointermove',e=>{if(drag){vt.x=e.clientX-drag.x;vt.y=e.clientY-drag.y;apply();}});
svg.addEventListener('pointerup',()=>drag=null);
```

Always ship a **reset view** button and a **fit to content** on load — a user who loses the graph
off-screen closes the tab.

## Step player

```js
const STEPS=[{t:'Request arrives',d:'…',state:{queue:1,worker:'idle'}}, /* … */];
let i=0;
function go(n){
  i=Math.max(0,Math.min(STEPS.length-1,n));
  render(STEPS[i], i, i>0?STEPS[i-1]:null);   // pass the previous step to diff the state
  history.replaceState(null,'','#s'+i);
  rail.querySelectorAll('.tick').forEach((el,k)=>el.classList.toggle('on',k<=i));
}
addEventListener('keydown',e=>{
  if(e.key==='ArrowRight'||e.key===' ') {e.preventDefault(); go(i+1);}
  if(e.key==='ArrowLeft') go(i-1);
});
go(+(location.hash.match(/#s(\d+)/)?.[1]||0));
```

In `render`, mark every state key whose value differs from the previous step with a `.changed`
class. The highlight on the diff is what makes the step land.

## Slider engine

```js
const P={rate:12,cap:500,months:24};            // one object, the single source of truth
function bind(id,key,fmt=v=>v){
  const el=document.getElementById(id), out=document.getElementById(id+'-v');
  el.value=P[key]; out.textContent=fmt(P[key]);
  el.addEventListener('input',()=>{P[key]=+el.value; out.textContent=fmt(P[key]); draw();});
}
function draw(){ /* pure function of P → SVG path + numbers + one interpreted sentence */ }
```

- `input`, never `change`.
- Recompute the whole picture from `P`. No incremental patching; it desyncs.
- Plot from a points array and build the path with `points.map((p,i)=>(i?'L':'M')+p.x+','+p.y).join('')`.
- Annotate the crossing / saturation / rank-flip point as a marked dot with a label.
- Presets: `Object.assign(P,{rate:30,cap:200}); syncInputs(); draw();`

## Predict, then reveal

The reader commits to a guess before the page shows the answer. A wrong guess is remembered
far better than a right answer read passively, and the tempting wrong option is where the
common misconception lives, so one widget does both jobs.

```html
<div class="predict" data-predict>
  <p class="q">You double the cache size. What happens to the miss rate?</p>
  <div class="opts" role="group" aria-label="Your guess">
    <button aria-pressed="false" data-k="half">It halves</button>
    <button aria-pressed="false" data-k="small">It drops a little</button>
    <button aria-pressed="false" data-k="same">No change</button>
  </div>
  <p class="verdict" aria-live="polite">Pick one before reading on.</p>
</div>
```

```js
const PREDICT={answer:'small',
  why:{half:'The intuition most people have: miss rate scales with size. It does not; only the tail of rarely-hit keys moves.',
       small:'Right. The hot keys already fit, so the extra space only catches the long tail.',
       same:'It does move, just less than you would expect: the long tail still gains.'}};
document.querySelectorAll('[data-predict] [data-k]').forEach(b=>b.addEventListener('click',()=>{
  const box=b.closest('[data-predict]'), k=b.dataset.k, ok=k===PREDICT.answer;
  box.querySelectorAll('[data-k]').forEach(x=>{x.setAttribute('aria-pressed',x===b);
    x.classList.toggle('is-answer',x.dataset.k===PREDICT.answer);});
  box.querySelector('.verdict').innerHTML=(ok?'<b>✓ Right.</b> ':'<b>✗ Not quite.</b> ')+PREDICT.why[k];
  box.dataset.revealed='1';   // CSS can now show the chart or number that proves it
}));
```

- **Ask about the part the TL;DR does not already give away.** The TL;DR states the conclusion,
  so a guess about the conclusion is a guess the reader has already been told. Ask about the
  consequence, the size of the effect, or the surprising step inside the mechanism.
- **The wrong option is the misconception, and its `why` says why it is tempting.** An option
  nobody would pick teaches nothing.
- **State the verdict in words, never colour alone**, and mark the right option on any guess.
- **Every option stays clickable after the guess.** The reader can change their mind and read the
  other explanations. A disabled option also reads to `viz-check` as a control that changed
  nothing.
- **One per page, maybe two.** It costs the reader a click and a thought. Put it in band 3, just
  before the slider or step that proves the answer.

## The TL;DR block

```html
<section data-tldr class="tldr">
  <p class="lede"><b>The conclusion, stated.</b> Not the subject — the finding.</p>
  <p>The number that matters, in bold, with its unit and whether it is measured or modelled.</p>
  <p class="act">What to do about it, or what would change it.</p>
</section>
```

```css
.tldr{background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--accent);
  border-radius:13px;padding:17px 20px;box-shadow:var(--shadow);margin:0 0 22px}
.tldr .lede{font-size:19px;line-height:1.35;margin:0 0 9px;letter-spacing:-.01em}
.tldr p{margin:0 0 8px;font-size:14.5px} .tldr p:last-child{margin:0}
.tldr .act{color:var(--muted);font-size:13.5px}
```

## Motion that carries meaning

Animate the **change**, never the arrival. Three that earn their keep:

```css
/* 1 · a panel that swapped content — cross-fade so the eye knows it moved */
.fade-swap{animation:fade .22s cubic-bezier(.4,0,.2,1)}
@keyframes fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}

/* 2 · an arrow drawing itself along its own path — shows direction, not just connection */
.flow.draw{stroke-dasharray:var(--len);stroke-dashoffset:var(--len);animation:draw .5s ease forwards}
@keyframes draw{to{stroke-dashoffset:0}}

/* 3 · the node that just became active */
.b.now rect{animation:pulse .5s ease}
@keyframes pulse{0%{stroke-width:1.6}45%{stroke-width:4}100%{stroke-width:2.4}}

@media (prefers-reduced-motion: reduce){
  *,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;
    transition-duration:.01ms!important;scroll-behavior:auto!important}
}
```

Re-trigger a CSS animation on an element that is not being replaced:
`el.classList.remove('fade-swap'); void el.offsetWidth; el.classList.add('fade-swap');`
For a path, set `--len` from `path.getTotalLength()` so the dash matches the real geometry.

The gate fails any page that defines motion without the reduced-motion block. Never auto-play a
sequence: the reader owns the clock, and a diagram that moves on its own is a video.

## Embedding a diagram made somewhere else

An SVG lifted out of another page brings its geometry and leaves its stylesheet behind. Classes
resolve to nothing, fills fall back to black, and the page still passes every check that measures
text size, contrast and controls, because the text is there, correctly sized, on top of a slab.
The gate now fails this as `unstyled-svg` when most shapes compute to pure black with no `fill`
attribute of their own.

Prefer a **capture**: screenshot the source page with its own CSS intact, embed the PNG as a data
URI, and write `alt` text that names the actual topology, not "diagram". Then link the live
original. An image cannot lose its stylesheet.

## Accessibility and print

- `role="img"` + `aria-label` on any SVG that carries meaning; `<title>` inside it too.
- Everything reachable by keyboard: sliders are native inputs, collapse toggles are `<button>`.
- `figure{overflow-x:auto}` and `svg{min-width:820px;width:100%;height:auto}` — scroll, never
  squash. **Then add `.grid > * { min-width:0 }`**: grid and flex children default to
  `min-width:auto`, so a `min-width` SVG silently widens its column and the whole page scrolls
  sideways on a phone. This is the single most common way a good page ships broken.
- `:root{color-scheme:light}` and `color-scheme:dark` in the dark block, or native controls
  (sliders, scrollbars) keep the OS palette and look wrong in the other theme.
- Support `?theme=light` / `?theme=dark` via
  `document.documentElement.dataset.theme=new URLSearchParams(location.search).get('theme')`,
  and write the dark rules as `:root:not([data-theme="light"]),:root[data-theme="dark"]`. It
  costs one line and lets the verification pass force either palette.
- `@media print{ .controls{display:none} }` and make the default state show the whole structure.

## Verification loop

```bash
node ${CLAUDE_PLUGIN_ROOT}/skills/visualizer/assets/viz-check.mjs <file-or-url> --shots ${TMPDIR:-/tmp}/viz-check
```

Real Chrome via Playwright, three viewports × two themes, exit 1 on anything unreadable. Two
findings from its first run that no amount of squinting had caught:

- **SVG text scales with the viewBox.** A 980-wide viewBox rendered into an 824px column shows
  your 10.5px caption at 8.7 real pixels. Size SVG type for the *rendered* width, and give
  narrow screens a second coordinate set (`m:[x,y,w,h]` per node, a portrait viewBox, larger
  font sizes) rather than letting one layout shrink.
- **Clip every label to its box** instead of trusting a character estimate:
  ```js
  const clip=t=>{let s=t.textContent;
    while(t.getComputedTextLength()>maxw&&s.length>5){s=s.slice(0,-2);t.textContent=s+'…';}};
  ```

A figure that is *deliberately* unreadable — a specimen demonstrating the failure — opts out with
`data-viz-check="ignore"`. The run then prints how many text nodes were exempted, so an escape
hatch can never quietly become a way of passing.

Then open `${TMPDIR:-/tmp}/viz-check/phone-light.png`.
Green means not broken; it does not mean good — for that, run the blind reader in `insight-gate.md`.
