<div align="center">

# review-tour

**Turn any branch into a guided review your teammates will actually read.**

An agent skill for Claude Code, Codex, Cursor and any agent that reads `SKILL.md`.<br>
Your agent reads the change and explains it chapter by chapter, in the order that makes it easy to judge.<br>
Deterministic scripts flag the risks and refuse to let a single changed file slip through.

[![CI](https://github.com/velutinous/review-tour/actions/workflows/ci.yml/badge.svg)](https://github.com/velutinous/review-tour/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)

<img src="assets/tour-intro-light.png" alt="A review tour: summary, where to look hardest, and automatic risk signals" width="900">

</div>

## The problem

A 40-file pull request lands in GitHub's diff view in alphabetical order. The reviewer reads `api/` before the types it depends on, skims the tests, misses the migration, and approves. AI agents now write a lot of these PRs, and their summaries say what changed but rarely what to doubt.

## What you get

One self-contained HTML page per branch:

- **A story, not a file list.** Three to seven chapters in dependency order: the new concept, then the core logic, then the wiring, then the tests. Each chapter says *why*, not just *what*, and the diff sits right under the explanation.
- **"Where to look hardest"**: the one to three things worth a careful read.
- **Risk signals found by code, not by vibes.** These cannot be forgotten or talked away:
  - database migrations
  - auth, secrets and payment code
  - tests that were deleted, shrunk or newly `.skip`ped
  - new environment variables
  - new or bumped dependencies
  - `eval`, `innerHTML`, `shell=True` and unsafe deserialisation
  - very large files
  - new TODOs
  - source changes with no test changes
- **Nothing left out.** The renderer rejects any tour that skips a changed file. Lockfiles and generated files are the only exceptions, and they are listed at the end.
- **Built for reviewing.** Tick chapters as reviewed, leave notes on any file, and press **Copy review notes** to paste them straight into the PR. It works offline, supports dark mode, prints cleanly, and has `j`/`k`/`x` shortcuts.

<img src="assets/tour-dark.png" alt="A chapter with narrative, questions for the author, risk flags, the diff and a reviewer note" width="900">

## Install

**Claude Code** (as a plugin):

```
/plugin marketplace add velutinous/review-tour
/plugin install review-tour@review-tour
```

**Any agent that reads skills** (Claude Code, Codex, Cursor and others): copy the skill folder into your agent's skills directory.

```bash
git clone --depth 1 https://github.com/velutinous/review-tour /tmp/review-tour
cp -r /tmp/review-tour/skills/review-tour ~/.claude/skills/      # Claude Code, all projects
cp -r /tmp/review-tour/skills/review-tour .claude/skills/        # Claude Code, this repo only
mkdir -p ~/.agents/skills && cp -r /tmp/review-tour/skills/review-tour ~/.agents/skills/   # Codex, all projects
```

Requirements: Node 20 or newer, and git. There is nothing to `npm install`.

## Use

Ask your agent:

> make a review tour of this branch

> walk me through PR 123 *(after `gh pr checkout 123`)*

> review tour against `release/2.4`

The agent runs `collect.mjs`, reads the change and the code around it, writes `.review-tour/tour.json`, and renders `.review-tour/review-tour.html`. Send the HTML to your reviewers, attach it to the PR, or read it yourself before you hit "Ready for review".

**See an example:** [examples/demo/review-tour.html](examples/demo/review-tour.html) (download and open it). Run `npm run demo` to rebuild it from a generated repository.

## How it works

```
 git diff (merge-base → working tree)
            │
   collect.mjs  ── files, hunks, kinds, import graph, reading order, risk signals ──▶ changes.json
            │
      your agent ── reads changes.json and the code, writes chapters ──▶ tour.json
            │
   render.mjs  ── validates coverage, hunks and paths, then renders ──▶ review-tour.html
```

The split is deliberate. Anything that can be computed is computed: what changed, what imports what, and what looks risky. The model only does what needs judgement, which is grouping, ordering and explaining. Then code checks its work. A tour that names a file or hunk that does not exist, or that leaves a changed file out, is sent back with a precise list of what to fix.

### Scripts on their own

Both scripts are plain Node with no dependencies, so you can use them without an agent. For example, `collect.mjs` works as a CI step that posts risk signals:

```bash
node skills/review-tour/scripts/collect.mjs origin/main --out risks.json
node skills/review-tour/scripts/render.mjs my-tour.json --changes risks.json --out tour.html
```

### `tour.json`

```json
{
  "title": "Rate-limit the public API",
  "summary": "What changes, why, and the approach.",
  "reviewFocus": ["What deserves the most scrutiny, and why."],
  "chapters": [
    {
      "title": "A new token bucket",
      "narrative": "Markdown: `code`, **bold**, lists, links.",
      "files": ["src/bucket.ts", { "path": "src/server.ts", "hunks": [1], "note": "Only the middleware hunk." }],
      "questions": ["Real questions for the author."]
    }
  ],
  "skipped": [{ "path": "docs/old.md", "reason": "Superseded." }]
}
```

The full guidance the agent follows is in [skills/review-tour/SKILL.md](skills/review-tour/SKILL.md).

## Privacy

Everything runs locally. The scripts make no network calls, and the HTML page loads nothing external. Your agent sees the diff, as it would for any review you ask it for.

## Contributing

Ideas that would make this better: more risk signals (with tests), import resolution for more languages, and example tours from real open-source PRs. Run `npm test` before sending a PR.

## License

MIT
