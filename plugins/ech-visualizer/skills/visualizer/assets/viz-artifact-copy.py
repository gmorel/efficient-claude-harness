#!/usr/bin/env python3
"""Emit an artifact-ready copy of a visualizer page (the Artifact wrapper supplies the skeleton).

This script does not read VIZ_DOCROOT; it takes a path.

    python3 viz-artifact-copy.py $VIZ_DOCROOT/foo.html   ->  prints viz-artifact-foo.html in the temp dir

Then publish that path, and stamp the returned URL back into the ORIGINAL with --stamp:

    python3 viz-artifact-copy.py $VIZ_DOCROOT/foo.html --stamp https://claude.ai/code/artifact/…
"""
import pathlib, re, sys, tempfile

src = pathlib.Path(sys.argv[1]).resolve()
text = src.read_text()

if "--stamp" in sys.argv:
    url = sys.argv[sys.argv.index("--stamp") + 1]
    text = re.sub(r'\n<meta name="viz-artifact"[^>]*>', "", text)
    text = text.replace('<meta name="viz-kind"',
                        f'<meta name="viz-artifact" content="{url}">\n<meta name="viz-kind"', 1)
    src.write_text(text)
    print(f"stamped {src.name} -> {url}")
    sys.exit(0)

# every sentence in its own div, so a comment on the Artifact can select one sentence
# an embedded copy is replaced by the current asset, so a fix to the splitter reaches every republish
js = (pathlib.Path(__file__).parent / "sentence-divs.js").read_text()
tag = f"<script data-sentence-divs>\n{js}</script>\n"
block = re.compile(r"<script data-sentence-divs>.*?</script>\n?", re.S)
if block.search(text):
    text = block.sub(lambda _: tag, text, count=1)
else:
    text = text.replace("</body>", tag + "</body>", 1) if "</body>" in text else text + "\n" + tag
    print("injected sentence-divs.js", file=sys.stderr)

out = pathlib.Path(tempfile.gettempdir()) / f"viz-artifact-{src.stem}.html"
out.write_text(re.sub(r"^<!doctype html>\s*\n", "", text, count=1, flags=re.I))
print(out)