# ech-visualizer

The `visualizer` skill turns a topic into one self-contained HTML page with a manipulable diagram, with an optional browser gate before calling a page verified.

```
/plugin install ech-visualizer@efficient-claude-harness
```

Set `VIZ_DOCROOT` to where built pages and the rebuilt `index.html` should live (default `~/viz`).
`assets/viz-index.py` scans that directory and writes `index.html` there, newest first.
`assets/viz-artifact-copy.py` takes a path to one page and prepares an artifact-ready copy.

The gate is optional and needs `playwright-core` plus Google Chrome or Chromium.
Point `VIZ_PLAYWRIGHT` at the `index.mjs` of the install, or install `playwright-core` where Node resolves it:

```
mkdir -p ~/.local/lib/viz-check && cd ~/.local/lib/viz-check && npm i playwright-core@1.62.1
export VIZ_PLAYWRIGHT="$HOME/.local/lib/viz-check/node_modules/playwright-core/index.mjs"
```

Without the gate, the skill says so and never presents a page as verified.
Nothing in this plugin makes a network call on its own; `viz-check` only loads the page path or URL you name.
`archify` is an optional third-party skill for some diagram topologies; it is not shipped here.

From the repository root:

```
node scripts/run-plugin-tests.mjs plugins/ech-visualizer
```