# AGENTS.md

- `extensions/index.ts` is the sole Pi extension entry point. Keep runtime code under `extensions/` and tests under `tests/`. Run `bun run lint` and `bun run test` after code changes.
- A task represents one independently verifiable outcome and can group multiple HC dispatches. The lead updates task status based on the outcome. A child finishing a turn or sending a report supplies evidence for the lead's acceptance check.
- Use `need_you` when the user must accept an outcome, rule on a disagreement, or make a decision. Record the specific request in `needYou`.
- When changing task statuses, snapshot formats, or tool names, verify replay of existing Pi session branches.
- Preserve the layout and interactions inherited from `rpiv-todo` unless the requested change affects them.
