# Archify — when the diagram is topology

The third-party **archify** skill (MIT licence) is not shipped with this plugin.
Install it separately when you need it: it compiles typed JSON into validated, orthogonal, self-contained SVG for topology diagrams (architecture, workflow, sequence, dataflow, lifecycle), with zero runtime dependencies.

**Archify draws the diagram.
This skill still owns the page.**
Never ship archify output raw — the wrapper page must still carry its own TL;DR, `viz-sources`, and captions.

## Route to it

| Ask | Draw with |
|---|---|
| Architecture, infrastructure, cloud or security topology | **archify** `architecture` |
| A process, approval gate, runbook, CI/CD pipeline | **archify** `workflow` |
| An API call chain, request lifecycle, async trace | **archify** `sequence` |
| ETL/ELT, lineage, a data pipeline | **archify** `dataflow` |
| State machine, retries, terminal states | **archify** `lifecycle` |
| Someone pasted Mermaid and wants it to look real | **archify** (read topology, author fresh JSON) |
| A quantity, a rate, a threshold — anything you drag | hand-authored — archify has no sliders |
| A mind map of a document | hand-authored — thesis-at-centre is not a type it offers |

If the ask has both a topology and a variable, archify draws the map and the page carries the simulation beside it.

## Wrapper

Embed its rendered output as an image with `alt` text naming the topology, rather than transplanting the bare SVG: shape classes resolve through archify's own stylesheet, so without it fills fall back to black while text checks still pass.

If archify is not installed, hand-author the SVG per `references/formats.md`.