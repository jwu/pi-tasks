# Changelog

## 0.7.0

- Scrub a filmstrip, adjust both ends of a selection independently and preview the selected interval before commenting.
- Show the first playable video in the review column below the summary, keeping the original attachment order and video thumbnails.
- Preview MP4 and WebM attachments, adjust playback speed and step through frames. Add timestamps, intervals and paused-frame regions to review notes and reopen them against the original revision.
- Mark rectangular regions on current review images and attach each to a specific point in the note. Reopen a marker to see its original image and highlighted area. The originating session receives the revision and normalized coordinates.
- Keep focus on the restored control after Escape without leaving a focus ring. Tab and arrow navigation restore keyboard cues.
- Confirm a final image or a whole review and pin it as the task result in one submission. Download the selected original from the saved review or results. Further reviews preserve the pin until you change it explicitly.

## 0.6.0

- Use @ to reference images, videos and files in a review. The original session receives the referenced files’ names and local paths. Saved references open the files from that round.
- Keep the feedback editor visible at the bottom of the window while review materials scroll above it. Paste, drop or select files and review them before submission. Feedback attachments remain with the original response.
- Embedded dashboard calls to `ui.commit` now prefill a draft. Reviewers submit it explicitly in the footer.
- Review decisions newest first, with each saved draft, its files and the reviewer's feedback grouped together. Open earlier rounds read-only without losing the current note.
- Compare the latest review with any saved round, including returned drafts. Switch images and preview originals without changing the review selection.
- Return custom decisions for revision with an optional note. Preserve form values and the original task reference when sending feedback to the agent.
- Require an explicit choice on image comparisons even when the publisher supplied a default.

## 0.5.0

- Browse task results or individual files from the same Resources tab. Completed tasks open their linked results directly.
- Publish revisions with the same task and card IDs to retain earlier briefs and their attachments. Previously overwritten briefs without snapshots cannot be recovered.
- Compare versions side by side or with an image slider. Pin a preferred version across new deliveries and restarts, or switch back to following the latest version.
- Show the default behavior for an empty custom review submission. Native image decisions still require a selection.

## 0.4.0

- Add an opt-in local Web dashboard for session tasks, dependencies, agent activity and review history. Enable `web` in the Pi Tasks configuration and use the heading link or `/tasks web`.
- Publish briefs and decisions with `present_ui`, compare images and deliver submissions back to their originating session. Disable the standalone UI Hub extension when using the integrated service.
- Attach local files, search the resource library, inspect full-resolution previews and download original files. Submitted revisions retain their attachments.
- Open linked results from completed tasks in the terminal or browser. Keep outstanding decisions accessible and order unfinished tasks first.

## 0.3.6

- Reuse overlay settings between redraws and refresh them when configuration files change.

## 0.3.5

- Allow tasks to move directly from `need_you` to `pending` and clear the user request when they do.

## 0.3.4

- Clarify how to create a task and then use `task update` with `needYou` to request a user decision. Report the relevant update-only field when a call uses it incorrectly.

## 0.3.3

- Always show task IDs in the panel and list newer tasks first. `/tasks` lists newer tasks first within each status group.

## 0.3.2

- Limit task titles in the panel and `/tasks` to 40 terminal columns (20 full-width characters), including `...` when truncated.

## 0.3.1

- Reopen completed tasks by setting their status to `working` with `task update`. The task keeps its ID, dependencies, and dispatch history.
- Prefer the tracked GitHub issue title, then the tracked pull request title, then a plain task title.

## 0.3.0

- Remove `task_dispatch`. Call `hc_subagent` or `hc_renew` directly. The task board records those dispatches as history.
- Record task status and subagent actions explicitly through `task update`. HC dispatches no longer change task status, and the board no longer polls HC or reads child sessions.
- Show recorded actions by subagent address. Each action fits in 20 characters, including `...` when truncated.

## 0.2.2

- Standardize task titles, progress labels, and requests for user input.
- Show the addresses of linked HC subagents currently working on a task.
- Show up to 20 characters of the user request on `need_you` rows, with a red `!`, an accent-colored title, and muted parentheses. The full request remains available through `task get`.

## 0.2.1

- Keep previously completed tasks out of the panel after reload and compaction.
- Mark tasks `need_you` before requesting user acceptance, a ruling, or a decision.
- Use the GitHub title and number for tasks tracking a specific issue or pull request.

## 0.2.0

- Place the Pi extension under `extensions/` and its tests under `tests/`.

- Add a task board with optional Herdr Core dispatch tracking, user decisions, and session history.

[Upstream changelog](./UPSTREAM-CHANGELOG.md)
