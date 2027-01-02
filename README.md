# @johnnywu/pi-tasks

`pi-tasks` adds a `task` tool, a `/tasks` command, and a live task panel above the Pi editor. The board is based on the MIT-licensed upstream renderer. [Upstream rpiv-todo at `7c669d0`](https://github.com/juicesharp/rpiv-mono/tree/7c669d0837cd08497dc34c53a7a17fdfa1a949ee/packages/rpiv-todo)

[Track two agents on one task](https://jwu.github.io/en/pi-herdr/#track-both-scouts-on-one-task) in a Pi code review. [中文演示](https://jwu.github.io/wiki/pi-herdr/#用-pi-tasks-看父子-agent-做到哪一步了)

[产品目标与迭代路线（中文）](docs/roadmap.md) · Current workflows, proposed review screens and acceptance criteria.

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

## Built-in Web UI

Set `"web": true` in `~/.config/pi-tasks/config.json` and run `/reload`. For a source checkout run `bun run build:web` first. Each interactive task heading links to the current session with **Web UI ↗**. Use `/tasks web` to display the URL on narrow terminals. The rest of the heading still toggles the panel. `PI_TASKS_WEB=0` disables Web for one process.

The integrated service uses loopback and prefers port 4320. Sessions share `~/.pi/agent/pi-tasks-web/` and keep their own task snapshots. The service runs independently of Pi and survives a reload. The browser can read task titles, activity, paths and review data, and can send decisions back to Pi. Keep the listener private. The `present_ui` tool publishes briefs and decisions. A decision returns to its originating session as a follow-up. The agent decides how to update the task. Do not enable a separate UI Hub extension alongside this module.

Run `node tests/web-smoke.mjs` after building to check the heading, board and decision delivery with an isolated server. The integrated Web code is adapted from `@johnnywu/pi-ui-hub` and retains its license under `extensions/hub/LICENSE`. The bundled dashboard includes Vercel UI SDK (`@ui-sdk/web` and `@ui-sdk/core`), distributed under the [Apache License 2.0](extensions/hub/UI-SDK-LICENSE).

### Review links

Use `present_ui` with `task_id` set to the current session's task number. The terminal and browser show **去审核 ↗** on that task. One pending decision opens directly. Several open a filtered list. The legacy `task-<number>-<slug>` card ID format also links a review. Unlinked cards stay in the session inbox.

For another round of the same review, reuse the session, task list, `task_id` and `card_id`. Give the revision a short `title` describing the change and state what needs a decision in `summary_markdown`. The latest round opens first. Scroll down to see each earlier submission with its files, decision and note. Only rounds with saved responses appear below the current draft. Replacing a pending draft does not save a response.

Choose **与上一轮对比** on the latest review to compare it with the previous response, including a draft returned for revision. Use the round selector to choose an older draft. When both rounds contain images, choose a file on each side and use the slider, side-by-side view or single-image view. The image selectors only change the comparison. **退出对比** restores the timeline with your note and review choice intact.

Single reviews, timelines and comparisons share one editor pinned to the bottom of the window. The header and session sidebar stay in place. The review scrolls across the remaining workspace, with the scrollbar at the right edge of the window. Long notes scroll inside the editor. Enter a note, choose an outcome and click **提交审核**. **退回修改** asks the original session for another draft. **不采纳并关闭** ends the review without requesting one. Ordinary feedback leaves the adoption setting unchanged. No decision completes the task automatically.

To pin a task-linked review, choose an option under **确认定稿并采用** and check the confirmation line before sending. Pick **定稿：** followed by an image label for a native comparison, or **采用本轮定稿** for a whole custom review. The original session receives the decision and, for a selected image, its read-only local path. Use **下载定稿原图** in the response or results to retrieve that exact image. The other files remain available in the original review.

Later submissions cannot silently replace a pinned version. Use **查看已采用版本** to open the result, then choose **恢复跟随最新** and reopen the pending review to finalize a new draft. You can also adopt a different eligible version from results. The original decision remains in the timeline.

Paste a screenshot into the editor, drop files onto it or use **+**. Review the selection and remove unwanted files before submitting. Up to eight nonempty files totaling 20 MiB can accompany a response. JPEG, PNG and WebP previews are supported. Files upload on submission and remain with the response in that round, separate from deliverables. Attachments can be downloaded by anyone with access to the dashboard. The original session receives local paths to shared originals. Copy them before editing.

Type `@` or click **@** to search this round’s files and your pending uploads. Pick an item with a click or use the arrow keys and Enter. Images, videos and other files have separate labels such as 图一, 视频一 and 文件一. Only selections create references. Removing a referenced upload marks its mentions for replacement or deletion. Each response supports up to 128 mentions. The original session receives the file names and local paths. Reopening the review resolves each mention against the saved round.

For precise image feedback, open **预览** on a JPEG, PNG or WebP in the pending round. Choose **框选反馈**, drag a rectangle and click **添加到意见**. Type the instruction after the new marker. Repeat for more areas, or click a marker to inspect it. Esc cancels the selection. In a comparison only the current image accepts new regions. Submitted markers reopen the saved original with that area highlighted. The originating session receives the revision, file path and coordinates relative to the displayed original, regardless of viewer rotation or zoom.

Include a video in the same decision as your HTML, images and other attachments. The first playable MP4 or WebM appears below the review summary, aligned with the image comparison column at its original aspect ratio, even when images come first. Its thumbnail stays in the original attachment row. You can mark several moments without closing the player. Native two-image comparisons keep their comparison view.

Click the thumbnail beside an MP4 or WebM filename or choose **播放视频**. The duration appears alongside the file size. Click a video thumbnail in the editor to check it before submission. Use the scrubber, playback speed and frame buttons (or ← / → outside the scrubber). In a pending review choose **标记此刻** to mark a moment, **选择片段** to select a clip or **框选画面** to mark a region. Hover over any icon for its name. Drag the white playhead along the filmstrip to scrub. For a range, drag the yellow handles to set the start and end. Arrow keys adjust a focused handle by one millisecond, or one second with Shift. **预览片段** plays the selection without changing its boundaries. The original file stays intact. For a rectangle, drag on the paused frame. Click the comment bubble with a plus (**添加到意见**), then write the instruction beside its timestamp. Reopen a marker to jump to the saved position or play the selected interval. The original session gets the revision, file path, times in milliseconds and any frame rectangle. Browser codec support varies. Older files stored as generic downloads and unsupported encodings can still be downloaded.

Frame stepping loads a local bundle of [Mediabunny 1.66.8](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz) (source included in the linked package, copyright Vanilagy and contributors, [MPL 2.0](https://mozilla.org/MPL/2.0/)). Playback itself uses the browser’s video element.

For custom HTML, present the material read-only by default. Use `ui.setDraft` for structured choices only when needed. In the dashboard, `ui.commit` now prepares a draft for manual submission in the editor. It cannot bypass the final review step. Switching comparisons retains the draft, while reloading the page discards unsent changes.

Completed tasks with linked briefs or submitted decisions keep a **查看成果 ↗** link in the terminal and Web board. Open the task's results to preview files, download originals and inspect the exact review revision. Pending decisions take priority. A submitted decision records user input and does not imply approval. Dismissals, closed publications and requests for revision do not count as deliverables. Reusing a task number after clearing a list starts a new set of links. Publish a final brief with `task_id` and a distinct `card_id` for a standalone delivery.

The shared workspace handles `/tasks?review=<uid>`, earlier `/cards/<uid>` links, version history and archives. A decision can supply `images` instead of HTML and script. Pass two distinct labels and use either a local `path` or a raster `src` data URL for each JPEG, PNG or WebP image. The submitted `审核意见` is the selected label or `退回修改`. Custom HTML continues to run inside a sandbox. A dismissal is separate from a revision request.

### Local review assets

The **资源** tab opens in **按成果** mode. It groups task-linked deliveries by session, task and card ID. Use **按文件** to browse individual attachments, including pending reviews and retained result versions. Search by filename, label or title. Click a thumbnail or **预览** to inspect the original in place. Use ← / → to switch images within the review, wheel or pinch to zoom, drag to pan, and Esc to return. The toolbar rotates the view, toggles a checkerboard, offers 1× to 8× pixel scales and downloads the original. In split mode use **预览** to keep the divider draggable. Historical decisions retain the files of the submitted revision.

```js
present_ui({
  task_id: 8, card_id: "cover", title: "Cover review", kind: "decision",
  summary_markdown: "Choose the cover or request a revision.",
  images: [{ label: "A", path: "exports/a.jpg" }, { label: "B", path: "exports/b.png" }],
  attachments: [{ label: "Production notes", path: "exports/notes.pdf" }]
})
```

### Versioning a delivery

Publish another brief with the same `task_id` and `card_id` to add a version. Use a new card ID for a different work. The version list includes earlier linked briefs saved since this feature was enabled and eligible submitted decisions. An older brief already overwritten before this upgrade cannot be recovered. The original review and the version selected for display remain independent.

Open **资源 → 按成果** or **查看成果 ↗** on a completed task. Select a version to inspect it. **对比版本** shows both summaries and files, with a slider for images. **采用** pins that version until you choose another or use **恢复跟随最新**. The default follows the latest eligible delivery. Viewing or comparing versions never submits a decision. For a custom decision, describe the default in the brief and use `initial_state` to supply it when appropriate. An empty submission leaves the published default in effect. Native image comparisons require an explicit choice.

### Storage and limits

A brief may consist of attachments alone. Paths resolve on the publishing machine relative to the session working directory or may be absolute. Supply only intended deliverables. Files are copied into the private Web state directory. Original downloads include embedded metadata. Anyone with access to the listener can download published files. Keep the listener on loopback. Final symlinks, dotfiles, the service's own storage and non-regular files are rejected.

The implementation accepts up to 24 attachments in addition to a comparison pair, up to 512 MiB per file and 100 megapixels per previewable image. The JSON limit remains 1 MiB. Use paths for large files. JPEG, PNG and WebP get WebP thumbnails up to 480 px. Other files download as binary attachments. Identical content shares storage. Startup removes unreferenced files older than seven days. Current, archived and submitted versions retain their references. Older pending inline comparisons are indexed on startup when decodable. No original source files are deleted.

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

## Board events

Listen on `pi.events.on("pi-tasks:board", handler)` for a full snapshot after session replay, branch navigation, compaction, task changes and HC dispatches. Emit `pi.events.emit("pi-tasks:request", {})` after subscribing to receive the current board even when your extension loads later.

Each event contains `{ sessionId, cwd, leafId, tasks }`. Match the session ID and replace the entire list, including when it is empty. Deleted tasks are omitted. Each task includes `id`, `subject`, `status` and, when present, `activeForm`, `needYou`, `blockedBy` and `agentActivity`. These events are read-only and do not change session storage.

## Configuration

Set the panel size, shortcut, or model guidance in `~/.config/pi-tasks/config.json` or `$XDG_CONFIG_HOME/pi-tasks/config.json`. Values from this file take precedence over settings from the previous package. [Configuration reference](./docs/configuration.md)

## Development

Pi loads `extensions/index.ts`. The task model, tool handlers, and renderers live in `extensions/state/`, `extensions/tool/`, and `extensions/view/`. The `tests/` directory mirrors those paths and includes Pi session and package-loading tests.

```sh
bun run lint
bun run test:locales
```

`test:locales` runs the suite in English and Simplified Chinese. On macOS the browser test for inline mentions is opt-in to avoid system Keychain prompts. Set `CHROME_BIN` to a test Chromium executable to include it. It uses a temporary profile and a mock keychain.

[Task tool reference](./docs/tool-schema.md) · [Panel and `/tasks`](./docs/overlay.md) · [License](./LICENSE)
