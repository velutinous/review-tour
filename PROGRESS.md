# Progress

_Last updated: 2026-12-07_

## Current objective

Make review-tour a dependable, easy-to-install agent skill that turns a branch into a guided review page, and earn real usage from it.

## Status of capabilities

| Capability | State |
|-|-|
| `collect.mjs`: diff vs merge-base, file kinds, import graph, reading order, 12 risk signals | Implemented and tested (unit tests and a git fixture repo) |
| `render.mjs`: self-contained HTML, coverage check, notes, "Copy review notes" | Implemented and tested |
| Claude Code plugin install (`/plugin marketplace add velutinous/review-tour`) | Implemented; `claude plugin validate` passes with no warnings. Not yet installed end to end from GitHub in a fresh Claude Code |
| Plain skill folder for Codex and other agents | Implemented; Codex path checked against OpenAI's docs (`~/.agents/skills`). Not run in Codex |
| Import graph for JS/TS and Python | Implemented and tested. Other languages: planned |

## Completed

- 0.1.0 (2026-12-06): first release, CI on Linux, macOS and Windows with Node 20 to 24.
- 0.1.1 (2026-12-07): fixed absolute `--out` paths, `RegExp.exec` false positive in the dangerous-call signal, added a `data` file kind, plugin icon and marketplace description, corrected the Codex install path.

## Important decisions

- **Zero dependencies.** Plain Node scripts, so the skill installs by copying a folder. No `npm install`.
- **Code computes, the model explains.** Facts (what changed, imports, risks) come from `collect.mjs`; the agent only groups, orders and explains; `render.mjs` rejects tours that skip files or cite hunks that do not exist.
- **`data` files are not "source".** Dogfooding on mcp-gauntlet showed large JSON fixtures flooding the risk list with "Large change" warnings. They are now their own kind, still required in the tour.
- **Explicit `--out` is relative to the shell's working directory**, as with any CLI. Only the default output lives in the repository root.

## Test results

- 2026-12-07: `npm test`: 13 of 13 passing locally (Node 22). CI runs the same suite on 3 operating systems.
- 2026-12-07: dogfood run on velutinous/mcp-gauntlet (43 files, 3 commits): collect and render succeeded; the noise it showed led to the `data` kind.

## Remaining blockers

- None that block a release. Submitting to VoltAgent/awesome-agent-skills needs real usage first (their rule).

## Backlog (bounded)

1. Add an example tour from a real open-source pull request to `examples/`.
2. Import resolution for Go and Rust.
3. Install the plugin from GitHub in a fresh Claude Code session and record the result here.

## Next concrete action

Merge the 0.1.1 pull request; the release workflow tags and publishes the GitHub release.
