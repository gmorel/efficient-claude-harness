# Formats

Six shapes.
Pick by what the reader must end up able to DO, then build the manipulable version if the topic has a variable or a time axis.

---

## 1. Mind map — for digesting a document and remembering it

**Centre is the thesis, never the title.**
A paper's title is a label; its thesis is the claim it is trying to make you believe.
Methods, results and caveats ladder up to that claim.
If you put the title in the middle you have redrawn the table of contents, which is the decoration failure.

- Branches group by **actual relationship**, not by section order.
  Two things the source discusses forty pages apart belong on the same branch if they are the same idea.
- Node labels ~6 words, noun phrases.
  The detail lives in the tooltip / side pane, not the node.
- Depth 1 and 2 expanded, deeper collapsed.
  Click to open.
  Never render 200 nodes at once.
- **Cross-links, dashed and in a second colour**: the branch that contradicts another, the shared assumption, the dependency the author never names.
  These edges are the reason the map beats reading, so find at least two or admit you found none.
- **Evidence weight**: mark which nodes are load-bearing (the claim collapses without them) and which are illustration.
  A dot, a stroke weight, anything one glance can decode.
- **The three unanswered questions.**
  End the page with what the source never resolves.
  Not "future work" copied from the conclusion — the questions the reader was left with.
  Two honest ones beat three padded.

Layout maths (radial, wedge proportional to leaf count) is in `kit.md`.

---

## 2. Step-through — for "how does X work"

A mechanism is a sequence of state changes.
A single static picture of all of it is the thing people stare at without understanding.
Show **one scene at a time** and let them walk.

- A `STEPS` array at the top: each step has a title, a one-line what-changed, and the state it produces.
  Rendering is a pure function of the step index.
- **The state panel is the point.**
  Beside the picture, show the values that changed since the last step, with the changed ones highlighted.
  Understanding lands on the diff, not the frame.
- Prev / next buttons, **arrow keys**, and a step rail you can click.
  `location.hash` carries the index so a link lands on step 7.
- Never auto-play.
  Auto-play is a video; the reader needs to control the clock.
- Ground it in reality: for code, the step titles cite `file.ts:42`.
  A step-through of what you assumed the code does is worse than no visual.

---

## 3. Simulation — for "what happens if"

**If there is a quantity, a rate, a threshold or a tradeoff in the topic, this is the format** — not a diagram of the formula.

- Inputs are real sliders with the number shown and the unit named.
  Every slider needs a sane default, a range that includes the absurd ends, and a label saying what it means physically.
- **Recompute on `input`, not `change`.**
  The whole point is the thing moving under the finger.
- Show the output three ways: the number, the shape (curve / bar / flow width), and one sentence of interpretation that rewrites itself ("at this rate you hit the cap in 4 months").
- **Mark the interesting points**: where it crosses zero, where it saturates, where the ranking flips.
  Those are what the reader is hunting for; annotate them on the curve, do not make them find them by wiggling.
- State the model's assumptions on the page, in small text.
  A simulation is an argument; an unstated assumption in an argument is a lie with a slider on it.
- Preset buttons ("today", "worst case", "example numbers") beat asking them to set six sliders by hand.

---

## 4. Annotated map — for structure

What is made of what, who owns what, what calls what.
No time axis, no variable, so static is honest here.

- One composed SVG, built from a node/edge data list.
  Serpentine layout for anything over ~6 steps (wedge-count layout in `kit.md`).
- **Colour carries one meaning**, named in the caption.
  Who pays, who acts, what is external, what is risky.
  Never decorative.
- **Callouts on the edges, not just the boxes.**
  The interesting part of an architecture is usually what crosses a boundary: the retry, the auth hop, the format change, the queue that can fill.
  Label those.
- One element deliberately heavier: the single point of failure, the irreversible step.
- Hover reveals detail; the printed page must still work without it.

---

## 5. Decision cards — for choosing

- One card per option.
  **Kicker** (what kind of option), **claim in bold** (what you get), detail underneath, and the cost line at the bottom in its own colour.
- Exactly one card is marked recommended, with the reason on the card, not in a paragraph.
- A "what would change this" line at the end: the fact that, if it turned out different, would flip the recommendation.
  That line is what makes it a decision aid instead of an opinion.

---

## 6. Chart — use a charting skill if installed

If the artefact is fundamentally numbers over time or across categories, use a charting skill for form and palette rather than improvising axes here.

---

## The retention layer — offered, never imposed

After a map or an explainer, one line: *"Want recall questions, an analogy from your own work, or spaced review prompts?"*
Build only on a yes.

- **Recall questions** test the mechanism, not the vocabulary.
  "What breaks if the cache is cold?" beats "what does TTL stand for?".
  Answers collapsed, not hidden on another page.
- **Analogies** come from material already in the conversation, or they are worse than nothing.
- **Review prompts**: three checkpoints, each with the single question to re-answer on that day.
  Automating reminders is a separate tooling choice, not a paragraph telling them to remember.