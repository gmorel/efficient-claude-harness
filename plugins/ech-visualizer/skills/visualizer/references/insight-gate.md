# The insight gate

`viz-check.mjs` proves a page is not **broken**.
It cannot prove the page **teaches** anything — a diagram of the table of contents passes all six renders.
That failure is the one the whole skill exists to prevent, so it gets its own gate, run by a fresh pair of eyes instead of a script.

**The principle: you cannot grade your own visual.**
You know what you meant, so you read your own diagram and see the mechanism you already have in your head.
The only honest test is whether someone who has never seen the subject can reconstruct that mechanism from the picture alone.

## The protocol

**Phase 1 — the blind reader.**
Spawn a **blind reader** subagent with tool grant `Read` only, so it *cannot* go and read the source even if it wanted to.

Give it only the screenshot paths from the gate run and **nothing else**: not the source material, not your thesis, not this conversation.
Anchoring it destroys the test, so do not paste your intended message anywhere in its prompt, and tell it not to go looking for the source on disk.

**Give it every state, not just the arrival shot.**
`viz-check` writes `<shots>/states/` — frame 01 is the whole page as a reader meets it, and each later frame is the page after one interaction, centred on what changed.
Pass those paths.
A reader given only the arrival frame cannot see the panels behind a click, which on a router page is most of the content; that is how eleven of twelve panels once went unread by every gate at once.

For the arrival frame, slice it into 2–4 readable chunks if it is very tall (a 2000px-tall PNG is unreadable when downscaled).

Add an eighth question whenever the page has states:

> 8. **HIDDEN PAYLOAD** — Do the states beyond frame 01 pay the reader back, or repeat what the arrival state already said?
>    Name any state whose content is weaker than the click it costs, and say whether anything load-bearing is stranded behind a click a first-time reader would never make.

This is the question that catches a page whose most important item is filed last, behind nine clicks — a fault invisible to every other check, because each individual state renders perfectly.
The prompt, verbatim:

> You are a blind reader… Read these images in order, then answer, numbered and terse:
> 1. **MECHANISM** — in ONE sentence, what does this page teach about how something works?
>    State the causal claim, not the topic. "It's about X" is a failure. If there is none, NONE.
> 2. **HEADINGS TEST** — if someone had listed the source's section headings as boxes, would the result look substantially different? DIFFERENT or SAME-AS-HEADINGS, and why.
> 3. **NEW** — one specific thing this makes obvious that prose would not. Or NOTHING.
> 4. **EMPHASIS** — which single element is emphasized, and does the emphasis carry meaning?
> 5. **FALSIFIABLE** — one claim here that could turn out wrong, and what would reveal it.
>    If everything is unfalsifiable framing, say UNFALSIFIABLE.
> 6. **VERDICT** — SHIPS or DECORATION, plus the one change that would most improve what a reader learns.
> 7. **CAPTION MATCH** — for every graphic, chart or demo: does what it draws agree with the words next to it — direction, order, size, which item is highlighted, what the legend says? List each disagreement as "caption says X, picture shows Y". If they all agree, say ALL MATCH.
>
> Be adversarial. A page that looks handsome and teaches nothing is exactly what you are here to catch. Vagueness in your own answer 1 is evidence the page failed to transmit anything.

**Phase 2 — the comparison, done by you, not by the reader.**
Put its answer 1 beside the one-sentence mechanism you wrote before building (build step 1).
This is the whole gate:

| Blind sentence vs your thesis | Meaning | Do |
|---|---|---|
| Same causal claim, in its own words | the page transmitted | ship |
| Right topic, no causal claim | it looks informative and teaches nothing | rebuild the spine — you drew the subject, not the mechanism |
| A *different* mechanism | the composition emphasises the wrong thing | move the emphasis to the claim you meant |
| NONE, or SAME-AS-HEADINGS | decoration | do not ship; the format or the content is wrong |

A mismatch is never the reader's fault.
It is not a disagreement to argue with — it is the measurement.

## Fail rules

- **Answer 1 is vague or NONE** → the page does not ship, no matter how clean the renders are.
- **Answer 2 is SAME-AS-HEADINGS** → you drew the table of contents.
  Find the spine and start again; restyling will not fix it.
- **Answer 3 is NOTHING** → the visual is not earning its cost over a paragraph.
  Either find the thing only a picture can show, or write the paragraph and stop.
- **Answer 4 names decoration**, or nothing at all → nothing is emphasized, so everything reads as equally important, which is a list.
  Pick the gate, the risk, the irreversible step.
- **Answer 5 is UNFALSIFIABLE** → the page is a framing wearing a diagram's clothes.
  Add the number, the source, or the check that could prove it wrong.
- **Answer 7 lists any disagreement** → fix it before shipping; this is a defect, never a suggestion for the gap list.
  The reader cannot tell which of the two is true, and believes whichever it read last.
  Check the source to learn whether the picture or the words is wrong; do not just reword the caption to match the drawing.
  Caption match catches a curve drawn rising under a line that says it falls.
  It catches a flipped direction more reliably than a subtle shape; re-read captions for shape.

## Cost and when to skip

One cheap agent turn, once, at the end.
Run it on anything you will look at more than once, and on everything with an audience.
Skip it only for a genuinely disposable mid-conversation sketch — and then say in chat that it was skipped, rather than implying the page passed a gate it never saw.

Two blind readers disagreeing about answer 1 is itself a finding: the page is ambiguous about its own point.
Spawn a second when the first verdict surprises you.

**Stop rule.**
Ship when answer 1 matches your thesis and no fail rule fired.
Every reader will still offer an improvement — that goes on the page's gap list, not into another rewrite.
Two rounds maximum; the second only when the first failed.
Unbounded polish is how a one-shot page ends up shipping its last, ungated revision.

**One thing this gate cannot do:** it never checks whether the mechanism is *true*.
A confident, legible, well-emphasised page about a mechanism that does not exist passes both gates.
Provenance on the page is the only defence — see build step 6.
Answer 7 narrows this a little: it catches a page that contradicts *itself*, never one that is consistently wrong.