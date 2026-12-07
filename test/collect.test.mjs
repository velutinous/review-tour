import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeRepo } from "./fixture.mjs";
import { collect, classify, parseDiff, suggestOrder, importGraph, riskSignals } from "../skills/review-tour/scripts/collect.mjs";

test("classify recognises file kinds", () => {
  const cases = { "src/a.ts": "source", "src/a.test.ts": "test", "tests/x.py": "test", "pkg/a_test.go": "test", "package-lock.json": "lockfile", "db/migrations/1.sql": "migration", "README.md": "docs", ".github/workflows/ci.yml": "ci", "src/types/user.ts": "types", "tsconfig.json": "config", "dist/index.js": "generated", "case-study/results/git.json": "data", "assets/demo.svg": "data", "schemas/user.json": "types" };
  for (const [p, k] of Object.entries(cases)) assert.equal(classify(p), k, p);
});

test("parseDiff handles added, deleted, renamed and no-newline markers", () => {
  const diff = [
    "diff --git a/x.txt b/x.txt", "new file mode 100644", "--- /dev/null", "+++ b/x.txt", "@@ -0,0 +1,2 @@", "+a", "+b",
    "diff --git a/y.txt b/y.txt", "deleted file mode 100644", "--- a/y.txt", "+++ /dev/null", "@@ -1 +0,0 @@", "-gone", "\\ No newline at end of file",
    "diff --git a/old.js b/new.js", "similarity index 90%", "rename from old.js", "rename to new.js", "--- a/old.js", "+++ b/new.js", "@@ -1,2 +1,2 @@ function f() {", " keep", "-old", "+new",
  ].join("\n");
  const [a, d, r] = parseDiff(diff);
  assert.deepEqual([a.path, a.status, a.added, a.removed], ["x.txt", "added", 2, 0]);
  assert.deepEqual([d.path, d.status, d.removed, d.hunks[0].lines.length], ["y.txt", "deleted", 1, 2]);
  assert.deepEqual([r.path, r.oldPath, r.status, r.hunks[0].header], ["new.js", "old.js", "renamed", "function f() {"]);
});

test("collect gathers a real branch end to end", () => {
  const dir = makeRepo();
  const c = collect(dir);
  assert.equal(c.branch, "feature");
  assert.equal(c.base.ref, "main");
  assert.deepEqual(c.commits.map((x) => x.subject), ["Add roles"]);
  const byPath = Object.fromEntries(c.files.map((f) => [f.path, f]));
  assert.equal(byPath["src/old.ts"].status, "deleted");
  assert.equal(byPath["src/renamed.ts"].status, "renamed");
  assert.equal(byPath["src/renamed.ts"].oldPath, "src/name.ts");
  assert.equal(byPath["notes/untracked.md"].status, "added");
  assert.ok(byPath["notes/untracked.md"].untracked);
  assert.deepEqual(c.imports["src/server.ts"], ["src/auth/session.ts", "src/types.ts"]);
  assert.deepEqual(c.imports["src/auth/session.ts"], ["src/types.ts"]);
  // types first, its users after it, tests after source, lockfile last
  const o = c.order;
  assert.ok(o.indexOf("src/types.ts") < o.indexOf("src/auth/session.ts"));
  assert.ok(o.indexOf("src/auth/session.ts") < o.indexOf("src/server.ts"));
  assert.ok(o.indexOf("src/server.ts") < o.indexOf("test/server.test.ts"));
  assert.equal(o.at(-1), "package-lock.json");
  const msgs = c.risks.map((r) => `${r.level} ${r.path} ${r.message}`);
  const has = (re) => assert.ok(msgs.some((m) => re.test(m)), `missing ${re}\n${msgs.join("\n")}`);
  has(/^high db\/migrations\/001_roles\.sql Database migration/);
  has(/^high src\/auth\/session\.ts Security-sensitive/);
  has(/^high test\/server\.test\.ts 1 test newly skipped/);
  has(/^medium src\/auth\/session\.ts New environment variable: SESSION_SECRET/);
  has(/^medium package\.json New dependencies: jsonwebtoken/);
  has(/^low src\/auth\/session\.ts 1 new TODO/);
  has(/^low package\.json Version changes: left-pad \^1\.0\.0 → \^1\.3\.0/);
  assert.equal(c.repo, "acme-api");
  assert.equal(c.risks[0].level, "high");
  // its own output never shows up in a second run
  mkdirSync(join(dir, ".review-tour"), { recursive: true });
  writeFileSync(join(dir, ".review-tour/changes.json"), "{}");
  assert.ok(!collect(dir).files.some((f) => f.path.startsWith(".review-tour/")));
});

test("explicit base and errors", () => {
  const dir = makeRepo();
  assert.equal(collect(dir, "HEAD").files.map((f) => f.path).join(), "notes/untracked.md");
  assert.throws(() => collect(dir, "nope"), /Cannot resolve base "nope"/);
});

test("suggestOrder survives import cycles", () => {
  const files = [{ path: "a.ts", kind: "source" }, { path: "b.ts", kind: "source" }];
  assert.deepEqual(suggestOrder(files, { "a.ts": ["b.ts"], "b.ts": ["a.ts"] }).sort(), ["a.ts", "b.ts"]);
});

test("importGraph resolves python relative imports and index files", () => {
  const files = [{ path: "pkg/a.py" }, { path: "pkg/b.py" }, { path: "web/x.js" }, { path: "web/lib/index.js" }].map((f) => ({ ...f, status: "modified" }));
  const src = { "pkg/a.py": "from .b import thing\n", "web/x.js": "import lib from './lib';\n" };
  assert.deepEqual(importGraph(files, (p) => src[p] ?? ""), { "pkg/a.py": ["pkg/b.py"], "web/x.js": ["web/lib/index.js"] });
});

test("riskSignals flags dangerous calls and missing tests", () => {
  const f = { path: "src/run.py", kind: "source", status: "modified", added: 1, removed: 0, hunks: [{ lines: ["+subprocess.run(cmd, shell=True)"] }] };
  const r = riskSignals([f]);
  assert.ok(r.some((x) => /dangerous call/.test(x.message)));
  assert.ok(r.some((x) => x.path === null && /no test files changed/.test(x.message)));
});

test("riskSignals does not mistake RegExp.exec for a shell call, but catches real ones", () => {
  const file = (path, line) => ({ path, kind: "source", status: "modified", added: 1, removed: 0, hunks: [{ lines: ["+" + line] }] });
  const danger = (path, line) => riskSignals([file(path, line)]).some((x) => /dangerous call/.test(x.message));
  assert.equal(danger("src/a.js", "const m = /^(\\d+)$/.exec(s);"), false);
  assert.equal(danger("src/a.js", "const m = pattern.exec(s);"), false);
  assert.equal(danger("src/a.js", "const out = execSync(cmd);"), true);
  assert.equal(danger("src/a.js", "import { exec } from \"node:child_process\";"), true);
  assert.equal(danger("src/a.js", "cp.exec(`rm -rf ${dir}`);"), true);
  assert.equal(danger("src/a.py", "exec(code)"), true);
  assert.equal(danger("src/a.py", "os.system(cmd)"), true);
});

test("collect CLI writes an absolute --out path where it was told to", async () => {
  const { execFileSync } = await import("node:child_process");
  const { existsSync, mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = makeRepo();
  const out = join(mkdtempSync(join(tmpdir(), "rt-out-")), "changes.json");
  execFileSync(process.execPath, [fileURLToPath(new URL("../skills/review-tour/scripts/collect.mjs", import.meta.url)), "--out", out], { cwd: dir });
  assert.ok(existsSync(out));
  execFileSync(process.execPath, [fileURLToPath(new URL("../skills/review-tour/scripts/collect.mjs", import.meta.url))], { cwd: join(dir, "src") });
  assert.ok(existsSync(join(dir, ".review-tour", "changes.json")));
});
