# AGENTS.md

- `extensions/index.ts` is the sole Pi extension entry point. Keep runtime code under `extensions/` and tests under `tests/`. Run `bun run lint` and `bun run test` after code changes.
- A task represents one independently verifiable outcome and can group multiple HC dispatches. The lead updates task status based on the outcome. A child finishing a turn or sending a report supplies evidence for the lead's acceptance check.
- Use `Issue #<number> <GitHub title>` or `PR #<number> <GitHub title>` when the tracked outcome has a known GitHub issue or pull request. Update the existing task title when the reference becomes known. Put the current step in `activeForm`.
- Before asking the user to accept an outcome, rule on a disagreement, or make a decision, set the corresponding task to `need_you`. Record the specific request in `needYou` before opening a question dialog or asking in chat. Move the task to `working` if work resumes or `done` if the outcome is accepted.
- When changing task statuses, snapshot formats, or tool names, verify replay of existing Pi session branches.
- Preserve the layout and interactions inherited from `rpiv-todo` unless the requested change affects them.
