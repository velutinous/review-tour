# Changelog

## 0.1.1 (2026-12-07)

- Fix: `collect.mjs --out /some/path` wrote under the repository instead of to that path. An explicit `--out` is now relative to where you run the command; the default stays `.review-tour/changes.json` in the repository root.
- Fix: the dangerous-call signal no longer fires on `RegExp.prototype.exec` (`/re/.exec(s)`). It now also catches `child_process` imports, `cp.exec(...)` and `os.system(...)`.
- New file kind `data` (JSON, CSV, SVG, images and similar). Large generated-looking data files no longer raise "Large change" warnings, and they no longer count as source changes without tests.
- README: Codex loads user skills from `~/.agents/skills`, not `~/.codex/skills`. The install command now copies there.
- Plugin icon and marketplace description, so the plugin passes `claude plugin validate` with no warnings.

## 0.1.0 (2026-12-06)

First release.

- `collect.mjs`: diff against the merge-base (including uncommitted and untracked files), file kinds, import graph, suggested reading order and 12 kinds of automatic risk signal.
- `render.mjs`: a self-contained HTML tour with chapters, diffs, risk flags, progress tracking, per-file notes and "Copy review notes". Refuses tours that leave a changed file out.
- Installable as a Claude Code plugin, or as a plain skill folder for any agent that reads `SKILL.md`.
