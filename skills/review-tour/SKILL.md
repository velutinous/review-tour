---
name: review-tour
description: Turn the current branch or a pull request into a guided review tour, a single HTML page that walks a human reviewer through the change chapter by chapter, with risk signals and every changed file accounted for. Use when someone asks to explain, walk through, summarise or prepare a branch or PR for review, or says "make a review tour".
---

# Review tour

You turn a diff into a tour a human can review in one sitting. Deterministic scripts collect the facts and render the page. Your job is the part only you can do: work out the story of the change, then explain it in the order that makes it easiest to judge.

## Steps

1. **Collect.** From the repository root, run:

   ```bash
   node <skill-dir>/scripts/collect.mjs [base]
   ```

   `base` defaults to the remote default branch (or `main`/`master`). Pass `HEAD~3`, a branch or a SHA to compare against something else. Uncommitted and untracked files are included. The script writes `.review-tour/changes.json` and prints a summary.

2. **Read** `.review-tour/changes.json`. It contains:
   - `files`: every changed file, with its hunks (index 0, 1, ...), `kind` (source, test, types, config, migration, docs, ci, data, lockfile, generated) and `+/-` counts
   - `order`: a suggested reading order (definitions before their users, tests after code)
   - `imports`: which changed files import which
   - `risks`: signals found automatically (migrations, auth code, skipped tests, new env vars, new dependencies, dangerous calls, missing tests)
   - `commits`: the commit messages

   Then open the actual source of anything you need to understand. Do not explain code you have not read.

3. **Write** `.review-tour/tour.json`:

   ```json
   {
     "title": "Rate-limit the public API",
     "summary": "Two to four sentences: what changes, why, and the approach.",
     "reviewFocus": ["The one to three things most worth a careful look, and why."],
     "chapters": [
       {
         "title": "A new token bucket",
         "narrative": "What this group of changes does and how it fits the whole. Markdown: `code`, **bold**, lists.",
         "files": [
           "src/ratelimit/bucket.ts",
           { "path": "src/server.ts", "hunks": [1], "note": "Only this hunk belongs here; hunk 0 is in chapter 3." }
         ],
         "questions": ["Real questions for the author, only where the answer is not in the code."]
       }
     ],
     "skipped": [{ "path": "docs/old.md", "reason": "Deleted, superseded by docs/rate-limits.md" }]
   }
   ```

4. **Render:**

   ```bash
   node <skill-dir>/scripts/render.mjs
   ```

   The renderer refuses a tour that leaves any changed file out (lockfiles and generated files are skipped automatically), or that points at files or hunks that do not exist. If it lists problems, fix `tour.json` and run it again. Never pass `--allow-missing` unless the user asks for it.

5. **Hand over** `.review-tour/review-tour.html`. Open it if you can. Reply with the title, the number of chapters, and the review focus in a sentence or two. Do not paste the tour into the chat.

## Writing a good tour

- **Chapters follow the logic of the change, not the file tree.** Typical order: the new concept or data shape, then the core logic, then how it is wired in, then tests, then config and docs. Start from `order`, but regroup freely.
- **Three to seven chapters** for most changes. One file can appear in several chapters if you split its hunks with `"hunks": [...]`.
- **The narrative answers "why".** The diff already shows what changed. Explain intent, the alternative that was not taken, and how this piece connects to the previous chapter. Two to six sentences.
- **Every `risks` entry is addressed.** Say in the relevant chapter why it is fine, or put it in `reviewFocus` if it is not. Never hide a risk signal.
- **Be honest about uncertainty.** If you cannot tell whether something is intended, ask it in `questions`. Do not guess at the author's intent and present it as fact.
- **Tests chapter:** say what the tests prove and what they do not cover.
- **No praise, no filler.** The reader is a busy reviewer.

## Notes

- Add `.review-tour/` to `.gitignore` if the user does not want it committed.
- For a GitHub PR, check out its branch first (for example `gh pr checkout 123`), then run the steps with the PR's base branch.
- The page works offline, supports dark mode, keeps reviewed chapters and per-file notes in the browser, and has a "Copy review notes" button that produces Markdown for the PR review.
