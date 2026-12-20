# @johnnywu/pi-tasks

`pi-tasks` adds a `task` tool, a `/tasks` command, and a live task panel above the Pi editor. The board is based on the MIT-licensed upstream renderer. [Upstream rpiv-todo at `7c669d0`](https://github.com/juicesharp/rpiv-mono/tree/7c669d0837cd08497dc34c53a7a17fdfa1a949ee/packages/rpiv-todo)

[Track two agents on one task](https://jwu.github.io/en/pi-herdr/#track-both-scouts-on-one-task) in a Pi code review. [中文演示](https://jwu.github.io/wiki/pi-herdr/#用-pi-tasks-看父子-agent-做到哪一步了)

## Install

```sh
bun install
pi install /absolute/path/to/pi-tasks
```

Restart Pi or run `/reload`, then use `/tasks` to view the board. Press `Ctrl+Shift+T` by default or click the panel heading to collapse or expand it.

```text
● Tasks (1/3)
├─ ○ #3 Verify old save formats
├─ ◐ #2 Fix save migration (t3c1: Edit save.ts, t3r5: Run command)
└─ ✓ #1 Reproduce the migration problem
```

## Task titles and progress

Write task text in the language of the user’s request unless they specify a preference.

| Field | What to write | Example |
| --- | --- | --- |
| `subject` | A short, verb-led title naming one verifiable outcome. Keep it stable as work progresses. | `Fix save migration` |
| `activeForm` | A short phrase naming the step currently underway. Update it when the step changes. | `testing legacy saves` |
| `needYou` | A short, actionable request for the user. | `Choose save formats` |

Use the first title that applies to the outcome:

1. GitHub issue, such as `Issue #252 Fix save migration`. Keep this title when a PR implements or closes the same issue.
2. GitHub pull request, such as `PR #254 Validate legacy saves`. Use this for a PR-specific outcome or when the outcome has no tracked issue.
3. A short, verb-led title for other tasks.

Preserve the original GitHub title. If the agent learns of a higher-priority reference later, update the existing task’s `subject` to keep its ID and dispatches.

A working task shows the actions recorded in `agentActivity`, for example `t3c1: Edit save.ts`. Each action is capped at 20 characters, including `...` when truncated. A working task with no recorded actions uses `activeForm`. A `need_you` row shows only the request in parentheses, up to 20 characters including `...` when truncated. Use `task get` to read the full request.

## Tracked HC work

Create one task for each outcome the lead can independently verify. Use `description` to record its scope and acceptance evidence and `blockedBy` to link prerequisite tasks. In a Herdr Core terminal, the lead calls `pi-herdr-agents` tools directly. `pi-tasks` records the results of `hc_subagent` and `hc_renew` and can link them to the tracked outcome.

| Tool call | Purpose |
| --- | --- |
| `task({ action: "create", subject: "Fix save migration", description: "Validate both old and new save formats" })` | Create the outcome. Assume it returns `Created #1`. |
| `hc_subagent({ name: "reviewer", task: "Verify the migration evidence.", labels: { "pi-tasks.task-id": "1" } })` | Start the reviewer and link the observed dispatch to task `#1`. |
| `hc_renew({ target: "reviewer", task: "[hc-task:1] Review the revised migration evidence." })` | Renew the reviewer and link this attempt to the same outcome. |
| `task({ action: "update", id: 1, status: "need_you", needYou: "Choose save formats" })` | Show the decision preview on the task row. |
| `task({ action: "update", id: 1, status: "working", agentActivity: { t3c1: "检查旧存档", t3r5: "Review patch" } })` | Record the actions currently reported by the subagents. |
| `task({ action: "update", id: 1, status: "done" })` | Close the task after the lead verifies its outcome. |

Use `task({ action: "list" })` to find unassigned dispatches and `task({ action: "update", id: 1, dispatchIds: [2, 3] })` to attach them. The `[hc-task:1]` prefix also works in `hc_subagent` briefs. Use `hc_send` for follow-up instructions and `task update` to record progress or acceptance after reviewing the reply.

The lead sets task status and progress with `task update`. Each `agentActivity` update replaces the displayed set of actions. Pass `{}` to clear it and show `activeForm`. `task get` lists individual attempts and their delivery results. The panel shows task IDs and lists the newest tasks first. `need_you` tasks show `!` and get priority when the panel runs out of space. `/tasks` lists them in their own group. Deleted tasks are hidden.

The task list belongs to the current Pi session branch and is restored after `/reload` and compaction. The extension can also read snapshots written by earlier versions.

## Configuration

Set the panel size, shortcut, or model guidance in `~/.config/pi-tasks/config.json` or `$XDG_CONFIG_HOME/pi-tasks/config.json`. Values from this file take precedence over settings from the previous package. [Configuration reference](./docs/configuration.md)

## Development

Pi loads `extensions/index.ts`. The task model, tool handlers, and renderers live in `extensions/state/`, `extensions/tool/`, and `extensions/view/`. The `tests/` directory mirrors those paths and includes Pi session and package-loading tests.

```sh
bun run lint
bun run test:locales
```

`test:locales` runs the full suite in English and Simplified Chinese.

[Task tool reference](./docs/tool-schema.md) · [Panel and `/tasks`](./docs/overlay.md) · [License](./LICENSE)
