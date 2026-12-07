#!/usr/bin/env node
// Collect everything a reviewer needs to know about a branch, as JSON.
// Zero dependencies. Usage: node collect.mjs [base] [--out file] [--cwd dir]
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { basename, dirname, extname, join, normalize, posix, resolve } from "node:path";

export function git(cwd, args, opts = {}) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", opts.quiet ? "ignore" : "pipe"] });
}

function tryGit(cwd, args) {
  try {
    return git(cwd, args, { quiet: true }).trim();
  } catch {
    return null;
  }
}

/** Pick the base to compare against: explicit, else upstream default branch, else main/master. */
export function resolveBase(cwd, explicit) {
  const candidates = explicit ? [explicit] : [tryGit(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]), "origin/main", "origin/master", "main", "master"].filter(Boolean);
  for (const ref of candidates) {
    if (tryGit(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])) {
      const mb = tryGit(cwd, ["merge-base", ref, "HEAD"]);
      if (mb) return { ref, sha: mb };
    }
  }
  throw new Error(explicit ? `Cannot resolve base "${explicit}".` : "Could not find a base branch (tried origin/HEAD, main, master). Pass one explicitly.");
}

const KIND_RULES = [
  ["lockfile", /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Gemfile\.lock|go\.sum|composer\.lock)$/],
  ["generated", /(^|\/)(dist|build|vendor|__generated__|generated)\/|\.min\.(js|css)$|\.snap$|\.pb\.go$|_pb2\.py$/],
  ["migration", /(^|\/)(migrations?|migrate|alembic\/versions|db\/migrate)\/|\.sql$/i],
  ["test", /(^|\/)(tests?|__tests__|spec|e2e)\/|[._-](test|spec)\.[a-z]+$|_test\.go$|(^|\/)test_[^/]+\.py$/i],
  ["ci", /^\.github\/|(^|\/)(\.gitlab-ci\.yml|Jenkinsfile|\.circleci\/)/],
  ["docs", /\.(md|mdx|rst|txt)$|(^|\/)docs?\//i],
  ["config", /(^|\/)(package\.json|tsconfig[^/]*\.json|pyproject\.toml|Cargo\.toml|go\.mod|Dockerfile|docker-compose[^/]*\.ya?ml|\.env[^/]*|[^/]+\.config\.[cm]?[jt]s|[^/]+\.(ya?ml|toml|ini))$/i],
  ["types", /(^|\/)(types?|schemas?|models?|interfaces?)(\/|\.[a-z]+$)|\.d\.ts$|\.proto$|\.graphql$/i],
  ["data", /\.(json|jsonl|ndjson|geojson|csv|tsv|xml|svg|png|jpe?g|gif|webp|ico|pdf)$/i],
];

export function classify(path) {
  for (const [kind, re] of KIND_RULES) if (re.test(path)) return kind;
  return "source";
}

const SENSITIVE = /(auth|login|session|token|password|secret|crypt|permission|acl|rbac|payment|billing|stripe|webhook|sanitiz|csrf|cors|oauth|jwt|admin)/i;

/** Parse unified diff output into files with hunks. */
export function parseDiff(text) {
  const files = [];
  let file = null, hunk = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      file = { path: null, oldPath: null, status: "modified", binary: false, hunks: [] };
      files.push(file);
      hunk = null;
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      if (m) { file.oldPath = m[1]; file.path = m[2]; }
      continue;
    }
    if (!file) continue;
    if (!hunk) {
      if (line.startsWith("new file mode")) file.status = "added";
      else if (line.startsWith("deleted file mode")) file.status = "deleted";
      else if (line.startsWith("rename from ")) { file.status = "renamed"; file.oldPath = line.slice(12); }
      else if (line.startsWith("rename to ")) file.path = line.slice(10);
      else if (line.startsWith("Binary files")) file.binary = true;
      else if (line.startsWith("--- ")) { const p = line.slice(4); if (p !== "/dev/null") file.oldPath = p.replace(/^a\//, ""); }
      else if (line.startsWith("+++ ")) { const p = line.slice(4); if (p !== "/dev/null") file.path = p.replace(/^b\//, ""); }
    }
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line);
    if (h) {
      hunk = { oldStart: +h[1], oldLines: h[2] === undefined ? 1 : +h[2], newStart: +h[3], newLines: h[4] === undefined ? 1 : +h[4], header: h[5] || "", lines: [] };
      file.hunks.push(hunk);
      continue;
    }
    if (hunk && (line.startsWith("+") || line.startsWith("-") || line.startsWith(" ") || line.startsWith("\\"))) hunk.lines.push(line);
  }
  for (const f of files) {
    if (f.status === "deleted") f.path = f.oldPath;
    f.added = f.hunks.reduce((s, h) => s + h.lines.filter((l) => l[0] === "+").length, 0);
    f.removed = f.hunks.reduce((s, h) => s + h.lines.filter((l) => l[0] === "-").length, 0);
  }
  return files;
}

const IMPORT_RES = [
  /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]/g, // ES modules
  /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /require\(\s*['"]([^'"]+)['"]\s*\)/g,
  /^\s*from\s+(\.+[\w.]*)\s+import/gm, // python relative
  /^\s*import\s+['"]([^'"]+)['"]/gm,
];

/** Find which changed files import which other changed files (relative imports only). */
export function importGraph(files, readFile) {
  const paths = new Set(files.map((f) => f.path));
  const noExt = new Map();
  for (const p of paths) {
    noExt.set(p.replace(/\.[^./]+$/, ""), p);
    if (/\/index\.[^./]+$/.test(p)) noExt.set(dirname(p), p);
  }
  const graph = {};
  for (const f of files) {
    if (f.status === "deleted" || f.binary) continue;
    const src = readFile(f.path);
    if (src == null) continue;
    const deps = new Set();
    for (const re of IMPORT_RES) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(src))) {
        let spec = m[1];
        if (/^\.+[\w.]*$/.test(spec) && !spec.includes("/") && extname(f.path) === ".py") {
          const dots = spec.match(/^\.+/)[0].length;
          spec = "../".repeat(dots - 1) + "./" + spec.slice(dots).replace(/\./g, "/");
        }
        if (!spec.startsWith(".")) continue;
        const target = posix.normalize(posix.join(posix.dirname(f.path), spec)).replace(/\.(m?js|cjs|jsx)$/, "");
        const hit = paths.has(target) ? target : noExt.get(target);
        if (hit && hit !== f.path) deps.add(hit);
      }
    }
    if (deps.size) graph[f.path] = [...deps].sort();
  }
  return graph;
}

const KIND_ORDER = ["types", "migration", "config", "source", "test", "ci", "docs", "data", "generated", "lockfile"];

/** Suggested reading order: definitions before their users, tests after code, noise last. */
export function suggestOrder(files, graph) {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const out = [], seen = new Set(), visiting = new Set();
  const visit = (p) => {
    if (seen.has(p) || visiting.has(p)) return;
    visiting.add(p);
    for (const d of graph[p] ?? []) if (byPath.get(d)?.kind !== "test") visit(d);
    visiting.delete(p);
    seen.add(p);
    out.push(p);
  };
  const sorted = [...files].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.path.localeCompare(b.path));
  for (const kind of KIND_ORDER) for (const f of sorted) if (f.kind === kind) visit(f.path);
  return out;
}

/** Signals a careful reviewer would want pointed out. Deterministic, so the agent cannot forget them. */
export function riskSignals(files, readOld) {
  const signals = [];
  const add = (path, level, message) => signals.push({ path, level, message });
  for (const f of files) {
    const plus = f.hunks.flatMap((h) => h.lines.filter((l) => l[0] === "+").map((l) => l.slice(1)));
    const minus = f.hunks.flatMap((h) => h.lines.filter((l) => l[0] === "-").map((l) => l.slice(1)));
    if (f.kind === "migration") add(f.path, "high", "Database migration: check it is reversible and safe on a large table.");
    if (f.kind === "test" && f.status === "deleted") add(f.path, "high", "Test file deleted.");
    if (f.kind === "test" && f.removed > f.added * 2 && f.removed > 10) add(f.path, "medium", `Tests shrank by ${f.removed - f.added} lines.`);
    if (SENSITIVE.test(f.path) && f.kind !== "test" && f.kind !== "docs") add(f.path, "high", "Security-sensitive area (auth, secrets, payments or permissions).");
    if (f.added + f.removed > 400 && !["lockfile", "generated", "data"].includes(f.kind)) add(f.path, "medium", `Large change: +${f.added} -${f.removed}. Consider asking for it to be split.`);
    const skips = plus.filter((l) => /\b(it|test|describe)\.(skip|only)\b|\bxit\(|@pytest\.mark\.skip|t\.Skip\(/.test(l)).length;
    if (skips) add(f.path, "high", `${skips} test${skips > 1 ? "s" : ""} newly skipped or focused (.skip/.only).`);
    const envs = new Set(plus.flatMap((l) => [...l.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)|os\.environ(?:\.get)?\(?\[?['"]([A-Z][A-Z0-9_]+)|os\.Getenv\("([A-Z][A-Z0-9_]+)"\)|env::var\("([A-Z][A-Z0-9_]+)"\)/g)].map((m) => m.slice(1).find(Boolean))));
    for (const e of minus.flatMap((l) => [...l.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]))) envs.delete(e);
    if (envs.size) add(f.path, "medium", `New environment variable${envs.size > 1 ? "s" : ""}: ${[...envs].join(", ")}. Deploy config must set ${envs.size > 1 ? "them" : "it"}.`);
    const todos = plus.filter((l) => /\b(TODO|FIXME|HACK|XXX)\b/.test(l)).length;
    if (todos) add(f.path, "low", `${todos} new TODO/FIXME comment${todos > 1 ? "s" : ""}.`);
    if (plus.some((l) => /(?<![\w.])(eval|exec|execSync)\s*\(|\b(cp|child_process|childProcess|os)\.(exec|execSync|system|popen)\s*\(|["'](node:)?child_process["']|dangerouslySetInnerHTML|innerHTML\s*=|pickle\.loads|yaml\.load\(|subprocess\.[a-z]+\([^)]*shell\s*=\s*True/.test(l))) add(f.path, "high", "Adds a dangerous call (eval/exec/child_process/innerHTML/unsafe deserialisation/shell=True).");
    if (/(^|\/)package\.json$/.test(f.path)) {
      const entries = (lines) => new Map(lines.map((l) => /^\s*"([@\w./-]+)"\s*:\s*"([^"]*)"/.exec(l)).filter((m) => m && /^[~^<>=*\d]|^(workspace|npm|file|git|https?):/.test(m[2])).map((m) => [m[1], m[2]]));
      const now = entries(plus), before = entries(minus);
      const fresh = [...now.keys()].filter((d) => !before.has(d));
      const bumped = [...now.keys()].filter((d) => before.has(d) && before.get(d) !== now.get(d)).map((d) => `${d} ${before.get(d)} → ${now.get(d)}`);
      if (fresh.length) add(f.path, "medium", `New dependencies: ${fresh.join(", ")}.`);
      if (bumped.length) add(f.path, "low", `Version changes: ${bumped.join(", ")}.`);
    }
  }
  const srcChanged = files.some((f) => f.kind === "source" && f.status !== "deleted");
  const testsChanged = files.some((f) => f.kind === "test");
  if (srcChanged && !testsChanged) signals.push({ path: null, level: "medium", message: "Source changed but no test files changed." });
  const rank = { high: 0, medium: 1, low: 2 };
  return signals.sort((a, b) => rank[a.level] - rank[b.level]);
}

export function collect(cwd, baseArg) {
  const root = git(cwd, ["rev-parse", "--show-toplevel"]).trim();
  const base = resolveBase(root, baseArg);
  const head = git(root, ["rev-parse", "HEAD"]).trim();
  const branch = tryGit(root, ["rev-parse", "--abbrev-ref", "HEAD"]) ?? "HEAD";
  // Compare the merge-base with the working tree, so uncommitted work is included too.
  const raw = git(root, ["diff", "--no-color", "--no-ext-diff", "-M", "-U3", base.sha]);
  const untracked = (tryGit(root, ["ls-files", "--others", "--exclude-standard"]) ?? "").split("\n").filter((p) => p && !p.startsWith(".review-tour/"));
  let files = parseDiff(raw).filter((f) => !f.path?.startsWith(".review-tour/"));
  for (const p of untracked) {
    // `git diff --no-index` exits 1 when the files differ, which is always the case here.
    let text = "";
    try {
      text = execFileSync("git", ["diff", "--no-color", "--no-index", "--", "/dev/null", p], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    } catch (e) {
      text = e.stdout ?? "";
    }
    if (text) files.push(...parseDiff(text).map((f) => ({ ...f, path: p, oldPath: null, status: "added", untracked: true })));
  }
  const read = (p) => {
    try {
      return readFileSync(join(root, p), "utf8");
    } catch {
      return null;
    }
  };
  files = files.map((f) => ({ ...f, kind: classify(f.path) }));
  const graph = importGraph(files, read);
  const order = suggestOrder(files, graph);
  const commits = (tryGit(root, ["log", "--no-merges", "--format=%h%x09%s", `${base.sha}..HEAD`]) ?? "").split("\n").filter(Boolean).map((l) => { const [sha, ...s] = l.split("\t"); return { sha, subject: s.join("\t") }; });
  return {
    tool: "review-tour",
    version: 1,
    repo: basename(root),
    branch,
    base: { ref: base.ref, sha: base.sha.slice(0, 12) },
    head: head.slice(0, 12),
    generatedAt: new Date().toISOString(),
    stats: { files: files.length, added: files.reduce((s, f) => s + f.added, 0), removed: files.reduce((s, f) => s + f.removed, 0) },
    commits,
    order,
    imports: graph,
    risks: riskSignals(files),
    files,
  };
}

function main(argv) {
  let base, out, cwd = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") out = argv[++i];
    else if (argv[i] === "--cwd") cwd = argv[++i];
    else if (argv[i] === "-h" || argv[i] === "--help") { process.stdout.write("Usage: collect.mjs [base] [--out file] [--cwd dir]\n"); return 0; }
    else base = argv[i];
  }
  const data = collect(cwd, base);
  // --out is relative to where you ran the command, like any CLI; the default lives in the repository root.
  const outPath = out ? resolve(out) : join(git(cwd, ["rev-parse", "--show-toplevel"]).trim(), ".review-tour", "changes.json");
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(data, null, 2));
  const summary = [
    `${data.stats.files} files changed (+${data.stats.added} -${data.stats.removed}) on ${data.branch} vs ${data.base.ref}`,
    `${data.commits.length} commits, ${data.risks.length} risk signals`,
    `Suggested order: ${data.order.slice(0, 8).join(", ")}${data.order.length > 8 ? ", ..." : ""}`,
    `Wrote ${outPath}`,
  ];
  process.stdout.write(summary.join("\n") + "\n");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { process.stderr.write(`collect: ${e.message}\n`); process.exit(2); }
}
