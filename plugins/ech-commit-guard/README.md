# ech-commit-guard

A PreToolUse hook on Bash that double-checks `git commit`, `git merge`, `git push` and `gh pr merge` before they run.

## What it checks

- Secrets in added lines (AWS, GitHub, Anthropic, OpenAI-style, Slack, PEM private keys, generic api key patterns).
- Private paths (`.env`, `.jsonl`, `.delegate`, keys, lock credentials files).
- Private strings from your config file (never printed).
- Staged files outside the task, from the session transcript and edit tools (optional).
- Unsafe git moves (commit on `main`/`master`, force push, push to default branches, `gh pr merge`).
- Large, binary, generated, or lock files over `max_kb`.

## Modes

- Default is `ask`: Claude Code should confirm with you before the command runs.
- `warn` allows the command but adds context to the turn.
- `block` denies the command.
- `off` or the off file disables the hook entirely.

## Switches

- `COMMIT_GUARD=ask|warn|block|off` (unset means `ask`).
- `<data>/commit-guard.off` behaves as `off`.
- `COMMIT_GUARD_CONFIG=<absolute path>` else `~/.config/harness/commit-guard.json`.
- `<data>` is `HARNESS_DATA_DIR`, else `CLAUDE_PLUGIN_DATA`, else `~/.claude/harness-data`.

## Config keys

See `commit-guard.schema.json` and `config.example.json`.
Keys: `private_strings`, `max_kb` (default 1024), `outside_task` (default true).

## Ledger

`<data>/commit-guard.jsonl` gets one JSON line per trigger: `ts`, `mode`, `decision`, `trigger`, `repo` (hash of repo basename), `hits`, `counts`.
No paths, commands, secrets or private strings are stored.

## Install from the local path

```
/plugin marketplace add <path-to-your-clone-of-this-repository>
/plugin install ech-commit-guard@efficient-claude-harness
```

To try it for one session without installing, run `claude --plugin-dir plugins/ech-commit-guard` from the repository root.

## Switch off while you test

- Set `COMMIT_GUARD=off` in the `env` block of `~/.claude/settings.json`, or touch `<data>/commit-guard.off`.
- Disable the plugin in `enabledPlugins` if you installed it from the marketplace.

## Rollback

```
/plugin uninstall ech-commit-guard@efficient-claude-harness
```

Remove `COMMIT_GUARD` from settings when you are done.
Ledgers stay in the data directory.

## Test it

```
node --test plugins/ech-commit-guard/tests/*.test.mjs
claude plugin validate plugins/ech-commit-guard
```