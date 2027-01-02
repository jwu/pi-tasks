# AGENTS.md

- `extensions/index.ts` is the sole Pi extension entry point. Keep runtime code under `extensions/` and tests under `tests/`. Run `bun run lint` and `bun run test` after code changes.
- A task represents one independently verifiable outcome and can group multiple HC dispatches. The lead updates task status based on the outcome. A child finishing a turn or sending a report supplies evidence for the lead's acceptance check.
- Write `subject` as a short, verb-led phrase naming the deliverable. Use `Issue #<number> <GitHub title>` or `PR #<number> <GitHub title>` with the original title for a known GitHub item. Update the existing task title when the reference becomes known.
- Use the language of the user’s request for task text unless they specify a preference. Write `activeForm` as a short phrase naming the step underway and update it when the step changes. Write `needYou` as the concrete action requested from the user, ideally within 20 characters. The UI adds the parentheses.
- Before asking the user to accept an outcome, rule on a disagreement, or make a decision, set the corresponding task to `need_you`. Record the specific request in `needYou` before opening a question dialog or asking in chat. Move the task to `working` if work resumes or `done` if the outcome is accepted.
- When changing task statuses, snapshot formats, or tool names, verify replay of existing Pi session branches.
- Preserve the layout and interactions inherited from `rpiv-todo` unless the requested change affects them.

## Web focus

- Pressing Esc to cancel a selection or close a menu, preview or dialog must leave no focus ring, border, shadow or highlight on the restored control. Apply this to nested exits and delayed focus restoration after animations. Pointer clicks should also stay quiet.
- Keep focus on the correct control and preserve the caret. Use the shared focus handling in `extensions/hub/web/focus.ts`. Do not call `blur()` to hide a ring. Tab, Shift+Tab and arrow navigation must restore a visible, unobtrusive position cue. Preserve forced-colors support.
- Check Esc twice in a nested view, then Tab and Shift+Tab. Verify both the absence of leftover styling and the keyboard focus destination.
