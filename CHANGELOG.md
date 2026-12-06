# Changelog

## 0.1.0 (2026-12-06)

First release.

- `collect.mjs`: diff against the merge-base (including uncommitted and untracked files), file kinds, import graph, suggested reading order and 12 kinds of automatic risk signal.
- `render.mjs`: a self-contained HTML tour with chapters, diffs, risk flags, progress tracking, per-file notes and "Copy review notes". Refuses tours that leave a changed file out.
- Installable as a Claude Code plugin, or as a plain skill folder for any agent that reads `SKILL.md`.
