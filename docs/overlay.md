# Overlay and `/tasks` display

How
[`pi-tasks`](../README.md)
renders the task list — when the overlay appears, what each glyph means, how
overflow is trimmed, and which strings localize.

## When the overlay exists

The widget is mounted above the Pi editor under the key `pi-tasks`.

| Stage | Condition |
| --- | --- |
| Created | At the first session start that has a UI. A headless session never creates it. |
| Registered | Only while at least one overlay-visible task exists. The widget unregisters itself when the list empties, and re-registers when a task reappears. |
| Bound | Only the foreground session's overlay is refreshed. A detached or child session has its own task state and never rebinds or repaints the foreground panel. |
| Disposed | On the foreground session's shutdown. A child session shutting down leaves the overlay alone. |

Set [`maxWidgetLines`](./configuration.md#maxwidgetlines) to `0` to turn the
overlay off. It then draws nothing, while the `task` tool and `/tasks` keep
working.

Task state is partitioned by session id, so parallel sessions cannot read or
overwrite each other's lists. Nothing is written to disk: on session start,
compaction, and session-tree changes, the list is rebuilt by walking the branch
and taking the last saved snapshot, which replaces the whole list
(last-write-wins). See [tool-schema.md](./tool-schema.md#persistence) for where
snapshots are saved.

## Anatomy of a row

```
● Tasks (2/5)
├─ ✓ Create DemoTask domain entity
├─ ✓ Create IDemoTaskRepository interface
├─ ◐ Create DemoTaskRepository (creating the repository)
├─ ○ Register DI bindings
└─ ○ Add integration tests
```

- **Heading** — `● Tasks (done/total)` in the accent color while any task is
  `pending`, `working`, or `need_you`; `○ Tasks (done/total)` dimmed once everything is
  done.
- **Glyphs** display `○` for pending, `◐` for working, `!` for need_you, and `✓` for done. Done subjects render dim and struck through. Deleted tasks are hidden.
- **Need you** tasks appear first with an error-colored `!` and an accent-colored title. The muted parentheses show up to 20 characters of the request, including `...` when truncated. Use `task get` to read the full request.
- **Working** tasks show subagent actions entered through `task update`, for example `(t3c1: Edit save.ts, t3r5: Review patch)`. Each action is capped at 20 characters, including `...` when truncated. The row uses `activeForm` when `agentActivity` is empty.
- **Dependencies** — appended as `⛓ #1,#2` when the task has a `blockedBy` set.
- **`#id` prefix** — shown on every row only when at least one visible task
  carries a `blockedBy`. Without a `⛓ #N` anywhere, the per-row ids have nothing
  to point at, so they are omitted.
- **Prefixes** — `├─` on each row, `└─` on the last one. A blank spacer line is
  always appended below the panel so it is not flush against the input box.

Rows longer than the terminal width are truncated with `...`.

## Overflow

The content-row budget is `maxWidgetLines` (default `12`), and the heading counts
against it. When there are more tasks than fit:

1. one row is reserved for the summary line;
2. done tasks are dropped first, newest first — the oldest done rows
   are the last done rows to go;
3. if the unfinished tasks alone still overflow, the tail of that list is
   truncated;
4. the last row becomes `+N more (X done, Y pending)`.

Use Pi's tool-output expansion shortcut (`ctrl+o` by default) to expand the
widget and show every task. Collapsing Pi's tool output reapplies the configured
row budget. Unfinished work is therefore the last thing to disappear in the
compact view. See [configuration.md](./configuration.md#maxwidgetlines) for the
budget's floor and reload semantics.

## Done tasks fading out

A done task stays on screen for the remainder of the turn in which it was
done. At the start of the next agent turn, every done row that has
already been displayed is hidden from later renders. A child session starting
its own run (a subagent, for example) does not hide them, and once the last
row is hidden the panel is removed. `/reload` keeps existing done tasks out of the panel. `/tasks` still lists them. Compaction preserves which done rows are hidden. Switching branches refreshes the panel from the selected history.

## Collapsing

Press `ctrl+shift+t` to collapse the panel to two lines — the heading plus a dim
`└─ ctrl+shift+t to expand` hint — and again to expand it. The hint always shows
the currently configured key.

Rebind or disable the shortcut with the `collapseKey` option; see
[configuration.md](./configuration.md#collapsekey). If the shortcut is set to
`"off"` while the panel is collapsed, the hint becomes a static `collapsed`
label rather than advertising an unbindable key.

Clicking the heading row also toggles the panel, which covers terminals that
swallow the shortcut. Only an unmodified left click on that row counts: task
rows, modified clicks, drags and wheel events keep their existing meaning, and
the click still works when `collapseKey` is `"off"`. Mouse dispatch requires
Pi's fullscreen mode; a host without it simply never delivers the click.

## `/tasks`

`/tasks` prints the whole list grouped by status, independent of the overlay's
row budget and auto-hiding:

```
2/7 done · 1 working · 4 pending
── Pending ──
  ○ #4 Register DI bindings
  ○ #5 Add integration tests    ⛓ #4
  ○ #6 Wire up the HTTP endpoint
  ○ #7 Update the API docs
── Working ──
  ◐ #3 Create DemoTaskRepository (creating the repository)
── Done ──
  ✓ #1 Create DemoTask domain entity
  ✓ #2 Create IDemoTaskRepository interface
```

The header omits any count that is zero. Sections appear only when they have
tasks. Tombstoned tasks are never listed.

- With no tasks: `No tasks yet. Ask the agent to add some!`
- In a non-interactive session: `/tasks requires interactive mode`

## Localization

The overlay heading, the `+N more` summary, the collapse hint, the `/tasks`
section headers, and the status words all localize through
[`@juicesharp/rpiv-i18n`](https://www.npmjs.com/package/@juicesharp/rpiv-i18n)
when that package is installed. Bundled locales: `de`, `en`, `es`, `fr`, `pt`,
`pt-BR`, `ru`, `uk`, `zh`.

LLM-facing output — the tool response envelope, reducer error messages, and the
schema descriptions — stays English by design.

The SDK is a soft optional peer, loaded through a dynamic import at module init.
When it is absent, every call site returns its inline English literal and the
extension stays online: no warning, no crash. Install it at any time with
`pi install npm:@juicesharp/rpiv-i18n` and restart the session. To add or
override a translation, drop a `extensions/locales/<code>.json` file mirroring `en.json` —
see the `@juicesharp/rpiv-i18n` README's "Contributing translations" section.
