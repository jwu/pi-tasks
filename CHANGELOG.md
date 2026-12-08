# Changelog

## Unreleased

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
