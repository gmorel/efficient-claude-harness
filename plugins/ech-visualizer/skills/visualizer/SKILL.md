---
name: visualizer
description: Turn a topic, document, system or codebase into a thing you can look at and manipulate - a mind map, a step-through mechanism, a slider-driven simulation, an interactive explainer - built as one self-contained HTML file. Use when the answer would otherwise be prose the reader scrolls past: "explain how X works", "help me understand/remember this", "make a mind map", "visualize this", "diagram it", "what happens if I change X", "walk me through", "make it visual", "I'm lost", or any request to digest a paper, spec, architecture, algorithm or diff. Default to it for explanation requests instead of waiting to be asked.
---

# Visualizer

**The default output for "explain X" is a visual, not prose.**
If you are about to write six paragraphs explaining a mechanism, stop and build the thing instead.
A wall of text is a failure mode, not a fallback.

## The bar

A visual ships only if it passes all six.
These are the exact failures this skill exists to kill.

1. **It answers a "why does it do that" question**, not "what are the headings".
   A diagram that restates the table of contents is decoration.
   Before building, write down in one sentence the mechanism the reader will understand afterwards that they did not before.
   If you cannot, you do not understand the thing yet - read more, do not draw.
2. **It is manipulable where the topic has a variable or a time axis.**
   A quantity, a tradeoff, a rate, a threshold, a sequence: build the slider or the step player.
   Static composition is for pure structure - what is made of what, who owns what.
3. **It is hand-composed, not generated slop.**
   No Mermaid, no CDN, no library.
   The one exception is `archify`, which is a *solver*, not a template: it routes topology orthogonally and refuses to emit a diagram that fails its own nine checks.
   Use it for structure, embed its SVG, and keep the page yours - `references/archify.md`.
   Inline SVG or DOM built from a data list at the top of the file.
   Colour carries exactly one meaning and the caption says which.
   One element deliberately looks different - the gate, the risk, the surprising step.
   Everything equally weighted is a list wearing a diagram costume.
4. **It is findable next week.**
   Published as an Artifact, written to the viz docroot ($VIZ_DOCROOT, default ~/viz), listed in the index.
   A visual that lives in the scrollback did not happen.
5. **It is built as a pyramid** - hook, conclusion, detail, then the raw cases.
   Never make the reader read an argument to reach a conclusion.
   See the next section; it is a gate, not a suggestion.
6. **It is built on a number that has already survived its controls - never on a raw one.**
   A measurement page is built only after actor, eligibility, covariate, concurrent-change checks, and a held comparison window - not on a headline delta alone.
   A "no change / move on" verdict gets **no page at all** - three lines in chat is the deliverable; a page for it is decoration by definition.

## Shape: the pyramid

Every page, whatever the format, is four bands in this order.
The order is not negotiable - the reader reads top-down once and acts on what they found.
An artefact that buries its verdict under its evidence has failed even when every number in it is right.

| Band | Length | Contains | Never contains |
|---|---|---|---|
| **1 · Hook** | one line | the signal, stated flat | setup, context, "this page explores…" |
| **2 · Conclusion** | 2-4 sentences | what is true and what to do about it | the reasoning that got there |
| **3 · Detail** | the body | the mechanism, on ONE real example, simplified | a second example competing for attention |
| **4 · Real cases** | only if needed | the full, unsimplified evidence | anything load-bearing that band 2 omitted |

Rules that make it hold:

- **Each band must survive being read alone.**
  Most days the reader stops at band 2.
  If stopping there leaves them with the wrong idea, band 2 is wrong - not their reading.
- **Interactivity lives in band 3, never above band 2.**
  The slider or step player is how the mechanism is taught, not how the conclusion is discovered.
  A page whose verdict only appears after four clicks has no conclusion.
- **A number the page is about to demolish must never be the hero alone.**
  Put the verdict in the same visual unit as the number - the same line, the same card.
  This is a real defect caught by a blind reader: a giant "+24 points" that the page went on to prove was an artefact, read by a skimmer as the finding.
  Big type is an endorsement whatever the caption says elsewhere.
- **Band 3 gets one example, and it is simplified on purpose.**
  Two half-explained cases teach less than one carried all the way through.
  Extra cases go in band 4, or nowhere.
- **The gap list is not band 4.**
  What the page cannot answer belongs immediately after the conclusion it qualifies, not in a box at the bottom that nobody reaches.
- **The arrival state is bands 1 and 2.**
  The blind reader sees only that state, and so does the reader.
  If the screenshot of the top of the page does not carry the conclusion, the pyramid is upside down.

## Route

Pick by what the reader must end up able to do.
When two fit, build the one that can be manipulated.

| The ask | Format | Load |
|---|---|---|
| Digest a paper / spec / manual / notes, and remember it | **Mind map** - thesis at centre, radial, collapsible | `references/formats.md` |
| "How does X work" - algorithm, protocol, request path, code path | **Step-through** - one scene at a time, prev/next, state visible | `references/formats.md` |
| "What happens if" - a rate, a threshold, a cost, a tradeoff | **Simulation** - sliders, live recompute, the curve moves | `references/formats.md` |
| "How is this put together" - architecture, infrastructure, pipeline, sequence, state machine | **archify draws it, you wrap it** - typed JSON compiled to a validated orthogonal diagram, embedded in a page that carries the TL;DR and the provenance | `references/archify.md` |
| A structure archify has no type for - a mind map, a bespoke composition | **Annotated map** - one composed SVG, callouts on the edges | `references/formats.md` |
| Compare options, make a decision | **Decision cards** - claim in bold, cost underneath, one recommended | `references/formats.md` |
| Numbers over time or across categories | **Chart** - use a charting skill if one is installed for palette and form | charting skill |
| A diagram inside a document you are already writing | that is inline documentation design, not this skill | — |

The moment the artefact is for someone else - a client, a colleague, an executive, anyone who will be handed it - that is a different job with a different bar.
Do not quietly switch modes; say which one you are in.

**Language: match the source.**
French document, French labels.
English paper, English labels.
Terms must match what they will read next.

## One-shot is the contract

The reader does not review drafts.
They open the page and read it, once, and act on what it says.
So the loop that would normally be theirs runs inside your turn instead, and it is not optional:

```
extract the spine → build → viz-check → fix → blind reader → fix → viz-check again → ship
```

Take the time this needs.
**Stop when all three hold**, not before and not after:

1. `viz-check.mjs` exits 0 on the build you are actually shipping.
2. The blind reader's one-sentence mechanism matches the one you wrote in step 1.
3. None of its fail rules fired (see `references/insight-gate.md`).

Any further suggestion it makes goes into the page's own gap list, **not** into another rewrite.
A reader will always find something; treating every suggestion as a defect never converges, and the last unreviewed rewrite is the one that ships broken.
Two reader rounds is the ceiling — the second only when the first failed.

If a gate could not run — no Chrome, no `playwright-core`, no usable browser on the host — say so in the reply in plain words.
**Never present an ungated page as verified.**

## Build

0. **Open with the TL;DR — the page answers itself before any scrolling.**
   A block marked `data-tldr`, above every section, carrying the *conclusion*: what is true, what it means, what to do.
   Not "this page explains X" — that is a table of contents with better manners.
   Three to five lines, the load-bearing number in bold, and the one thing to act on.
   Assume it is the only part read.
   The gate fails a page without it, one under 100 characters, or one sitting below the first section.

1. **Extract the spine before drawing.**
   One thesis, one mechanism, or one variable set.
   For a document, the centre is the *argument*, never the title - methods and results ladder up to it.
   For code, read the real files; a map of what you assumed is worse than no map.
   **Then write bands 1 and 2 as plain sentences, before any markup** - if the conclusion will not compress into four sentences you do not have one yet, and the page will hide that behind decoration.
2. **Write the data list first**, as a `const` at the top of the file.
   Layout is computed from it.
   Never hand-place coordinates - the next content change must be a one-line edit.
3. **Progressive disclosure.**
   Depth 1 and 2 open, deeper collapsed.
   Nodes are ~6 words.
   If a node needs a sentence, the node is wrong; put the sentence in the tooltip or the detail pane.
4. **Move only what carries meaning.**
   Animation earns its place when it shows a *change* the eye would otherwise have to reconstruct: what moved between two steps, which path the data took, how a value climbs as a slider turns.
   Cross-fade a panel that swapped, draw an arrow along its own path, pulse the node that just became active.
   Never animate on arrival for decoration, never auto-play a sequence — the reader owns the clock.
   Every animation needs `@media (prefers-reduced-motion: reduce)`, which the gate enforces.
   Snippets in `kit.md`.
4b. **Where the mechanism holds a surprise, make the reader guess first.**
   One predict-then-reveal before the slider or step that proves it: three options, one of them the common misconception, the verdict stated in words, the reason each wrong option is tempting.
   Ask about what the TL;DR does not already give away — the size of the effect, the step that behaves unexpectedly.
   Skip it when nothing is counter-intuitive; a guess with an obvious answer is a toll, not a lesson.
   Snippet and rules: `kit.md` → *Predict, then reveal*.

5. **Cross-links.**
   The value of a map is the edges the source never draws - the branch that contradicts another, the shared dependency.
   Draw them dashed, in a different colour.
6. **Every load-bearing claim carries its provenance — the gates do not check truth.**
   `viz-check` proves it renders; the blind reader proves it teaches.
   Neither can tell whether the thing it teaches is *true*, and a page that renders beautifully and reads clearly is exactly how a wrong fact gets believed.
   So: re-read each source in this session, put a `<meta name="viz-sources">` and a visible sources line on the page, and mark every number as measured or modelled in the sentence itself.
   A number with no source is either sourced or cut.

7. **Name the gaps.**
   Every map ends with the three questions the source never answers.
   This is the highest-value section and the honesty rail; do not skip it and do not pad it to three if there are two.
8. **Run the gate.
   It is not optional.**

   ```bash
   node ${CLAUDE_PLUGIN_ROOT}/skills/visualizer/assets/viz-check.mjs <file-or-url> --shots ${TMPDIR:-/tmp}/viz-check
   ```

   Playwright drives real Chrome across phone / tablet / desktop × light / dark and fails on the things that make a page unreadable rather than merely ugly: page-level horizontal scroll, text rendering under ~9 effective pixels (SVG type shrinks with the viewBox — this is the one you will never catch by eye), labels painted outside their box, console errors, tap targets under 40px, a step button or slider that changes nothing, and the sentence shapes that read as generated (`slop-prose`: "it is not X. It is Y", "it's not just", filler openers, a pile-up of em-dashes, in English and French).
   A page that quotes such a sentence on purpose wraps the quote in `data-viz-check="ignore"`.
   **Exit 0 or it is not done.**

9. **Run the insight gate — the one the script cannot run.**
   A diagram of the table of contents passes all six renders.
   So before shipping, spawn a **blind reader**: a fresh-context subagent that sees only the screenshots — never your thesis, never the source — and must state in one sentence what mechanism the page teaches.
   Then put its sentence beside the one you wrote in step 1.
   **If they do not match, the page failed**, however clean it renders, and the mismatch is the measurement, not an opinion to argue with.
   It also checks that every graphic agrees with its own caption — a curve that climbs under a line that says it falls — which is the one kind of wrong the page can show about itself.
   Protocol, prompt and fail rules: `references/insight-gate.md`.
   Spawn it as a subagent whose tool grant is `Read` alone so the blindness is enforced rather than merely requested.
   You cannot grade your own visual — you already know what you meant, so you see it whether or not it is on the page.

Code kit - theme tokens, radial layout maths, scene player, pan/zoom, slider engine, the verification loop: `references/kit.md`.
Runnable starting file: `assets/shell.html`.

## Deliver

Two deliverables, always both: the Artifact URL and the file in the viz docroot ($VIZ_DOCROOT, default ~/viz).

1. **Artifact — this is what makes the page *work*:**
   the Artifact viewer runs JavaScript, so sliders, step players and animation are live, and the link opens on a phone.
   If your host offers an Artifact tool, publish the artifact-ready copy with it (`python3 ${CLAUDE_PLUGIN_ROOT}/skills/visualizer/assets/viz-artifact-copy.py <file>` strips the doctype the wrapper supplies), then stamp the returned URL back into the page as `<meta name="viz-artifact" content="…">` so the index can link it.
   The copy also carries `assets/sentence-divs.js`, which puts every sentence in its own `<div class="s">` so comments can target one sentence.
   `shell.html` already inlines it; the gate fails prose without it.
2. **Write `<slug>.html` into $VIZ_DOCROOT** and regenerate the index, for the offline, file://, still-there-in-two-years copy.

Index regeneration and the full flow: `references/delivery.md`.

Then in chat: **three lines maximum** - what it shows, the one thing that surprised you while building it, and where the two deliverables live.
Never restate the content in prose; that is the failure this skill exists to prevent.

## Offer, do not impose

After a map or an explainer, offer in one line: recall questions, an analogy from material in the conversation, or spaced review prompts.
Build it only if they say yes.
`references/formats.md` has the shape.