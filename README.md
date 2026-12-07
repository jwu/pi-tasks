# @johnnywu/pi-tasks

`pi-tasks` adds a `task` tool, a `/tasks` command, and a live task panel above the Pi editor. The board is based on the MIT-licensed upstream renderer. [Upstream rpiv-todo at `7c669d0`](https://github.com/juicesharp/rpiv-mono/tree/7c669d0837cd08497dc34c53a7a17fdfa1a949ee/packages/rpiv-todo)

## Install

```sh
bun install
pi install /absolute/path/to/pi-tasks
```

Restart Pi or run `/reload`, then use `/tasks` to view the board. Press `Ctrl+Shift+T` by default or click the panel heading to collapse or expand it.

```text
● Tasks (1/3)
├─ ✓ Reproduce the migration problem
├─ ◐ Fix save migration (reviewing the patch · coder (t1), reviewer (t2))
└─ ○ Verify old save formats
```

## Tracked HC work

Use the GitHub title directly when the task tracks a specific issue or pull request, such as `Issue #252 Fix save migration` or `PR #254 Validate legacy saves`. If the GitHub item is created later, update the existing task’s `subject` to keep its ID and dispatches.

Create one task for each outcome the lead can independently verify. Use `description` to record its scope and acceptance evidence and `blockedBy` to link prerequisite tasks. In a Herdr Core terminal, `task_dispatch` uses the `hc_subagent` and `hc_renew` tools supplied by `pi-herdr-agents`.

| Tool call | Purpose |
| --- | --- |
| `task({ action: "create", subject: "Fix save migration", description: "Validate both old and new save formats" })` | Create the outcome. Assume it returns `Created #1`. |
| `task_dispatch({ taskId: 1, name: "coder", task: "Implement the migration change and report test results." })` | Start a child and attach its dispatch to task `#1`. |
| `task_dispatch({ taskId: 1, name: "reviewer", task: "Review the change and verify the migration evidence." })` | Attach a second child to the same outcome. Use `target` instead of `name` to renew an existing child. |
| `task({ action: "update", id: 1, status: "need_you", needYou: "Choose which legacy versions to support" })` | Show `Need you` and the decision on the active row. |
| `task({ action: "update", id: 1, status: "working" })` | Resume work and clear the request. |
| `task({ action: "update", id: 1, status: "done" })` | Close the task after the lead verifies its outcome. |

`taskId` is optional. Use `task({ action: "list" })` to find unassigned dispatches and `task({ action: "update", id: 1, dispatchIds: [2, 3] })` to attach them. Native `hc_subagent` calls can also provide `labels: { "pi-tasks.task-id": "1" }`.

A confirmed linked dispatch moves a pending task to `working`. The active row shows the latest assignment for each child address. `task get` lists individual attempts. `×` marks a failed dispatch and `?` marks an unconfirmed start. `need_you` tasks show `!` and the requested decision first in the panel. `/tasks` lists them in their own group. Deleted tasks are hidden.

The task list belongs to the current Pi session branch and is restored after `/reload` and compaction. The extension can also read snapshots written by earlier versions.

## Configuration

Set the panel size, shortcut, or model guidance in `~/.config/pi-tasks/config.json` or `$XDG_CONFIG_HOME/pi-tasks/config.json`. Values from this file take precedence over settings from the previous package. [Configuration reference](./docs/configuration.md)

## Development

Pi loads `extensions/index.ts`. The task model, tool handlers, and renderers live in `extensions/state/`, `extensions/tool/`, and `extensions/view/`. The `tests/` directory mirrors those paths and includes Pi session and package-loading tests.

```sh
bun run lint
bun run test
```

[Task tool reference](./docs/tool-schema.md) · [Panel and `/tasks`](./docs/overlay.md) · [License](./LICENSE)
