# ech-board

Two Whiteboard Artifact agents: plan once on Opus, apply on Sonnet.

## What it does

- `board-planner` (Opus, medium effort) reads the artifact and comments only, never writes to the board, and writes a version-pinned plan JSON file.
- `board-writer` (Sonnet, low effort) applies that plan in one ArtifactData batch, read-backs every touched doc, and cleans up a claim doc.
- Flow: caller asks for a board change → planner runs → writer runs → short reports only.

## Install

```
/plugin install ech-board@efficient-claude-harness
```

To try it for one session without installing, run `claude --plugin-dir plugins/ech-board` from the repository root.

## Why

The big model plans once in a full context.
The cheap model does the many write and read-back calls in a small context, so the main thread pays for one plan and one short report.

## Files

- `agents/board-planner.md`, `agents/board-writer.md`
- `rules/board-style.md`
- `tests/board-agents.test.mjs`

## Test it

```
node --test plugins/ech-board/tests/*.test.mjs
claude plugin validate plugins/ech-board
```

## Rollback

```
/plugin uninstall ech-board@efficient-claude-harness
```