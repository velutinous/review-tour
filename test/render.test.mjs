import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { validate, render, md } from "../skills/review-tour/scripts/render.mjs";
import { makeRepo } from "./fixture.mjs";

const scripts = resolve(import.meta.dirname, "../skills/review-tour/scripts");

function goodTour() {
  return {
    title: "Add roles <script>",
    summary: "Adds a `Role` to users and an **admin** check.",
    reviewFocus: ["The session secret has no fallback."],
    chapters: [
      { title: "Roles in the type", narrative: "Users get a role.", files: ["src/types.ts"] },
      { title: "Admin check", narrative: "- one\n- two", files: [{ path: "src/auth/session.ts", note: "New file." }, "src/server.ts", "db/migrations/001_roles.sql"], questions: ["Is `user` the right default?"] },
      { title: "Housekeeping", narrative: "Moves and deletions.", files: ["src/old.ts", "src/renamed.ts", "package.json", { path: "test/server.test.ts", hunks: [0] }] },
    ],
    skipped: [{ path: "notes/untracked.md", reason: "scratch notes" }],
  };
}

test("validate accepts a complete tour and auto-skips lockfiles", () => {
  const dir = makeRepo();
  execFileSync(process.execPath, [join(scripts, "collect.mjs")], { cwd: dir });
  const changes = JSON.parse(readFileSync(join(dir, ".review-tour/changes.json"), "utf8"));
  const { errors, autoSkipped } = validate(goodTour(), changes);
  assert.deepEqual(errors, []);
  assert.deepEqual(autoSkipped, [{ path: "package-lock.json", reason: "lockfile file" }]);
});

test("validate catches missing files, unknown files and bad hunks", () => {
  const dir = makeRepo();
  execFileSync(process.execPath, [join(scripts, "collect.mjs")], { cwd: dir });
  const changes = JSON.parse(readFileSync(join(dir, ".review-tour/changes.json"), "utf8"));
  const t = goodTour();
  t.chapters[2].files = ["src/nope.ts", { path: "src/types.ts", hunks: [7] }];
  delete t.chapters[0].narrative;
  const { errors } = validate(t, changes);
  assert.ok(errors.some((e) => /chapters\[0\].*missing "narrative"/.test(e)));
  assert.ok(errors.some((e) => /"src\/nope.ts" is not in the change set/.test(e)));
  assert.ok(errors.some((e) => /"src\/types.ts" has no hunk 7/.test(e)));
  assert.ok(errors.some((e) => /"src\/old.ts" is not covered/.test(e)));
});

test("CLI renders a full page and refuses an incomplete tour", () => {
  const dir = makeRepo();
  execFileSync(process.execPath, [join(scripts, "collect.mjs")], { cwd: dir });
  const t = goodTour();
  writeFileSync(join(dir, ".review-tour/tour.json"), JSON.stringify(t));
  const ok = spawnSync(process.execPath, [join(scripts, "render.mjs")], { cwd: dir, encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /3 chapters, 10 files, 1 auto-skipped/);
  const html = readFileSync(join(dir, ".review-tour/review-tour.html"), "utf8");
  assert.match(html, /<title>Add roles &lt;script&gt; · review tour<\/title>/);
  assert.ok(!html.includes("Add roles <script>"));
  assert.match(html, /Database migration/);
  assert.match(html, /SESSION_SECRET/);
  assert.match(html, /<li>one<\/li><li>two<\/li>/);
  assert.match(html, /renamed from src\/name.ts/);
  assert.match(html, /<code>package-lock.json<\/code> lockfile file/);
  t.chapters.pop();
  writeFileSync(join(dir, ".review-tour/tour.json"), JSON.stringify(t));
  const bad = spawnSync(process.execPath, [join(scripts, "render.mjs")], { cwd: dir, encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /"src\/old.ts" is not covered by any chapter/);
  const allowed = spawnSync(process.execPath, [join(scripts, "render.mjs"), "--allow-missing"], { cwd: dir, encoding: "utf8" });
  assert.equal(allowed.status, 0, allowed.stderr);
});

test("md escapes HTML and only links http(s)", () => {
  assert.equal(md("<b>x</b> `<i>`"), "<p>&lt;b&gt;x&lt;/b&gt; <code>&lt;i&gt;</code></p>");
  assert.equal(md("[a](javascript:alert(1))"), "<p>[a](javascript:alert(1))</p>");
  assert.match(md("[docs](https://example.com)"), /<a href="https:\/\/example.com" rel="noopener" target="_blank">docs<\/a>/);
  assert.equal(md("1. a\n2. b"), "<ol><li>a</li><li>b</li></ol>");
});
