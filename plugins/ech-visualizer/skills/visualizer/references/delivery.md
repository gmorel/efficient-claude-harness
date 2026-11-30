# Delivery

A visual in the scrollback did not happen.
Every build lands **twice**: as a published Artifact (the link you hand over), and as a file in the viz docroot ($VIZ_DOCROOT, default ~/viz) (the offline copy).

## Publish it as an Artifact — this is what makes it work

The Artifact viewer **runs JavaScript**.
The local file preview does not: outside the project folder it renders a static snapshot with scripts stripped, so sliders sit dead and step players never advance.
A page whose whole point is manipulation is therefore only really delivered once it is an Artifact — and the link opens on a phone.

```bash
python3 ${CLAUDE_PLUGIN_ROOT}/skills/visualizer/assets/viz-artifact-copy.py $VIZ_DOCROOT/<slug>.html
# → ${TMPDIR:-/tmp}/viz-artifact-<slug>.html   (the doctype removed; the wrapper supplies the skeleton)
```

If your host offers an Artifact tool, publish that path, then stamp the URL back so the page and the index both know it:

```bash
python3 ${CLAUDE_PLUGIN_ROOT}/skills/visualizer/assets/viz-artifact-copy.py $VIZ_DOCROOT/<slug>.html \
  --stamp https://claude.ai/code/artifact/…
```

**Keep the same local path for every republish of a given page.**
Publishing from a new path creates a *second* artifact instead of updating the first, and the link you already gave out goes stale.

Even in the Artifact, the markup must stand on its own: render every load-bearing table, number and list into the HTML, and keep JS for the parts that move.
A page that is blank without scripts is one preview pane away from being nothing.

## The docroot

All pages live under **$VIZ_DOCROOT** (default `~/viz`).
Write each file there under a slug: `orchestrator-observers.html`, not `map.html`.

## Deliverables

The **Artifact URL** and the **docroot file** are the two deliverables you hand over.
The docroot file is the offline copy for file:// use; it is not something the reader must open separately if they have the Artifact link.

## Regenerate the index

The fix for "I never reopened them" is that everything ever built is one click away.

```bash
python3 ${CLAUDE_PLUGIN_ROOT}/skills/visualizer/assets/viz-index.py
```

It scans the docroot, reads each file's `<title>` and its `<meta name="viz-kind">` / `<meta name="viz-subject">`, and rewrites `index.html` newest-first.
Put those two meta tags in every page you build.
Run it after every build.
When asked what pages exist, read `index.html` and list it in the reply.

## Verify before claiming

Never report a visual as built without the gate passing **in this session**.

```bash
node ${CLAUDE_PLUGIN_ROOT}/skills/visualizer/assets/viz-check.mjs $VIZ_DOCROOT/<slug>.html --shots ${TMPDIR:-/tmp}/viz-check
```

It launches the installed Google Chrome through `playwright-core` (set `VIZ_PLAYWRIGHT` to its `index.mjs`; no browser download) and emulates a real iPhone, an iPad and a desktop, each in light and dark.
It exits non-zero and prints JSON naming every offender:

| Check | Why it exists |
|---|---|
| page-level horizontal scroll | a grid child at `min-width:auto` widens the page; unusable on a phone |
| SVG text under ~9 effective px | font-size × (rendered width ÷ viewBox width) — invisible in the source, unreadable on screen |
| label wider than its box | the classic overflow you only see rendered |
| console errors / non-favicon 4xx | a broken build that still looks fine above the fold |
| tap target under 40px | rails and sliders that cannot be hit with a thumb |
| dead control | the next button or the first slider changed nothing in the DOM |

**What it does not cover** — say so rather than implying full coverage: animation and timing, focus order and screen readers, print, right-to-left, widths *between* the three it samples, anything needing more interaction than one click of the next control and one drag of the first slider, and — most importantly — whether a single word on the page is true.

**When it cannot run at all** it exits 2 with `THE GATE DID NOT RUN`.
That is not a pass.
The host needs Google Chrome plus a one-time install:

```bash
mkdir -p ~/.local/lib/viz-check && cd ~/.local/lib/viz-check && npm i playwright-core@1.62.1
export VIZ_PLAYWRIGHT="$HOME/.local/lib/viz-check/node_modules/playwright-core/index.mjs"
```

`~/.local/lib` is outside a skills backup, so a restored machine may have the skill and not the gate.

Fix, re-run, and **then look at `${TMPDIR:-/tmp}/viz-check/phone-light.png`**.
The gate proves the page is not broken; only your eyes prove it is good.
A serving URL beats a `file://` path when the page fetches nothing — `python3 -m http.server 8899 --directory $VIZ_DOCROOT`.

## Other surfaces

- **Shareable link** — publish the same file as an Artifact only when the reader asks for something to send.
  A page for an outside audience is a different job with a different bar, not this skill's.
- **Inline widget** (`show_widget`) — only for something genuinely disposable mid-conversation.
  It dies with the session, so it is never the home of a real artefact.

## Self-contained, always

One file.
No CDN, no import, no external font, no fetch.
It must open from `file://`, survive a strict CSP, work on a plane, and still render in two years.
Embed anything you need as a data URI.
This is not a style preference — it is why the file is still useful next month.