#!/usr/bin/env python3
"""Rebuild index.html in $VIZ_DOCROOT (default ~/viz), newest first."""
import html, os, pathlib, re, sys, tempfile, time

ROOT = pathlib.Path(
    sys.argv[1] if len(sys.argv) > 1
    else os.path.expanduser(os.environ.get("VIZ_DOCROOT") or "~/viz")
)
ROOT.mkdir(parents=True, exist_ok=True)

def meta(text, name):
    m = re.search(r'<meta\s+name=["\']%s["\']\s+content=["\'](.*?)["\']' % name, text, re.I | re.S)
    return m.group(1).strip() if m else ""

rows = []
for f in sorted(ROOT.glob("*.html"), key=lambda p: p.stat().st_mtime, reverse=True):
    if f.name == "index.html":
        continue
    head = f.read_text(errors="replace")[:8000]
    t = re.search(r"<title>(.*?)</title>", head, re.I | re.S)
    rows.append({
        "file": f.name,
        "title": html.unescape(t.group(1).strip()) if t else f.stem,
        "kind": meta(head, "viz-kind") or "page",
        "subject": meta(head, "viz-subject"),
        "when": time.strftime("%Y-%m-%d", time.localtime(f.stat().st_mtime)),
        "artifact": meta(head, "viz-artifact"),
    })

cards = "\n".join(
    f'<a class="c" href="./{html.escape(r["file"])}"><span class="k">{html.escape(r["kind"])}</span>'
    f'<b>{html.escape(r["title"])}</b><span class="s">{html.escape(r["subject"])}</span>'
    f'<span class="d">{r["when"]}'
    + (f' · <a href="{html.escape(r["artifact"])}">artifact (JS runs)</a>' if r["artifact"] else ' · local only')
    + '</span></a>' for r in rows) or '<p class="s">Nothing built yet.</p>'

_html = f"""<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Visualizer index</title>
<style>:root{{--bg:#faf9f5;--panel:#fff;--ink:#141413;--muted:#6b6862;--line:#e3e0d8;--accent:#cc785c}}
@media (prefers-color-scheme:dark){{:root{{--bg:#181715;--panel:#221f1d;--ink:#f2efe7;--muted:#a09a90;--line:#332f2b;--accent:#e08a67}}}}
body{{margin:0;padding:30px 26px 60px;background:var(--bg);color:var(--ink);
font:15px/1.55 ui-sans-serif,-apple-system,system-ui,sans-serif}}
h1{{font-size:22px;margin:0 0 18px;max-width:1080px;margin-inline:auto}}
.g{{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px;max-width:1080px;margin:0 auto}}
.c{{display:block;text-decoration:none;color:inherit;background:var(--panel);border:1px solid var(--line);
border-top:3px solid var(--accent);border-radius:11px;padding:14px 16px}}
.c:hover{{border-color:var(--accent)}}
.k{{font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--accent)}}
b{{display:block;font-size:15px;margin:4px 0}} .s{{display:block;font-size:13px;color:var(--muted)}}
.d{{display:block;font-size:11px;color:var(--muted);margin-top:8px}}</style>
<h1>Visualizer &mdash; {len(rows)} page{'s' if len(rows) != 1 else ''}</h1>
<div class="g">{cards}</div>
"""

# write to a temp file in the same directory, then rename over the target: atomic, and it
# replaces a symlink rather than writing through it (another process shares this docroot)
_fd, _tmp = tempfile.mkstemp(dir=ROOT, prefix=".index-", suffix=".html")
with os.fdopen(_fd, "w") as _fh:
    _fh.write(_html)
os.replace(_tmp, ROOT / "index.html")
print(f"{ROOT/'index.html'}: {len(rows)} entries")